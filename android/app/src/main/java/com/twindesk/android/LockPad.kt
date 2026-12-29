// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Enters a PIN, password or pattern on Android's own lock screen, or on the maker's app lock, for PhoneKey.kt:
// through the Accessibility service (Input.kt), as Android lets nothing else reach the lock screen. It looks at a
// window only then, only for the pad itself, and types nowhere else: a field must be a password field, and the
// window Android's lock screen (System UI) or a known app lock. Runs off the main thread; it waits.
package com.twindesk.android

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.AccessibilityServiceInfo
import android.accessibilityservice.GestureDescription
import android.graphics.Path
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.view.accessibility.AccessibilityNodeInfo
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

internal class LockPad(private val s: AccessibilityService) {
    companion object {
        const val SYSTEM_UI = "com.android.systemui"
        // Where the makers' app locks are. Settings is one on some phones, so there only a PIN pad or a pattern
        // counts, never a field: it also asks for Wi-Fi passwords.
        private const val SETTINGS = "com.android.settings"
        private val LOCKERS = setOf(SETTINGS, "com.miui.securitycenter", "com.coloros.safecenter", "com.oplus.safecenter", "com.oplus.applock", "com.oppo.safe",
            "com.huawei.systemmanager", "com.hihonor.systemmanager", "com.iqoo.secure", "com.vivo.permissionmanager", "com.samsung.android.applock", "com.samsung.knox.securefolder", "com.oneplus.applocker", "com.nothing.applocker")
        private val KEY = Regex("^\\s*([0-9])(?:[\\s,.]*[\\p{L}+]*)*\\s*$")

        fun digit(vararg labels: CharSequence?): Char? = labels.firstNotNullOfOrNull { l -> l?.let { KEY.find(it)?.groupValues?.get(1)?.first() } }
    }

    private class Pad(val android: Boolean, val digits: Map<Char, AccessibilityNodeInfo>, val enter: AccessibilityNodeInfo?, val field: AccessibilityNodeInfo?, val pattern: Rect?) {
        val up get() = digits.size == 10 || field != null || pattern != null
        // Whether what's needed for it is there, and where: the same twice, and it has stopped moving.
        fun place(k: LockSecret.Kind): String? = when {
            k == LockSecret.Kind.PATTERN -> pattern?.toShortString()
            k == LockSecret.Kind.PIN && digits.size == 10 -> digits.entries.sortedBy { it.key }.joinToString { (_, n) -> Rect().also(n::getBoundsInScreen).toShortString() }
            // Android's PIN screen draws its field before its keys; only an app lock may have a field alone for a PIN.
            k == LockSecret.Kind.PIN && android || digits.isNotEmpty() -> null
            else -> field?.let { Rect().also(it::getBoundsInScreen).toShortString() }
        }
    }

    private fun rect(n: AccessibilityNodeInfo) = Rect().also { n.getBoundsInScreen(it) }

    private fun walk(root: AccessibilityNodeInfo, see: (AccessibilityNodeInfo) -> Unit) {
        val todo = ArrayDeque(listOf(root))
        var left = 1500
        while (todo.isNotEmpty() && left-- > 0) {
            val n = todo.removeFirst()
            if (n.isVisibleToUser) see(n)
            for (i in 0 until n.childCount) n.getChild(i)?.let(todo::add)
        }
    }

    private fun button(n: AccessibilityNodeInfo): AccessibilityNodeInfo? = generateSequence(n) { it.parent }.take(3).firstOrNull { it.isClickable }

    private fun look(pkg: String): Pad {
        val digits = HashMap<Char, AccessibilityNodeInfo>()
        val buttons = ArrayList<AccessibilityNodeInfo>()
        var field: AccessibilityNodeInfo? = null
        var pattern: Rect? = null
        var enter: AccessibilityNodeInfo? = null
        if (Build.VERSION.SDK_INT >= 33) s.clearCache() // what it remembers of a window can be from before the keys were drawn
        for (w in s.windows) {
            val root = w.root ?: continue
            if (Build.VERSION.SDK_INT < 33) root.refresh()
            if (root.packageName?.toString() != pkg) continue
            walk(root) { n ->
                val id = n.viewIdResourceName?.substringAfter(":id/") ?: ""
                if (n.isClickable) buttons.add(n)
                if (n.isEditable && n.isPassword && pkg != SETTINGS) field = n
                if (id == "key_enter") enter = n
                digit(n.text, n.contentDescription)?.let { d -> button(n)?.let { digits.putIfAbsent(d, it) } }
                val r = rect(n)
                val square = r.width() > 300 && kotlin.math.abs(r.width() - r.height()) < r.width() / 4
                if (pattern == null && square && (id.contains("lockPattern", true) || n.className?.toString()?.endsWith("LockPatternView") == true || pkg != SYSTEM_UI && n.childCount == 9 && !n.isScrollable && n.collectionInfo == null)) {
                    // The nine dots sit in the largest square in its middle.
                    val side = minOf(r.width(), r.height())
                    pattern = Rect(r.centerX() - side / 2, r.centerY() - side / 2, r.centerX() + side / 2, r.centerY() + side / 2)
                }
            }
        }
        // The key that confirms: right of the 0, whatever its label says in the phone's language.
        if (enter == null) digits['0']?.let { z -> val zr = rect(z); enter = buttons.filter { it != z && rect(it).let { r -> r.centerY() in zr.top..zr.bottom && r.left >= zr.right - 4 } }.minByOrNull { rect(it).left } }
        return Pad(pkg == SYSTEM_UI, digits, enter, field, pattern)
    }

    fun isPad(pkg: String) = look(pkg).up

    // The app lock in front, or null.
    fun appLock(learned: Set<String>): String? = s.windows.firstOrNull { it.isActive }?.root?.packageName?.toString()?.takeIf { (it in LOCKERS || it in learned) && isPad(it) }

    private fun gesture(p: Path, ms: Long): Boolean {
        val done = CountDownLatch(1)
        var ok = false
        val g = GestureDescription.Builder().addStroke(GestureDescription.StrokeDescription(p, 0, ms)).build()
        if (!s.dispatchGesture(g, object : AccessibilityService.GestureResultCallback() {
                override fun onCompleted(d: GestureDescription?) { ok = true; done.countDown() }
                override fun onCancelled(d: GestureDescription?) = done.countDown()
            }, null)) return false
        done.await(ms + 2000, TimeUnit.MILLISECONDS)
        return ok
    }

    private fun wait(ms: Long, until: () -> Boolean): Boolean {
        val end = System.nanoTime() + ms * 1_000_000
        while (!until()) { if (System.nanoTime() > end) return false; Thread.sleep(80) }
        return true
    }

    // Android's own prompt for the screen lock.
    private fun bringUp(pkg: String, kind: LockSecret.Kind, wake: () -> Unit, open: () -> Boolean) {
        for (i in 0 until 5) {
            var now = look(pkg)
            if (wait(1500) { now = look(pkg); now.place(kind) != null || open() }) return
            if (now.up) continue // being drawn, or another kind of lock than what's saved
            if (i == 0) { wake(); continue } // it was asked for already, when the computer asked
            // It didn't come: a swipe up, as a finger would. Never over a pad: it would draw on a pattern.
            val d = s.resources.displayMetrics
            gesture(Path().apply { moveTo(d.widthPixels * 0.5f, d.heightPixels * 0.85f); lineTo(d.widthPixels * 0.5f, d.heightPixels * 0.3f) }, 220)
        }
    }

    // app: the app lock's package, else the screen lock. Returns "" once it's open, else why: pad (none came
    // up, or another kind than what's saved), wrong (entered, still locked).
    fun enter(x: LockSecret, app: String?, wake: () -> Unit, locked: () -> Boolean): String {
        val pkg = app ?: SYSTEM_UI
        val flags = s.serviceInfo?.flags ?: 0
        // The views' names, to know the pattern and Enter for sure: only while this runs.
        s.serviceInfo?.let { s.serviceInfo = it.apply { this.flags = flags or AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS } }
        try {
            val open = { if (app == null) !locked() else !isPad(pkg) }
            if (open()) return ""
            // It slides in, and Android may draw it twice: once it holds still. Gone again before that: called up once more.
            var pad = look(pkg)
            fun steady(ms: Long): Boolean {
                var at: String? = null
                var still = 0
                return wait(ms) { Thread.sleep(120); pad = look(pkg); val now = pad.place(x.kind); still = if (now != null && now == at) still + 1 else 0; at = now; still >= 2 || open() }
            }
            if (app == null) bringUp(pkg, x.kind, wake, open)
            if (!steady(2500)) {
                if (app == null) bringUp(pkg, x.kind, wake, open)
                if (!steady(3000)) return "pad"
            }
            if (open()) return ""
            when (x.kind) {
                LockSecret.Kind.PATTERN -> {
                    val g = pad.pattern ?: return "pad"
                    val dot = { c: Char -> val i = c - '1'; g.left + g.width() * (i % 3 * 2 + 1) / 6f to g.top + g.height() * (i / 3 * 2 + 1) / 6f }
                    val p = Path()
                    x.text.forEachIndexed { i, c -> val (px, py) = dot(c); if (i == 0) p.moveTo(px, py) else p.lineTo(px, py) }
                    if (!gesture(p, 200L * x.text.length)) return "pad"
                }
                LockSecret.Kind.PIN -> if (pad.digits.size == 10) {
                    for (c in x.text) {
                        // Refused (Android just redrew the pad): it wasn't entered, so the same key again, looked up anew.
                        if (!wait(2000) { pad.digits[c]?.performAction(AccessibilityNodeInfo.ACTION_CLICK) == true || open() || run { pad = look(pkg); false } }) return "pad"
                        if (open()) return ""
                        Thread.sleep(70)
                    }
                    // Some confirm by themselves at the last digit.
                    if (!wait(500, open)) pad.enter?.performAction(AccessibilityNodeInfo.ACTION_CLICK)
                } else if (!type(pkg, x.text)) return "pad"
                LockSecret.Kind.PASSWORD -> if (!type(pkg, x.text)) return "pad"
            }
            return if (wait(4000, open)) "" else "wrong"
        } finally {
            runCatching { s.serviceInfo?.let { s.serviceInfo = it.apply { this.flags = flags } } }
        }
    }

    // Into the password field, then Enter. Either is refused while the keyboard is still opening: again, on the field as it is now.
    private fun type(pkg: String, text: String): Boolean {
        if (Build.VERSION.SDK_INT < 30) return false // Enter in a field needs Android 11
        val put = Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text) }
        if (!wait(2000) { look(pkg).field?.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, put) == true }) return false
        Thread.sleep(250)
        return wait(2000) { look(pkg).field?.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.id) == true }
    }
}
