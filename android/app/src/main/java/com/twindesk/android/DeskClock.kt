// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Desk clock, a space of the full-screen Deck (Deck.kt; its switch is on the Deck page): the time, the date,
// the phone's battery and a list of tasks. Dim turns it down for the night. The clock moves with Android's
// own minute tick, a little to the side each time (OLED); nothing of it runs once another space shows.
// A task may have a time: a notification then, with Done and In 10 minutes. The tasks stay on this phone.
// Between reminders there is only the alarm Android keeps; without a reminder not even that.
package com.twindesk.android

import android.Manifest
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.TimePickerDialog
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.BatteryManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.text.format.DateFormat
import android.view.WindowManager
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar
import java.util.Date
import java.util.Locale

// at: when to remind (ms), 0: not.
data class DeskTask(val id: Int, val text: String, val done: Boolean = false, val at: Long = 0L)

object DeskTasks {
    private const val KEY = "desk.tasks"
    private const val CHANNEL = "desk"
    private const val MOST = 100
    const val DUE = "com.twindesk.android.DESK_DUE"
    const val DONE = "com.twindesk.android.DESK_DONE"
    const val SNOOZE = "com.twindesk.android.DESK_SNOOZE"
    const val TEN_MIN = 600_000L

    private val list = mutableStateOf<List<DeskTask>?>(null)
    private var running: AlarmManager.OnAlarmListener? = null

    fun all(ctx: Context): List<DeskTask> = list.value ?: read(ctx).also { list.value = it }

    private fun read(ctx: Context): List<DeskTask> = runCatching {
        val a = JSONArray(Core.get(ctx).store.prefsString(KEY, "[]"))
        (0 until a.length()).map { a.getJSONObject(it) }.map { DeskTask(it.getInt("id"), it.getString("text"), it.optBoolean("done"), it.optLong("at")) }
    }.getOrDefault(emptyList())

    private fun save(ctx: Context, next: List<DeskTask>) {
        list.value = next
        Core.get(ctx).store.setPrefsString(KEY, JSONArray(next.map { JSONObject().put("id", it.id).put("text", it.text).put("done", it.done).put("at", it.at) }).toString())
        schedule(ctx)
    }

    fun add(ctx: Context, text: String) {
        val t = text.trim().take(200)
        val now = all(ctx)
        if (t.isEmpty() || now.size >= MOST) return
        save(ctx, now + DeskTask((now.maxOfOrNull { it.id } ?: 0) + 1, t))
    }

    private fun change(ctx: Context, id: Int, f: (DeskTask) -> DeskTask?) {
        nm(ctx).cancel(CHANNEL, id) // answered here: its notification goes
        save(ctx, all(ctx).mapNotNull { if (it.id == id) f(it) else it })
    }
    fun done(ctx: Context, id: Int, on: Boolean) = change(ctx, id) { it.copy(done = on, at = if (on) 0L else it.at) }
    fun remind(ctx: Context, id: Int, at: Long) = change(ctx, id) { it.copy(at = at, done = false) }
    fun remove(ctx: Context, id: Int) = change(ctx, id) { null }

    private fun nm(ctx: Context) = ctx.getSystemService(NotificationManager::class.java)

    // The next reminder's alarm. Android may hold back one that wakes a sleeping phone by some minutes (to
    // the minute takes a permission of its own); while TwinDesk runs, one that needs none comes on time.
    fun schedule(ctx: Context) {
        val app = ctx.applicationContext
        val am = app.getSystemService(AlarmManager::class.java) ?: return
        val due = PendingIntent.getBroadcast(app, 0, Intent(app, DeskReceiver::class.java).setAction(DUE), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        running?.let { am.cancel(it) }
        running = null
        val at = all(app).filter { !it.done && it.at > 0 }.minOfOrNull { it.at }
        if (at == null) { am.cancel(due); return }
        runCatching { am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, due) }
        val l = AlarmManager.OnAlarmListener { due(app) }
        running = l
        runCatching { am.setExact(AlarmManager.RTC_WAKEUP, at, "desk", l, Handler(Looper.getMainLooper())) }
    }

    // The reminders that have come (also those that did while the phone was off).
    fun due(ctx: Context) {
        val now = System.currentTimeMillis()
        val come = all(ctx).filter { !it.done && it.at in 1..now }
        if (come.isEmpty()) return schedule(ctx)
        save(ctx, all(ctx).map { if (it in come) it.copy(at = 0L) else it })
        nm(ctx).createNotificationChannel(NotificationChannel(CHANNEL, tr("Desk clock tasks"), NotificationManager.IMPORTANCE_HIGH))
        for (t in come) runCatching {
            fun act(what: String) = PendingIntent.getBroadcast(ctx, t.id, Intent(ctx, DeskReceiver::class.java).setAction(what).putExtra("id", t.id), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            nm(ctx).notify(CHANNEL, t.id, Notification.Builder(ctx, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat)
                .setContentTitle(t.text)
                .setCategory(Notification.CATEGORY_REMINDER)
                .setContentIntent(Notify.openApp(ctx))
                .setAutoCancel(true)
                .addAction(Notification.Action.Builder(null, tr("Done"), act(DONE)).build())
                .addAction(Notification.Action.Builder(null, tr("In 10 minutes"), act(SNOOZE)).build())
                .build())
        }
    }
}

// The alarm, a reminder's buttons, and the phone started again or its clock set (alarms go with a restart).
class DeskReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        val id = intent.getIntExtra("id", -1)
        when (intent.action) {
            DeskTasks.DONE -> DeskTasks.done(ctx, id, true)
            DeskTasks.SNOOZE -> DeskTasks.remind(ctx, id, System.currentTimeMillis() + DeskTasks.TEN_MIN)
            else -> DeskTasks.due(ctx)
        }
    }
}

@Composable
fun DeskClock(modifier: Modifier) {
    val ctx = LocalContext.current
    var dim by rememberSaveable { mutableStateOf(false) }
    // This window's brightness only, and only while the clock shows: the phone's own is untouched.
    DisposableEffect(dim) {
        val w = (ctx as? android.app.Activity)?.window
        fun light(v: Float) { w?.let { it.attributes = it.attributes.apply { screenBrightness = v } } }
        if (dim) light(0.01f)
        onDispose { if (dim) light(WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE) }
    }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    var battery by remember { mutableStateOf("") }
    DisposableEffect(Unit) {
        val r = object : BroadcastReceiver() {
            override fun onReceive(c: Context, i: Intent) {
                now = System.currentTimeMillis()
                if (i.action != Intent.ACTION_BATTERY_CHANGED) return
                val of = i.getIntExtra(BatteryManager.EXTRA_SCALE, 100).coerceAtLeast(1)
                val n = i.getIntExtra(BatteryManager.EXTRA_LEVEL, 0) * 100 / of
                battery = if (i.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0) tr("{n}%, charging", "n" to n) else "$n%"
            }
        }
        val f = IntentFilter().apply { for (a in listOf(Intent.ACTION_TIME_TICK, Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED, Intent.ACTION_BATTERY_CHANGED)) addAction(a) }
        ContextCompat.registerReceiver(ctx, r, f, ContextCompat.RECEIVER_NOT_EXPORTED)
        onDispose { ctx.unregisterReceiver(r) }
    }
    val fg = if (dim) Color(0xFF8A5A3C) else Color.White
    val soft = fg.copy(alpha = 0.6f)
    val time = DateFormat.format(if (DateFormat.is24HourFormat(ctx)) "HH:mm" else "h:mm", now).toString()
    val date = DateFormat.format(DateFormat.getBestDateTimePattern(Locale.getDefault(), "EEEEdMMMM"), now).toString()
    val minute = (now / 60_000L).toInt()
    val dx = (minute % 5 - 2) * 4
    val dy = (minute / 5 % 5 - 2) * 4

    BoxWithConstraints(modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(Color.Black).padding(24.dp)) {
        val wide = maxWidth > maxHeight
        val clockWidth = if (wide) maxWidth * 0.55f else maxWidth
        val clock = @Composable {
            Column(Modifier.width(clockWidth).offset(dx.dp, dy.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Text(time, color = fg, fontSize = (clockWidth.value / 3.1f / androidx.compose.ui.platform.LocalDensity.current.fontScale).sp, fontWeight = FontWeight.Light, maxLines = 1, softWrap = false)
                Text(date, color = soft, fontSize = 20.sp)
                Text(battery, color = soft, fontSize = 15.sp, modifier = Modifier.padding(top = 4.dp))
                Tap(if (dim) tr("Bright") else tr("Dim"), soft) { dim = !dim }
            }
        }
        if (wide) Row(Modifier.fillMaxSize(), verticalAlignment = Alignment.CenterVertically) {
            clock()
            Tasks(fg, soft, Modifier.weight(1f).fillMaxHeight().padding(start = 24.dp, end = 20.dp)) // clear of the Deck’s ×
        } else Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally) {
            Spacer(Modifier.height(24.dp))
            clock()
            Tasks(fg, soft, Modifier.weight(1f).fillMaxWidth().padding(top = 24.dp))
        }
    }
}

@Composable
private fun Tap(text: String, color: Color, onClick: () -> Unit) =
    Text(text, color = color, fontSize = 15.sp, modifier = Modifier.clip(RoundedCornerShape(50)).clickable(onClick = onClick).padding(horizontal = 14.dp, vertical = 12.dp))

@Composable
private fun Tasks(fg: Color, soft: Color, modifier: Modifier) {
    val ctx = LocalContext.current
    val tasks = DeskTasks.all(ctx)
    var text by remember { mutableStateOf("") }
    var open by remember { mutableIntStateOf(-1) } // the task whose choices show
    val askNotify = androidx.activity.compose.rememberLauncherForActivityResult(androidx.activity.result.contract.ActivityResultContracts.RequestPermission()) { }
    fun remind(id: Int, at: Long) {
        DeskTasks.remind(ctx, id, at)
        open = -1
        if (Build.VERSION.SDK_INT >= 33 && ctx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) askNotify.launch(Manifest.permission.POST_NOTIFICATIONS)
    }
    Column(modifier) {
        val add = { DeskTasks.add(ctx, text); text = "" }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f).clip(RoundedCornerShape(12.dp)).background(fg.copy(alpha = 0.1f)).padding(horizontal = 14.dp, vertical = 12.dp)) {
                if (text.isEmpty()) Text(tr("Add a task"), color = soft, fontSize = 16.sp)
                BasicTextField(text, { text = it.take(200) }, singleLine = true, textStyle = TextStyle(color = fg, fontSize = 16.sp), cursorBrush = SolidColor(fg),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done), keyboardActions = KeyboardActions(onDone = { add() }), modifier = Modifier.fillMaxWidth())
            }
            if (text.isNotBlank()) Tap(tr("Add"), fg, add)
        }
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(top = 8.dp)) {
            for (t in tasks.sortedBy { it.done }) key(t.id) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    androidx.compose.material3.Checkbox(t.done, { DeskTasks.done(ctx, t.id, it) }, colors = androidx.compose.material3.CheckboxDefaults.colors(checkedColor = soft, uncheckedColor = soft, checkmarkColor = Color.Black))
                    Column(Modifier.weight(1f).clickable { open = if (open == t.id) -1 else t.id }.padding(vertical = 10.dp)) {
                        Text(t.text, color = if (t.done) soft else fg, fontSize = 17.sp, textDecoration = if (t.done) TextDecoration.LineThrough else null)
                        if (t.at > 0) Text(whenText(ctx, t.at), color = soft, fontSize = 13.sp)
                    }
                }
                if (open == t.id) Row(Modifier.horizontalScroll(rememberScrollState()).padding(start = 36.dp)) {
                    if (!t.done) {
                        Tap(tr("In 10 minutes"), fg) { remind(t.id, System.currentTimeMillis() + DeskTasks.TEN_MIN) }
                        Tap(tr("In 1 hour"), fg) { remind(t.id, System.currentTimeMillis() + 3_600_000L) }
                        Tap(tr("Pick a time…"), fg) {
                            val c = Calendar.getInstance()
                            TimePickerDialog(ctx, { _, h, m ->
                                val at = Calendar.getInstance().apply { set(Calendar.HOUR_OF_DAY, h); set(Calendar.MINUTE, m); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0) }
                                if (at.timeInMillis <= System.currentTimeMillis()) at.add(Calendar.DAY_OF_YEAR, 1) // that time tomorrow
                                remind(t.id, at.timeInMillis)
                            }, c.get(Calendar.HOUR_OF_DAY), c.get(Calendar.MINUTE), DateFormat.is24HourFormat(ctx)).show()
                        }
                        if (t.at > 0) Tap(tr("No reminder"), fg) { DeskTasks.remind(ctx, t.id, 0L); open = -1 }
                    }
                    Tap(tr("Delete"), fg) { DeskTasks.remove(ctx, t.id); open = -1 }
                }
            }
        }
    }
}

private fun whenText(ctx: Context, at: Long): String {
    val time = DateFormat.getTimeFormat(ctx).format(Date(at))
    return if (android.text.format.DateUtils.isToday(at)) time else DateFormat.format(DateFormat.getBestDateTimePattern(Locale.getDefault(), "EEEdMMM"), at).toString() + ", " + time
}
