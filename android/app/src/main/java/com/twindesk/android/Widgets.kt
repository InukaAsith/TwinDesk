// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The home screen widgets (docs/widgets.md): PC performance, Now playing, Send a file, Quick actions and
// Unlock. This keeps the ones that are placed up to date; WidgetModel.kt decides what they say,
// WidgetDraw.kt draws them, WidgetConfig.kt is their settings screen.
//
// They are a nice extra, so they may cost next to nothing:
//   - none placed: nothing. One flag in memory is looked at when something in TwinDesk changes, no more;
//   - placed: drawn again only when TwinDesk had something to do anyway (Core.changed) and what the widget
//     shows is different. No timer, poll, alarm, receiver, service or updatePeriodMillis, no message, and
//     nothing that keeps a session, or its link, awake or brings one back by itself;
//   - the computer's numbers: one question (perf.ask) and one answer for one tap, shown with their time.
// Taps are explicit, immutable intents to TwinDesk's own parts that no other app can start
// (WidgetReceiver, WidgetActivity, WidgetUnlockActivity), and each names the computer it is for: with
// another one connected by then, nothing is done to that one.
package com.twindesk.android

import android.app.Activity
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress

abstract class TwinWidget(val kind: WidgetKind) : AppWidgetProvider() {
    // Placed, the phone restarted, TwinDesk updated.
    override fun onUpdate(ctx: Context, m: AppWidgetManager, ids: IntArray) = Core.get(ctx).widgets.placedChanged()
    override fun onAppWidgetOptionsChanged(ctx: Context, m: AppWidgetManager, id: Int, o: Bundle) = Core.get(ctx).widgets.redraw(id)
    override fun onDeleted(ctx: Context, ids: IntArray) {
        for (id in ids) WidgetStore.forget(ctx, id)
        Core.get(ctx).widgets.placedChanged()
    }
    override fun onRestored(ctx: Context, old: IntArray, new: IntArray) {
        WidgetStore.move(ctx, old, new)
        Core.get(ctx).widgets.placedChanged()
    }
}
class PerfWidget : TwinWidget(WidgetKind.PERF)
class MediaWidget : TwinWidget(WidgetKind.MEDIA)
class SendWidget : TwinWidget(WidgetKind.SEND)
class ActionsWidget : TwinWidget(WidgetKind.ACTIONS)
class UnlockWidget : TwinWidget(WidgetKind.UNLOCK)

// Each widget's settings, by its id.
object WidgetStore {
    private fun prefs(ctx: Context) = ctx.getSharedPreferences("widgets", Context.MODE_PRIVATE)
    fun has(ctx: Context, id: Int) = prefs(ctx).contains("$id.host")
    fun load(ctx: Context, id: Int, kind: WidgetKind): WidgetConf {
        val p = prefs(ctx)
        val items = p.getString("$id.items", null)
        return WidgetConf(p.getString("$id.host", "") ?: "", p.getBoolean("$id.glass", false),
            if (items != null) WidgetActs.parse(items) else default(kind))
    }
    fun default(kind: WidgetKind) = when (kind) { WidgetKind.ACTIONS -> WidgetActs.DEFAULT; WidgetKind.SEND -> listOf("files", "clip"); else -> emptyList() }
    fun save(ctx: Context, id: Int, c: WidgetConf) = prefs(ctx).edit()
        .putString("$id.host", c.host).putBoolean("$id.glass", c.glass).putString("$id.items", c.items.joinToString(",")).apply()
    private val KEYS = listOf("host", "glass", "items")
    fun forget(ctx: Context, id: Int) = prefs(ctx).edit().apply { for (k in KEYS) remove("$id.$k") }.apply()
    fun move(ctx: Context, old: IntArray, new: IntArray) {
        val all = old.map { id -> KEYS.map { prefs(ctx).all["$id.$it"] } }
        val e = prefs(ctx).edit()
        for (id in old) for (k in KEYS) e.remove("$id.$k")
        all.forEachIndexed { i, vs -> if (i < new.size) vs.forEachIndexed { j, v -> when (v) { is String -> e.putString("${new[i]}.${KEYS[j]}", v); is Boolean -> e.putBoolean("${new[i]}.${KEYS[j]}", v) } } }
        e.apply()
    }

    // A Deck tile's name and symbol, kept so the widget has them while the computer is away.
    fun tile(ctx: Context, id: String): Pair<String, String> = (prefs(ctx).getString("tile.$id", "") ?: "").let { it.substringBefore('\t') to it.substringAfter('\t', "") }
    fun setTile(ctx: Context, id: String, icon: String, label: String) {
        val v = icon.replace("\t", "") + "\t" + label
        if (prefs(ctx).getString("tile.$id", null) != v) prefs(ctx).edit().putString("tile.$id", v).apply()
    }
}

// ---- what is drawn: equal means the same picture ----

data class ActShown(val id: String, val label: String, val icon: String, val ready: Boolean)
data class Shown(
    val kind: WidgetKind, val conf: WidgetConf, val link: LinkView,
    val metrics: List<Metric> = emptyList(), val time: String = "",
    val title: String = "", val artist: String = "", val playing: Boolean = false, val why: String = "", val art: Bitmap? = null,
    val unlock: UnlockState? = null, val off: String = "",
    val acts: List<ActShown> = emptyList(), val wake: Boolean = false,
    val perf: Boolean = true, // the computer can say how busy it is
    val at: String = "", // when this was so: set as it's drawn, no reason to draw again
    val lang: String = "", val look: Int = 0, // the language and the colours it was drawn in
)

class Widgets(private val core: Core) {
    companion object {
        val CLASSES: Map<WidgetKind, Class<out TwinWidget>> = mapOf(
            WidgetKind.PERF to PerfWidget::class.java, WidgetKind.MEDIA to MediaWidget::class.java, WidgetKind.SEND to SendWidget::class.java,
            WidgetKind.ACTIONS to ActionsWidget::class.java, WidgetKind.UNLOCK to UnlockWidget::class.java,
        )
        private const val PLACED = "widgets.placed" // there is one: without it nothing is looked up, not even after a start

        // The PendingIntent of one tap. What opens a screen goes to an activity, the rest to the receiver.
        fun tap(ctx: Context, widget: Int, act: String, host: String): PendingIntent {
            val opens = act in WidgetActs.OPENS || act == "connect" || act == "setup"
            val i = Intent().setData(Uri.Builder().scheme("twindesk-widget").authority(widget.toString()).appendPath(act).appendPath(host).build())
                .putExtra("act", act).putExtra("host", host).putExtra("widget", widget)
            val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            if (act == "unlock") return PendingIntent.getActivity(ctx, 0, i.setClass(ctx, WidgetUnlockActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), flags)
            if (opens) return PendingIntent.getActivity(ctx, 0, i.setClass(ctx, WidgetActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), flags)
            return PendingIntent.getBroadcast(ctx, 0, i.setClass(ctx, WidgetReceiver::class.java), flags)
        }
        fun open(ctx: Context, widget: Int, tab: String): PendingIntent = PendingIntent.getActivity(ctx, 0,
            Intent(ctx, MainActivity::class.java).setData(Uri.parse("twindesk-widget://$widget/open/$tab")).putExtra("tab", tab)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    private val ctx get() = core.ctx
    private val main = Handler(Looper.getMainLooper())
    private val manager: AppWidgetManager? by lazy { AppWidgetManager.getInstance(ctx) }
    @Volatile private var placed: Map<Int, WidgetKind>? = null // null: not looked yet
    private val drawn = HashMap<Int, Shown>()
    private val confs = HashMap<Int, WidgetConf>()
    @Volatile private var any = core.store.flag(PLACED, false)
    val placedAny get() = any
    private var queued = false
    private var tileRun = "" // a Deck tile a widget ran: its answer, if it didn't work
    private var asked = 0L // perf.ask
    private var sample: PerfSample? = null
    private var sampleTime = ""

    // ---- which are placed (the providers say when that changes) ----

    fun placedChanged() { main.post { placed = null; look(); drawn.clear(); confs.clear(); drawAll() } }
    fun redraw(id: Int) { main.post { drawn.remove(id); confs.remove(id); look(); drawAll() } }

    private fun look(): Map<Int, WidgetKind> {
        placed?.let { return it }
        val m = manager
        val all = HashMap<Int, WidgetKind>()
        if (m != null) for ((k, c) in CLASSES) for (id in runCatching { m.getAppWidgetIds(ComponentName(ctx, c)) }.getOrNull() ?: IntArray(0)) all[id] = k
        placed = all
        if (any != all.isNotEmpty()) { any = all.isNotEmpty(); core.store.setFlag(PLACED, any) }
        if (!any) { WidgetDraw.forget(); sample = null; drawn.clear(); confs.clear() } else core.wakePc.keep()
        return all
    }
    private fun conf(id: Int, kind: WidgetKind) = confs.getOrPut(id) { WidgetStore.load(ctx, id, kind) }

    // ---- something in TwinDesk changed (on the main thread, from Core.changed) ----

    // Changes that come together are one look: the first queues it behind the others already waiting.
    fun changed() {
        if (!any || queued) return
        queued = true
        main.post { queued = false; drawAll() }
    }

    private val offered get() = core.dev.computer?.optInt("perf") == 1

    private fun drawAll() {
        val all = look()
        if (all.isEmpty()) return
        if (tileRun.isNotEmpty()) core.deck.done?.let { (id, why) ->
            if (id == tileRun) { tileRun = ""; if (why.isNotEmpty()) toast(tr(why)) }
        }
        val m = manager ?: return
        val look = WidgetDraw.look(ctx)
        for ((id, kind) in all) runCatching {
            val s = shown(kind, conf(id, kind)).copy(look = look)
            if (drawn[id] == s) return@runCatching
            m.updateAppWidget(id, WidgetDraw.widget(ctx, id, s.copy(at = WidgetDraw.stamp(ctx)), m.getAppWidgetOptions(id)))
            drawn[id] = s
        }.onFailure { Log.e("TwinDesk", "widget $id", it) }
    }

    // ---- the computer's numbers: a tap asks, once ----

    private fun read() {
        val now = SystemClock.elapsedRealtime()
        if (!mayAsk(core.link.connected, offered, now, asked)) return
        asked = now
        core.send(msg("perf.ask"))
    }

    fun onPerf(m: JSONObject) {
        if (!any) return
        main.post {
            sample = PerfSample.parse(SystemClock.elapsedRealtime(), { m.opt(it) }, { o, k -> m.optJSONObject(o)?.opt(k) })
            sampleTime = WidgetDraw.stamp(ctx)
            drawAll()
        }
    }
    fun closed() { if (any) main.post { sample = null; asked = 0 } }

    // ---- what each shows ----

    fun link(c: WidgetConf): LinkView = linkView(
        c.host, core.hosts().map { it.id to it.name }, core.host?.let { it.id to it.name },
        if (core.link.state == "connecting") core.link.host?.id ?: "" else "", core.store.flag("exited", false),
    )

    private fun shown(kind: WidgetKind, c: WidgetConf): Shown {
        val l = link(c)
        val base = Shown(kind, c, l, lang = I18n.lang)
        return when (kind) {
            WidgetKind.PERF -> if (!l.on) base else base.copy(metrics = metrics(sample), perf = offered || core.dev.computer == null, time = if (sample == null) "" else sampleTime)
            WidgetKind.MEDIA -> if (!l.on) base else {
                // What the notification shade's media player gets: nothing more is asked of the computer.
                val n = core.pcMedia.now
                val why = if (!core.moduleOn("media")) "module" else if (n == null && !core.pcMedia.notifOn) "notif" else ""
                if (n == null || why.isNotEmpty()) base.copy(why = why) else base.copy(title = n.title, artist = n.artist.ifEmpty { n.app }, playing = n.playing, art = core.pcMedia.art)
            }
            WidgetKind.SEND -> base.copy(acts = c.items.ifEmpty { listOf("files") }.map { act(it, l) })
            WidgetKind.ACTIONS -> base.copy(acts = c.items.map { act(it, l) }, wake = "wake" in c.items && WidgetActs.ready("wake", l, null, WakePc.knows(core, l.id), false, false))
            WidgetKind.UNLOCK -> if (!l.on) base else {
                val u = core.unlock
                val s = u.state
                base.copy(unlock = unlockState(u.supported(), u.on, s != null, s?.set == true, s?.on == true, s?.locked == true, u.keyHere()), off = s?.off ?: "")
            }
        }
    }
    private fun act(id: String, l: LinkView): ActShown {
        val c = if (l.on) core.dev.computer else null
        val can = c?.optJSONObject("can")?.let { o -> o.keys().asSequence().filter { o.optBoolean(it) }.toSet() }
        val vol = c?.optDouble("volume", Double.NaN)?.takeIf { !it.isNaN() }
        var tile = false
        if (id.startsWith(WidgetActs.TILE) && l.on) core.deck.find(id.removePrefix(WidgetActs.TILE))?.first?.let { t ->
            WidgetStore.setTile(ctx, id, deckIcon(t), deckLabel(t, core.deck.platform))
            tile = core.moduleOn("deck") && core.deck.offered && t.optJSONObject("action")?.let { core.deck.runs(it) } == true
        }
        val ready = WidgetActs.ready(id, l, can, WakePc.knows(core, l.id), core.deck.offered && core.moduleOn("deck"), tile)
        // No "on" for ringing, muted or Do not disturb: it could be over by now. A tap looks first (below).
        val (icon, label) = names(ctx, id)
        return ActShown(id, label, icon, ready && !((id == "volup" || id == "voldown" || id == "mute") && vol == null))
    }

    // ---- a tap on something the computer does (WidgetReceiver) ----

    fun act(id: String, host: String, widget: Int) {
        if (id == "wake") { WakePc.wake(core, host); return }
        if (core.host?.id != host) { connect(ctx, host); return } // the widget was drawn before the session went
        val c = core.dev.computer
        when (id) {
            "read" -> return read()
            "lock", "sleep" -> core.dev.ask(id)
            // Its real state first: none known yet, nothing is switched.
            "ring" -> core.dev.ask(if ((c ?: return).optBoolean("ringing")) "ringStop" else "ring")
            "dnd" -> core.dev.ask("dnd", "on" to !(c ?: return).optBoolean("dnd"))
            "mute", "volup", "voldown" -> {
                val now = c?.optDouble("volume", Double.NaN)?.takeIf { !it.isNaN() }?.toFloat() ?: return
                val key = "widget.volume.$host"
                if (id == "mute" && now > 0.001f) core.store.setPrefsString(key, now.toString())
                core.dev.ask("volume", "level" to WidgetActs.volume(id, now, core.store.prefsString(key, "").toFloatOrNull() ?: 0f).toDouble())
            }
            "media", "toggle" -> core.pcMedia.control("toggle")
            "next", "previous" -> core.pcMedia.control(id)
            else -> if (id.startsWith(WidgetActs.TILE)) {
                val t = id.removePrefix(WidgetActs.TILE)
                tileRun = t
                core.deck.run(t)
                toast(WidgetStore.tile(ctx, id).second.ifEmpty { tr("Deck") })
            }
        }
        drawn.remove(widget)
        changed()
    }

    // A tap on a widget without its session.
    fun connect(c: Context, host: String) {
        val h = core.hosts().let { all -> if (host.isEmpty()) all.firstOrNull() else all.find { it.id == host } } ?: return
        TwinService.start(c) // opens TwinDesk's service again after Exit, as opening the app does
        if (core.host?.id == h.id) return
        if (core.link.connected) core.switchTo(h) else core.connect(h)
        toast(tr("Connecting to {name}…", "name" to h.name))
    }

    private fun toast(t: String) = Toast.makeText(ctx, t, Toast.LENGTH_SHORT).show()
}

// An action's symbol (Ico's, or the Deck's as "deck/<name>") and its words.
fun names(ctx: Context, id: String): Pair<String, String> = when (id) {
    "lock" -> "lock" to tr("Lock")
    "sleep" -> "sleep" to tr("Sleep")
    "wake" -> "deck/sun" to tr("Wake")
    "ring" -> "bell" to tr("Ring")
    "mute" -> "deck/mute" to tr("Mute")
    "voldown" -> "deck/volumeDown" to tr("Volume down")
    "volup" -> "deck/volume" to tr("Volume up")
    "media" -> "playpause" to tr("Play or pause")
    "touchpad" -> "touchpad" to tr("Touchpad")
    "screen" -> "display" to tr("Its screen")
    "deck" -> "deck" to tr("Deck")
    "clip" -> "clipboard" to tr("Send clipboard")
    "files" -> "send" to tr("Send files")
    "photo" -> "camera" to tr("Take photo")
    "dnd" -> "dnd" to tr("Do not disturb")
    else -> WidgetStore.tile(ctx, id).let { (icon, label) -> (if (icon.isEmpty()) "deck" else "deck/$icon") to label.ifEmpty { tr("Deck") } }
}

// The computer's answers to perf.ask.
class PcPerf(core: Core) : Feature(core) {
    override fun onClosed() = core.widgets.closed()
    override fun onMessage(t: String, m: JSONObject): Boolean {
        if (t != "perf") return false
        core.widgets.onPerf(m)
        return true
    }
}

// Wake over the network, as the computers wake each other: each tells its network adapters' addresses as
// the session starts (wol.info), kept with its pairing; Wake sends the magic packet to this network.
class WakePc(core: Core) : Feature(core) {
    override fun onMessage(t: String, m: JSONObject): Boolean {
        if (t != Proto.T.WOL_INFO) return false
        val id = core.host?.id ?: return true
        said = id to m
        if (core.widgets.placedAny) keep()
        return true
    }
    override fun onClosed() { said = null }

    // Kept only once there is a widget.
    private var said: Pair<String, JSONObject>? = null
    fun keep() {
        val (id, m) = said ?: return
        val a = m.optJSONArray("macs") ?: JSONArray()
        val macs = MagicPacket.macs((0 until minOf(a.length(), 16)).map { a.optString(it) }).joinToString(",")
        val address = m.str("address", 40).takeIf { it.matches(Regex("^\\d{1,3}(\\.\\d{1,3}){3}$")) } ?: ""
        if (macs.isNotEmpty() && core.store.prefsString(key(id), "") != "$macs|$address") core.store.setPrefsString(key(id), "$macs|$address")
    }

    companion object {
        private fun key(id: String) = "wol.$id"
        fun knows(core: Core, id: String) = id.isNotEmpty() && core.store.prefsString(key(id), "").isNotEmpty()

        fun wake(core: Core, id: String) {
            val h = core.hosts().find { it.id == id } ?: return
            val v = core.store.prefsString(key(id), "")
            if (v.isEmpty()) return
            Toast.makeText(core.ctx, tr("Waking {name}…", "name" to h.name), Toast.LENGTH_SHORT).show()
            core.bg.execute {
                runCatching {
                    val to = buildSet {
                        add("255.255.255.255")
                        for (n in java.net.NetworkInterface.getNetworkInterfaces()) if (n.isUp && !n.isLoopback) for (a in n.interfaceAddresses) a.broadcast?.hostAddress?.let { add(it) }
                        v.substringAfter('|').takeIf { it.isNotEmpty() }?.let { add(it) }
                    }
                    DatagramSocket().use { s ->
                        s.broadcast = true
                        for (mac in v.substringBefore('|').split(',')) for (a in to) for (port in listOf(9, 7)) {
                            val b = MagicPacket.of(mac)
                            runCatching { s.send(DatagramPacket(b, b.size, InetAddress.getByName(a), port)) }
                        }
                    }
                    Log.i("TwinDesk", "wake: magic packet for ${h.name}")
                }.onFailure { Log.w("TwinDesk", "wake: ${it.message}") }
            }
        }
    }
}

// The widgets' taps that the computer does. Not exported: only TwinDesk's own PendingIntents reach it.
class WidgetReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, i: Intent) {
        Core.get(ctx).widgets.act(i.getStringExtra("act") ?: return, i.getStringExtra("host") ?: "", i.getIntExtra("widget", 0))
    }
}

// The widgets' taps that open something here, seen through and gone at once. Not exported.
class WidgetActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val core = Core.get(this)
        val host = intent.getStringExtra("host") ?: ""
        val go = { i: Intent -> startActivity(i.putExtra("host", host).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
        when (val act = intent.getStringExtra("act")) {
            "connect" -> core.widgets.connect(this, host)
            "setup" -> runCatching { startActivity(Intent(this, WidgetConfigActivity::class.java).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, intent.getIntExtra("widget", 0)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
            else -> if (core.host?.id != host) core.widgets.connect(this, host) else when (act) {
                "files" -> go(Intent(this, PickActivity::class.java))
                "clip" -> go(Intent(this, ClipActivity::class.java))
                "photo" -> go(Intent(this, CaptureActivity::class.java).putExtra("once", true))
                "touchpad" -> go(Intent(this, RemoteActivity::class.java).putExtra("mode", "pad"))
                "screen" -> go(Intent(this, ViewerActivity::class.java))
                "deck" -> DeckActivity.open(this)
            }
        }
        finish()
    }
}

// The Unlock widget's tap. What the widget says may be old, so the computer is asked first: connected to if
// TwinDesk wasn't running, its state (unlock.state), and only if it is locked its request (unlock.want) with
// the fingerprint prompt for it (Unlock.prompt). The answer is signed by a key that Android only lets this
// phone use right after a fingerprint, so nothing here, or anywhere else, can unlock without it.
// Left, or the screen touched meanwhile: given up. Not exported.
class WidgetUnlockActivity : ComponentActivity() {
    private var prompted: Unlock.Pending? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val core = Core.get(this)
        val u = core.unlock
        val host = intent.getStringExtra("host") ?: ""
        if (savedInstanceState != null) return finish()
        val name = core.hosts().find { it.id == host }?.name ?: return finish()
        lifecycleScope.launch {
            // Each step comes with a change in TwinDesk (core.version): nothing looks in between.
            if (core.host?.id != host) {
                core.widgets.connect(this@WidgetUnlockActivity, host)
                withTimeoutOrNull(20_000) { core.version.first { core.host?.id == host } } ?: return@launch say(tr("{name} not connected", "name" to name))
            }
            if (u.state == null) withTimeoutOrNull(5000) { core.version.first { u.state != null } }
            if (core.host?.id != host) return@launch say(tr("{name} not connected", "name" to name))
            val s = u.state
            val now = unlockState(u.supported(), u.on, s != null, s?.set == true, s?.on == true, s?.locked == true, u.keyHere())
            if (now == UnlockState.UNLOCKED) return@launch say(tr("{name} is unlocked", "name" to name))
            if (now != UnlockState.LOCKED) return@launch say(unlockReason(now, name, s?.off ?: ""))
            if (u.pending == null) u.want()
            val asked = withTimeoutOrNull(8000) { core.version.first { u.pending.let { p -> p != null && !p.enroll && p.host == host } }; u.pending }
                ?: return@launch say(tr("{name} didn’t answer", "name" to name))
            prompted = asked
            u.prompt(this@WidgetUnlockActivity)
            core.version.first { u.pending !== asked } // answered, declined or taken back
            finish()
        }
    }

    // Nothing is seen of this one: it mustn't hold the home screen while it waits.
    override fun onTouchEvent(e: android.view.MotionEvent): Boolean { if (prompted == null) finish(); return true }

    private fun say(t: String) { Toast.makeText(applicationContext, t, Toast.LENGTH_SHORT).show(); finish() }

    override fun onStop() {
        super.onStop()
        val p = prompted
        if (p != null && Core.get(this).unlock.pending === p) Core.get(this).unlock.decline()
        if (!isFinishing) finish()
    }
}
