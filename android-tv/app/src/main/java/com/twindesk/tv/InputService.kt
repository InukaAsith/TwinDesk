// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The computer's cursor and keyboard on the TV, as on phones without wireless debugging (the phone app's
// Input.kt, shared/phoneinput.js): the computer sends phone.in and phone.pointer, and this Accessibility
// service, switched on once in the TV's settings, applies them.
//   Pointer: the arrow drawn where the computer says (phone.pointer {on, x, y}), in the service's overlay.
//   Clicks and drags: taps and swipes (a drag replayed when the button comes up). Wheel: a short swipe.
//   Keys: Escape is Back, Home is Home; in a text field typing goes in; elsewhere the arrows and Enter
//   move the TV's focus as its remote's D-pad does (Android 13 and later).
package com.twindesk.tv

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.Intent
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.KeyCharacterMap
import android.view.KeyEvent
import android.view.View
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import kotlin.math.abs
import kotlin.math.hypot

class InputService : AccessibilityService() {
    companion object {
        @Volatile var running: InputService? = null; private set
    }

    override fun onServiceConnected() { running = this; Tv.get(this).inputChanged() }
    override fun onDestroy() { hidePointer(); if (running === this) running = null; Tv.get(this).inputChanged(); super.onDestroy() }
    override fun onUnbind(intent: Intent?): Boolean { hidePointer(); if (running === this) running = null; Tv.get(this).inputChanged(); return super.onUnbind(intent) }
    override fun onAccessibilityEvent(event: AccessibilityEvent?) {}
    override fun onInterrupt() {}

    // ---- the arrow ----

    private var arrow: View? = null
    private var arrowLp: WindowManager.LayoutParams? = null

    fun pointer(on: Boolean, x: Int, y: Int) {
        if (!on) return hidePointer()
        val wm = getSystemService(WINDOW_SERVICE) as WindowManager
        val density = resources.displayMetrics.density
        val v = arrow ?: object : View(this) {
            val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.BLACK; style = Paint.Style.FILL }
            val edge = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE; style = Paint.Style.STROKE; strokeWidth = 1.6f * density; strokeJoin = Paint.Join.ROUND }
            val path = Path().apply {
                val s = density
                moveTo(1.5f * s, 1.5f * s); lineTo(1.5f * s, 17f * s); lineTo(5.5f * s, 13.2f * s); lineTo(8.4f * s, 19.6f * s)
                lineTo(11f * s, 18.4f * s); lineTo(8.2f * s, 12.2f * s); lineTo(13.6f * s, 12.2f * s); close()
            }
            override fun onDraw(c: Canvas) { c.drawPath(path, fill); c.drawPath(path, edge) }
        }.also { nv ->
            val size = (22 * density).toInt()
            val p = WindowManager.LayoutParams(size, size, WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                    WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
                PixelFormat.TRANSLUCENT).apply { gravity = Gravity.TOP or Gravity.START; title = "TwinDesk pointer" }
            runCatching { wm.addView(nv, p) }.onFailure { return }
            arrow = nv
            arrowLp = p
        }
        val p = arrowLp ?: return
        p.x = x + 1
        p.y = y + 1
        runCatching { wm.updateViewLayout(v, p) }
    }

    fun hidePointer() {
        arrow?.let { v -> runCatching { (getSystemService(WINDOW_SERVICE) as WindowManager).removeView(v) } }
        arrow = null
        arrowLp = null
    }

    // ---- touch ----

    private val path = ArrayList<FloatArray>()
    private var downAt = 0L
    private var gestureSequence = 0L

    fun touch(a: String, x: Float, y: Float) {
        when (a) {
            "d" -> { gestureSequence++; path.clear(); path.add(floatArrayOf(x, y)); downAt = System.currentTimeMillis() }
            "m" -> if (path.isNotEmpty()) path.add(floatArrayOf(x, y))
            "u" -> {
                if (path.isEmpty()) return
                path.add(floatArrayOf(x, y))
                val held = (System.currentTimeMillis() - downAt).coerceIn(1, 10000)
                val first = path.first()
                val far = path.any { hypot(it[0] - first[0], it[1] - first[1]) > 12 }
                val p = Path().apply { moveTo(first[0], first[1]) }
                if (far) {
                    val step = maxOf(1, path.size / 40)
                    for (i in step until path.size step step) p.lineTo(path[i][0], path[i][1])
                    p.lineTo(path.last()[0], path.last()[1])
                }
                val dur = if (far) held.coerceIn(80, 3000) else if (held > 450) held.coerceAtMost(3000) else 40L
                path.clear()
                if (far || held > 450) {
                    gesture(p, dur)
                } else {
                    val windowId = rootInActiveWindow?.windowId
                    gesture(p, dur) {
                        val root = rootInActiveWindow
                        if (root != null && root.windowId == windowId) clickAt(root, first[0].toInt(), first[1].toInt())
                    }
                }
            }
        }
    }

    fun scroll(x: Float, y: Float, h: Double, v: Double) {
        val dm = resources.displayMetrics
        val px = dm.density * 60
        val toX = (x + h * px).toFloat().coerceIn(1f, dm.widthPixels - 1f)
        val toY = (y + v * px).toFloat().coerceIn(1f, dm.heightPixels - 1f)
        if (abs(toX - x) < 2 && abs(toY - y) < 2) return
        gesture(Path().apply { moveTo(x, y); lineTo(toX, toY) }, 120)
    }

    private fun gesture(p: Path, ms: Long, onRejected: (() -> Unit)? = null) {
        val sequence = ++gestureSequence
        val callback = onRejected?.let { fallback ->
            object : GestureResultCallback() {
                override fun onCancelled(gestureDescription: GestureDescription) {
                    if (running === this@InputService && sequence == gestureSequence) fallback()
                }
            }
        }
        val dispatched = runCatching {
            dispatchGesture(GestureDescription.Builder().addStroke(GestureDescription.StrokeDescription(p, 0, ms)).build(), callback, null)
        }.getOrDefault(false)
        if (!dispatched) onRejected?.invoke()
    }

    private fun clickAt(root: AccessibilityNodeInfo, x: Int, y: Int) {
        val bounds = Rect()
        val target = findUnambiguousClickTarget(
            root,
            containsPoint = { node ->
                node.getBoundsInScreen(bounds)
                node.isVisibleToUser && bounds.contains(x, y)
            },
            children = { node -> (0 until node.childCount).asSequence().mapNotNull { node.getChild(it) } },
            isClickable = { it.isClickable },
            isEnabled = { it.isEnabled },
        )
        target?.performAction(AccessibilityNodeInfo.ACTION_CLICK)
    }

    // ---- keys ----

    fun key(down: Boolean, code: Int, meta: Int) {
        if (!down) return
        when (code) {
            KeyEvent.KEYCODE_BACK, KeyEvent.KEYCODE_ESCAPE -> { performGlobalAction(GLOBAL_ACTION_BACK); return }
            KeyEvent.KEYCODE_HOME, KeyEvent.KEYCODE_ALL_APPS -> { performGlobalAction(GLOBAL_ACTION_HOME); return }
            KeyEvent.KEYCODE_APP_SWITCH -> { performGlobalAction(GLOBAL_ACTION_RECENTS); return }
        }
        val node = rootInActiveWindow?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)?.takeIf { it.isEditable }
        if (node == null) { dpad(code); return }
        if (meta and KeyEvent.META_CTRL_ON != 0) {
            when (code) {
                KeyEvent.KEYCODE_A -> select(node, 0, text(node).length)
                KeyEvent.KEYCODE_C -> node.performAction(AccessibilityNodeInfo.ACTION_COPY)
                KeyEvent.KEYCODE_X -> node.performAction(AccessibilityNodeInfo.ACTION_CUT)
                KeyEvent.KEYCODE_V -> node.performAction(AccessibilityNodeInfo.ACTION_PASTE)
            }
            return
        }
        val t = text(node)
        var s = node.textSelectionStart.takeIf { it >= 0 } ?: t.length
        var e = node.textSelectionEnd.takeIf { it >= 0 } ?: t.length
        if (s > e) s = e.also { e = s }
        s = s.coerceIn(0, t.length)
        e = e.coerceIn(0, t.length)
        when (code) {
            KeyEvent.KEYCODE_DEL -> when { s != e -> setText(node, t.removeRange(s, e), s); s > 0 -> setText(node, t.removeRange(s - 1, s), s - 1) }
            KeyEvent.KEYCODE_FORWARD_DEL -> when { s != e -> setText(node, t.removeRange(s, e), s); s < t.length -> setText(node, t.removeRange(s, s + 1), s) }
            KeyEvent.KEYCODE_DPAD_LEFT -> select(node, (s - 1).coerceAtLeast(0), (s - 1).coerceAtLeast(0))
            KeyEvent.KEYCODE_DPAD_RIGHT -> select(node, (e + 1).coerceAtMost(t.length), (e + 1).coerceAtMost(t.length))
            KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_DPAD_DOWN -> dpad(code) // out of the field, as the remote does
            KeyEvent.KEYCODE_MOVE_HOME -> select(node, 0, 0)
            KeyEvent.KEYCODE_MOVE_END -> select(node, t.length, t.length)
            KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER -> {
                if (Build.VERSION.SDK_INT >= 30 && node.actionList.any { it.id == android.R.id.accessibilityActionImeEnter }) node.performAction(android.R.id.accessibilityActionImeEnter)
                else if (node.isMultiLine) insert(node, t, s, e, "\n")
            }
            else -> {
                val ch = KeyCharacterMap.load(KeyCharacterMap.VIRTUAL_KEYBOARD).get(code, meta and (KeyEvent.META_SHIFT_MASK or KeyEvent.META_CAPS_LOCK_ON))
                if (ch > 0 && ch and KeyCharacterMap.COMBINING_ACCENT == 0) insert(node, t, s, e, ch.toChar().toString())
            }
        }
    }

    // The remote's D-pad from the computer's arrows and Enter (Android 13+: global actions for them).
    private fun dpad(code: Int) {
        if (Build.VERSION.SDK_INT < 33) return
        val action = when (code) {
            KeyEvent.KEYCODE_DPAD_UP -> GLOBAL_ACTION_DPAD_UP
            KeyEvent.KEYCODE_DPAD_DOWN -> GLOBAL_ACTION_DPAD_DOWN
            KeyEvent.KEYCODE_DPAD_LEFT -> GLOBAL_ACTION_DPAD_LEFT
            KeyEvent.KEYCODE_DPAD_RIGHT -> GLOBAL_ACTION_DPAD_RIGHT
            KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER, KeyEvent.KEYCODE_SPACE -> GLOBAL_ACTION_DPAD_CENTER
            else -> return
        }
        performGlobalAction(action)
    }

    // ---- a phone's trackpad (Phones.kt): the pointer moves by the finger's steps, taps land where it is ----

    private val ui = android.os.Handler(android.os.Looper.getMainLooper())
    private var px = -1f
    private var py = -1f
    private val hideLater = Runnable { hidePointer() }

    private fun here(): Pair<Float, Float> {
        val dm = resources.displayMetrics
        if (px < 0) { px = dm.widthPixels / 2f; py = dm.heightPixels / 2f }
        return px to py
    }

    private fun show() {
        val (x, y) = here()
        pointer(true, x.toInt(), y.toInt())
        ui.removeCallbacks(hideLater)
        ui.postDelayed(hideLater, 10_000) // out of the way when the phone is put down
    }

    // dx, dy in dp on the phone: faster swipes go further (a little acceleration, as a laptop's trackpad).
    fun nudge(dx: Float, dy: Float) {
        val dm = resources.displayMetrics
        here()
        val speed = hypot(dx, dy)
        val k = dm.density * (1.4f + minOf(speed, 24f) / 8f)
        px = (px + dx * k).coerceIn(0f, dm.widthPixels - 1f)
        py = (py + dy * k).coerceIn(0f, dm.heightPixels - 1f)
        show()
    }

    fun clickHere(long: Boolean) {
        val (x, y) = here()
        show()
        gesture(Path().apply { moveTo(x, y) }, if (long) 700L else 40L)
    }

    // Two fingers: the page follows them, as on a touch screen.
    fun scrollHere(dx: Float, dy: Float) {
        val dm = resources.displayMetrics
        val (x, y) = here()
        show()
        val k = dm.density * 2.5f
        val toX = (x + dx * k).coerceIn(1f, dm.widthPixels - 1f)
        val toY = (y + dy * k).coerceIn(1f, dm.heightPixels - 1f)
        if (abs(toX - x) < 2 && abs(toY - y) < 2) return
        gesture(Path().apply { moveTo(x, y); lineTo(toX, toY) }, 120)
    }

    // The phone's remote buttons. Arrows and OK use the global D-pad on Android 13+, else the focused
    // view's neighbour and its click.
    fun press(k: String) {
        when (k) {
            "back" -> performGlobalAction(GLOBAL_ACTION_BACK)
            "home" -> performGlobalAction(GLOBAL_ACTION_HOME)
            "recents" -> performGlobalAction(GLOBAL_ACTION_RECENTS)
            "up", "down", "left", "right", "ok" -> {
                val code = when (k) { "up" -> KeyEvent.KEYCODE_DPAD_UP; "down" -> KeyEvent.KEYCODE_DPAD_DOWN; "left" -> KeyEvent.KEYCODE_DPAD_LEFT; "right" -> KeyEvent.KEYCODE_DPAD_RIGHT; else -> KeyEvent.KEYCODE_ENTER }
                if (Build.VERSION.SDK_INT >= 33) return dpad(code)
                val focus = rootInActiveWindow?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: return
                if (k == "ok") { focus.performAction(AccessibilityNodeInfo.ACTION_CLICK); return }
                val dir = when (k) { "up" -> View.FOCUS_UP; "down" -> View.FOCUS_DOWN; "left" -> View.FOCUS_LEFT; else -> View.FOCUS_RIGHT }
                focus.focusSearch(dir)?.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
            }
        }
    }

    fun trackpadEnd() { ui.removeCallbacks(hideLater); hidePointer() }

    private fun text(node: AccessibilityNodeInfo): String = if (Build.VERSION.SDK_INT >= 26 && node.isShowingHintText) "" else node.text?.toString() ?: ""

    private fun insert(node: AccessibilityNodeInfo, t: String, s: Int, e: Int, add: String) = setText(node, t.substring(0, s) + add + t.substring(e), s + add.length)

    private fun setText(node: AccessibilityNodeInfo, t: String, cursor: Int) {
        node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, t) })
        select(node, cursor, cursor)
    }

    private fun select(node: AccessibilityNodeInfo, s: Int, e: Int) {
        node.performAction(AccessibilityNodeInfo.ACTION_SET_SELECTION, Bundle().apply {
            putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, s)
            putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, e)
        })
    }
}
