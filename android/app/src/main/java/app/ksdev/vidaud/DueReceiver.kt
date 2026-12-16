package app.ksdev.vidaud

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.graphics.BitmapFactory
import androidx.core.app.NotificationCompat

/** Runs when a scheduled download comes due. Shows "ready" only if VidAud is not already on screen. */
class DueReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val now = System.currentTimeMillis()
        val all = Alarms.items(context)
        val due = all.filter { it.at <= now }
        Alarms.save(context, all - due.toSet())
        if (due.isNotEmpty() && !MainActivity.visible) announce(context, due)
        Alarms.arm(context)
    }

    private fun announce(context: Context, due: List<Due>) {
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL, context.getString(R.string.channel_scheduled), NotificationManager.IMPORTANCE_DEFAULT),
        )
        val open = PendingIntent.getActivity(
            context, 2,
            Intent(context, MainActivity::class.java).putExtra(MainActivity.EXTRA_DUE, true)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val one = due.size == 1
        val notification = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat)
            .setColor(context.getColor(R.color.vidaud_accent))
            .setLargeIcon(BitmapFactory.decodeResource(context.resources, R.drawable.notif_large))
            .setContentTitle(
                if (one) context.getString(R.string.due_one) else context.getString(R.string.due_many, due.size),
            )
            .setContentText(
                if (one && due[0].title.isNotBlank()) due[0].title else context.getString(R.string.due_text),
            )
            .setSubText(if (one && due[0].title.isNotBlank()) context.getString(R.string.due_text) else null)
            .setContentIntent(open)
            .setAutoCancel(true)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .build()
        manager.notify(NOTIF_ID, notification)
    }

    companion object {
        const val CHANNEL = "scheduled"
        const val NOTIF_ID = 2
    }
}
