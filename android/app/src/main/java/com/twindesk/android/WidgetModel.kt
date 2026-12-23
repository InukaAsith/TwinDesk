// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What a home screen widget shows, worked out from what is known: plain values in, plain values out, no
// Android in here (WidgetModelTest.kt). Widgets.kt gathers the values, WidgetDraw.kt draws the result.
// docs/widgets.md.
//
// The rule for all of them: a widget says what is so now or that it doesn't know. Without a session it
// says so and a tap connects; the computer's numbers always stand with the time they were read.
package com.twindesk.android

import java.util.Locale

enum class WidgetKind { PERF, MEDIA, SEND, ACTIONS, UNLOCK }

// One widget's settings (its configuration screen). host "": whichever computer is connected.
data class WidgetConf(val host: String = "", val glass: Boolean = false, val items: List<String> = emptyList())

// ---- the computer it is for ----

enum class LinkState {
    NONE, // no computer is paired
    GONE, // the chosen one isn't paired any more: never another one in its place
    CLOSED, // TwinDesk was closed (Exit)
    AWAY, CONNECTING,
    OTHER, // connected, to another computer
    ON,
}
data class LinkView(val state: LinkState, val id: String = "", val name: String = "", val other: String = "") {
    val on get() = state == LinkState.ON
}

// paired: id to name, the last used first. dialing: the computer being connected to, or "".
fun linkView(chosen: String, paired: List<Pair<String, String>>, connected: Pair<String, String>?, dialing: String, exited: Boolean): LinkView {
    if (paired.isEmpty() && connected == null) return LinkView(LinkState.NONE)
    if (chosen.isEmpty() && connected != null) return LinkView(LinkState.ON, connected.first, connected.second)
    val name = if (chosen == connected?.first) connected.second else if (chosen.isEmpty()) null else paired.firstOrNull { it.first == chosen }?.second
    if (chosen.isNotEmpty() && name == null) return LinkView(LinkState.GONE, chosen)
    if (chosen.isNotEmpty() && chosen == connected?.first) return LinkView(LinkState.ON, chosen, connected.second)
    val t = if (chosen.isEmpty()) (paired.firstOrNull { it.first == dialing } ?: paired.first()) else chosen to name!!
    return when {
        connected != null -> LinkView(LinkState.OTHER, t.first, t.second, connected.second)
        exited -> LinkView(LinkState.CLOSED, t.first, t.second)
        dialing == t.first -> LinkView(LinkState.CONNECTING, t.first, t.second)
        else -> LinkView(LinkState.AWAY, t.first, t.second)
    }
}

// ---- PC performance ----

// An answer of the computer (perf, shared/perf.js). null: it doesn't know. at: this phone's clock.
data class PerfSample(
    val at: Long, val cpu: Float? = null, val ram: Float? = null, val memTotal: Long = 0, val temp: Int? = null,
    val diskUsed: Long = 0, val diskTotal: Long = 0, val down: Long? = null, val up: Long? = null, val battery: Int? = null, val charging: Boolean = false,
) {
    companion object {
        // get: a field of the message, inner: a field of an object in it (org.json stays out of here).
        fun parse(at: Long, get: (String) -> Any?, inner: (String, String) -> Any?): PerfSample {
            fun num(v: Any?) = (v as? Number)?.toDouble()?.takeIf { it.isFinite() }
            fun part(v: Any?) = num(v)?.takeIf { it in 0.0..1.0 }?.toFloat()
            fun size(v: Any?) = num(v)?.takeIf { it >= 0 && it < 1e18 }?.toLong()
            val total = size(inner("disk", "total")) ?: 0
            return PerfSample(
                at, part(get("cpu")), part(get("ram")), size(get("memTotal")) ?: 0, num(get("temp"))?.takeIf { it > 0 && it < 150 }?.toInt(),
                (size(inner("disk", "used")) ?: 0).coerceAtMost(total), total, size(inner("net", "down")), size(inner("net", "up")),
                num(get("battery"))?.takeIf { it in 0.0..100.0 }?.toInt(), get("charging") == true,
            )
        }
    }
}

// One reading to a tap, and none within ASK_MS of the last: that is all the asking there is.
const val ASK_MS = 2_000L
fun mayAsk(connected: Boolean, offered: Boolean, now: Long, asked: Long) = connected && offered && (asked <= 0 || now < asked || now - asked >= ASK_MS)

// One number of the widget. id: cpu, ram, temp, net, disk, battery. part: 0–1 for its bar, null none.
data class Metric(val id: String, val value: String, val part: Float?, val level: Int = 0, val charging: Boolean = false)

const val DASH = "–"
fun percent(v: Float) = "${Math.round(v * 100)}%"
fun rate(bytes: Long): String = size(bytes) + "/s"
fun size(bytes: Long): String {
    val units = listOf("B", "KB", "MB", "GB", "TB")
    var v = bytes.toDouble(); var i = 0
    while (v >= 1000 && i < units.size - 1) { v /= 1000; i++ }
    return (if (i < 2 || v >= 100) String.format(Locale.getDefault(), "%.0f", v) else String.format(Locale.getDefault(), "%.1f", v)) + " " + units[i]
}

// The numbers to show, the most asked for first. No reading yet: dashes. What this computer doesn't know
// isn't listed.
fun metrics(s: PerfSample?): List<Metric> {
    if (s == null) return listOf("cpu", "ram", "disk").map { Metric(it, DASH, null) }
    // 0 fine, 1 high, 2 very high: the bar's colour, beside the number itself.
    fun hot(v: Float, a: Float, b: Float) = if (v >= b) 2 else if (v >= a) 1 else 0
    return buildList {
        add(s.cpu?.let { Metric("cpu", percent(it), it, hot(it, 0.8f, 0.95f)) } ?: Metric("cpu", DASH, null))
        s.ram?.let { add(Metric("ram", percent(it), it, hot(it, 0.85f, 0.95f))) }
        s.temp?.let { add(Metric("temp", "$it°C", (it / 100f).coerceIn(0f, 1f), hot(it / 100f, 0.8f, 0.95f))) }
        if (s.down != null && s.up != null) add(Metric("net", "↓ ${rate(s.down)}\n↑ ${rate(s.up)}", null))
        if (s.diskTotal > 0) (s.diskUsed.toFloat() / s.diskTotal).let { add(Metric("disk", percent(it), it, hot(it, 0.9f, 0.97f))) }
        s.battery?.let { add(Metric("battery", "$it%", it / 100f, if (s.charging) 0 else if (it <= 10) 2 else if (it <= 20) 1 else 0, s.charging)) }
    }
}

// ---- the room there is (dp): how many cells across and down ----

data class Grid(val cols: Int, val rows: Int, val header: Boolean, val cellW: Int, val cellH: Int) { val room get() = cols * rows }
const val HEADER = 28
const val PAD = 12

// n cells of at least minW × minH, in as few rows as fill the widget well; the header goes when it would
// leave no row.
fun grid(w: Int, h: Int, n: Int, minW: Int, minH: Int): Grid {
    val iw = (w - 2 * PAD).coerceAtLeast(1)
    val header = h - 2 * PAD - HEADER >= minH
    val ih = (h - 2 * PAD - if (header) HEADER else 0).coerceAtLeast(1)
    val maxCols = (iw / minW).coerceAtLeast(1)
    val maxRows = (ih / minH).coerceAtLeast(1)
    val want = n.coerceIn(1, maxCols * maxRows)
    val rows = ((want + maxCols - 1) / maxCols).coerceIn(1, maxRows)
    // Room to spare below: more rows of fewer, taller than wide is fine for a graph.
    val use = (rows..maxRows).lastOrNull { r -> want >= r * 2 && ih / r >= minH * 1.4 } ?: rows
    val cols = (want + use - 1) / use
    return Grid(cols, use, header, iw / cols, ih / use)
}

// ---- Unlock ----

enum class UnlockState { NO_FINGERPRINT, OFF_HERE, NOT_PRO, NOT_ADDED, KEY_LOST, OFF_THERE, LOCKED, UNLOCKED }

// Only for a computer that is connected. said: it answered (unlock.state); set, allowed: this phone is
// added there and may unlock it now; key: this phone still holds that key.
fun unlockState(supported: Boolean, on: Boolean, said: Boolean, set: Boolean, allowed: Boolean, locked: Boolean, key: Boolean): UnlockState = when {
    !supported -> UnlockState.NO_FINGERPRINT
    !on -> UnlockState.OFF_HERE
    !said -> UnlockState.NOT_PRO
    !set -> UnlockState.NOT_ADDED
    !key -> UnlockState.KEY_LOST
    !allowed -> UnlockState.OFF_THERE
    locked -> UnlockState.LOCKED
    else -> UnlockState.UNLOCKED
}

// ---- the words for what can change behind the widget's back ----
//
// Android may end TwinDesk at any time, and then the last picture stays, for hours or days, with nothing left
// to correct it (no timer or alarm for that: docs/widgets.md). So nothing that needs a session is said in
// the present: it is in the past, with its date and time. Always the date, also today's: a picture that
// stays over midnight can't add it later. "Not connected" may stand as it is: without TwinDesk running it's true.

// time: "Dec 23, 14:05". The time comes first, so a narrow widget never cuts it off.
fun dated(time: String, text: String, oneLine: Boolean) = listOf(time, text).filter { it.isNotEmpty() }.joinToString(if (oneLine) ", " else "\n")
fun connectedAt(time: String, wide: Boolean) = if (wide) tr("Connected {time}", "time" to time) else time
fun readAt(time: String, wide: Boolean) = if (time.isEmpty()) tr("Tap to read") else if (wide) tr("Read {time}", "time" to time) else time
fun playedAt(playing: Boolean, time: String, artist: String) = dated(if (playing) tr("Played {time}", "time" to time) else tr("Paused {time}", "time" to time), artist, true)

fun unlockTitle(s: UnlockState) = when (s) {
    UnlockState.LOCKED -> tr("Was locked")
    UnlockState.UNLOCKED -> tr("Was unlocked")
    else -> tr("Wasn’t available")
}
// off: the computer's own reason (OFF_THERE).
fun unlockReason(s: UnlockState, name: String, off: String) = when (s) {
    UnlockState.LOCKED, UnlockState.UNLOCKED -> tr("Tap to check and unlock with your fingerprint")
    UnlockState.NO_FINGERPRINT -> tr("This phone has no fingerprint set up")
    UnlockState.OFF_HERE -> tr("Turn on Biometric unlock in General › Unlock")
    UnlockState.NOT_PRO -> tr("Requires TwinDesk Professional (free)")
    UnlockState.NOT_ADDED -> tr("Computer: Phone unlock › Add a device")
    UnlockState.KEY_LOST -> tr("Key lost. Add this phone again on {name}.", "name" to name)
    UnlockState.OFF_THERE -> tr(off.ifEmpty { "Not available right now" })
}

// Without its session: a title and a line.
fun awayWords(l: LinkView, name: String, time: String): Pair<String, String> = when (l.state) {
    LinkState.NONE -> tr("No computer paired") to tr("Tap to pair one")
    LinkState.GONE -> tr("Not paired any more") to tr("Tap to choose a computer")
    LinkState.CLOSED -> tr("TwinDesk is closed") to tr("Tap to connect to {name}", "name" to name)
    LinkState.CONNECTING -> tr("{name} not connected", "name" to name) to tr("Tried to connect {time}", "time" to time)
    LinkState.OTHER -> tr("{name} not connected", "name" to name) to tr("Tap to switch to it")
    else -> tr("{name} not connected", "name" to name) to tr("Tap to connect")
}

// ---- Quick actions ----

object WidgetActs {
    val ALL = listOf("lock", "sleep", "wake", "ring", "mute", "voldown", "volup", "media", "touchpad", "screen", "deck", "clip", "files", "photo", "dnd")
    val DEFAULT = listOf("lock", "ring", "touchpad", "screen", "mute", "clip", "files", "dnd")
    val SEND = listOf("files", "clip", "photo")
    // A tap opens something here (an activity); the rest happen on the computer.
    val OPENS = setOf("touchpad", "screen", "deck", "clip", "files", "photo")
    const val TILE = "deck:"
    const val MAX = 24

    private val TILE_ID = Regex("^deck:[A-Za-z0-9_-]{1,64}$")
    fun known(id: String) = id in ALL || TILE_ID.matches(id)
    fun parse(v: String): List<String> = v.split(',').filter(::known).distinct().take(MAX)

    // Works now: Wake only while it is away, everything else only while connected and where the computer can.
    // can: what its dev.state says (null: it said nothing yet).
    fun ready(id: String, link: LinkView, can: Set<String>?, wakes: Boolean, deck: Boolean, tile: Boolean): Boolean = when {
        id == "wake" -> wakes && !link.on && link.state != LinkState.NONE && link.state != LinkState.GONE
        !link.on -> false
        id == "lock" || id == "sleep" || id == "ring" || id == "dnd" -> can?.contains(id) == true
        id == "mute" || id == "volup" || id == "voldown" -> can?.contains("volume") == true
        id == "deck" -> deck
        id.startsWith(TILE) -> tile
        else -> true
    }

    // The new level for a volume step from the last one known; mute goes to 0 and back to before.
    fun volume(id: String, now: Float, before: Float): Float = when (id) {
        "volup" -> now + 0.1f
        "voldown" -> now - 0.1f
        else -> if (now > 0.001f) 0f else before.takeIf { it > 0.001f } ?: 0.3f
    }.coerceIn(0f, 1f)
}

// ---- Wake over the network ----

object MagicPacket {
    private val MAC = Regex("^[0-9a-f]{2}(:[0-9a-f]{2}){5}$")
    fun macs(list: List<String>) = list.map { it.lowercase() }.filter { MAC.matches(it) && it != "00:00:00:00:00:00" }.distinct().take(8)
    fun of(mac: String): ByteArray {
        val m = mac.split(':').map { it.toInt(16).toByte() }.toByteArray()
        return ByteArray(6) { -1 } + ByteArray(16 * 6) { m[it % 6] }
    }
}
