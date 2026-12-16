package app.ksdev.vidaud

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Test build only (this file is not part of the release app). */
class DebugReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.getStringExtra("do")) {
            "busy" -> Busy.update(context, intent.getIntExtra("n", 0))
            "schedule" -> Alarms.set(context, intent.getStringExtra("json") ?: "[]")
        }
    }
}
