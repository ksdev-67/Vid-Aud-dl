package app.ksdev.vidaud

import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import androidx.core.content.ContextCompat

/**
 * VidAud shows its notification only while a download is running. The downloader (Python) calls
 * [update] with how many downloads are running.
 *
 * Everything here runs on the main thread, so the service always sees "start" and "stop" in the order
 * they happened (Android crashes an app that is told to start a service and then stopped before it can
 * answer). A download shorter than [DELAY_MS] never shows a notification at all.
 */
object Busy {
    private const val DELAY_MS = 1500L
    private val main = Handler(Looper.getMainLooper())
    private var running = false   // main thread only
    private var latest = 0        // main thread only
    private var waiting: Runnable? = null

    @JvmStatic
    fun update(context: Context, count: Int) {
        val app = context.applicationContext
        main.post {
            latest = count
            if (count > 0) {
                if (running) {
                    send(app, count)                       // only the number changes
                } else if (waiting == null) {
                    val start = Runnable { waiting = null; if (latest > 0) send(app, latest) }
                    waiting = start
                    main.postDelayed(start, DELAY_MS)
                }
            } else {
                waiting?.let { main.removeCallbacks(it) }
                waiting = null
                if (running) send(app, 0)                  // the service takes itself down
            }
        }
    }

    private fun send(app: Context, count: Int) {
        try {
            ContextCompat.startForegroundService(
                app, Intent(app, ServerService::class.java).putExtra(ServerService.EXTRA_COUNT, count),
            )
            running = count > 0
        } catch (_: Exception) {
            // Android refuses to start it while the app is hidden. The download carries on as long as the phone allows.
            running = false
        }
    }
}
