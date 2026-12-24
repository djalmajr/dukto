package app.dukto

import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat

/**
 * Keeps the process receiving while the app is not on screen. The transfer server itself lives in
 * Rust, so this service only holds the process and its fixed notification.
 *
 * It never restarts on its own: Android only lets it start while the app is visible.
 */
class BackgroundService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val title = intent?.getStringExtra(EXTRA_TITLE)
    val body = intent?.getStringExtra(EXTRA_BODY)
    if (title == null || body == null) {
      stopSelf()
      return START_NOT_STICKY
    }
    try {
      val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE
      } else {
        0
      }
      ServiceCompat.startForeground(this, NOTIFICATION_ID, buildNotification(title, body), type)
      isRunning = true
      reportStart(null)
    } catch (error: Exception) {
      stopSelf()
      reportStart(error)
    }
    return START_NOT_STICKY
  }

  /** The user removed the app from the recent list, which means "stop", not "keep going". */
  override fun onTaskRemoved(rootIntent: Intent?) {
    BackgroundPlugin.clearRequests(applicationContext)
    stopSelf()
  }

  override fun onDestroy() {
    isRunning = false
    reportStart(IllegalStateException("The service stopped before it started"))
    super.onDestroy()
  }

  private fun buildNotification(title: String, body: String) =
    NotificationCompat.Builder(this, CHANNEL_ID)
      .setSmallIcon(R.drawable.ic_notification)
      .setContentTitle(title)
      .setContentText(body)
      .setContentIntent(openAppIntent(this))
      .setOngoing(true)
      .setShowWhen(false)
      .setCategory(NotificationCompat.CATEGORY_SERVICE)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
      .build()

  companion object {
    const val CHANNEL_ID = "background"
    private const val NOTIFICATION_ID = 1
    private const val EXTRA_TITLE = "title"
    private const val EXTRA_BODY = "body"

    /** Read and written on the main thread only, like everything else here. */
    var isRunning = false
      private set
    private var onStarted: ((Exception?) -> Unit)? = null

    /** Calls [onResult] with null once the service is in the foreground, or with the failure. */
    fun start(context: Context, title: String, body: String, onResult: (Exception?) -> Unit) {
      reportStart(IllegalStateException("Another start replaced this one"))
      onStarted = onResult
      val intent = Intent(context, BackgroundService::class.java)
        .putExtra(EXTRA_TITLE, title)
        .putExtra(EXTRA_BODY, body)
      try {
        // Not startForegroundService: it crashes the app when the service cannot reach the
        // foreground. A plain start is allowed here because the app is visible.
        if (context.startService(intent) == null) {
          reportStart(IllegalStateException("The service was not found"))
        }
      } catch (error: Exception) {
        reportStart(error)
      }
    }

    fun stop(context: Context) {
      context.stopService(Intent(context, BackgroundService::class.java))
    }

    private fun reportStart(error: Exception?) {
      val callback = onStarted ?: return
      onStarted = null
      callback(error)
    }

    fun openAppIntent(context: Context): PendingIntent = PendingIntent.getActivity(
      context,
      0,
      Intent(context, MainActivity::class.java)
        .setAction(Intent.ACTION_MAIN)
        .addCategory(Intent.CATEGORY_LAUNCHER)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
  }
}
