package app.ksdev.vidaud

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import org.json.JSONArray
import org.json.JSONObject

/** A scheduled download that is waiting for its time. */
data class Due(val at: Long, val title: String)

/**
 * Scheduled downloads start from the page, so they cannot start while VidAud is closed. This asks the phone
 * to wake VidAud at the scheduled time and say "ready" (see [DueReceiver]), instead of the schedule being missed.
 */
object Alarms {
    private const val PREFS = "schedule"
    private const val KEY = "items"
    private const val REQUEST = 7001

    /** [json] is the page's list of waiting items: [{"at": milliseconds, "title": "..."}]. */
    @JvmStatic
    fun set(context: Context, json: String) {
        val list = parse(json)
        save(context, list)
        arm(context)
    }

    fun items(context: Context): List<Due> = parse(prefs(context).getString(KEY, "[]") ?: "[]")

    fun save(context: Context, list: List<Due>) {
        val array = JSONArray()
        list.forEach { array.put(JSONObject().put("at", it.at).put("title", it.title)) }
        prefs(context).edit().putString(KEY, array.toString()).apply()
    }

    /** One alarm, for the earliest waiting item. It is set again after each one is announced. */
    fun arm(context: Context) {
        val app = context.applicationContext
        val manager = app.getSystemService(AlarmManager::class.java)
        val pending = PendingIntent.getBroadcast(
            app, REQUEST, Intent(app, DueReceiver::class.java), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        manager.cancel(pending)
        val next = items(app).minOfOrNull { it.at } ?: return
        manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, pending)
    }

    private fun prefs(context: Context) = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private fun parse(json: String): List<Due> = try {
        val array = JSONArray(json)
        (0 until minOf(array.length(), 50)).mapNotNull { i ->
            val o = array.optJSONObject(i) ?: return@mapNotNull null
            if (!o.has("at")) null else Due(o.getLong("at"), o.optString("title", "").take(120))
        }
    } catch (_: Exception) { emptyList() }
}
