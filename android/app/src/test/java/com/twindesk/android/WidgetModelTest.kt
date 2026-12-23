// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The home screen widgets' rules (WidgetModel.kt): what they say of the connection, when the computer is
// asked for its numbers, that an old number is never shown, and when Unlock is offered.
package com.twindesk.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.util.Locale

class WidgetModelTest {
    private val pcs = listOf("a" to "Desk", "b" to "Laptop")
    @Before fun english() = Locale.setDefault(Locale.US)

    // ---- the connection ----
    private fun link(chosen: String = "", on: Pair<String, String>? = null, dialing: String = "", exited: Boolean = false, paired: List<Pair<String, String>> = pcs) =
        linkView(chosen, paired, on, dialing, exited)

    @Test fun anyComputerFollowsTheSession() {
        assertEquals(LinkView(LinkState.ON, "b", "Laptop"), link(on = "b" to "Laptop"))
        assertEquals(LinkView(LinkState.AWAY, "a", "Desk"), link())
        assertEquals(LinkView(LinkState.CONNECTING, "b", "Laptop"), link(dialing = "b"))
        assertEquals(LinkState.CLOSED, link(exited = true).state)
        assertEquals(LinkState.NONE, link(paired = emptyList()).state)
    }

    @Test fun aChosenComputerIsNeverAnother() {
        assertEquals(LinkView(LinkState.OTHER, "a", "Desk", "Laptop"), link("a", on = "b" to "Laptop"))
        assertEquals(LinkState.ON, link("a", on = "a" to "Desk").state)
        assertEquals(LinkState.AWAY, link("a", dialing = "b").state)
        assertEquals(LinkState.GONE, link("x", on = "b" to "Laptop").state)
        assertEquals(LinkState.GONE, link("x").state)
    }

    // ---- when it asks: a tap, not more often than ASK_MS ----
    @Test fun oneAskToATap() {
        assertTrue(mayAsk(true, true, 50_000, 0))
        assertFalse("no session", mayAsk(false, true, 50_000, 0))
        assertFalse("an older TwinDesk", mayAsk(true, false, 50_000, 0))
        assertFalse(mayAsk(true, true, 51_000, 50_000))
        assertTrue(mayAsk(true, true, 52_000, 50_000))
        assertTrue("the clock went back", mayAsk(true, true, 10_000, 50_000))
        // Tapped ten times a second for a minute: thirty.
        var asked = 0L; var n = 0
        for (t in 100_000L until 160_000L step 100) if (mayAsk(true, true, t, asked)) { asked = t; n++ }
        assertEquals(30, n)
    }

    // ---- the numbers ----
    private val sample = PerfSample(100_000, 0.42f, 0.86f, 16_000_000_000, 61, 200, 400, 1_500_000, 900, 15, false)

    @Test fun showsWhatIsKnown() {
        val m = metrics(sample)
        assertEquals(listOf("cpu", "ram", "temp", "net", "disk", "battery"), m.map { it.id })
        assertEquals(listOf("42%", "86%", "61°C", "↓ 1.5 MB/s\n↑ 900 B/s", "50%", "15%"), m.map { it.value })
        assertEquals(listOf(0, 1, 0, 0, 0, 1), m.map { it.level })
        assertEquals("not known: not listed", listOf("cpu", "ram"), metrics(PerfSample(100_000, 0.1f, 0.2f)).map { it.id })
        assertEquals("charging isn't low", 0, metrics(sample.copy(charging = true)).last().level)
        assertTrue("before the first tap: dashes", metrics(null).all { it.value == DASH && it.part == null })
    }

    @Test fun readsTheMessageCarefully() {
        val m = mapOf<String, Any?>("cpu" to 0.5, "ram" to 7, "temp" to 55.0, "battery" to 101, "charging" to true, "disk.used" to 90L, "disk.total" to 80L, "net.down" to -4)
        val s = PerfSample.parse(1, { m[it] }, { o, k -> m["$o.$k"] })
        assertEquals(PerfSample(1, cpu = 0.5f, temp = 55, diskUsed = 80, diskTotal = 80, charging = true), s)
    }

    // ---- the room ----
    @Test fun fitsWhatThereIsRoomFor() {
        val small = grid(110, 56, 7, 76, 40)
        assertEquals(1, small.cols * small.rows); assertFalse(small.header)
        val wide = grid(320, 70, 7, 64, 40)
        assertEquals(1, wide.rows); assertEquals(4, wide.cols)
        val large = grid(320, 260, 7, 84, 52)
        assertTrue(large.header); assertTrue(large.room >= 7)
        for (w in 60..700 step 20) for (h in 40..600 step 20) for (n in 1..24) {
            val g = grid(w, h, n, 72, 60)
            assertTrue("$w×$h $n $g", g.cols >= 1 && g.rows >= 1 && (g.cellW >= 72 || g.cols == 1) && (g.cellH >= 60 || g.rows == 1))
        }
    }

    // ---- a picture that stays after Android ended TwinDesk ----
    private val at = "Dec 23, 14:05"

    @Test fun whatWasSoSaysWhen() {
        assertEquals("Connected Dec 23, 14:05", connectedAt(at, true)); assertEquals(at, connectedAt(at, false))
        assertEquals("Read Dec 23, 14:05", readAt(at, true)); assertEquals(at, readAt(at, false)); assertEquals("Tap to read", readAt("", true))
        assertEquals("Played Dec 23, 14:05, Artist", playedAt(true, at, "Artist"))
        assertEquals("Paused Dec 23, 14:05", playedAt(false, at, ""))
        assertEquals("$at\nDesk", dated(at, "Desk", false)); assertEquals("$at, Desk", dated(at, "Desk", true)); assertEquals(at, dated(at, "", true))
    }

    @Test fun unlockNeverLooksLive() {
        assertEquals("Was locked", unlockTitle(UnlockState.LOCKED)); assertEquals("Was unlocked", unlockTitle(UnlockState.UNLOCKED))
        for (s in UnlockState.entries) {
            assertTrue("$s", unlockTitle(s).startsWith("Was"))
            assertTrue("$s", unlockReason(s, "Desk", "").isNotEmpty())
        }
        assertEquals("the tap finds out, whichever it was", unlockReason(UnlockState.LOCKED, "Desk", ""), unlockReason(UnlockState.UNLOCKED, "Desk", ""))
        assertEquals("Paused here", unlockReason(UnlockState.OFF_THERE, "Desk", "Paused here"))
    }

    // Only what stays true with TwinDesk not running is said without a time.
    @Test fun withoutASession() {
        fun w(s: LinkState) = awayWords(LinkView(s, "a", "Desk", "Laptop"), "Desk", at)
        assertEquals("Desk not connected" to "Tap to connect", w(LinkState.AWAY))
        assertEquals("Desk not connected" to "Tried to connect Dec 23, 14:05", w(LinkState.CONNECTING))
        assertEquals("not that the other one is connected", "Desk not connected" to "Tap to switch to it", w(LinkState.OTHER))
        assertEquals("TwinDesk is closed" to "Tap to connect to Desk", w(LinkState.CLOSED))
    }

    // ---- Unlock ----
    @Test fun unlockIsOfferedOnlyWhenItCanWork() {
        fun u(sup: Boolean = true, on: Boolean = true, said: Boolean = true, set: Boolean = true, allowed: Boolean = true, locked: Boolean = true, key: Boolean = true) = unlockState(sup, on, said, set, allowed, locked, key)
        assertEquals(UnlockState.LOCKED, u())
        assertEquals(UnlockState.UNLOCKED, u(locked = false))
        assertEquals(UnlockState.NO_FINGERPRINT, u(sup = false))
        assertEquals(UnlockState.OFF_HERE, u(on = false))
        assertEquals(UnlockState.NOT_PRO, u(said = false))
        assertEquals(UnlockState.NOT_ADDED, u(set = false))
        assertEquals(UnlockState.KEY_LOST, u(key = false))
        assertEquals(UnlockState.OFF_THERE, u(allowed = false))
    }

    // ---- Quick actions ----
    @Test fun actionsNeedTheirComputer() {
        val on = LinkView(LinkState.ON, "a", "Desk"); val away = LinkView(LinkState.AWAY, "a", "Desk")
        fun r(id: String, l: LinkView, can: Set<String>? = setOf("lock", "volume")) = WidgetActs.ready(id, l, can, wakes = true, deck = false, tile = true)
        assertTrue(r("lock", on)); assertFalse(r("lock", away)); assertFalse(r("sleep", on)); assertFalse(r("lock", on, null))
        assertTrue(r("wake", away)); assertFalse(r("wake", on)); assertFalse(r("wake", LinkView(LinkState.GONE)))
        assertFalse(WidgetActs.ready("wake", away, null, wakes = false, deck = false, tile = false))
        assertTrue(r("mute", on)); assertFalse(r("deck", on)); assertTrue(r("deck:t1", on)); assertFalse(r("deck:t1", away))
        assertEquals(listOf("lock", "deck:ab_1-x"), WidgetActs.parse("lock,format c:,deck:ab_1-x,lock,deck:,deck:../x"))
    }

    @Test fun volumeSteps() {
        assertEquals(1f, WidgetActs.volume("volup", 0.95f, 0f), 0f)
        assertEquals(0f, WidgetActs.volume("voldown", 0.05f, 0f), 0f)
        assertEquals(0f, WidgetActs.volume("mute", 0.6f, 0f), 0f)
        assertEquals(0.6f, WidgetActs.volume("mute", 0f, 0.6f), 0f)
        assertEquals(0.3f, WidgetActs.volume("mute", 0f, 0f), 0f)
    }

    @Test fun magicPacket() {
        val p = MagicPacket.of("aa:bb:cc:dd:ee:ff")
        assertEquals(102, p.size)
        assertTrue(p.take(6).all { it == (-1).toByte() })
        assertEquals("aabbccddeeff", p.copyOfRange(96, 102).hex())
        assertEquals(listOf("aa:bb:cc:dd:ee:ff"), MagicPacket.macs(listOf("AA:BB:CC:DD:EE:FF", "aa:bb:cc:dd:ee:ff", "00:00:00:00:00:00", "nope")))
    }
}
