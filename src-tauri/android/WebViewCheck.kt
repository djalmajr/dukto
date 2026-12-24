package app.dukto

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.webkit.WebSettings
import android.webkit.WebView
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity

// Default JavaScript target of Vite 6. Older versions show a blank screen.
private const val OLDEST_WORKING_VERSION = 87

// First version with the CSS features that the layout depends on: `@layer` (99), `translate` (104)
// and `dvh` (108). Before 99, the app has no styles at all.
private const val OLDEST_STYLED_VERSION = 108

// From this version on, `env(safe-area-inset-*)` has the right size of the system bars. Older ones
// only know the camera cutout. Android 8 and 9 never get a newer one.
private const val FIRST_VERSION_WITH_SYSTEM_BARS = 140

// The package version is not always the Chromium version, so read it from the user agent.
private fun AppCompatActivity.chromiumVersion(): Int? =
  Regex("""Chrome/(\d+)""")
    .find(WebSettings.getDefaultUserAgent(this))
    ?.groupValues?.get(1)?.toIntOrNull()

/** Whether the page can keep its own content clear of the system bars. */
fun AppCompatActivity.pageKnowsSystemBars(): Boolean =
  (chromiumVersion() ?: FIRST_VERSION_WITH_SYSTEM_BARS) >= FIRST_VERSION_WITH_SYSTEM_BARS

/**
 * Asks the user to update a WebView that is too old for the app. The dialog is native because the
 * page itself may not load.
 */
fun AppCompatActivity.warnAboutOldWebView() {
  val version = chromiumVersion() ?: return
  if (version >= OLDEST_STYLED_VERSION) return

  // Android may use the WebView from Chrome or from its own app.
  val provider = WebView.getCurrentWebViewPackage() ?: return
  val name = provider.applicationInfo?.loadLabel(packageManager) ?: provider.packageName

  val builder = AlertDialog.Builder(this)
    .setTitle(getString(R.string.old_webview_title, name))
    .setMessage(getString(R.string.old_webview_message, name, version, OLDEST_STYLED_VERSION))
    .setCancelable(false)
    .setPositiveButton(R.string.old_webview_update, null)
  if (version >= OLDEST_WORKING_VERSION) {
    builder.setNegativeButton(R.string.old_webview_continue, null)
  } else {
    builder.setNegativeButton(R.string.old_webview_close) { _, _ -> finish() }
  }

  // Set after show() so that the dialog is still open if the user comes back without updating.
  builder.show().getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
    openStorePage(provider.packageName)
  }
}

private fun AppCompatActivity.openStorePage(packageName: String) {
  val pages = listOf(
    "market://details?id=$packageName",
    "https://play.google.com/store/apps/details?id=$packageName",
  )
  for (page in pages) {
    try {
      startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(page)))
      return
    } catch (_: ActivityNotFoundException) {
      // No app store: try the web page.
    }
  }
}
