// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The gamepad's own lane to the computer (docs/protocol.md, remote.lane): its states go over an encrypted UDP
// socket next to the session, so a lost packet holds none of the later ones back. The packets are the input
// lane's (shared/inputlane.js); only PING, PONG and PAD are used. Every state goes on the session too, with the
// same number: the computer takes whichever copy comes first. Nothing of Android here, so PadLaneTest tries it on a PC.
package com.twindesk.android

import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.TimeUnit
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import kotlin.math.abs
import kotlin.math.floor

// A controller as it is: the buttons (bits 0..13 A B X Y LB RB Back Start L3 R3 Up Down Left Right, 14 PS, 15 the
// touchpad's click), the sticks -1..1 with y down, the triggers 0..1.
data class PadState(
    val b: Int = 0, val lx: Double = 0.0, val ly: Double = 0.0, val rx: Double = 0.0, val ry: Double = 0.0, val lt: Double = 0.0, val rt: Double = 0.0,
) {
    // The touch controls and a real controller at once: what's pressed on either, and the stick that's further out.
    fun with(o: PadState): PadState {
        fun far(x: Double, y: Double) = if (abs(y) > abs(x)) y else x
        return PadState(b or o.b, far(lx, o.lx), far(ly, o.ly), far(rx, o.rx), far(ry, o.ry), maxOf(lt, o.lt), maxOf(rt, o.rt))
    }
    // A button or a trigger went down or up: never waits for the next turn.
    fun pressed(was: PadState) = b != was.b || (lt > 0) != (was.lt > 0) || (rt > 0) != (was.rt > 0)
}

// A DualShock's motion: degrees a second, g, and the finger on its touchpad (0..1; below 0: none).
class PadMotion(val g: DoubleArray, val a: DoubleArray, val x: Double = -1.0, val y: Double = -1.0)

object PadWire {
    const val PING = 1
    const val PONG = 2
    const val PAD = 5
    private const val HEAD = 12
    private const val TAG = 16

    fun key(hex: String, role: String): ByteArray { // HKDF-SHA256, no salt
        fun mac(k: ByteArray, vararg d: ByteArray) = Mac.getInstance("HmacSHA256").run { init(SecretKeySpec(k, "HmacSHA256")); d.forEach { update(it) }; doFinal() }
        val k = ByteArray(hex.length / 2) { hex.substring(it * 2, it * 2 + 2).toInt(16).toByte() }
        return mac(mac(ByteArray(32), k), "twindesk-il-v1 $role".toByteArray(), byteArrayOf(1))
    }

    private fun cipher(mode: Int, key: ByteArray, head: ByteArray): Cipher = Cipher.getInstance("AES/GCM/NoPadding").apply {
        init(mode, SecretKeySpec(key, "AES"), GCMParameterSpec(TAG * 8, ByteArray(4) + head.copyOfRange(4, HEAD)))
        updateAAD(head)
    }

    fun seal(key: ByteArray, type: Int, seq: Long, body: ByteArray): ByteArray {
        val head = ByteBuffer.allocate(HEAD).order(ByteOrder.LITTLE_ENDIAN).put('T'.code.toByte()).put('L'.code.toByte()).put(1).put(type.toByte()).putLong(seq).array()
        return head + cipher(Cipher.ENCRYPT_MODE, key, head).doFinal(body)
    }

    class Opened(val type: Int, val seq: Long, val body: ByteArray)

    fun open(key: ByteArray, d: ByteArray, n: Int): Opened? {
        if (n < HEAD + TAG || d[0] != 'T'.code.toByte() || d[1] != 'L'.code.toByte() || d[2] != 1.toByte()) return null
        val head = d.copyOf(HEAD)
        val body = runCatching { cipher(Cipher.DECRYPT_MODE, key, head).doFinal(d, HEAD, n - HEAD) }.getOrNull() ?: return null
        return Opened(head[3].toInt(), ByteBuffer.wrap(head, 4, 8).order(ByteOrder.LITTLE_ENDIAN).long, body)
    }

    // As native/engine/pads.cpp writes them: 12 bytes, or 28 with the motion.
    fun state(s: PadState, m: PadMotion? = null): ByteArray {
        fun whole(v: Double) = floor(v + 0.5).toInt()
        val o = ByteBuffer.allocate(if (m == null) 12 else 28).order(ByteOrder.LITTLE_ENDIAN)
        o.putShort((s.b and if (m == null) 0x3fff else 0xffff).toShort())
        for (v in listOf(s.lx, s.ly, s.rx, s.ry)) o.putShort(whole(v.coerceIn(-1.0, 1.0) * 32767).toShort())
        for (v in listOf(s.lt, s.rt)) o.put(whole(v.coerceIn(0.0, 1.0) * 255).toByte())
        if (m != null) {
            for (v in m.g) o.putShort(whole(v * 16).coerceIn(-32767, 32767).toShort())
            for (v in m.a) o.putShort(whole(v * 8192).coerceIn(-32767, 32767).toShort())
            val on = m.x in 0.0..1.0 && m.y in 0.0..1.0
            o.putShort((if (on) whole(m.x * 1919) else 0xffff).toShort()).putShort((if (on) whole(m.y * 942) else 0xffff).toShort())
        }
        return o.array()
    }
}

class PadLane(private val say: (String) -> Unit = {}, private val urgent: () -> Unit = {}) {
    companion object {
        private val TAILS = longArrayOf(8, 24) // the last state again, in case it was lost
        private const val PING_MS = 250L
        private const val GONE_MS = 1000L // no answer this long: it's down, and everything goes on the session at once
    }

    private val sock = DatagramSocket(0).apply { runCatching { trafficClass = 0xB8 } } // Wi-Fi's voice queue, ahead of files and video
    val port: Int get() = sock.localPort
    private val exec = ScheduledThreadPoolExecutor(1) { r -> Thread({ urgent(); r.run() }, "pad-lane").apply { isDaemon = true } }.apply { removeOnCancelPolicy = true }
    private var mine = ByteArray(0)
    private var theirs = ByteArray(0)
    private var at: InetAddress? = null
    private var to = 0
    private var seq = 0L // exec's, as `last`
    private var last = 0L
    @Volatile private var heard = 0L
    @Volatile var rtt = -1.0; private set // ms
    @Volatile private var over = false

    val up: Boolean get() = heard != 0L && System.nanoTime() - heard < GONE_MS * 1_000_000

    fun start(address: InetAddress, port: Int, key: String): Boolean {
        if (at != null || port !in 1..65535 || !Regex("[0-9a-f]{64}").matches(key)) return false
        mine = PadWire.key(key, "guest"); theirs = PadWire.key(key, "host")
        to = port; at = address
        Thread({ urgent(); hear() }, "pad-lane-in").apply { isDaemon = true }.start()
        exec.scheduleWithFixedDelay({ send(PadWire.PING, ByteBuffer.allocate(8).order(ByteOrder.LITTLE_ENDIAN).putLong(System.nanoTime() / 1000).array()) }, 0, PING_MS, TimeUnit.MILLISECONDS)
        return true
    }

    fun put(n: Int, state: ByteArray) {
        if (at == null || over) return
        val body = ByteBuffer.allocate(4 + state.size).order(ByteOrder.LITTLE_ENDIAN).putInt(n).put(state).array()
        soon {
            last = n.toLong()
            send(PadWire.PAD, body)
            for (ms in TAILS) exec.schedule({ if (last == n.toLong()) send(PadWire.PAD, body) }, ms, TimeUnit.MILLISECONDS)
        }
    }

    // On its thread: a socket may not be used on the main one.
    fun soon(after: Long = 0, fn: () -> Unit) { runCatching { exec.schedule({ runCatching(fn) }, after, TimeUnit.MILLISECONDS) } }

    private fun send(type: Int, body: ByteArray) {
        val a = at ?: return
        val p = PadWire.seal(mine, type, ++seq, body)
        runCatching { sock.send(DatagramPacket(p, p.size, a, to)) }
    }

    private fun hear() {
        val d = DatagramPacket(ByteArray(1500), 1500)
        var newest = 0L
        while (!over) {
            d.length = d.data.size
            if (runCatching { sock.receive(d) }.isFailure) { if (over || sock.isClosed) return; Thread.sleep(20); continue }
            val m = PadWire.open(theirs, d.data, d.length) ?: continue
            if (m.seq <= newest || m.body.size != 8) continue // again, or late
            newest = m.seq
            if (m.type == PadWire.PING) soon { send(PadWire.PONG, m.body) }
            else if (m.type == PadWire.PONG) {
                val was = up
                heard = System.nanoTime()
                rtt = (heard / 1000 - ByteBuffer.wrap(m.body).order(ByteOrder.LITTLE_ENDIAN).long) / 1000.0
                if (!was) say("up, rtt %.1f ms".format(java.util.Locale.ROOT, rtt))
            }
        }
    }

    fun close() {
        over = true
        exec.shutdownNow()
        sock.close()
    }
}
