package app.dukto

import android.Manifest
import android.app.Activity
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Channel
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import app.tauri.plugin.PluginManager

@InvokeArg
class ResponseHandlerArgs {
  lateinit var handler: Channel
}

@InvokeArg
class StartServiceArgs {
  lateinit var channelName: String
  lateinit var title: String
  lateinit var body: String
}

@InvokeArg
class ShowRequestArgs {
  lateinit var channelName: String
  lateinit var transferId: String
  lateinit var title: String
  lateinit var body: String
  lateinit var accept: String
  lateinit var reject: String
}

@InvokeArg
class ShowReceivedArgs {
  lateinit var channelName: String
  lateinit var transferId: String
  lateinit var title: String
  lateinit var body: String
}

@InvokeArg
class TransferArgs {
  lateinit var transferId: String
}

/** Rust calls every command, one at a time. All of them run on the main thread. */
@TauriPlugin
class BackgroundPlugin(private val activity: Activity) : Plugin(activity) {
  private val context: Context = activity.applicationContext
  private val notifications = NotificationManagerCompat.from(context)
  private val wakeLocks = mutableMapOf<String, PowerManager.WakeLock>()
  private var responseHandler: Channel? = null

  /** Lives as long as the process, because a pending request does not survive it either. */
  private val responseReceiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      val transferId = intent.data?.schemeSpecificPart ?: return
      val accepted = when (intent.action) {
        ACTION_ACCEPT -> true
        ACTION_REJECT -> false
        else -> return
      }
      notifications.cancel(transferId, REQUEST_ID)
      responseHandler?.send(
        JSObject().apply {
          put("transferId", transferId)
          put("accepted", accepted)
        },
      )
    }
  }

  init {
    val filter = IntentFilter().apply {
      addAction(ACTION_ACCEPT)
      addAction(ACTION_REJECT)
      addDataScheme(TRANSFER_SCHEME)
    }
    ContextCompat.registerReceiver(
      context,
      responseReceiver,
      filter,
      ContextCompat.RECEIVER_NOT_EXPORTED,
    )
    // Requests of a process that was killed can no longer be answered.
    clearRequests(context)
  }

  @Command
  fun setResponseHandler(invoke: Invoke) {
    responseHandler = invoke.parseArgs(ResponseHandlerArgs::class.java).handler
    invoke.resolve()
  }

  @Command
  fun startService(invoke: Invoke) {
    val args = invoke.parseArgs(StartServiceArgs::class.java)
    createChannel(
      BackgroundService.CHANNEL_ID,
      args.channelName,
      NotificationManagerCompat.IMPORTANCE_LOW,
    )
    BackgroundService.start(context, args.title, args.body) { error ->
      if (error == null) invoke.resolve()
      else invoke.reject(error.message ?: "Could not start the background service")
    }
  }

  @Command
  fun stopService(invoke: Invoke) {
    BackgroundService.stop(context)
    invoke.resolve()
  }

  @Command
  fun showRequest(invoke: Invoke) {
    val args = invoke.parseArgs(ShowRequestArgs::class.java)
    val notification = transferNotification(args.channelName, args.title, args.body)
      // Android would fold it with older notifications and hide the buttons.
      .setGroup(args.transferId)
      .setTimeoutAfter(REQUEST_TIMEOUT_MS)
      .setOngoing(true)
      .addAction(0, args.reject, responseIntent(ACTION_REJECT, args.transferId))
      .addAction(
        0,
        args.accept,
        // Without storage access the app has to ask for it, which only works on screen.
        if (hasStorageAccess()) responseIntent(ACTION_ACCEPT, args.transferId)
        else BackgroundService.openAppIntent(context),
      )
      .build()
    show(invoke, args.transferId, REQUEST_ID, notification)
  }

  @Command
  fun withdrawRequest(invoke: Invoke) {
    val args = invoke.parseArgs(TransferArgs::class.java)
    notifications.cancel(args.transferId, REQUEST_ID)
    invoke.resolve()
  }

  @Command
  fun showReceived(invoke: Invoke) {
    val args = invoke.parseArgs(ShowReceivedArgs::class.java)
    val notification = transferNotification(args.channelName, args.title, args.body)
      .setAutoCancel(true)
      .build()
    show(invoke, args.transferId, RECEIVED_ID, notification)
  }

  /** Keeps the processor awake for one transfer. Calling it again renews the time limit. */
  @Command
  fun holdWakeLock(invoke: Invoke) {
    val args = invoke.parseArgs(TransferArgs::class.java)
    val lock = wakeLocks.getOrPut(args.transferId) {
      val power = context.getSystemService(Context.POWER_SERVICE) as PowerManager
      power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "dukto:transfer").apply {
        setReferenceCounted(false)
      }
    }
    lock.acquire(WAKE_LOCK_LIMIT_MS)
    invoke.resolve()
  }

  @Command
  fun releaseWakeLock(invoke: Invoke) {
    val args = invoke.parseArgs(TransferArgs::class.java)
    release(wakeLocks.remove(args.transferId))
    invoke.resolve()
  }

  /** The person allows notifications there after Android stops asking. */
  @Command
  fun openNotificationSettings(invoke: Invoke) {
    try {
      // Not the activity of the constructor, which Android may have replaced.
      val current = PluginManager.activity ?: throw IllegalStateException("Dukto has no screen")
      current.startActivity(
        Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
          .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName),
      )
      invoke.resolve()
    } catch (error: Exception) {
      invoke.reject(error.message ?: "Could not open the notification settings")
    }
  }

  /** Tauri ends the process together with its last activity, so nothing can receive after this. */
  override fun onDestroy(activity: AppCompatActivity) {
    if (activity.isChangingConfigurations) return
    BackgroundService.stop(context)
    clearRequests(context)
    wakeLocks.values.forEach(::release)
    wakeLocks.clear()
  }

  private fun release(lock: PowerManager.WakeLock?) {
    if (lock?.isHeld == true) lock.release()
  }

  private fun transferNotification(channelName: String, title: String, body: String) =
    NotificationCompat.Builder(
      context,
      createChannel(CHANNEL_ID, channelName, NotificationManagerCompat.IMPORTANCE_HIGH),
    )
      .setSmallIcon(R.drawable.ic_notification)
      .setContentTitle(title)
      .setContentText(body)
      .setContentIntent(BackgroundService.openAppIntent(context))
      .setPriority(NotificationCompat.PRIORITY_HIGH)

  /** Creating an existing channel only updates its name. */
  private fun createChannel(id: String, name: String, importance: Int): String {
    notifications.createNotificationChannel(
      NotificationChannelCompat.Builder(id, importance).setName(name).build(),
    )
    return id
  }

  private fun show(
    invoke: Invoke,
    transferId: String,
    id: Int,
    notification: android.app.Notification,
  ) {
    try {
      notifications.notify(transferId, id, notification)
      invoke.resolve()
    } catch (_: SecurityException) {
      invoke.reject("Notifications are not allowed")
    }
  }

  /** The data makes each request's intent distinct. Extras alone would not. */
  private fun responseIntent(action: String, transferId: String): PendingIntent =
    PendingIntent.getBroadcast(
      context,
      0,
      Intent(action, Uri.fromParts(TRANSFER_SCHEME, transferId, null))
        .setPackage(context.packageName),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_ONE_SHOT,
    )

  private fun hasStorageAccess() =
    Build.VERSION.SDK_INT > Build.VERSION_CODES.Q ||
      ContextCompat.checkSelfPermission(context, Manifest.permission.WRITE_EXTERNAL_STORAGE) ==
      PackageManager.PERMISSION_GRANTED

  companion object {
    private const val CHANNEL_ID = "transfers"
    private const val REQUEST_ID = 2
    private const val RECEIVED_ID = 3
    private const val TRANSFER_SCHEME = "dukto-transfer"
    private const val ACTION_ACCEPT = "app.dukto.ACCEPT_TRANSFER"
    private const val ACTION_REJECT = "app.dukto.REJECT_TRANSFER"

    /** Rust withdraws the request at the same deadline. This covers a process that is stuck. */
    private const val REQUEST_TIMEOUT_MS = 60_000L
    private const val WAKE_LOCK_LIMIT_MS = 30 * 60 * 1000L

    fun clearRequests(context: Context) {
      val manager = context.getSystemService(NotificationManager::class.java)
      for (shown in manager.activeNotifications) {
        if (shown.id == REQUEST_ID) manager.cancel(shown.tag, shown.id)
      }
    }
  }
}
