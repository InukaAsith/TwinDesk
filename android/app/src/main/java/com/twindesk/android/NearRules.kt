// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// "When the phone isn't near": what's decided from what was heard (Near.kt does the listening; tests:
// NearTest; docs/phone-state.md). No Android in here, and the clock is given: elapsedRealtime ms.
package com.twindesk.android

import java.nio.ByteBuffer
import java.util.UUID
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

// The computer's rotating beacon (shared/near.js there makes the same): the first 16 bytes of
// HMAC-SHA256(key, "twindesk-near" + counter as 8 bytes, big-endian). The key comes through the
// session (pinned, paired), so nobody else can make the next one, or tell two of them apart.
object NearToken {
    const val COMPANY = 0xFFFF // Windows can't advertise a service of its own choosing: there it's manufacturer data
    const val EDGE_MS = 20_000L // the one before and the one after count only this near the change

    fun at(key: ByteArray, n: Long): ByteArray {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(key, "HmacSHA256"))
        mac.update("twindesk-near".toByteArray(Charsets.US_ASCII))
        return mac.doFinal(ByteBuffer.allocate(8).putLong(n).array()).copyOf(16)
    }

    fun uuid(token: ByteArray): UUID = ByteBuffer.wrap(token).let { UUID(it.long, it.long) }
}

// Which counter the computer is at now: it said (n, how long until the next) at `at`, by this phone's clock.
data class NearClock(val key: ByteArray, val n: Long, val left: Long, val step: Long, val at: Long) {
    fun counter(now: Long): Long {
        val past = now - at - left
        return if (past < 0) n else n + 1 + past / step
    }
    // Since the last change, and until the next.
    private fun into(now: Long): Long { val past = now - at - left; return if (past < 0) step + past else past % step }
    fun accepted(now: Long): List<Long> {
        val c = counter(now)
        val i = into(now)
        return listOfNotNull(c, (c - 1).takeIf { i < NearToken.EDGE_MS }, (c + 1).takeIf { step - i < NearToken.EDGE_MS })
    }
    fun accepts(token: ByteArray, now: Long) = accepted(now).any { NearToken.at(key, it).contentEquals(token) }
}

// The signal as near or away. It's read in short looks (Near.kt), seconds long and up to minutes apart,
// each judged by the median of its readings: near at `enter` dBm; away after AWAY_LOOKS looks in a row
// under `leave`, or with nothing heard (the gap between the two levels, and the second look, keep it
// from flapping). It also says when the next look is due: soon while something changes, seldom while
// nothing does, and more seldom still while the phone hasn't moved (`still`: Near.kt has Android's motion
// sensor armed): then only the computer could have. A look that's overdue by LATE_MS (a sleeping phone isn't
// woken for one) leaves it unknown: away, until one.
class NearMeter(private var enter: Int, private var leave: Int) {
    companion object {
        const val NEED = 3 // readings that end a look early
        const val ENTER_NEED = 2
        const val AWAY_LOOKS = 2
        const val SOON_MS = 15_000L // never more often: Android refuses an app's sixth scan in 30 s, Ble.kt's among them
        const val NEAR_MS = 60_000L // near, nothing changing
        const val AWAY_MS = 120_000L // away for a while (the screen coming on looks at once)
        const val STILL_MS = 240_000L // the phone hasn't moved (#1027): as long as is picked under Advanced, this at first
        val STILL_MINUTES = listOf(1, 2, 4, 5, 10) // what can be picked
        const val STILL_WEAK_MS = 120_000L // … but the signal is near the edge
        const val STALE_MS = 100_000L
        const val LATE_MS = STALE_MS - NEAR_MS
        const val AFTER_MOVE = 2 // looks after a motion before it counts as still again: it may have only begun
        const val MARGIN = 6
        const val DESK_DEFAULT = -56

        // (enter, leave) for How near. desk: what "Measure where I sit" got, 0 when it wasn't measured.
        fun levels(level: String, desk: Int): Pair<Int, Int> = when (level) {
            "desk" -> (if (desk != 0) desk else DESK_DEFAULT).coerceIn(-80, -35).let { (it - 6) to (it - 14) }
            else -> -78 to -86
        }

        fun median(l: List<Int>): Int? = l.filter { it in -126..20 }.sorted().let { if (it.isEmpty()) null else it[(it.size - 1) / 2] } // 127: the radio had no reading
    }

    private var lastAt = -1L
    private var last: Int? = null
    private var same = 0 // looks in a row that changed nothing
    private var bad = 0 // while near: looks in a row that say away
    private var moves = 0 // looks still owed to the last motion
    var every = STILL_MS // how often it looks while still
    var still = false // the motion sensor is armed, and hasn't fired since the last look
    var near = false; private set
    var why = "searching"; private set

    // Nothing changes: from here on a motion is worth waiting for.
    val settled get() = bad == 0 && moves == 0 && lastAt >= 0 && same >= (if (near) 3 else 8)

    fun reset() { lastAt = -1; last = null; same = 0; bad = 0; moves = 0; still = false; near = false; why = "searching" }

    // The phone moved: how long until the look that's due. Never sooner after the last one than without the
    // sensor, so a phone carried about all day costs what it did; after a while at rest that's now.
    fun moved(at: Long): Long {
        eval(at)
        still = false
        if (lastAt < 0) return 0
        moves = AFTER_MOVE
        val step = next()
        val wait = (lastAt + step - at).coerceIn(0, step)
        lastAt = maxOf(lastAt, at - step) // what it said holds until that look is overdue
        return wait
    }

    fun set(levels: Pair<Int, Int>) {
        if (levels.first == enter && levels.second == leave) return
        enter = levels.first; leave = levels.second
        reset()
    }

    // A look ended with these readings (none: nothing heard).
    fun look(rssi: List<Int>, at: Long): Boolean {
        eval(at)
        val v = median(rssi)
        lastAt = at
        last = v
        if (moves > 0) moves--
        if (near) {
            if (v != null && v >= leave) { bad = 0; same++ }
            else if (++bad >= AWAY_LOOKS) { near = false; why = if (v == null) "lost" else "far"; bad = 0; same = 0 }
        } else if (v != null && v >= enter && rssi.count { it in -126..20 } >= ENTER_NEED) { near = true; why = "signal"; bad = 0; same = 0 } // 127 (no reading) doesn't count toward the two
        else { why = if (v == null) "lost" else "far"; same++ }
        return near
    }

    // Too long since the last look? Then what it said isn't known any more.
    fun stale(at: Long) = lastAt >= 0 && at - lastAt > (if (still && settled) next() + LATE_MS else if (near) STALE_MS else AWAY_MS + STALE_MS)
    fun eval(at: Long): Boolean {
        if (near && stale(at)) { near = false; why = "searching"; bad = 0; same = 0; still = false }
        return near
    }

    private val weak get() = (last ?: 0) < leave + MARGIN

    // How long after a look the next one is due.
    fun next(): Long = when {
        lastAt < 0 || bad > 0 -> SOON_MS
        still && settled -> if (near && weak) minOf(every, STILL_WEAK_MS) else if (near) every else maxOf(every, AWAY_MS)
        near -> if (same < 1) SOON_MS else if (same < 3 || weak) 2 * SOON_MS else NEAR_MS
        else -> if (same < 4) SOON_MS else if (same < 8) NEAR_MS else AWAY_MS
    }
}

// Everything it depends on, and the answer. What can't be known counts as away, and says why.
data class NearIn(
    val level: String, // room | desk | network
    val override: Boolean = false, // "I'm at this computer", for an hour
    val wired: Boolean = false, // the session is on the USB cable
    val sameNet: Boolean = false,
    val radio: Boolean = true, // Bluetooth on, here and in TwinDesk
    val allowed: Boolean = true, // the Nearby devices permission
    val link: Boolean = false, // the session is on a Bluetooth link of ours: its own signal is read, no beacon
    val beacon: String = "", // the computer's: on | starting | cant | off | btoff; "" hasn't answered
    val waited: Boolean = false, // … for long enough that it won't: an older TwinDesk
)
data class NearOut(val near: Boolean, val why: String)

object NearRules {
    fun decide(i: NearIn, meter: NearMeter, at: Long): NearOut = when {
        i.override -> NearOut(true, "here")
        i.wired -> NearOut(true, "cable")
        i.level == "network" -> if (i.sameNet) NearOut(true, "network") else NearOut(false, "othernet")
        !i.radio -> NearOut(false, "btoff")
        !i.allowed -> NearOut(false, "permission")
        i.link -> meter.eval(at).let { NearOut(it, meter.why) }
        i.beacon.isEmpty() -> NearOut(false, if (i.waited) "update" else "searching")
        i.beacon == "cant" -> NearOut(false, "cant")
        i.beacon == "off" || i.beacon == "btoff" -> NearOut(false, "pcbtoff")
        else -> meter.eval(at).let { NearOut(it, meter.why) }
    }

    // The computer's address on one of this phone's own networks (Wi-Fi, its hotspot, Wi-Fi Direct, a
    // cable): not mobile data, a VPN (Tailscale) or a relay, which reach it from anywhere.
    data class Net(val name: String, val address: String, val prefix: Int)
    private val LOCAL = listOf("wlan", "eth", "ap", "swlan", "p2p", "rndis", "usb", "ncm")
    fun sameNet(address: String?, nets: List<Net>): Boolean {
        val a = v4(address) ?: return false
        if (a ushr 24 == 127) return false
        return nets.any { n ->
            val b = v4(n.address)
            b != null && LOCAL.any { n.name.startsWith(it) } && n.prefix in 16..30 && (a xor b) ushr (32 - n.prefix) == 0
        }
    }
    private fun v4(s: String?): Int? {
        val p = s?.split('.')?.map { it.toIntOrNull() ?: return null } ?: return null
        if (p.size != 4 || p.any { it !in 0..255 }) return null
        return p.fold(0) { x, y -> (x shl 8) or y }
    }
}

// Core's one Near, there only while something needs it: a switch on for some computer, wireless debugging
// still to put back, or the connected computer locking itself by it. All off: none is made, and whoever
// asks gets the answer of before.
class NearSlot<T : Any>(private val leftOn: () -> Boolean, private val make: () -> T) {
    companion object {
        fun on(flag: (String) -> Boolean, id: String) = flag("near.hold.$id") || flag("near.screen.$id")
        fun leftOn(flag: (String) -> Boolean, adb: String, hosts: List<String>) = adb.isNotEmpty() || hosts.any { on(flag, it) }
    }

    @Volatile var now: T? = null; private set
    fun made(): T = now ?: synchronized(this) { now ?: make().also { now = it } }
    fun start() { if (leftOn()) made() } // the app started
    fun lock(on: Boolean): T? = if (on) made() else now // the computer's near.lock
    fun asks(q: (T) -> Boolean): Boolean = now?.let(q) == true
    fun settle(lock: Boolean) { if (!lock && !leftOn()) now = null } // a switch went off
}

// What waits, or is refused, while away. The phone decides it: the computer only shows it.
object NearGate {
    // From the computer: the phone's screen, camera, typing and mouse, app windows (all these through
    // wireless debugging too), texts and calls.
    private val IN = setOf(
        "phone.in", "phone.input.ask", "phone.send", "phone.mirror.want", "cam.capture", "adb.enable",
        "call.do", "call.log", "contacts", "contacts.dump", "sms.threads", "sms.thread", "sms.part", "sms.send",
        "notif.reply", "notif.act", "chat.pic",
    )
    // on: the message starts something; one that stops it always goes through.
    fun refuses(t: String, on: Boolean) = t in IN && (on || t !in setOf("phone.mirror.want", "cam.capture", "adb.enable"))

    // To the computer. Hold: notifications, chats, texts and a call. The screen's switch alone: what texts say.
    fun holds(t: String, callState: String, hold: Boolean, screen: Boolean): Boolean = when (t) {
        "notif" -> hold
        "call.state" -> hold && callState != "idle" // a call that ended is always told
        "chat.conv", "sms.new", "sms.threads", "sms.thread", "sms.part", "contacts", "contacts.dump", "call.log" ->
            screen || hold && (t == "chat.conv" || t == "sms.new")
        else -> false
    }
}
