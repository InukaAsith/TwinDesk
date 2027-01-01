// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What the computer tells PhoneServer.kt to do: a byte for what it is, then its numbers, big end first (native/engine/scrcpy.cpp, "what
// it's told"). Places come as x, y in a picture of w × h.
package com.twindesk.android

import android.content.ClipData
import android.os.SystemClock
import android.view.InputDevice
import android.view.KeyCharacterMap
import android.view.KeyEvent
import android.view.MotionEvent
import java.io.ByteArrayInputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.EOFException
import java.io.FileOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.LinkedBlockingQueue

class PhoneHands(private val phone: ShellPhone, private val screen: PhoneServer.Screen?, private val out: DataOutputStream) {
    private val display get() = screen?.id ?: 0
    private var dark = false // the panel was switched off here
    @Volatile private var ours: String? = null // on the clipboard from the computer: not news to it

    // The words come on the socket and over TdStream (InOrder.kt), and are done here one after the other, as some take a while.
    private val todo = LinkedBlockingQueue<ByteArray>()
    private val order = InOrder<ByteArray> { todo.put(it) }

    fun read(i: DataInputStream) {
        try {
            var n = 0L
            while (true) { val w = PhoneWords.next(i); order.take(++n, w, true) }
        } catch (e: java.io.IOException) { todo.put(ByteArray(0)) } // it ended: what was said before is still done
    }
    fun heard(b: ByteArray) {
        if (b.size > 5 && b[0] == 'W'.code.toByte()) order.take(ByteBuffer.wrap(b).getInt(1).toLong() and 0xffffffffL, b.copyOfRange(5, b.size), false)
    }
    fun work(): Nothing {
        runCatching { android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_URGENT_DISPLAY) }
        while (true) {
            val w = todo.take()
            if (w.isEmpty()) throw EOFException()
            act(DataInputStream(ByteArrayInputStream(w)))
        }
    }

    private fun act(i: DataInputStream) {
        when (val what = i.readUnsignedByte()) {
            0 -> { val a = i.readUnsignedByte(); val code = i.readInt(); val repeat = i.readInt(); phone.key(a, code, repeat, i.readInt(), display) }
            1 -> type(text(i, i.readInt()))
            2 -> touch(i)
            3 -> scroll(i)
            4 -> back(i.readUnsignedByte())
            5 -> phone.run("cmd", "statusbar", "expand-notifications")
            6 -> phone.run("cmd", "statusbar", "expand-settings")
            7 -> phone.run("cmd", "statusbar", "collapse")
            8 -> { // the clipboard, after copying or cutting there
                val k = i.readUnsignedByte()
                if (k != 0) { phone.key(if (k == 1) KeyEvent.KEYCODE_COPY else KeyEvent.KEYCODE_CUT, display); Thread.sleep(100) }
                copied()?.let { tell(it) }
            }
            9 -> {
                val n = i.readLong(); val paste = i.readBoolean()
                clip(text(i, i.readInt()))
                if (paste) phone.key(KeyEvent.KEYCODE_PASTE, display)
                if (n != 0L) synchronized(out) { out.writeByte(1); out.writeLong(n); out.flush() }
            }
            10 -> { val on = i.readBoolean(); if (phone.panel(on)) dark = !on else println("the panel stays as it is") }
            11 -> turn()
            12 -> {
                val id = i.readUnsignedShort(); val vendor = i.readUnsignedShort(); val product = i.readUnsignedShort()
                val name = text(i, i.readUnsignedByte())
                plug(id, vendor, product, name, bytes(i, i.readUnsignedShort()))
            }
            13 -> { val id = i.readUnsignedShort(); report(id, bytes(i, i.readUnsignedShort())) }
            14 -> unplug(i.readUnsignedShort())
            15 -> phone.run("am", "start", "-a", "android.settings.HARD_KEYBOARD_SETTINGS")
            16 -> app(text(i, i.readUnsignedByte()))
            17 -> screen?.encoder?.sync()
            18 -> i.readBoolean() // a camera's light and zoom: not here yet
            19, 20 -> Unit
            21 -> { val w = i.readUnsignedShort(); screen?.resize(w, i.readUnsignedShort()) }
            22 -> phone.run("content", "call", "--uri", "content://media", "--method", "scan_file", "--arg", text(i, i.readInt()))
            else -> throw IllegalStateException("unknown word $what")
        }
    }
    private fun bytes(i: DataInputStream, n: Int): ByteArray {
        require(n in 0..(1 shl 20)) { "too long" }
        return ByteArray(n).also { i.readFully(it) }
    }
    private fun text(i: DataInputStream, n: Int) = String(bytes(i, n))

    // ---- fingers and the mouse ----

    private class Finger(val its: Long, val id: Int, var x: Float, var y: Float, var pressure: Float)
    private val fingers = ArrayList<Finger>()
    private var down = 0L
    private var held = 0 // the mouse's buttons

    private fun place(x: Int, y: Int, w: Int, h: Int): Pair<Float, Float>? {
        val i = phone.info(display) ?: return null
        if (w == 0 || h == 0) return null
        return x.toFloat() * i.w / w to y.toFloat() * i.h / h
    }
    private fun send(action: Int, l: List<Finger>, tool: Int, source: Int, buttons: Int, button: Int = 0) {
        val p = Array(l.size) { k -> MotionEvent.PointerProperties().apply { id = l[k].id; toolType = tool } }
        val c = Array(l.size) { k -> MotionEvent.PointerCoords().apply { x = l[k].x; y = l[k].y; pressure = l[k].pressure; size = 1f } }
        val e = MotionEvent.obtain(down, SystemClock.uptimeMillis(), action, l.size, p, c, 0, buttons, 1f, 1f, 0, 0, source, 0)
        if (button != 0) runCatching { MotionEvent::class.java.getMethod("setActionButton", Int::class.java).invoke(e, button) }
        phone.inject(e, display)
        e.recycle()
    }

    private fun touch(i: DataInputStream) {
        val action = i.readUnsignedByte(); val its = i.readLong()
        val x = i.readInt(); val y = i.readInt(); val w = i.readUnsignedShort(); val h = i.readUnsignedShort()
        val pressure = i.readUnsignedShort() / 65535f
        val button = i.readInt(); val buttons = i.readInt()
        val (px, py) = place(x, y, w, h) ?: return
        if (its == MOUSE) return mouse(action, px, py, button, buttons)
        var f = fingers.find { it.its == its }
        if (f == null) {
            if (action != MotionEvent.ACTION_DOWN || fingers.size >= 10) return // one that was let go of already
            f = Finger(its, (0..9).first { n -> fingers.none { it.id == n } }, px, py, pressure)
            fingers += f
            if (fingers.size == 1) down = SystemClock.uptimeMillis()
        }
        f.x = px; f.y = py; f.pressure = if (action == MotionEvent.ACTION_UP) 0f else pressure
        val at = fingers.indexOf(f) shl MotionEvent.ACTION_POINTER_INDEX_SHIFT
        val a = when (action) {
            MotionEvent.ACTION_DOWN -> if (fingers.size == 1) action else MotionEvent.ACTION_POINTER_DOWN or at
            MotionEvent.ACTION_UP -> if (fingers.size == 1) action else MotionEvent.ACTION_POINTER_UP or at
            else -> action
        }
        send(a, fingers, MotionEvent.TOOL_TYPE_FINGER, InputDevice.SOURCE_TOUCHSCREEN, 0)
        if (action == MotionEvent.ACTION_UP) fingers -= f
        else if (action == MotionEvent.ACTION_CANCEL) fingers.clear()
    }

    // A mouse says its first button's press as a touch and as a press, and the last one's release the other way around.
    private fun mouse(action: Int, x: Float, y: Float, button: Int, buttons: Int) {
        val l = listOf(Finger(MOUSE, 0, x, y, if (buttons != 0) 1f else 0f))
        fun say(a: Int, b: Int = 0) = send(a, l, MotionEvent.TOOL_TYPE_MOUSE, InputDevice.SOURCE_MOUSE, buttons, b)
        when (action) {
            MotionEvent.ACTION_DOWN -> {
                if (held == 0) { down = SystemClock.uptimeMillis(); say(MotionEvent.ACTION_DOWN) }
                if (button != 0) say(MotionEvent.ACTION_BUTTON_PRESS, button)
            }
            MotionEvent.ACTION_UP -> {
                if (button != 0) say(MotionEvent.ACTION_BUTTON_RELEASE, button)
                if (buttons == 0) say(MotionEvent.ACTION_UP)
            }
            else -> say(action)
        }
        held = buttons
    }
    private fun scroll(i: DataInputStream) {
        val x = i.readInt(); val y = i.readInt(); val w = i.readUnsignedShort(); val h = i.readUnsignedShort()
        val across = i.readShort() / 32768f * 16; val up = i.readShort() / 32768f * 16
        val buttons = i.readInt()
        val (px, py) = place(x, y, w, h) ?: return
        val p = MotionEvent.PointerProperties().apply { id = 0; toolType = MotionEvent.TOOL_TYPE_MOUSE }
        val c = MotionEvent.PointerCoords().apply { this.x = px; this.y = py; setAxisValue(MotionEvent.AXIS_HSCROLL, across); setAxisValue(MotionEvent.AXIS_VSCROLL, up) }
        val t = SystemClock.uptimeMillis()
        val e = MotionEvent.obtain(t, t, MotionEvent.ACTION_SCROLL, 1, arrayOf(p), arrayOf(c), 0, buttons, 1f, 1f, 0, 0, InputDevice.SOURCE_MOUSE, 0)
        phone.inject(e, display)
        e.recycle()
    }

    // ---- keys and text ----

    private val keys by lazy { KeyCharacterMap.load(KeyCharacterMap.VIRTUAL_KEYBOARD) }
    private fun type(s: String) {
        val e = keys.getEvents(s.toCharArray())
        if (e != null) return e.forEach { phone.inject(it, display) }
        // No keys make it (an accent, another script): pasted, and what was there put back.
        val was = copied()
        clip(s)
        phone.key(KeyEvent.KEYCODE_PASTE, display)
        if (was != null) { Thread.sleep(200); clip(was) }
    }
    private fun back(action: Int) {
        if (phone.interactive()) phone.key(action, KeyEvent.KEYCODE_BACK, 0, 0, display)
        else if (action == KeyEvent.ACTION_DOWN) { phone.key(KeyEvent.KEYCODE_POWER, 0); if (dark) { Thread.sleep(200); phone.panel(false) } }
    }

    // ---- the clipboard ----

    private fun copied(): String? = runCatching { phone.clipboard.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.text?.toString() }.getOrNull()
    private fun clip(s: String) {
        if (s == copied()) return
        ours = s
        runCatching { phone.clipboard.setPrimaryClip(ClipData.newPlainText(null, s)) }.onFailure { println("clipboard: ${it.message}") }
    }
    private fun tell(s: String) {
        val b = s.toByteArray()
        runCatching { synchronized(out) { out.writeByte(0); out.writeInt(b.size); out.write(b); out.flush() } }
    }
    fun watchClipboard() {
        runCatching { phone.clipboard.addPrimaryClipChangedListener { copied()?.let { if (it != ours) tell(it) } } }.onFailure { println("clipboard: ${it.message}") }
    }

    // ---- apps ----

    // A package; "+" before it: started anew.
    private fun app(name: String) {
        val p = name.removePrefix("+").trim()
        if (!p.matches(Regex("[A-Za-z0-9_.]+"))) return println("no app $name")
        if (name.startsWith("+")) phone.run("am", "force-stop", p)
        val its = runCatching { phone.context.packageManager.getLaunchIntentForPackage(p)?.component?.flattenToShortString() }.getOrNull()
            ?: phone.run("cmd", "package", "resolve-activity", "--brief", "-c", "android.intent.category.LAUNCHER", p).trim().lines().last().takeIf { '/' in it }
            ?: return println("no app $p")
        val said = phone.run("am", "start", "--display", display.toString(), "-f", "0x10200000", "-n", its)
        if ("Error" in said) println(said.trim())
    }
    private fun turn() {
        val to = if ((phone.info(display)?.turned ?: 0) % 2 == 0) 1 else 0
        val said = phone.run("wm", "user-rotation", "-d", display.toString(), "lock", to.toString())
        if (said.isNotBlank()) phone.run("wm", "set-user-rotation", "lock", "-d", display.toString(), to.toString())
    }

    // ---- a keyboard, mouse or gamepad as if it were plugged in: the kernel's /dev/uhid, struct uhid_event ----

    private val plugged = HashMap<Int, FileOutputStream>()
    private fun plug(id: Int, vendor: Int, product: Int, name: String, descriptor: ByteArray) {
        unplug(id)
        if (descriptor.size > 4096) return
        val b = ByteBuffer.allocate(4 + 128 + 64 + 64 + 2 + 2 + 16 + descriptor.size).order(ByteOrder.nativeOrder())
        b.putInt(11) // UHID_CREATE2
        b.put(name.ifEmpty { "TwinDesk" }.toByteArray().let { it.copyOf(minOf(127, it.size)) })
        b.position(4 + 128 + 64 + 64)
        b.putShort(descriptor.size.toShort()).putShort(6) // BUS_VIRTUAL
        b.putInt(vendor).putInt(product).putInt(0).putInt(0).put(descriptor)
        runCatching { plugged[id] = FileOutputStream("/dev/uhid").also { it.write(b.array()) } }.onFailure { println("uhid: ${it.message}") }
    }
    private fun report(id: Int, r: ByteArray) {
        if (r.size > 4096) return
        val b = ByteBuffer.allocate(6 + r.size).order(ByteOrder.nativeOrder()).putInt(12).putShort(r.size.toShort()).put(r) // UHID_INPUT2
        runCatching { plugged[id]?.write(b.array()) }
    }
    private fun unplug(id: Int) { plugged.remove(id)?.let { runCatching { it.close() } } }

    fun close() {
        if (fingers.isNotEmpty()) send(MotionEvent.ACTION_CANCEL, fingers, MotionEvent.TOOL_TYPE_FINGER, InputDevice.SOURCE_TOUCHSCREEN, 0)
        for (id in plugged.keys.toList()) unplug(id)
        if (dark) phone.panel(true)
    }

    private companion object { const val MOUSE = -1L }
}
