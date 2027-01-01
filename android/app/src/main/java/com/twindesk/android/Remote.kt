// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This device as the computer's remote (the Remote page): a touchpad and keyboard, or a gamepad
// whose sticks and buttons press the computer's keys. RemoteActivity shows remote.html, which
// sends remote.* straight to the computer; the computer moves its pointer and types while it lets
// this device control it (remote.state says whether it does, and why not). Windows, Mac and Linux;
// an older TwinDesk on a Mac or Linux doesn't answer, and the page says so.
package com.twindesk.android

import android.content.pm.ActivityInfo
import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import org.json.JSONObject
import kotlinx.coroutines.launch
import java.util.Locale

class Remote(core: Core) : Feature(core) {
    @Volatile var allowed: Boolean? = null; private set // the computer's last answer; null: not asked yet (or no answer)
    @Volatile var why = ""; private set // why it doesn't take it now (the computer says), "" when it does
    @Volatile var active = false; private set // RemoteActivity is in front
    private var host: WebHost? = null
    private var mode = "pad"
    private var unlockJob: kotlinx.coroutines.Job? = null
    @Volatile private var ble: Boolean? = null // what the page was last told (through Bluetooth it sends moves less often)

    // The touchpad's pointer speed (also the gamepad's right stick and the screen viewer's touchpad).
    val speed: Float get() = core.store.prefsString("remote.speed", "1.0").toFloatOrNull()?.coerceIn(0.3f, 3f) ?: 1f
    fun setSpeed(v: Float) { core.store.setPrefsString("remote.speed", String.format(Locale.ROOT, "%.2f", v)); push() }

    // The computer eases each move out over about a frame (even motion, a frame later) instead of jumping.
    val smooth: Boolean get() = core.store.flag("remote.smooth", true)
    fun setSmooth(on: Boolean) { core.store.setFlag("remote.smooth", on); push() }

    // A quick tap left-clicks (a slide never does). Off: only the click buttons click.
    val tapClick: Boolean get() = core.store.flag("remote.tapClick", true)
    fun setTapClick(on: Boolean) { core.store.setFlag("remote.tapClick", on); push() }
    val flipScroll: Boolean get() = core.store.flag("remote.flipScroll", false) // the touchpad's and air mouse's scrolling the other way
    fun setFlipScroll(on: Boolean) { core.store.setFlag("remote.flipScroll", on); push() }

    // On-screen gamepad (the Screen page): this gamepad, its layout and keys, over the computer's screen
    // (ViewerActivity). Off until turned on; how solid it is there, in percent.
    val overScreen: Boolean get() = core.store.flag("screen.gamepad", false)
    fun setOverScreen(v: Boolean) { core.store.setFlag("screen.gamepad", v); core.changed() }
    val overOpacity: Int get() = core.store.prefsString("screen.gamepadOpacity", "50").toIntOrNull()?.coerceIn(10, 100) ?: 50
    fun setOverOpacity(v: Int) { core.store.setPrefsString("screen.gamepadOpacity", "${v.coerceIn(10, 100)}"); push() }

    // An older TwinDesk on a Mac or Linux doesn't take the remote (it never answers remote.hello).
    val unsupported: Boolean get() = allowed == null && active && core.host?.os.let { it == "mac" || it == "linux" }

    // What each gamepad control presses: a KeyboardEvent.code, "Mouse0/1/2" (left, right, middle), or "".
    fun padKey(id: String): String = overrides().optString(id, DEFAULTS[id] ?: "")
    fun setPad(id: String, code: String) {
        core.store.setPrefsString("remote.pad", overrides().put(id, code).toString())
        push()
    }
    fun resetPad() { core.store.setPrefsString("remote.pad", "{}"); push() }

    // The gamepad's layout (its Edit, remote.js): {items: {id: {x, y, s, hide, label}}, custom: [{id, label, key, x, y, s}]},
    // x and y the control's middle as a share of the screen. Kept as the page wrote it (checked to be JSON, 32 KB at most).
    fun layout(): JSONObject = runCatching { JSONObject(core.store.prefsString("remote.layout", "{}")) }.getOrDefault(JSONObject())
    fun setLayout(json: String) {
        if (json.length > 32_000) return
        val o = runCatching { JSONObject(json) }.getOrNull() ?: return
        core.store.setPrefsString("remote.layout", o.toString())
    }
    private fun overrides(): JSONObject = runCatching { JSONObject(core.store.prefsString("remote.pad", "{}")) }.getOrDefault(JSONObject())
    private fun padMap(): JSONObject = JSONObject().also { o -> for ((id, _) in CONTROLS) o.put(id, padKey(id)) }

    fun opts(): JSONObject {
        ble = core.link.ble
        return msg("opts", "mode" to mode, "name" to (core.host?.name ?: tr("the computer")), "me" to core.store.deviceName, "connected" to (core.host != null),
            "os" to (core.host?.os ?: ""), "ble" to core.link.ble, "speed" to speed.toDouble(), "tap" to tapClick, "flip" to flipScroll, "smooth" to smooth, "pad" to padMap(), "layout" to layout(), "opacity" to overOpacity / 100.0,
            "nativePad" to (direct && hand != null),
            "bt" to (core.btPadMade && core.btPad.connected), "btName" to (if (core.btPadMade) core.btPad.hostName else ""),
            "canUnlock" to core.unlock.canUnlockHost(),
            // The gamepad's Keys: its controls and what each can press.
            "controls" to org.json.JSONArray(CONTROLS.map { org.json.JSONArray(listOf(it.first, it.second)) }),
            "keys" to org.json.JSONArray(KEYS.map { org.json.JSONArray(listOf(it.first, it.second)) }))
    }

    // As a Bluetooth gamepad (BtPad) connected or not: an open page follows.
    fun btChanged() {
        host?.post(opts())
        core.changed()
    }

    fun pushUnlock() {
        host?.post(msg("unlock", "canUnlock" to core.unlock.canUnlockHost()))
    }

    private fun push() {
        host?.post(opts())
        core.screen.repost()
        core.changed()
    }

    // The session moved between Bluetooth and Wi-Fi (Core.onChange): an open page follows.
    fun linkChanged() {
        if (host != null && ble != core.link.ble) { host?.post(opts()); laneWanted() }
    }

    // ---- the gamepad as a real controller there ----
    // Its states: from the page (TD.padState) and from a controller here (PadInput), as one, numbered, on the gamepad's own
    // lane (PadLane) and on the session.
    private val padLock = Any()
    private var lane: PadLane? = null
    private var touch = PadState()
    private var hand: PadState? = null // null: none was used yet
    private var motion: PadMotion? = null
    private var sent = PadState()
    private var sure = 0L // when the session last had one
    private var sureDue = false
    private val sureTimer by lazy { java.util.concurrent.Executors.newSingleThreadScheduledExecutor { r -> Thread(r, "pad-sure").apply { isDaemon = true } } }
    private var padN = (System.currentTimeMillis() / 4).toInt() // goes on upwards after a restart too: never more than 250 a second
    @Volatile private var real = false // the computer's last answer: it takes them
    val input by lazy { PadInput(this, core.ctx.getSystemService(android.hardware.input.InputManager::class.java)) }
    val direct: Boolean get() = real && active && mode == "gamepad" && core.link.connected && !(core.btPadMade && core.btPad.connected)

    fun padState(s: PadState, m: PadMotion?) = synchronized(padLock) { touch = s; motion = m; padOut() }
    fun controller(s: PadState?) {
        val news = synchronized(padLock) { val was = hand; hand = s; padOut(); (was == null) != (s == null) }
        if (news) host?.post(opts()) // the page leaves it to us (nativePad)
    }

    private fun padRest() {
        input.rest()
        synchronized(padLock) { touch = PadState(); hand = null; motion = null; sent = PadState() }
    }

    private fun padOut() {
        if (!core.link.connected) return
        val s = hand?.let { touch.with(it) } ?: touch
        val now = s.pressed(sent)
        sent = s
        padN++
        val l = lane
        l?.put(padN, PadWire.state(s, motion))
        // The sure copy. With the lane up a stick's goes less often, the last one always.
        val pace = if (core.link.ble) 33L else if (l != null && l.up) 16L else 8L
        val wait = if (now && !core.link.ble) 0 else pace - (System.nanoTime() / 1_000_000 - sure)
        if (wait <= 0) padSure()
        else if (!sureDue) { sureDue = true; sureTimer.schedule({ runCatching { synchronized(padLock) { if (sureDue) padSure() } } }, wait, java.util.concurrent.TimeUnit.MILLISECONDS) }
    }
    private fun padSure() {
        sureDue = false
        sure = System.nanoTime() / 1_000_000
        core.link.sendPad(padN, sent, motion)
    }

    // Asked for while the page is open and the computer has the controller; an older computer doesn't answer.
    private fun laneWanted() {
        val want = real && active && mode == "gamepad" && core.link.connected && !core.link.ble && !core.link.wired
        if (!want) return laneDown()
        if (lane != null) return
        val l = runCatching { PadLane({ android.util.Log.i("TwinDesk", "gamepad lane $it") }, { android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_URGENT_DISPLAY) }) }.getOrNull() ?: return
        synchronized(padLock) { lane = l }
        core.send(msg(Proto.T.REMOTE_LANE, "v" to 1, "port" to l.port))
    }
    private fun laneDown() {
        val l = synchronized(padLock) { lane.also { lane = null; if (sureDue) padSure() } }
        l?.close()
    }
    private fun laneAnswer(m: JSONObject) {
        val l = lane ?: return
        val at = core.link.endpoint()?.first ?: return
        val a = runCatching { java.net.InetAddress.getByName(at) }.getOrNull() ?: return // an address: nothing is looked up
        if (a.isLoopbackAddress || !l.start(a, m.optInt("port", 0), m.optString("key"))) laneDown()
    }

    private fun hello() { if (core.link.connected) core.send(msg(Proto.T.REMOTE_HELLO)) }

    fun attach(h: WebHost, mode: String) {
        host = h
        this.mode = mode
        active = true
        h.post(opts())
        allowed?.let { h.post(msg(Proto.T.REMOTE_STATE, "allowed" to it)) }
        hello()
        core.changed()
    }

    fun detach(h: WebHost) {
        if (host !== h) return
        host = null
        active = false
        laneDown()
        padRest()
        if (core.link.connected) core.send(msg(Proto.T.REMOTE_RELEASE))
        core.changed()
    }

    override fun onWelcome(host: Host) {
        allowed = null
        real = false
        laneDown()
        padRest()
        this.host?.post(opts())
        if (active) hello()
    }

    override fun onClosed() {
        allowed = null
        real = false
        laneDown()
        padRest()
        host?.post(opts())
    }

    override fun onMessage(t: String, m: JSONObject): Boolean {
        if (t == Proto.T.REMOTE_LANE) { laneAnswer(m); return true }
        if (t != Proto.T.REMOTE_STATE) return false
        allowed = m.optBoolean("allowed", false)
        why = m.optString("why")
        val was = real
        real = m.optBoolean("pad", false)
        host?.post(m)
        if (was && !real) { padRest(); host?.post(opts()) } // a controller here presses keys again: the page's
        laneWanted()
        core.changed()
        return true
    }

    companion object {
        // The gamepad's controls, in the order the Remote page lists them.
        val CONTROLS get() = listOf(
            "lsUp" to tr("Left stick up"), "lsLeft" to tr("Left stick left"), "lsDown" to tr("Left stick down"), "lsRight" to tr("Left stick right"),
            "l3" to "L3", "r3" to "R3",
            "a" to "A", "b" to "B", "x" to "X", "y" to "Y",
            "lb" to "LB", "rb" to "RB", "lt" to "LT", "rt" to "RT",
            "up" to tr("D-pad up"), "down" to tr("D-pad down"), "left" to tr("D-pad left"), "right" to tr("D-pad right"),
            "back" to tr("gamepad|Back"), "start" to tr("gamepad|Start"),
        )

        // Common PC game keys: move on WASD, jump on A, aim and fire on the triggers.
        val DEFAULTS = mapOf(
            "lsUp" to "KeyW", "lsLeft" to "KeyA", "lsDown" to "KeyS", "lsRight" to "KeyD",
            "l3" to "ShiftLeft", "r3" to "KeyV",
            "a" to "Space", "b" to "ControlLeft", "x" to "KeyR", "y" to "KeyE",
            "lb" to "KeyQ", "rb" to "KeyF", "lt" to "Mouse1", "rt" to "Mouse0",
            "up" to "ArrowUp", "down" to "ArrowDown", "left" to "ArrowLeft", "right" to "ArrowRight",
            "back" to "Tab", "start" to "Escape",
        )

        // What a control can press (the picker's list).
        val KEYS: List<Pair<String, String>> get() = buildList {
            add("" to tr("Nothing"))
            add("Mouse0" to tr("Left click")); add("Mouse1" to tr("Right click")); add("Mouse2" to tr("Middle click"))
            for (c in 'A'..'Z') add("Key$c" to "$c")
            for (d in 0..9) add("Digit$d" to "$d")
            addAll(listOf(
                "Space" to tr("Space"), "Enter" to "Enter", "Escape" to "Esc", "Tab" to "Tab", "Backspace" to "Backspace",
                "ShiftLeft" to "Shift", "ControlLeft" to "Ctrl", "AltLeft" to "Alt",
                "ArrowUp" to tr("Up arrow"), "ArrowDown" to tr("Down arrow"), "ArrowLeft" to tr("Left arrow"), "ArrowRight" to tr("Right arrow"),
                "Minus" to "-", "Equal" to "=", "BracketLeft" to "[", "BracketRight" to "]", "Semicolon" to ";", "Quote" to "'",
                "Comma" to ",", "Period" to ".", "Slash" to "/", "Backquote" to "`",
            ))
            for (f in 1..12) add("F$f" to "F$f")
            addAll(listOf("Insert" to "Insert", "Delete" to "Delete", "Home" to "Home", "End" to "End", "PageUp" to "Page Up", "PageDown" to "Page Down"))
        }

        fun keyName(code: String): String = KEYS.firstOrNull { it.first == code }?.second ?: code
    }
}

// Full screen: the touchpad and keyboard (any way up), the gamepad (held sideways), or voice typing.
class RemoteActivity : ComponentActivity() {
    private var host: WebHost? = null
    private var mode = "pad"
    private var unlockJob: kotlinx.coroutines.Job? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        mode = when (val m = intent.getStringExtra("mode")) { "gamepad", "voice", "air", "present" -> m; else -> "pad" }
        if (mode == "gamepad") requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        // Voice typing keeps the system bars, and the page sits inside them and above the keyboard
        // (edge to edge is enforced, so by the insets: below), its box and keys in sight while
        // Gboard's microphone listens.
        if (mode != "voice") {
            WindowCompat.setDecorFitsSystemWindows(window, false)
            WindowInsetsControllerCompat(window, window.decorView).apply {
                hide(WindowInsetsCompat.Type.systemBars())
                systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            }
        }
        val h = WebHost(this, "remote.html", Core.get(this)) { ev, _ ->
            when (ev) {
                "close" -> finish()
                // The touchpad's Rotate: sideways and back (the gamepad is always sideways).
                "rotate" -> requestedOrientation =
                    if (resources.configuration.orientation == android.content.res.Configuration.ORIENTATION_LANDSCAPE) ActivityInfo.SCREEN_ORIENTATION_USER_PORTRAIT
                    else ActivityInfo.SCREEN_ORIENTATION_USER_LANDSCAPE
                "keyboard" -> host?.keyboard(true)
                "unlock" -> Core.get(this).unlock.want()
                "padReset" -> Core.get(this).remote.resetPad() // the gamepad's Keys › Reset
                "keyboardOff" -> host?.keyboard(false)
            }
        }
        host = h
        if (mode == "voice") {
            val frame = android.widget.FrameLayout(this).apply { setBackgroundColor(android.graphics.Color.rgb(11, 11, 13)) }
            frame.addView(h.view, android.widget.FrameLayout.LayoutParams(-1, -1))
            androidx.core.view.ViewCompat.setOnApplyWindowInsetsListener(frame) { v, ins ->
                val b = ins.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime() or WindowInsetsCompat.Type.displayCutout())
                v.setPadding(b.left, b.top, b.right, b.bottom)
                WindowInsetsCompat.CONSUMED
            }
            setContentView(frame)
        } else setContentView(h.view)
        if (mode != "voice") Fold.stand(this, lower = true)
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        if (mode == "gamepad") PadInput.prompt(this)
    }

    override fun dispatchGenericMotionEvent(e: android.view.MotionEvent): Boolean = Core.get(this).remote.input.move(e) || super.dispatchGenericMotionEvent(e)

    // The presentation remote: the volume keys go back (up) and forward (down) a slide, as on a clicker.
    override fun dispatchKeyEvent(e: android.view.KeyEvent): Boolean {
        if (mode == "gamepad" && Core.get(this).remote.input.key(e)) return true
        val dir = when (e.keyCode) { android.view.KeyEvent.KEYCODE_VOLUME_UP -> 1; android.view.KeyEvent.KEYCODE_VOLUME_DOWN -> -1; else -> 0 }
        if (mode != "present" || dir == 0) return super.dispatchKeyEvent(e)
        if (e.action == android.view.KeyEvent.ACTION_DOWN && e.repeatCount == 0) host?.post(JSONObject().put("t", "volkey").put("dir", dir))
        return true
    }

    override fun onStart() {
        super.onStart()
        val core = Core.get(this)
        host?.let { core.remote.attach(it, mode) }
        unlockJob?.cancel()
        unlockJob = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Main).launch {
            core.version.collect {
                core.remote.pushUnlock()
                if (core.unlock.pending != null) core.unlock.prompt(this@RemoteActivity)
            }
        }
    }

    override fun onStop() {
        super.onStop()
        unlockJob?.cancel()
        unlockJob = null
        host?.let { Core.get(this).remote.detach(it) }
    }

    override fun onDestroy() {
        host?.destroy()
        host = null
        super.onDestroy()
    }
}
