package app.dukto

import android.app.Activity
import android.content.Context
import android.content.res.Configuration
import android.graphics.Color
import android.view.View
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.appcompat.app.AppCompatActivity
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin
import app.tauri.plugin.PluginManager

// Behind the navigation buttons on Android 8 and 9, the same colors that `enableEdgeToEdge()` uses.
private val LIGHT_SCRIM = Color.argb(0xe6, 0xff, 0xff, 0xff)
private val DARK_SCRIM = Color.argb(0x80, 0x1b, 0x1b, 0x1b)

/** Lives as long as the process, so that a recreated activity starts with the right colors. */
private var pageIsDark: Boolean? = null

/**
 * Gives the system bars the theme of the page, which may not be the one of the system. Until the
 * page tells its theme, the bars follow the system.
 */
fun AppCompatActivity.matchBarsToPage() {
  val dark = pageIsDark ?: return
  enableEdgeToEdge(
    SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT) { dark },
    SystemBarStyle.auto(LIGHT_SCRIM, DARK_SCRIM) { dark },
  )
  if (!pageKnowsSystemBars()) {
    findViewById<View>(android.R.id.content).setBackgroundColor(pageBackground(dark))
  }
}

private fun Context.pageBackground(dark: Boolean): Int {
  val night = if (dark) Configuration.UI_MODE_NIGHT_YES else Configuration.UI_MODE_NIGHT_NO
  val themed = Configuration(resources.configuration).apply {
    uiMode = (uiMode and Configuration.UI_MODE_NIGHT_MASK.inv()) or night
  }
  return createConfigurationContext(themed).getColor(R.color.dukto_page_background)
}

@InvokeArg
class SetThemeArgs {
  var dark: Boolean = false
}

/** Rust calls the command, which runs on the main thread. */
@TauriPlugin
class SystemBarsPlugin(activity: Activity) : Plugin(activity) {
  @Command
  fun setTheme(invoke: Invoke) {
    pageIsDark = invoke.parseArgs(SetThemeArgs::class.java).dark
    // Not the activity of the constructor, which Android may have replaced. A later one reads the
    // theme when it opens.
    PluginManager.activity?.matchBarsToPage()
    invoke.resolve()
  }
}
