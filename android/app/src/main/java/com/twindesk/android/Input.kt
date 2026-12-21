// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The computer's mouse and keyboard on this phone without wireless debugging (the session through
// Bluetooth, or adb not set up): the computer sends phone.in (shared/phoneinput.js) and we apply it
// with an Accessibility service, which the person switches on once, when they first move the
// cursor over here that way (phone.input.ask: a notification to the settings).
//   Touch: a click is a tap, a long press a long press, a drag a swipe along its path (replayed
//   when the button comes up: Accessibility can't hold a touch open across messages).
//   Wheel: a short swipe. Keys: Back / Home / Recents / notifications as system actions; typing
//   goes into the focused text field (characters, Backspace, Delete, arrows, Enter, Ctrl+A/C/X/V).
package com.twindesk.android

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Path
import android.media.AudioManager
import android.os.Build
import android.os.Looper
import android.os.Handler
import android.os.Bundle
import android.util.Log
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.os.SystemClock
import android.view.KeyCharacterMap
import android.view.KeyEvent
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import org.json.JSONObject
import kotlin.math.abs
import kotlin.math.hypot

// Decides how KEYCODE_ALL_APPS should open the app drawer: Android 12+ has
// GLOBAL_ACTION_ACCESSIBILITY_ALL_APPS, but on a phone in an app that toggles the background
// launcher's drawer without bringing it forward, so return Home first before invoking it.
object AllAppsPolicy {
    enum class Step { GLOBAL_ALL_APPS, HOME_THEN_ALL_APPS, INTENT_ALL_APPS, HOME_FALLBACK }

    fun plan(
        sdkInt: Int,
        activePackage: String?,
        homePackage: String?,
        smallestScreenWidthDp: Int,
        hasAllAppsActivity: Boolean,
    ): Step {
        if (sdkInt >= Build.VERSION_CODES.S) {
            val inAppOnPhone = smallestScreenWidthDp < 600 &&
                !activePackage.isNullOrEmpty() &&
                !homePackage.isNullOrEmpty() &&
                activePackage != homePackage
            return if (inAppOnPhone) Step.HOME_THEN_ALL_APPS else Step.GLOBAL_ALL_APPS
        }
        return if (hasAllAppsActivity) Step.INTENT_ALL_APPS else Step.HOME_FALLBACK
    }
}

class InputService : AccessibilityService() {
    companion object {
        @Volatile var running: InputService? = null; private set
        // The chat apps whose Send the computer's Enter presses (shared/phonechat.js), and their buttons' ids.
        private val SEND_IDS = mapOf(
            "com.whatsapp" to listOf("send"), "com.whatsapp.w4b" to listOf("send"),
            "com.instagram.android" to listOf("row_thread_composer_button_send", "row_thread_composer_send_button_container", "button_send"),
        )
        private val CHATS = SEND_IDS.keys + setOf("com.instagram.lite", "org.telegram.messenger", "org.telegram.messenger.web", "org.telegram.plus", "com.facebook.orca", "com.facebook.mlite")
    }

    private val main = Handler(Looper.getMainLooper())
    private var pendingAllApps: Runnable? = null

    override fun onServiceConnected() {
        running = this
        Core.get(this).input.changed()
        Core.get(this).input.applySoftKeyboard()
    }

    // Keyboard › Hide the on-screen keyboard (#359): while a computer is connected, a tap in a text
    // field leaves Android's keyboard closed, as with a physical keyboard. Android puts it back by
    // itself when this service stops.
    fun softKeyboard(hide: Boolean) {
        runCatching { softKeyboardController.showMode = if (hide) SHOW_MODE_HIDDEN else SHOW_MODE_AUTO }
    }

    override fun onDestroy() {
        pendingAllApps?.let(main::removeCallbacks)
        pendingAllApps = null
        if (running === this) running = null
        Core.get(this).pointer.hide()
        Core.get(this).input.changed()
        super.onDestroy()
    }

    override fun onUnbind(intent: Intent?): Boolean {
        pendingAllApps?.let(main::removeCallbacks)
        pendingAllApps = null
        if (running === this) running = null
        Core.get(this).pointer.hide()
        Core.get(this).input.changed()
        return super.onUnbind(intent)
    }

    // The app in front, for the computer: Enter in a chat app there sends the message (phone.send,
    // shared/phonechat.js). Said again after each connect (resend).
    @Volatile var activePackage: String = ""; private set

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event?.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return
        val pkg = event.packageName?.toString() ?: ""
        if (pkg.isEmpty() || pkg == activePackage || pkg == "com.android.systemui") return
        runCatching { Core.get(this).bank.front(pkg) } // a banking app: debugging off, TwinDesk exits (BankGuard.kt)
        activePackage = pkg
        resend()
    }

    fun resend() {
        val core = Core.get(this)
        if (activePackage.isNotEmpty() && core.link.connected) core.send(msg(Proto.T.PHONE_ACTIVE_APP, "pkg" to activePackage))
    }
    override fun onInterrupt() {}

    // ---- touch ----

    private val path = ArrayList<FloatArray>() // x, y
    private var downAt = 0L

    // The Mac's trackpad gestures (phone.in {a: "g"}): what a swipe or pinch on it means here.
    fun system(name: String) {
        when (name) {
            "back" -> performGlobalAction(GLOBAL_ACTION_BACK)
            "home" -> performGlobalAction(GLOBAL_ACTION_HOME)
            "recents" -> performGlobalAction(GLOBAL_ACTION_RECENTS)
            "notifications" -> performGlobalAction(GLOBAL_ACTION_NOTIFICATIONS)
            "quickSettings" -> performGlobalAction(GLOBAL_ACTION_QUICK_SETTINGS)
            // Recents twice in a row goes back to the app before (Android's quick switch).
            "prevApp" -> { performGlobalAction(GLOBAL_ACTION_RECENTS); Handler(Looper.getMainLooper()).postDelayed({ performGlobalAction(GLOBAL_ACTION_RECENTS) }, 250) }
        }
    }

    fun touch(a: String, x: Float, y: Float) {
        when (a) {
            "d" -> { path.clear(); path.add(floatArrayOf(x, y)); downAt = System.currentTimeMillis() }
            "m" -> if (path.isNotEmpty()) path.add(floatArrayOf(x, y))
            "u" -> {
                if (path.isEmpty()) return
                path.add(floatArrayOf(x, y))
                val held = (System.currentTimeMillis() - downAt).coerceIn(1, 10000)
                val first = path.first()
                val far = path.any { hypot(it[0] - first[0], it[1] - first[1]) > 12 }
                val p = Path().apply { moveTo(first[0], first[1]) }
                if (far) {
                    // At most ~40 points along the way, at its pace (capped so a slow drag isn't endless).
                    val step = maxOf(1, path.size / 40)
                    for (i in step until path.size step step) p.lineTo(path[i][0], path[i][1])
                    p.lineTo(path.last()[0], path.last()[1])
                }
                val dur = if (far) held.coerceIn(80, 3000) else if (held > 450) held.coerceAtMost(3000) else 40L
                path.clear()
                gesture(p, dur)
            }
        }
    }

    // Wheel steps (+ = up / left, like the wheel): a swipe the other way, as a finger scrolls.
    fun scroll(x: Float, y: Float, h: Double, v: Double) {
        val px = resources.displayMetrics.density * 60
        val dm = resources.displayMetrics
        val toX = (x + h * px).toFloat().coerceIn(1f, dm.widthPixels - 1f)
        val toY = (y + v * px).toFloat().coerceIn(1f, dm.heightPixels - 1f)
        if (abs(toX - x) < 2 && abs(toY - y) < 2) return
        gesture(Path().apply { moveTo(x, y); lineTo(toX, toY) }, 120)
    }

    // A touchpad's pinch (shared/pinch.js): two fingers on each side of (x, y) along the long side
    // (vertical: up and down), from `from` px off the middle to `to`. One stroke each, as
    // Accessibility can't hold a touch open across messages; each batch is a pinch of its own.
    fun pinch(x: Float, y: Float, from: Float, to: Float, vertical: Boolean) {
        if (!x.isFinite() || !y.isFinite() || !from.isFinite() || !to.isFinite() || abs(to - from) < 2) return
        val dm = resources.displayMetrics
        val w = dm.widthPixels - 1f
        val h = dm.heightPixels - 1f
        val b = GestureDescription.Builder()
        for (sign in floatArrayOf(-1f, 1f)) {
            val p = Path()
            if (vertical) { p.moveTo(x.coerceIn(1f, w), (y + sign * from).coerceIn(1f, h)); p.lineTo(x.coerceIn(1f, w), (y + sign * to).coerceIn(1f, h)) }
            else { p.moveTo((x + sign * from).coerceIn(1f, w), y.coerceIn(1f, h)); p.lineTo((x + sign * to).coerceIn(1f, w), y.coerceIn(1f, h)) }
            b.addStroke(GestureDescription.StrokeDescription(p, 0, 150))
        }
        dispatchGesture(b.build(), null, null)
    }

    private fun gesture(p: Path, ms: Long) {
        val g = GestureDescription.Builder().addStroke(GestureDescription.StrokeDescription(p, 0, ms)).build()
        dispatchGesture(g, null, null)
    }

    fun quickSettings() {
        performGlobalAction(GLOBAL_ACTION_QUICK_SETTINGS)
    }

    private fun homePackage(): String? = runCatching {
        val home = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
        packageManager.resolveActivity(home, PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo?.packageName
    }.getOrNull()

    private fun launchAllAppsIntent(): Boolean {
        val i = Intent(Intent.ACTION_ALL_APPS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (packageManager.resolveActivity(i, 0) == null) return false
        return runCatching { startActivity(i); true }.getOrDefault(false)
    }

    private fun openAllApps() {
        pendingAllApps?.let(main::removeCallbacks)
        pendingAllApps = null
        val activePkg = runCatching { rootInActiveWindow?.packageName?.toString() }.getOrNull()
        val homePkg = homePackage()
        val swDp = resources.configuration.smallestScreenWidthDp
        val hasIntent = packageManager.resolveActivity(Intent(Intent.ACTION_ALL_APPS), 0) != null
        when (AllAppsPolicy.plan(Build.VERSION.SDK_INT, activePkg, homePkg, swDp, hasIntent)) {
            AllAppsPolicy.Step.HOME_THEN_ALL_APPS -> {
                performGlobalAction(GLOBAL_ACTION_HOME)
                val r = Runnable {
                    pendingAllApps = null
                    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || !performGlobalAction(GLOBAL_ACTION_ACCESSIBILITY_ALL_APPS)) {
                        if (!launchAllAppsIntent()) performGlobalAction(GLOBAL_ACTION_HOME)
                    }
                }
                pendingAllApps = r
                main.postDelayed(r, 220)
            }
            AllAppsPolicy.Step.GLOBAL_ALL_APPS -> {
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || !performGlobalAction(GLOBAL_ACTION_ACCESSIBILITY_ALL_APPS)) {
                    if (!launchAllAppsIntent()) performGlobalAction(GLOBAL_ACTION_HOME)
                }
            }
            AllAppsPolicy.Step.INTENT_ALL_APPS -> {
                if (!launchAllAppsIntent()) performGlobalAction(GLOBAL_ACTION_HOME)
            }
            AllAppsPolicy.Step.HOME_FALLBACK -> performGlobalAction(GLOBAL_ACTION_HOME)
        }
    }

    private fun adjustVolume(code: Int) {
        val am = getSystemService(AudioManager::class.java) ?: return
        val dir = when (code) {
            KeyEvent.KEYCODE_VOLUME_UP -> AudioManager.ADJUST_RAISE
            KeyEvent.KEYCODE_VOLUME_DOWN -> AudioManager.ADJUST_LOWER
            else -> AudioManager.ADJUST_TOGGLE_MUTE
        }
        runCatching { am.adjustSuggestedStreamVolume(dir, AudioManager.USE_DEFAULT_STREAM_TYPE, AudioManager.FLAG_SHOW_UI) }
    }

    // ---- keys ----

    // typed: the text the computer's layout makes of the key (its own letters, ç, @, shifted symbols), else the key's code decides.
    fun key(down: Boolean, code: Int, meta: Int, typed: String = "") {
        if (!down) return
        when (code) {
            KeyEvent.KEYCODE_BACK, KeyEvent.KEYCODE_ESCAPE -> { performGlobalAction(GLOBAL_ACTION_BACK); return }
            KeyEvent.KEYCODE_HOME -> { performGlobalAction(GLOBAL_ACTION_HOME); return }
            KeyEvent.KEYCODE_APP_SWITCH -> { performGlobalAction(GLOBAL_ACTION_RECENTS); return }
            KeyEvent.KEYCODE_NOTIFICATION -> { performGlobalAction(GLOBAL_ACTION_NOTIFICATIONS); return }
            KeyEvent.KEYCODE_ALL_APPS -> { openAllApps(); return }
            KeyEvent.KEYCODE_POWER -> { if (Build.VERSION.SDK_INT >= 28) performGlobalAction(GLOBAL_ACTION_LOCK_SCREEN); return }
            KeyEvent.KEYCODE_VOLUME_UP, KeyEvent.KEYCODE_VOLUME_DOWN, KeyEvent.KEYCODE_VOLUME_MUTE -> { adjustVolume(code); return }
        }
        val node = rootInActiveWindow?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: return
        if (!node.isEditable) return
        // Cmd on a Mac (or Ctrl: the computer may swap them) is the shortcut key; Option is Alt.
        val cmd = meta and (KeyEvent.META_CTRL_ON or KeyEvent.META_META_ON) != 0
        val alt = meta and KeyEvent.META_ALT_ON != 0
        val shift = meta and KeyEvent.META_SHIFT_ON != 0
        if (cmd && code == KeyEvent.KEYCODE_C) { node.performAction(AccessibilityNodeInfo.ACTION_COPY); return }
        if (cmd && code == KeyEvent.KEYCODE_X) { node.performAction(AccessibilityNodeInfo.ACTION_CUT); return }
        if (cmd && code == KeyEvent.KEYCODE_V) { node.performAction(AccessibilityNodeInfo.ACTION_PASTE); return }
        // The field reports its text and cursor late: for a moment after our own edit, the edit is the truth.
        val fresh = wrote != null && SystemClock.uptimeMillis() - wroteAt < 800 && wroteId == node.viewIdResourceName
        val t = if (fresh) wrote!! else text(node)
        var s = if (fresh) wroteS else node.textSelectionStart.takeIf { it >= 0 } ?: t.length
        var e = if (fresh) wroteE else node.textSelectionEnd.takeIf { it >= 0 } ?: t.length
        if (s > e) s = e.also { e = s }
        s = s.coerceIn(0, t.length)
        e = e.coerceIn(0, t.length)
        // The side the selection grows from (shift+arrows): ours when it still matches, else the start.
        val keep = fresh && anchor in s..e && focus in s..e && (anchor == s && focus == e || anchor == e && focus == s)
        val from = if (s == e) s else if (keep) anchor else s
        val at = if (s == e) s else if (keep) focus else e
        fun go(to: Int) {
            val p = to.coerceIn(0, t.length)
            if (shift) move(node, t, from, p) else move(node, t, p, p)
        }
        fun cut(a: Int, b: Int) = setText(node, t.removeRange(a, b), a)
        if (cmd && code == KeyEvent.KEYCODE_A) return move(node, t, 0, t.length)
        when (code) {
            KeyEvent.KEYCODE_DEL -> when {
                s != e -> cut(s, e)
                cmd -> cut(lineStart(t, s).let { if (it == s && s > 0) s - 1 else it }, s)
                alt -> cut(wordBack(t, s), s)
                s > 0 -> cut(s - 1, s)
            }
            KeyEvent.KEYCODE_FORWARD_DEL -> when {
                s != e -> cut(s, e)
                cmd -> cut(s, lineEnd(t, s).takeIf { it > s } ?: (s + 1).coerceAtMost(t.length))
                alt -> cut(s, wordForward(t, s))
                s < t.length -> cut(s, s + 1)
            }
            KeyEvent.KEYCODE_DPAD_LEFT -> when {
                cmd -> go(lineStart(t, at))
                alt -> go(wordBack(t, at))
                !shift && s != e -> go(s)
                else -> go(at - 1)
            }
            KeyEvent.KEYCODE_DPAD_RIGHT -> when {
                cmd -> go(lineEnd(t, at))
                alt -> go(wordForward(t, at))
                !shift && s != e -> go(e)
                else -> go(at + 1)
            }
            KeyEvent.KEYCODE_MOVE_HOME -> go(if (cmd) 0 else lineStart(t, at))
            KeyEvent.KEYCODE_MOVE_END -> go(if (cmd) t.length else lineEnd(t, at))
            KeyEvent.KEYCODE_DPAD_UP -> go(if (cmd || !node.isMultiLine) 0 else lineUp(t, at))
            KeyEvent.KEYCODE_DPAD_DOWN -> go(if (cmd || !node.isMultiLine) t.length else lineDown(t, at))
            KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER -> {
                val ime = Build.VERSION.SDK_INT >= 30 && node.actionList.any { it.id == android.R.id.accessibilityActionImeEnter }
                if (ime) node.performAction(android.R.id.accessibilityActionImeEnter)
                else if (node.isMultiLine) insert(node, t, s, e, "\n")
            }
            else -> {
                if (cmd) return // a shortcut this field has no action for
                if (typed.isNotEmpty()) return insert(node, t, s, e, typed)
                val ch = KeyCharacterMap.load(KeyCharacterMap.VIRTUAL_KEYBOARD).get(code, meta and (KeyEvent.META_SHIFT_MASK or KeyEvent.META_CAPS_LOCK_ON))
                if (ch > 0 && ch and KeyCharacterMap.COMBINING_ACCENT == 0) insert(node, t, s, e, ch.toChar().toString())
            }
        }
    }

    private fun lineStart(t: String, p: Int) = t.lastIndexOf('\n', p - 1) + 1
    private fun lineEnd(t: String, p: Int) = t.indexOf('\n', p).let { if (it < 0) t.length else it }
    private fun lineUp(t: String, p: Int): Int {
        val ls = lineStart(t, p)
        if (ls == 0) return 0
        val ps = lineStart(t, ls - 1)
        return minOf(ps + (p - ls), ls - 1)
    }
    private fun lineDown(t: String, p: Int): Int {
        val le = lineEnd(t, p)
        if (le >= t.length) return t.length
        val ls = lineStart(t, p)
        return minOf(le + 1 + (p - ls), lineEnd(t, le + 1))
    }
    private fun isWord(c: Char) = c.isLetterOrDigit() || c == '_'
    private fun wordBack(t: String, p: Int): Int {
        var i = p
        while (i > 0 && !isWord(t[i - 1])) i--
        while (i > 0 && isWord(t[i - 1])) i--
        return i
    }
    private fun wordForward(t: String, p: Int): Int {
        var i = p
        while (i < t.length && !isWord(t[i])) i++
        while (i < t.length && isWord(t[i])) i++
        return i
    }

    // The computer's Enter in a chat app (phone.send): the app's own Send button, found by its id
    // (WhatsApp, Instagram) or, in that app only, a button named Send (Telegram and Messenger have no ids); else
    // the keyboard's Enter action on the field (it sends where the app makes Enter send).
    // all: Enter sends in every app (the computer's Phone settings, #359): outside the chat apps a
    // multi-line field's Send, Post, Reply or Comment button, else the field's own Enter action
    // (search, go, next), else a new line in a multi-line field.
    fun sendMessage(all: Boolean = false) {
        val root = rootInActiveWindow ?: return
        val pkg = root.packageName?.toString() ?: ""
        if (all && pkg !in CHATS) return sendAnywhere(root)
        val ids = SEND_IDS[pkg]
        if (ids != null) {
            for (id in ids) {
                val btn = root.findAccessibilityNodeInfosByViewId("$pkg:id/$id").orEmpty().firstOrNull { it.isVisibleToUser && it.isEnabled }
                if (btn != null && clickable(btn)?.performAction(AccessibilityNodeInfo.ACTION_CLICK) == true) return
            }
        }
        if (pkg in CHATS) {
            val btn = root.findAccessibilityNodeInfosByText("Send").orEmpty().firstOrNull {
                it.isVisibleToUser && it.isEnabled && (it.contentDescription?.toString().equals("Send", true) || it.text?.toString().equals("Send", true))
            }
            if (btn != null && clickable(btn)?.performAction(AccessibilityNodeInfo.ACTION_CLICK) == true) return
        }
        val field = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: return
        if (Build.VERSION.SDK_INT >= 30 && field.actionList.any { it.id == android.R.id.accessibilityActionImeEnter }) {
            field.performAction(android.R.id.accessibilityActionImeEnter)
        }
    }

    private val SEND_WORDS = setOf("send", "post", "reply", "comment", "submit")

    private fun sendAnywhere(root: AccessibilityNodeInfo) {
        val field = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: return
        val ime = Build.VERSION.SDK_INT >= 30 && field.actionList.any { it.id == android.R.id.accessibilityActionImeEnter }
        if (field.isMultiLine) {
            val btn = findSend(root)
            if (btn != null && clickable(btn)?.performAction(AccessibilityNodeInfo.ACTION_CLICK) == true) return
        }
        if (ime && field.performAction(android.R.id.accessibilityActionImeEnter)) return
        if (field.isMultiLine) {
            val t = text(field)
            val s = field.textSelectionStart.takeIf { it >= 0 }?.coerceAtMost(t.length) ?: t.length
            val e = field.textSelectionEnd.takeIf { it >= 0 }?.coerceIn(s, t.length) ?: s
            insert(field, t, s, e, "\n")
        }
    }

    // A visible, enabled button named Send, Post, Reply, Comment or Submit (by its label or its
    // description, in English: most apps name their send icon so for TalkBack).
    private fun findSend(n: AccessibilityNodeInfo, depth: Int = 0): AccessibilityNodeInfo? {
        if (depth > 40) return null
        if (n.isVisibleToUser && n.isEnabled && n.className?.toString()?.contains("EditText") != true) {
            val label = (n.contentDescription ?: n.text)?.toString()?.trim()?.lowercase() ?: ""
            if (label in SEND_WORDS && (n.isClickable || n.parent?.isClickable == true)) return n
        }
        for (i in 0 until n.childCount) {
            val c = n.getChild(i) ?: continue
            findSend(c, depth + 1)?.let { return it }
        }
        return null
    }

    // The node itself, or the nearest one above it that takes a click (an icon inside a button).
    private fun clickable(n: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        var c: AccessibilityNodeInfo? = n
        for (i in 0 until 3) {
            if (c == null || c.isClickable) return c
            c = c.parent
        }
        return null
    }

    // The field's text (not its hint, which some fields report as their text while empty).
    // A placeholder isn't text: some fields report it as their text without the hint flag.
    private fun text(node: AccessibilityNodeInfo): String {
        val t = node.text?.toString() ?: ""
        if (Build.VERSION.SDK_INT >= 26 && node.isShowingHintText) return ""
        if (Build.VERSION.SDK_INT >= 26 && t.isNotEmpty() && t == node.hintText?.toString()) return ""
        // WhatsApp: an empty field reports its placeholder as the text, with no hint and no cursor.
        if (t.isNotEmpty() && node.textSelectionStart < 0 && node.textSelectionEnd < 0) return ""
        return t
    }

    private fun insert(node: AccessibilityNodeInfo, t: String, s: Int, e: Int, add: String) =
        setText(node, t.substring(0, s) + add + t.substring(e), s + add.length)

    private var wrote: String? = null
    private var wroteS = 0
    private var wroteE = 0
    private var anchor = 0
    private var focus = 0
    private var wroteAt = 0L
    private var wroteId: String? = null

    private fun setText(node: AccessibilityNodeInfo, t: String, cursor: Int) {
        wrote = t; wroteS = cursor; wroteE = cursor; anchor = cursor; focus = cursor; wroteAt = SystemClock.uptimeMillis(); wroteId = node.viewIdResourceName
        node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, Bundle().apply {
            putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, t)
        })
        select(node, cursor, cursor)
    }

    // The selection from `from` to `to` (the caret when equal), remembered for a moment: the field reports it late.
    private fun move(node: AccessibilityNodeInfo, t: String, from: Int, to: Int) {
        wrote = t; wroteS = minOf(from, to); wroteE = maxOf(from, to); anchor = from; focus = to
        wroteAt = SystemClock.uptimeMillis(); wroteId = node.viewIdResourceName
        select(node, wroteS, wroteE)
    }

    private fun select(node: AccessibilityNodeInfo, s: Int, e: Int) {
        node.performAction(AccessibilityNodeInfo.ACTION_SET_SELECTION, Bundle().apply {
            putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, s)
            putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, e)
        })
    }
}

// The session's side: phone.in to the service, phone.input {on, via} to the computer, the ask.
// via: how the computer's mouse and keyboard reach this phone, "adb" (wireless debugging, else this
// service) or "phone" (always this service: Wi-Fi, direct Wi-Fi or Bluetooth, no developer options).
// The same choice as on the computer: whichever side changes it last (phone.input.via from there).
// "auto" until one is picked: ADB once wireless debugging is there, else Accessibility, whose
// permission is asked for only then.
class Input(core: Core) : Feature(core) {
    // The service is only in the full build (src/full): Play Protect blocks downloaded apps with one.
    val supported get() = BuildConfig.ACCESSIBILITY
    val on get() = InputService.running != null
    val via get() = core.store.prefsString("inputVia", "auto")
    // What the computer's mouse and keyboard go through now.
    val effective get() = if (via == "auto") (if (core.adb.wifiDebugging || core.adb.paired) "adb" else "phone") else via
    private var told: String? = null
    private var loggedInput = false

    fun setVia(v: String) {
        if (v != "adb" && v != "phone" && v != "auto" || v == via) return
        core.store.setPrefsString("inputVia", v)
        applySoftKeyboard()
        changed()
    }

    fun changed() {
        if (core.link.connected && told != "$on/$via/$hideSoftKeyboard") {
            told = "$on/$via/$hideSoftKeyboard"
            // kbHide: the computer types through Accessibility (its keys would otherwise go to the hidden keyboard).
            core.send(msg(Proto.T.PHONE_INPUT, "on" to on, "via" to via, "kbHide" to hideSoftKeyboard))
        }
        if (on) Notify.cancelInput(core.ctx)
        core.changed()
    }

    // Keyboard › Hide the on-screen keyboard (off): while a computer is connected (#359).
    val hideSoftKeyboard get() = core.store.flag("hideSoftKb", false)
    fun setHideSoftKeyboard(on: Boolean) { core.store.setFlag("hideSoftKb", on); applySoftKeyboard(); changed() }
    // The computer types through Accessibility while it's hidden (kbHide in phone.input), as a hardware
    // keyboard's keys would go to the keyboard that is hidden.
    fun applySoftKeyboard() { InputService.running?.softKeyboard(hideSoftKeyboard && core.link.connected) }

    override fun onWelcome(host: Host) = sessionStarted()

    fun sessionStarted() {
        told = null
        loggedInput = false
        changed()
        applySoftKeyboard()
        InputService.running?.resend() // the app in front, for Enter in a chat app there
    }

    override fun onClosed() { told = null; loggedInput = false; InputService.running?.softKeyboard(false) }

    override fun onMessage(t: String, m: JSONObject): Boolean {
        when (t) {
            Proto.T.PHONE_IN -> {
                if (!loggedInput) {
                    Log.i("TwinDesk", "phone.in accessibility=$on")
                    loggedInput = true
                }
                val s = InputService.running ?: return true
                val x = m.optDouble("x", 0.0).toFloat()
                val y = m.optDouble("y", 0.0).toFloat()
                when (val a = m.optString("a")) {
                    "d", "m", "u" -> if (x.isFinite() && y.isFinite()) s.touch(a, x, y)
                    "s" -> {
                        val h = m.optDouble("h", 0.0)
                        val v = m.optDouble("v", 0.0)
                        if (x.isFinite() && y.isFinite() && h.isFinite() && v.isFinite()) s.scroll(x, y, h, v)
                    }
                    "z" -> {
                        val from = m.optDouble("from", 0.0).toFloat()
                        val to = m.optDouble("to", 0.0).toFloat()
                        if (x.isFinite() && y.isFinite() && from.isFinite() && to.isFinite()) s.pinch(x, y, from, to, m.optInt("vert") == 1)
                    }
                    "g" -> s.system(m.optString("n"))
                    "k" -> s.key(m.optInt("d") == 1, m.optInt("k"), m.optInt("m"), m.optString("c").take(8))
                    "qs" -> s.quickSettings()
                }
                if (!on) {
                    told = null
                    changed()
                }
            }
            Proto.T.PHONE_INPUT_ASK -> if (!on) Notify.input(core.ctx, (core.host?.name ?: tr("Your computer")), supported) else changed()
            Proto.T.PHONE_INPUT_VIA -> {
                val v = m.optString("via")
                if (v == "adb" || v == "phone" || v == "auto") { core.store.setPrefsString("inputVia", v); told = "$on/$v/$hideSoftKeyboard"; applySoftKeyboard(); core.changed() }
            }
            Proto.T.PHONE_SEND -> InputService.running?.sendMessage(m.optBoolean("all"))
            else -> return false
        }
        return true
    }

    // The Accessibility settings (the person finds TwinDesk there and switches it on).
    fun openSettings() {
        runCatching { core.ctx.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    }
}
