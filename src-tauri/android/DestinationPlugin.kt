package app.dukto

import android.Manifest
import android.app.Activity
import android.app.DownloadManager
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import android.system.Os
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.ActivityResult
import androidx.activity.result.contract.ActivityResultContracts.PickMultipleVisualMedia
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia.ImageAndVideo
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import app.tauri.PermissionState
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import app.tauri.plugin.PluginManager
import java.io.File
import java.io.FileNotFoundException
import java.util.UUID
import kotlin.concurrent.thread

@InvokeArg
class PickFilesArgs {
  var media: Boolean = false
  var multiple: Boolean = true
}

@InvokeArg
class OpenDirectoryArgs {
  lateinit var path: String
}

@InvokeArg
class ReleaseFilesArgs {
  lateinit var paths: Array<String>
}

@InvokeArg
class OpenSelectedFileArgs {
  lateinit var uri: String
}

private const val STORAGE_PERMISSION = "storage"
private const val EXTERNAL_STORAGE_AUTHORITY = "com.android.externalstorage.documents"

@TauriPlugin(
  permissions = [
    Permission(
      strings = [Manifest.permission.WRITE_EXTERNAL_STORAGE],
      alias = STORAGE_PERMISSION,
    ),
  ],
)
class DestinationPlugin(private val activity: Activity) : Plugin(activity) {
  private data class PendingSelection(
    val invoke: Invoke,
    val response: JSObject? = null,
    val error: String? = null,
  )

  private var pendingSelection: PendingSelection? = null
  private val selectedFilesRoot = File(activity.cacheDir, "dukto-selected-files")

  init {
    selectedFilesRoot.deleteRecursively()
    selectedFilesRoot.mkdirs()
  }

  /**
   * Android 10 and earlier require a runtime permission to save received files in shared folders.
   * Later versions let the app create its own files there, and do not offer this permission.
   */
  @Command
  fun ensureStorageAccess(invoke: Invoke) {
    if (hasStorageAccess()) invoke.resolve()
    else requestPermissionForAlias(STORAGE_PERMISSION, invoke, "storageAccessResult")
  }

  @PermissionCallback
  fun storageAccessResult(invoke: Invoke) {
    if (hasStorageAccess()) invoke.resolve()
    else invoke.reject("Storage access was not granted")
  }

  private fun hasStorageAccess() =
    Build.VERSION.SDK_INT > Build.VERSION_CODES.Q ||
      getPermissionState(STORAGE_PERMISSION) == PermissionState.GRANTED

  @Command
  fun pickDirectory(invoke: Invoke) {
    val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
      addFlags(Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
      addFlags(Intent.FLAG_GRANT_PREFIX_URI_PERMISSION)
    }
    startActivityForResult(invoke, intent, "directoryPickerResult")
  }

  @Command
  fun pickFiles(invoke: Invoke) {
    val args = invoke.parseArgs(PickFilesArgs::class.java)
    val intent = if (args.media) {
      PickMultipleVisualMedia().createIntent(
        activity,
        PickVisualMediaRequest(ImageAndVideo),
      )
    } else {
      Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
        addCategory(Intent.CATEGORY_OPENABLE)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        addFlags(Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
        type = "*/*"
        putExtra(Intent.EXTRA_ALLOW_MULTIPLE, args.multiple)
      }
    }
    startActivityForResult(invoke, intent, "filePickerResult")
  }

  @ActivityCallback
  fun filePickerResult(invoke: Invoke, result: ActivityResult) {
    if (result.resultCode == Activity.RESULT_CANCELED) {
      completeWhenResumed(invoke, JSObject().apply { put("files", null) })
      return
    }
    if (result.resultCode != Activity.RESULT_OK) {
      completeWhenResumed(invoke, error = "Could not select files")
      return
    }

    val data = result.data
    completeInBackground(invoke, "Could not use the selected files") { createdPaths ->
      if (data == null) throw IllegalStateException("File picker returned no data")
      val uris = mutableListOf<Uri>()
      data.clipData?.let { clipData ->
        for (index in 0 until clipData.itemCount) uris.add(clipData.getItemAt(index).uri)
      } ?: data.data?.let(uris::add)
      if (uris.isEmpty()) throw IllegalStateException("File picker returned no files")

      val files = JSArray()
      for (uri in uris) {
        tryPersistReadPermission(uri, data.flags)
        files.put(stageSelectedFile(uri, createdPaths))
      }
      files
    }
  }

  @Command
  fun pickSendDirectory(invoke: Invoke) {
    val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      addFlags(Intent.FLAG_GRANT_PREFIX_URI_PERMISSION)
    }
    startActivityForResult(invoke, intent, "sendDirectoryPickerResult")
  }

  @ActivityCallback
  fun sendDirectoryPickerResult(invoke: Invoke, result: ActivityResult) {
    if (result.resultCode == Activity.RESULT_CANCELED) {
      completeWhenResumed(invoke, JSObject().apply { put("files", null) })
      return
    }
    if (result.resultCode != Activity.RESULT_OK) {
      completeWhenResumed(invoke, error = "Could not select the folder")
      return
    }

    val treeUri = result.data?.data
    completeInBackground(invoke, "Could not use the selected folder") { createdPaths ->
      if (treeUri == null) throw IllegalStateException("Folder picker returned no URI")
      JSArray().apply { put(stageSelectedDirectory(treeUri, createdPaths)) }
    }
  }

  /** Opens a staged document and transfers ownership of its descriptor to the Rust caller. */
  @Command
  fun openSelectedFile(invoke: Invoke) {
    val args = invoke.parseArgs(OpenSelectedFileArgs::class.java)
    thread(name = "dukto-open-document") {
      try {
        val descriptor = activity.contentResolver.openFileDescriptor(Uri.parse(args.uri), "r")
          ?: throw FileNotFoundException()
        invoke.resolve(JSObject().apply { put("fd", descriptor.detachFd()) })
      } catch (error: Exception) {
        invoke.reject(describeAccessError(error, "Could not open the selected file"))
      }
    }
  }

  @Command
  fun releaseFiles(invoke: Invoke) {
    val args = invoke.parseArgs(ReleaseFilesArgs::class.java)
    for (path in args.paths) releaseSelectedFile(path)
    invoke.resolve()
  }

  /** Shows the folder in the file manager of the system. Rust passes the one saved in Settings. */
  @Command
  fun openDirectory(invoke: Invoke) {
    try {
      val directory = File(invoke.parseArgs(OpenDirectoryArgs::class.java).path).canonicalFile
      // Not the activity of the constructor, which Android may have replaced.
      val current = PluginManager.activity ?: throw IllegalStateException("Dukto has no screen")
      val folder = Intent(Intent.ACTION_VIEW)
        .setDataAndType(externalStorageUri(directory), DocumentsContract.Document.MIME_TYPE_DIR)
      try {
        current.startActivity(folder)
      } catch (error: ActivityNotFoundException) {
        val downloads =
          Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
        if (directory != downloads.canonicalFile) throw error
        current.startActivity(Intent(DownloadManager.ACTION_VIEW_DOWNLOADS))
      }
      invoke.resolve()
    } catch (error: Exception) {
      invoke.reject(error.message ?: "Could not open the destination folder")
    }
  }

  @Command
  fun openPrivacyPolicy(invoke: Invoke) {
    try {
      val intent = Intent(
        Intent.ACTION_VIEW,
        Uri.parse("https://dukto.app/docs/privacy/"),
      )
      activity.startActivity(intent)
      invoke.resolve()
    } catch (error: Exception) {
      invoke.reject(error.message ?: "Could not open the privacy policy")
    }
  }

  @ActivityCallback
  fun directoryPickerResult(invoke: Invoke, result: ActivityResult) {
    if (result.resultCode == Activity.RESULT_CANCELED) {
      completeWhenResumed(invoke, JSObject().apply { put("path", null) })
      return
    }
    if (result.resultCode != Activity.RESULT_OK) {
      completeWhenResumed(invoke, error = "Could not select the destination folder")
      return
    }

    try {
      val data = result.data ?: throw IllegalStateException("Folder picker returned no data")
      val uri = data.data ?: throw IllegalStateException("Folder picker returned no URI")
      persistPermission(uri, data.flags)
      val directory = resolveExternalStoragePath(uri)
      verifyWritable(directory)
      completeWhenResumed(invoke, JSObject().apply { put("path", directory.canonicalPath) })
    } catch (error: Exception) {
      completeWhenResumed(
        invoke,
        error = error.message ?: "Could not use the selected destination folder",
      )
    }
  }

  override fun onResume() {
    activity.window.decorView.post { deliverPendingSelection() }
  }

  private fun completeWhenResumed(
    invoke: Invoke,
    response: JSObject? = null,
    error: String? = null,
  ) {
    pendingSelection = PendingSelection(invoke, response, error)
    val lifecycle = (activity as LifecycleOwner).lifecycle
    if (lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) {
      activity.window.decorView.post { deliverPendingSelection() }
    }
  }

  /** Provider queries can be slow, so selections are prepared outside the main thread. */
  private fun completeInBackground(
    invoke: Invoke,
    fallbackError: String,
    prepare: (createdPaths: MutableList<String>) -> JSArray,
  ) {
    thread(name = "dukto-prepare-selection") {
      val createdPaths = mutableListOf<String>()
      var response: JSObject? = null
      var failure: String? = null
      try {
        val files = prepare(createdPaths)
        response = JSObject().apply { put("files", files) }
      } catch (error: Exception) {
        for (path in createdPaths) releaseSelectedFile(path)
        failure = describeAccessError(error, fallbackError)
      }
      activity.runOnUiThread { completeWhenResumed(invoke, response, failure) }
    }
  }

  /** Keeps provider messages, which may include document names, out of the reported error. */
  private fun describeAccessError(error: Exception, fallback: String): String = when (error) {
    is SecurityException -> "Permission denied by the document provider"
    is FileNotFoundException -> "No such file in the document provider"
    is IllegalStateException -> error.message ?: fallback
    else -> fallback
  }

  private fun deliverPendingSelection() {
    val pending = pendingSelection ?: return
    pendingSelection = null
    if (pending.error != null) pending.invoke.reject(pending.error)
    else pending.invoke.resolve(pending.response)
  }

  private fun persistPermission(uri: Uri, resultFlags: Int) {
    val accessFlags = resultFlags and
      (Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
    activity.contentResolver.takePersistableUriPermission(uri, accessFlags)
  }

  private fun tryPersistReadPermission(uri: Uri, resultFlags: Int) {
    try {
      val readFlag = resultFlags and Intent.FLAG_GRANT_READ_URI_PERMISSION
      if (readFlag != 0) activity.contentResolver.takePersistableUriPermission(uri, readFlag)
    } catch (_: SecurityException) {
      // Some document providers grant access for the process lifetime only.
    }
  }

  private fun createStagingDirectory(): File {
    val directory = File(selectedFilesRoot, UUID.randomUUID().toString())
    if (!directory.mkdirs()) throw IllegalStateException("Could not prepare the selection")
    return directory
  }

  private fun stageSelectedFile(uri: Uri, createdPaths: MutableList<String>): JSObject {
    val displayName = queryDisplayName(uri)
    val link = File(createStagingDirectory(), sanitizeFileName(displayName))
    createdPaths.add(link.absolutePath)
    // Opening here confirms access while the user is still choosing what to send.
    val size = measureDocument(uri) ?: queryFileSize(uri)
      ?: throw IllegalStateException("The selected file has no known size")
    linkDocument(link, uri, size)
    return selectionEntry(displayName, link, size, isDirectory = false)
  }

  private fun stageSelectedDirectory(treeUri: Uri, createdPaths: MutableList<String>): JSObject {
    val rootId = DocumentsContract.getTreeDocumentId(treeUri)
    val displayName = queryDisplayName(DocumentsContract.buildDocumentUriUsingTree(treeUri, rootId))
    val root = File(createStagingDirectory(), sanitizeFileName(displayName))
    createdPaths.add(root.absolutePath)
    val size = stageDirectoryChildren(treeUri, rootId, root, depth = 0)
    return selectionEntry(displayName, root, size, isDirectory = true)
  }

  /** Mirrors one folder level and returns the total size of the documents below it. */
  private fun stageDirectoryChildren(
    treeUri: Uri,
    documentId: String,
    target: File,
    depth: Int,
  ): Long {
    if (depth > MAX_DIRECTORY_DEPTH) throw IllegalStateException("The selected folder is too deep")
    if (!target.mkdirs()) throw IllegalStateException("Could not prepare the selected folder")

    val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, documentId)
    val projection = arrayOf(
      DocumentsContract.Document.COLUMN_DOCUMENT_ID,
      DocumentsContract.Document.COLUMN_DISPLAY_NAME,
      DocumentsContract.Document.COLUMN_MIME_TYPE,
      DocumentsContract.Document.COLUMN_SIZE,
    )
    val usedNames = mutableSetOf<String>()
    val childDirectories = mutableListOf<Pair<String, File>>()
    var total = 0L
    val children = activity.contentResolver.query(childrenUri, projection, null, null, null)
      ?: throw IllegalStateException("Could not list the selected folder")
    children.use { cursor ->
      while (cursor.moveToNext()) {
        val childId = cursor.getString(0)
          ?: throw IllegalStateException("Could not list the selected folder")
        val name = uniqueName(sanitizeFileName(cursor.getString(1) ?: "document"), usedNames)
        val child = File(target, name)
        if (cursor.getString(2) == DocumentsContract.Document.MIME_TYPE_DIR) {
          childDirectories.add(childId to child)
          continue
        }
        val uri = DocumentsContract.buildDocumentUriUsingTree(treeUri, childId)
        val size = (if (cursor.isNull(3)) measureDocument(uri) else cursor.getLong(3))
          ?: throw IllegalStateException("A file in the selected folder has no known size")
        linkDocument(child, uri, size)
        total += size
      }
    }
    for ((childId, child) in childDirectories) {
      total += stageDirectoryChildren(treeUri, childId, child, depth + 1)
    }
    return total
  }

  /**
   * Records a document as a symlink that Rust resolves through openSelectedFile. The format is
   * shared with src-tauri/src/transfer/source.rs. The link never points to a real path.
   */
  private fun linkDocument(link: File, uri: Uri, size: Long) {
    Os.symlink("dukto-content:$size:$uri", link.absolutePath)
  }

  private fun selectionEntry(name: String, file: File, size: Long, isDirectory: Boolean) =
    JSObject().apply {
      put("name", name)
      put("path", file.absolutePath)
      put("size", size)
      put("is_dir", isDirectory)
    }

  private fun measureDocument(uri: Uri): Long? {
    val descriptor = activity.contentResolver.openFileDescriptor(uri, "r")
      ?: throw FileNotFoundException()
    return descriptor.use { it.statSize.takeIf { size -> size >= 0 } }
  }

  private fun queryDisplayName(uri: Uri): String {
    val projection = arrayOf(OpenableColumns.DISPLAY_NAME)
    activity.contentResolver.query(uri, projection, null, null, null)?.use { cursor ->
      if (cursor.moveToFirst()) {
        val index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
        if (index >= 0 && !cursor.isNull(index)) {
          val name = cursor.getString(index)?.trim()
          if (!name.isNullOrEmpty()) return name
        }
      }
    }
    return uri.lastPathSegment?.substringAfterLast('/')?.ifBlank { "document" } ?: "document"
  }

  private fun queryFileSize(uri: Uri): Long? {
    val projection = arrayOf(OpenableColumns.SIZE)
    activity.contentResolver.query(uri, projection, null, null, null)?.use { cursor ->
      if (cursor.moveToFirst()) {
        val index = cursor.getColumnIndex(OpenableColumns.SIZE)
        if (index >= 0 && !cursor.isNull(index)) return cursor.getLong(index)
      }
    }
    return null
  }

  private fun sanitizeFileName(name: String): String {
    val sanitized = name.map { character ->
      if (character == '/' || character == '\\' || character == '\u0000') '_' else character
    }.joinToString("").trim()
    val name = sanitized.takeUnless { it.isEmpty() || it == "." || it == ".." } ?: "document"
    return limitFileName(name)
  }

  /** Android file systems limit names by bytes. Shorten the stem and keep the extension. */
  private fun limitFileName(name: String): String {
    if (name.toByteArray().size <= MAX_FILE_NAME_BYTES) return name
    val extension = name.substringAfterLast('.', "").takeIf { it.length in 1..16 }
    val suffix = extension?.let { ".$it" }.orEmpty()
    var stem = name.removeSuffix(suffix)
    while (stem.isNotEmpty() && (stem + suffix).toByteArray().size > MAX_FILE_NAME_BYTES) {
      stem = stem.dropLast(if (stem.last().isLowSurrogate()) 2 else 1)
    }
    return stem + suffix
  }

  /** Providers may expose several documents with the same name in one folder. */
  private fun uniqueName(name: String, used: MutableSet<String>): String {
    var candidate = name
    var index = 1
    while (!used.add(candidate)) {
      val stem = name.substringBeforeLast('.')
      val extension = name.substringAfterLast('.', "")
      candidate = if (extension.isEmpty()) "$stem ($index)" else "$stem ($index).$extension"
      index += 1
    }
    return candidate
  }

  private fun releaseSelectedFile(path: String) {
    val stagingDirectory = File(path).parentFile ?: return
    if (stagingDirectory.parentFile != selectedFilesRoot) return
    stagingDirectory.deleteRecursively()
  }

  private fun resolveExternalStoragePath(uri: Uri): File {
    if (uri.authority != EXTERNAL_STORAGE_AUTHORITY) {
      throw IllegalArgumentException("Select a folder in the device storage")
    }

    val documentId = DocumentsContract.getTreeDocumentId(uri)
    val parts = documentId.split(":", limit = 2)
    val volume = parts.firstOrNull().orEmpty()
    val relativePath = parts.getOrNull(1).orEmpty()
    val root = if (volume.equals("primary", ignoreCase = true)) {
      Environment.getExternalStorageDirectory()
    } else {
      File("/storage", volume)
    }
    return if (relativePath.isEmpty()) root else File(root, relativePath)
  }

  /** The way back of [resolveExternalStoragePath], for a canonical path. */
  private fun externalStorageUri(directory: File): Uri {
    val primary = Environment.getExternalStorageDirectory().canonicalFile
    val documentId = if (directory.startsWith(primary)) {
      "primary:${directory.toRelativeString(primary)}"
    } else {
      val parts = directory.path.removePrefix("/storage/").split("/", limit = 2)
      // "emulated" has the internal storage of every user, and only the one above is ours.
      if (!directory.startsWith("/storage/") || parts[0] == "emulated") {
        throw IllegalArgumentException("The destination is not in the device storage")
      }
      "${parts[0]}:${parts.getOrNull(1).orEmpty()}"
    }
    return DocumentsContract.buildDocumentUri(EXTERNAL_STORAGE_AUTHORITY, documentId)
  }

  private fun verifyWritable(directory: File) {
    if (!directory.isDirectory) {
      throw IllegalArgumentException("The selected destination is not a folder")
    }
    val probe = File.createTempFile(".dukto-write-check-", ".tmp", directory)
    if (!probe.delete()) probe.deleteOnExit()
  }

  private companion object {
    const val MAX_DIRECTORY_DEPTH = 100
    const val MAX_FILE_NAME_BYTES = 240
  }
}
