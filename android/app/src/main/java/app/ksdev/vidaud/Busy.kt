package app.ksdev.vidaud

import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat

/**
 * VidAud shows its notification only while a download is running. The downloader (Python) calls
 * [update] with how many are running; at zero the notification goes away and the service stops.
 */
object Busy {
    @JvmStatic
    fun update(context: Context, count: Int) {
        val app = context.applicationContext
        val intent = Intent(app, ServerService::class.java)
        if (count > 0) {
            try {
                ContextCompat.startForegroundService(app, intent.putExtra(ServerService.EXTRA_COUNT, count))
            } catch (_: Exception) {
                // Android refuses to start it while the app is hidden. The download carries on as long as the phone allows.
            }
        } else {
            app.stopService(intent)
        }
    }
}
