package app.ksdev.vidaud

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.BitmapFactory
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat

/**
 * Keeps downloads alive while VidAud is in the background. It only exists while something is downloading
 * (see [Busy]), so there is no notification when nothing is going on.
 */
class ServerService : Service() {

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        val channel = NotificationChannel(CHANNEL, getString(R.string.channel_name), NotificationManager.IMPORTANCE_LOW)
        getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            // Ends the downloader and anything it is still downloading.
            android.os.Process.killProcess(android.os.Process.myPid())
            return START_NOT_STICKY
        }
        val count = intent?.getIntExtra(EXTRA_COUNT, 1) ?: 1
        val shown = count.coerceAtLeast(1)
        val open = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE,
        )
        val stop = PendingIntent.getService(
            this, 1, Intent(this, ServerService::class.java).setAction(ACTION_STOP), PendingIntent.FLAG_IMMUTABLE,
        )
        val notification: Notification = NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat)                       // Android draws this one in one colour, always
            .setColor(getColor(R.color.vidaud_accent))              // ...the accent colour tints it in the notification shade
            .setLargeIcon(BitmapFactory.decodeResource(resources, R.drawable.notif_large)) // the full-colour app icon
            .setContentTitle(resources.getQuantityString(R.plurals.notif_downloading, shown, shown))
            .setContentText(getString(R.string.notif_text))
            .setProgress(0, 0, true)
            .setContentIntent(open)
            .addAction(0, getString(R.string.notif_stop), stop)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .build()
        ServiceCompat.startForeground(
            this, NOTIF_ID, notification,
            if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC else 0,
        )
        if (count <= 0) {
            // Nothing is downloading any more. (Android wants startForeground() answered first, then this.)
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }
        Server.ensureStarted(this)
        return START_NOT_STICKY
    }

    companion object {
        const val CHANNEL = "downloader"
        const val NOTIF_ID = 1
        const val EXTRA_COUNT = "count"
        const val ACTION_STOP = "app.ksdev.vidaud.STOP"
    }
}
