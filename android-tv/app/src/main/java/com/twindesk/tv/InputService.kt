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
import android.os.SystemClock
import android.view.Gravity
import android.view.KeyCharacterMap
import android.view.KeyEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.roundToInt

class InputService : AccessibilityService() {
    companion object {
        @Volatile var running: InputService? = null; private set
        val SHORTCUTS = listOf("" to "Off", "back" to "Back", "home" to "Home", "up" to "Up", "down" to "Down",
            "left" to "Left", "right" to "Right", "ok" to "OK", "long" to "Long press")
    }

    override fun onServiceConnected() { running = this; outlineChanged(); Tv.get(this).inputChanged() }
    override fun onDestroy() { hidePointer(); if (running === this) running = null; Tv.get(this).inputChanged(); super.onDestroy() }
    override fun onUnbind(intent: Intent?): Boolean { hidePointer(); if (running === this) running = null; Tv.get(this).inputChanged(); return super.onUnbind(intent) }
    override fun onAccessibilityEvent(event: AccessibilityEvent?) { refreshHoverOutline() }
    override fun onInterrupt() {}

    // ---- the arrow ----

    private var arrow: View? = null
    private var arrowLp: WindowManager.LayoutParams? = null
    private var hover = false // the arrow is a computer's, through Accessibility: outline and focus may follow it
    private var hoverX = 0
    private var hoverY = 0

    fun pointer(on: Boolean, x: Int, y: Int, highlight: Boolean = true) {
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
            val p = overlay(size, "TwinDesk pointer")
            runCatching { wm.addView(nv, p) }.onFailure { return }
            arrow = nv
            arrowLp = p
        }
        val p = arrowLp ?: return
        p.x = x + 1
        p.y = y + 1
        runCatching { wm.updateViewLayout(v, p) }
        val moved = x != hoverX || y != hoverY || highlight != hover
        hoverX = x
        hoverY = y
        hover = highlight
        if (moved && highlight && path.isEmpty() && Tv.get(this).store.focusFollowsPointer) followPointer(x, y)
        refreshHoverOutline()
    }

    private fun overlay(size: Int, name: String) = WindowManager.LayoutParams(size, size, WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
        PixelFormat.TRANSLUCENT).apply { gravity = Gravity.TOP or Gravity.START; title = name }

    fun hidePointer() {
        arrow?.let { v -> runCatching { (getSystemService(WINDOW_SERVICE) as WindowManager).removeView(v) } }
        arrow = null
        arrowLp = null
        hover = false
        dropOutline()
        ui.removeCallbacks(holdToLongClick)
        path.clear()
    }

    // The computer's mouse goes through ADB now: only the arrow is ours.
    fun useAdbPointer() {
        gestureSequence++
        ui.removeCallbacks(holdToLongClick)
        path.clear()
        hover = false
        dropOutline()
    }

    // ---- Controls › Hover outline (off): its full-screen window is there only while it's on ----

    private var outlineView: OutlineView? = null

    private inner class OutlineView : View(this@InputService) {
        private val density = resources.displayMetrics.density
        private val outline = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
        private val target = Rect()
        private val shown = Rect()
        private val screenOrigin = IntArray(2)

        fun refresh() {
            val store = Tv.get(this@InputService).store
            val color = when (store.outlineColor) {
                "white" -> Color.WHITE
                "yellow" -> Color.rgb(255, 221, 87)
                else -> Color.rgb(126, 218, 255)
            }
            val width = (if (store.outlineWidth == "thick") 4f else 2f) * density
            target.setEmpty()
            rootInActiveWindow?.let { root -> clickTarget(root, hoverX, hoverY)?.getBoundsInScreen(target) }
            if (target == shown && color == outline.color && width == outline.strokeWidth) return
            shown.set(target)
            outline.color = color
            outline.strokeWidth = width
            invalidate()
        }

        override fun onDraw(canvas: Canvas) {
            if (shown.width() <= outline.strokeWidth || shown.height() <= outline.strokeWidth) return
            getLocationOnScreen(screenOrigin)
            canvas.translate(-screenOrigin[0].toFloat(), -screenOrigin[1].toFloat())
            val inset = outline.strokeWidth / 2
            canvas.drawRoundRect(shown.left + inset, shown.top + inset, shown.right - inset, shown.bottom - inset, 4 * density, 4 * density, outline)
        }
    }

    fun refreshHoverOutline() {
        if (!hover || arrow == null || !Tv.get(this).store.hoverOutline) return dropOutline()
        val v = outlineView ?: OutlineView().also { nv ->
            nv.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            val p = overlay(WindowManager.LayoutParams.MATCH_PARENT, "TwinDesk outline")
            runCatching { (getSystemService(WINDOW_SERVICE) as WindowManager).addView(nv, p) }.onFailure { return }
            outlineView = nv
        }
        v.refresh()
    }

    private fun dropOutline() {
        outlineView?.let { v -> runCatching { (getSystemService(WINDOW_SERVICE) as WindowManager).removeView(v) } }
        outlineView = null
    }

    // Android tells about scrolling (the outline moves with the list) only while the outline is on.
    fun outlineChanged() {
        val scrolled = AccessibilityEvent.TYPE_VIEW_SCROLLED
        runCatching {
            serviceInfo = serviceInfo.apply { eventTypes = if (Tv.get(this@InputService).store.hoverOutline) eventTypes or scrolled else eventTypes and scrolled.inv() }
        }
        refreshHoverOutline()
    }

    // ---- touch ----

    private val path = ArrayList<FloatArray>()
    private var downAt = 0L
    private var downWindowId: Int? = null
    private var heldClickConsumed = false
    private val longClickDelay = ViewConfiguration.getLongPressTimeout().toLong()
    private var gestureSequence = 0L
    private var lastWheelDirection = 0
    private var lastWheelAt = 0L
    private enum class LongClick { ACTIVATED, AMBIGUOUS, UNSUPPORTED }

    private val holdToLongClick = Runnable {
        val start = path.firstOrNull() ?: return@Runnable
        val root = rootInActiveWindow?.takeIf { it.windowId == downWindowId } ?: return@Runnable
        val result = longClickAt(root, start[0].toInt(), start[1].toInt())
        if (result == LongClick.ACTIVATED) {
            heldClickConsumed = true
            reportLongClick("Click", result)
        }
    }

    fun touch(a: String, x: Float, y: Float) {
        if (!x.isFinite() || !y.isFinite()) return
        when (a) {
            "d" -> {
                gestureSequence++
                ui.removeCallbacks(holdToLongClick)
                path.clear()
                path.add(floatArrayOf(x, y))
                downAt = SystemClock.elapsedRealtime()
                downWindowId = rootInActiveWindow?.windowId
                heldClickConsumed = false
                ui.postDelayed(holdToLongClick, longClickDelay)
            }
            "m" -> if (path.isNotEmpty() && !heldClickConsumed) {
                val first = path.first()
                if (hypot(x - first[0], y - first[1]) > 12) ui.removeCallbacks(holdToLongClick)
                path.add(floatArrayOf(x, y))
            }
            "u" -> {
                ui.removeCallbacks(holdToLongClick)
                if (path.isEmpty()) return
                if (heldClickConsumed) { path.clear(); return }
                path.add(floatArrayOf(x, y))
                val held = (SystemClock.elapsedRealtime() - downAt).coerceIn(1, 10000)
                val first = path.first()
                val far = path.any { hypot(it[0] - first[0], it[1] - first[1]) > 12 }
                val p = Path().apply { moveTo(first[0], first[1]) }
                if (far) {
                    val step = maxOf(1, path.size / 40)
                    for (i in step until path.size step step) p.lineTo(path[i][0], path[i][1])
                    p.lineTo(path.last()[0], path.last()[1])
                }
                path.clear()
                if (far) {
                    drag(p, held.coerceIn(80, 3000), first[0], first[1], x - first[0], y - first[1])
                } else if (held >= longClickDelay) {
                    val root = rootInActiveWindow
                    if (downWindowId != null && root?.windowId != downWindowId) return
                    val result = root?.let { longClickAt(it, first[0].toInt(), first[1].toInt()) } ?: LongClick.UNSUPPORTED
                    if (result != LongClick.UNSUPPORTED) reportLongClick("Click", result)
                    else gesture(p, longClickDelay + 100) { reportLongClick("Click", LongClick.UNSUPPORTED) }
                } else {
                    val tx = first[0].toInt()
                    val ty = first[1].toInt()
                    val windowId = rootInActiveWindow?.windowId
                    gesture(p, 40) { // refused by the TV: the item itself, when it's clear which
                        val active = rootInActiveWindow
                        if (active != null && active.windowId == windowId) {
                            var ambiguous = false
                            val handled = clickTarget(active, tx, ty) { ambiguous = true }
                                ?.performAction(AccessibilityNodeInfo.ACTION_CLICK) == true
                            Tv.get(this).reportInput("Click", when {
                                ambiguous -> "Skipped: overlapping items"
                                handled -> "Item activated through Accessibility"
                                else -> "No supported action under the cursor"
                            })
                        }
                    }
                }
            }
        }
    }

    private fun longClickAt(root: AccessibilityNodeInfo, x: Int, y: Int): LongClick {
        val supportsLongClick: (AccessibilityNodeInfo) -> Boolean = {
            it.isLongClickable || AccessibilityAction.ACTION_LONG_CLICK in it.actionList
        }
        var ambiguous = false
        targetAt(root, x, y, { it.isClickable || supportsLongClick(it) }) { ambiguous = true }
        if (ambiguous) return LongClick.AMBIGUOUS
        val target = targetAt(root, x, y, supportsLongClick) ?: return LongClick.UNSUPPORTED
        return if (target.performAction(AccessibilityNodeInfo.ACTION_LONG_CLICK)) LongClick.ACTIVATED else LongClick.UNSUPPORTED
    }

    private fun reportLongClick(kind: String, result: LongClick) {
        Tv.get(this).reportInput(kind, when (result) {
            LongClick.ACTIVATED -> "Long press activated"
            LongClick.AMBIGUOUS -> "Skipped: overlapping items"
            LongClick.UNSUPPORTED -> "No long-press action under the cursor"
        })
    }

    private fun drag(p: Path, duration: Long, x: Float, y: Float, dx: Float, dy: Float) {
        val tv = Tv.get(this)
        if (maxOf(abs(dx), abs(dy)) > 12 && tv.scrollPage?.invoke(x, y, -dx.roundToInt(), -dy.roundToInt(), false) == true) {
            refreshHoverOutline()
            return
        }
        val windowId = rootInActiveWindow?.windowId
        gesture(p, duration) {
            val root = rootInActiveWindow
            val handled = root != null && root.windowId == windowId && maxOf(abs(dx), abs(dy)) > 12 &&
                scrollAt(root, x.toInt(), y.toInt(), dx.toDouble(), dy.toDouble(), "normal", "Drag")
            if (!handled) tv.reportInput("Drag", "No scroll action in this direction")
        }
    }

    fun scroll(x: Float, y: Float, h: Double, v: Double) {
        if (!x.isFinite() || !y.isFinite() || !h.isFinite() || !v.isFinite() || (h == 0.0 && v == 0.0)) return
        val dm = resources.displayMetrics
        val tv = Tv.get(this)
        val store = tv.store
        val reverse = if (store.reverseWheel) -1 else 1
        val dx = h * reverse
        val dy = v * reverse
        val px = dm.density * when (store.wheelSpeed) { "slow" -> 30; "fast" -> 100; else -> 60 }
        if (tv.scrollPage?.invoke(x, y, (-dx * px).roundToInt(), (-dy * px).roundToInt(), true) == true) {
            refreshHoverOutline()
            return
        }
        val root = rootInActiveWindow
        if (store.wheelSideways && root != null && dy != 0.0 && abs(dy) >= abs(dx) &&
            horizontalWheelAt(root, x.toInt(), y.toInt(), dy, store.wheelSpeed)) return
        val toX = (x + dx * px).toFloat().coerceIn(1f, dm.widthPixels - 1f)
        val toY = (y + dy * px).toFloat().coerceIn(1f, dm.heightPixels - 1f)
        val windowId = root?.windowId
        val fallback: () -> Unit = {
            val root = rootInActiveWindow
            if (root != null && root.windowId == windowId) scrollAt(root, x.toInt(), y.toInt(), dx, dy, store.wheelSpeed)
        }
        if (abs(toX - x) < 2 && abs(toY - y) < 2) fallback()
        else gesture(Path().apply { moveTo(x, y); lineTo(toX, toY) }, 120, fallback)
    }

    // The wheel's positive steps move toward the top or left, opposite to the swipe's motion.
    private fun scrollAt(root: AccessibilityNodeInfo, x: Int, y: Int, h: Double, v: Double, speed: String, kind: String = "Wheel"): Boolean {
        val vertical = abs(v) >= abs(h)
        val direction = if (vertical) {
            if (v > 0) AccessibilityAction.ACTION_SCROLL_UP else AccessibilityAction.ACTION_SCROLL_DOWN
        } else {
            if (h > 0) AccessibilityAction.ACTION_SCROLL_LEFT else AccessibilityAction.ACTION_SCROLL_RIGHT
        }
        if (kind == "Wheel" && wheelThrottled(direction, speed)) return true
        val generic = if (v > 0) AccessibilityAction.ACTION_SCROLL_BACKWARD else AccessibilityAction.ACTION_SCROLL_FORWARD
        val scrollNode: (AccessibilityNodeInfo) -> Boolean = { node ->
            val actions = node.actionList
            if (direction in actions) node.performAction(direction.id)
            else vertical && generic in actions && node.performAction(generic.id)
        }
        val handled = visitTargets(root, x, y, Rect(), scrollNode)
        if (handled && kind == "Wheel") noteWheel(direction)
        Tv.get(this).reportInput(kind, if (handled) "Pane scrolled through Accessibility" else "No scroll action in this direction")
        refreshHoverOutline()
        return handled
    }

    private fun horizontalWheelAt(root: AccessibilityNodeInfo, x: Int, y: Int, v: Double, speed: String): Boolean {
        val left = AccessibilityAction.ACTION_SCROLL_LEFT
        val right = AccessibilityAction.ACTION_SCROLL_RIGHT
        val direction = if (v > 0) left else right
        var handled = false
        val found = visitTargets(root, x, y, Rect()) { node ->
            val actions = node.actionList
            if (left !in actions && right !in actions) false
            else {
                if (wheelThrottled(direction, speed)) return@visitTargets true
                handled = direction in actions && node.performAction(direction.id)
                if (handled) noteWheel(direction)
                true
            }
        }
        if (found) {
            Tv.get(this).reportInput("Wheel", if (handled) "Horizontal pane scrolled" else "Horizontal pane did not move")
            refreshHoverOutline()
        }
        return found
    }

    private fun wheelThrottled(direction: AccessibilityAction, speed: String): Boolean =
        speed == "slow" && lastWheelDirection == direction.id && SystemClock.elapsedRealtime() - lastWheelAt < 180

    private fun noteWheel(direction: AccessibilityAction) {
        lastWheelDirection = direction.id
        lastWheelAt = SystemClock.elapsedRealtime()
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

    private fun followPointer(x: Int, y: Int) {
        val root = rootInActiveWindow ?: return
        val target = targetAt(root, x, y, eligible = { node ->
            node.isFocusable && (node.isFocused || AccessibilityAction.ACTION_FOCUS in node.actionList)
        }) ?: return
        if (target.isFocused) return
        // A focus request can scroll an enclosing list to reveal or center the item.
        // Render the independent outline there and leave focus changes to explicit input.
        if (generateSequence(target) { it.parent }.any { node ->
            node.isScrollable || node.actionList.any { action ->
                when (action) {
                    AccessibilityAction.ACTION_SCROLL_FORWARD, AccessibilityAction.ACTION_SCROLL_BACKWARD,
                    AccessibilityAction.ACTION_SCROLL_UP, AccessibilityAction.ACTION_SCROLL_DOWN,
                    AccessibilityAction.ACTION_SCROLL_LEFT, AccessibilityAction.ACTION_SCROLL_RIGHT -> true
                    else -> false
                }
            }
        }) return
        if (target.performAction(AccessibilityNodeInfo.ACTION_FOCUS)) {
            Tv.get(this).reportInput("Focus", "Focus moved to the item under the cursor")
        }
    }

    private fun clickTarget(root: AccessibilityNodeInfo, x: Int, y: Int, onAmbiguous: () -> Unit = {}): AccessibilityNodeInfo? =
        targetAt(root, x, y, { it.isClickable }, onAmbiguous)

    private fun targetAt(root: AccessibilityNodeInfo, x: Int, y: Int,
        eligible: (AccessibilityNodeInfo) -> Boolean, onAmbiguous: () -> Unit = {}): AccessibilityNodeInfo? {
        val bounds = Rect()
        return findUnambiguousClickTarget(
            root,
            containsPoint = { node ->
                node.getBoundsInScreen(bounds)
                node.isVisibleToUser && bounds.contains(x, y)
            },
            children = { node -> (0 until node.childCount).asSequence().mapNotNull { node.getChild(it) } },
            isClickable = eligible,
            isEnabled = { it.isEnabled },
            onAmbiguous = onAmbiguous,
        )
    }

    private fun visitTargets(node: AccessibilityNodeInfo, x: Int, y: Int, bounds: Rect,
        visit: (AccessibilityNodeInfo) -> Boolean): Boolean {
        node.getBoundsInScreen(bounds)
        if (!node.isVisibleToUser || !bounds.contains(x, y)) return false
        for (i in node.childCount - 1 downTo 0) {
            val child = node.getChild(i) ?: continue
            if (visitTargets(child, x, y, bounds, visit)) return true
        }
        return node.isEnabled && visit(node)
    }

    // ---- keys ----

    fun key(down: Boolean, code: Int, meta: Int) {
        if (!down) return
        if (code in KeyEvent.KEYCODE_F1..KeyEvent.KEYCODE_F8 && meta == 0) {
            val shortcut = Tv.get(this).store.shortcut(code - KeyEvent.KEYCODE_F1 + 1)
            if (shortcut == "long") {
                reportLongClick("Keyboard", (if (arrow == null) null else rootInActiveWindow?.let { longClickAt(it, hoverX, hoverY) }) ?: LongClick.UNSUPPORTED)
                return
            }
            if (shortcut.isNotEmpty()) { press(shortcut); return }
        }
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
        pointer(true, x.toInt(), y.toInt(), highlight = false)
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
