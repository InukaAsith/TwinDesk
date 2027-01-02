// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NearTest {
    private val room get() = NearMeter.levels("room", 0).let { NearMeter(it.first, it.second) }
    // Looks, each when the meter says it's due, of three readings at that level (0: nothing heard); returns when the last was.
    private fun NearMeter.feed(from: Long, vararg rssi: Int): Long {
        var t = from
        var at = from
        for (r in rssi) { look(if (r == 0) emptyList() else listOf(r, r, r), t); at = t; t += next() }
        return at
    }

    @Test fun tokenIsTheOneTheComputerMakes() { // the same vector as shared/test/near.js
        val key = ByteArray(32) { it.toByte() }
        assertEquals("1827d5f0822f9d7c46e0bff101052547", NearToken.at(key, 5_900_000L).hex())
        val u = NearToken.uuid(NearToken.at(key, 5_900_000L))
        assertEquals("1827d5f0822f9d7c46e0bff101052547", u.toString().replace("-", ""))
        assertFalse(NearToken.at(key, 1).contentEquals(NearToken.at(key, 2)))
    }

    @Test fun tokensRotateAndOldOnesStopCounting() {
        val key = ByteArray(32) { 7 }
        val c = NearClock(key, 100, left = 60_000, step = 300_000, at = 1_000_000)
        assertEquals(100, c.counter(1_000_000))
        assertEquals(101, c.counter(1_060_000))
        assertEquals(102, c.counter(1_360_000))
        assertEquals(listOf(100L), c.accepted(1_020_000))
        assertEquals("the next one, just before the change", listOf(100L, 101L), c.accepted(1_050_000))
        assertEquals("the last one, just after it", listOf(101L, 100L), c.accepted(1_070_000))
        assertTrue(c.accepts(NearToken.at(key, 100), 1_070_000))
        assertFalse("replayed later", c.accepts(NearToken.at(key, 100), 1_100_000))
        assertFalse("another key", c.accepts(NearToken.at(ByteArray(32), 101), 1_100_000))
    }

    @Test fun nearNeedsTwoReadingsInALook() {
        val m = room
        assertFalse(m.eval(0)); assertEquals("searching", m.why)
        assertFalse("one reading isn't enough", m.look(listOf(-50), 0))
        assertFalse("a no reading isn't a second reading", m.look(listOf(-50, 127), 1))
        assertFalse("nothing heard", m.look(emptyList(), 15_000)); assertEquals("lost", m.why)
        assertFalse("one good of three", m.look(listOf(-50, -95, -95), 30_000)); assertEquals("far", m.why)
        assertTrue("one bad of three", m.look(listOf(-50, -95, -50), 45_000)); assertEquals("signal", m.why)
        assertEquals("127: the radio had no reading", null, NearMeter.median(listOf(127, 127)))
    }

    @Test fun oneBadLookDoesNothing() {
        val m = room
        m.feed(0, -60, -99, -60, 0, -60, -99)
        assertTrue(m.near)
        assertEquals("but it looks again soon", NearMeter.SOON_MS, m.next())
    }

    @Test fun betweenTheTwoLevelsItStaysAsItWas() {
        val m = room
        m.feed(0, -60, *IntArray(12) { -82 }) // under enter (-78), over leave (-86)
        assertTrue("was near, stays near", m.near)
        val far = room
        far.feed(0, -95, *IntArray(12) { -82 })
        assertFalse("was away, stays away", far.near)
        assertEquals("far", far.why)
    }

    @Test fun walkingAwayAndBack() {
        val m = room
        var t = m.feed(0, -60, -60, -60, -60, -60)
        val left = t
        t = m.feed(t + m.next(), -90, -91)
        assertFalse(m.near); assertEquals("far", m.why)
        assertTrue("noticed within 75 s", t - left <= 75_000)
        m.feed(t + m.next(), -60)
        assertTrue(m.near)
        m.feed(t + 60_000, 0, 0)
        assertFalse(m.near); assertEquals("lost", m.why)
    }

    @Test fun aSignalAroundTheEdgeDoesntFlap() {
        val m = room
        m.look(listOf(-70, -70, -70), 0)
        var turns = 0
        for (i in 1..200) { val was = m.near; m.look(if (i % 2 == 0) listOf(-76, -92, -76) else listOf(-84, -90, -88), i * 15_000L); if (m.near != was) turns++ }
        assertEquals(0, turns)
    }

    // The cost: looks in an hour, each a scan of 3 s at most.
    @Test fun itLooksSeldomWhileNothingChanges() {
        fun hour(rssi: Int): Int { val m = room; var t = 0L; var n = 0; while (t < 3_600_000) { m.look(if (rssi == 0) emptyList() else listOf(rssi, rssi, rssi), t); n++; t += m.next() }; return n }
        assertTrue("near: ${hour(-60)}", hour(-60) <= 63)
        assertTrue("near, weak: ${hour(-82)}", hour(-84) <= 123)
        assertTrue("away: ${hour(0)}", hour(0) <= 38)
        assertTrue("never more often than Android allows, with Ble.kt's own", NearMeter.SOON_MS >= 15_000)
    }

    @Test fun notLookedForIsUnknownNotLost() { // a sleeping phone beside the computer: away, but no reason to lock it
        val m = room
        val t = m.feed(0, -60, -60, -60)
        assertTrue(m.eval(t + NearMeter.STALE_MS))
        assertTrue(m.stale(t + NearMeter.STALE_MS + 1))
        assertFalse(m.eval(t + NearMeter.STALE_MS + 1)); assertEquals("searching", m.why)
        assertTrue("back with the next look", m.look(listOf(-60, -60), t + 200_000))
    }

    @Test fun stillNeedsASettledStrongSignal() {
        val m = room
        m.still = true
        m.feed(0, -60)
        assertEquals(15_000L, m.next())
        m.feed(15_000, -60, -60)
        assertEquals(30_000L, m.next())
        m.feed(75_000, -60)
        assertEquals(300_000L, m.next())
        m.feed(375_000, -82)
        assertEquals(30_000L, m.next())
    }

    @Test fun motionStartsTheQuickLooksAgain() {
        val m = room
        val t = m.feed(0, -60, -60, -60, -60)
        m.still = true
        m.moved(t)
        assertFalse(m.still)
        m.feed(t + 1_000, -60)
        assertEquals(15_000L, m.next())
        m.feed(t + 16_000, -60)
        assertEquals(30_000L, m.next())
        m.feed(t + 46_000, -60)
        assertEquals(30_000L, m.next())
        m.feed(t + 76_000, -60)
        assertEquals(60_000L, m.next())
        m.still = true
        assertEquals(300_000L, m.next())
    }

    @Test fun theOldCadenceWithoutAnArmedSensor() {
        val m = room
        assertEquals(15_000L, m.next())
        m.feed(0, -60)
        assertEquals(15_000L, m.next())
        m.feed(15_000, -60, -60)
        assertEquals(30_000L, m.next())
        m.feed(75_000, -60)
        assertEquals(60_000L, m.next())
        m.feed(135_000, -82)
        assertEquals(30_000L, m.next())
        m.feed(165_000, 0, 0, 0, 0, 0, 0)
        assertEquals(60_000L, m.next())
        m.feed(330_000, 0, 0, 0, 0)
        assertEquals(120_000L, m.next())
    }

    @Test fun aStillSignalExpiresIfARefreshIsLateOrTheSensorIsDisarmed() {
        val m = room
        val t = m.feed(0, -60, -60, -60, -60)
        m.still = true
        assertTrue(m.eval(t + 340_000))
        assertTrue(m.stale(t + 340_001))
        m.still = false
        assertFalse(m.eval(t + 340_001))
        assertEquals("searching", m.why)
        val late = room
        late.feed(0, -60, -60, -60, -60)
        late.still = true
        assertFalse(late.eval(t + 340_001))
        assertEquals("searching", late.why)
    }

    @Test fun oneBadStillLookIsFollowedSoon() {
        val m = room
        val t = m.feed(0, -60, -60, -60, -60)
        m.still = true
        m.feed(t + 300_000, 0)
        assertTrue(m.near)
        assertEquals(NearMeter.SOON_MS, m.next())
        m.feed(t + 315_000, 0)
        assertFalse(m.near)
        assertEquals("lost", m.why)
    }

    @Test fun noLookFor100SecondsAfterMotionIsUnknownNotLost() {
        val m = room
        val t = m.feed(0, -60, -60, -60, -60) + 240_000
        m.still = true
        m.moved(t)
        assertTrue(m.eval(t + 100_000))
        assertTrue(m.stale(t + 100_001))
        assertFalse(m.eval(t + 100_001))
        assertEquals("searching", m.why)
    }

    @Test fun leavingAfterBeingStillCanStillLockTheComputer() {
        val input = NearIn("room", beacon = "on")
        for ((rssi, why) in listOf(emptyList<Int>() to "lost", listOf(-90, -90, -90) to "far")) {
            val m = room
            val t = m.feed(0, -60, -60, -60, -60) + 240_000
            m.still = true
            val states = mutableListOf(NearRules.decide(input, m, t))
            m.moved(t)
            states += NearRules.decide(input, m, t)
            m.look(rssi, t + 30_000) // the phone slept after the sensor woke it
            states += NearRules.decide(input, m, t + 30_000)
            assertEquals(15_000L, m.next())
            m.look(rssi, t + 45_000)
            states += NearRules.decide(input, m, t + 45_000)
            assertEquals(List(3) { NearOut(true, "signal") } + NearOut(false, why), states)
        }
    }

    @Test fun motionDoesNotReviveAStaleSignal() {
        val m = room
        val t = m.feed(0, -60, -60, -60, -60) + 340_001
        m.still = true
        m.moved(t)
        assertFalse(m.eval(t))
        assertEquals("searching", m.why)
    }

    @Test fun theDeskFollowsWhatWasMeasured() {
        assertEquals(-56 to -64, NearMeter.levels("desk", -50))
        assertEquals(-62 to -70, NearMeter.levels("desk", 0))
        assertEquals("a nonsense measurement is kept in range", -86 to -94, NearMeter.levels("desk", -120))
        assertEquals(-78 to -86, NearMeter.levels("room", -50))
    }

    @Test fun unknownCountsAsAwayAndSaysWhy() {
        val m = room
        val at = m.feed(0, -50)
        val ok = NearIn("room", beacon = "on")
        assertEquals(NearOut(true, "signal"), NearRules.decide(ok, m, at))
        assertEquals(NearOut(false, "btoff"), NearRules.decide(ok.copy(radio = false), m, at))
        assertEquals(NearOut(false, "permission"), NearRules.decide(ok.copy(allowed = false), m, at))
        assertEquals(NearOut(false, "cant"), NearRules.decide(ok.copy(beacon = "cant"), m, at))
        assertEquals(NearOut(false, "pcbtoff"), NearRules.decide(ok.copy(beacon = "btoff"), m, at))
        assertEquals(NearOut(false, "searching"), NearRules.decide(ok.copy(beacon = ""), m, at))
        assertEquals("an older TwinDesk there", NearOut(false, "update"), NearRules.decide(ok.copy(beacon = "", waited = true), m, at))
        assertEquals(NearOut(true, "here"), NearRules.decide(ok.copy(radio = false, override = true), m, at))
        assertEquals(NearOut(true, "cable"), NearRules.decide(ok.copy(beacon = "", wired = true), m, at))
        assertEquals("the network alone decides there", NearOut(false, "othernet"), NearRules.decide(ok.copy(level = "network"), m, at))
        assertEquals("through its own Bluetooth link, no beacon", NearOut(true, "signal"), NearRules.decide(ok.copy(beacon = "", link = true), m, at))
        assertEquals(NearOut(true, "network"), NearRules.decide(NearIn("network", sameNet = true, radio = false), room, at))
    }

    @Test fun sameNetwork() {
        val nets = listOf(NearRules.Net("wlan0", "192.168.1.20", 24), NearRules.Net("tun0", "100.90.1.2", 10), NearRules.Net("rmnet0", "10.20.3.4", 24))
        assertTrue(NearRules.sameNet("192.168.1.5", nets))
        assertFalse(NearRules.sameNet("192.168.2.5", nets))
        assertFalse("Tailscale", NearRules.sameNet("100.90.1.9", nets))
        assertFalse("mobile data", NearRules.sameNet("10.20.3.9", nets))
        assertFalse("a relay or a Bluetooth pipe", NearRules.sameNet("127.0.0.1", nets))
        assertFalse(NearRules.sameNet(null, nets))
        assertFalse(NearRules.sameNet("pc.local", nets))
    }

    @Test fun whatIsRefusedAndHeld() {
        for (t in listOf("phone.in", "phone.mirror.want", "adb.enable", "call.do", "sms.send", "sms.threads", "notif.reply", "cam.capture")) assertTrue(t, NearGate.refuses(t, true))
        for (t in listOf("phone.mirror.want", "adb.enable", "cam.capture")) assertFalse("stopping $t goes through", NearGate.refuses(t, false))
        for (t in listOf("clip.set", "near.key", "hub.policy", "notif.dismiss", "phone.sound.want", "file.offer")) assertFalse(t, NearGate.refuses(t, true))
        assertTrue(NearGate.holds("notif", "", hold = true, screen = false))
        assertFalse(NearGate.holds("notif", "", hold = false, screen = true))
        assertTrue(NearGate.holds("call.state", "ringing", hold = true, screen = false))
        assertFalse("a call's end is told", NearGate.holds("call.state", "idle", hold = true, screen = true))
        assertTrue(NearGate.holds("sms.new", "", hold = false, screen = true))
        assertFalse(NearGate.holds("near.state", "", hold = true, screen = true))
    }

    // Core's own holder (NearSlot), with its settings and what it would make: a session with everything off.
    @Test fun withEverySwitchOffNoNearIsMade() {
        val flags = HashMap<String, Boolean>()
        var adb = ""
        var made = 0
        val slot = NearSlot({ NearSlot.leftOn({ flags[it] == true }, adb, listOf("pc", "mac")) }) { made++; Any() }
        flags["near.level.pc"] = true // not a switch
        slot.start()
        repeat(100) { assertFalse("sent, and taken, as before", slot.asks { true }) }
        slot.lock(false)?.let { throw AssertionError("made") }
        slot.settle(false)
        assertEquals(0, made)
        assertEquals(null, slot.now)

        flags["near.hold.mac"] = true
        slot.start()
        assertEquals("a switch left on for one computer", 1, made)
        assertTrue(slot.asks { true })
        slot.settle(false)
        assertTrue("still on", slot.now != null)
        flags["near.hold.mac"] = false
        slot.settle(true)
        assertTrue("the computer still locks by it", slot.now != null)
        adb = "{}"
        slot.settle(false)
        assertTrue("wireless debugging still to put back", slot.now != null)
        adb = ""
        slot.settle(false)
        assertEquals("the last one off: gone", null, slot.now)
        assertFalse(slot.asks { true })
        slot.lock(true); slot.lock(true)
        assertEquals("the computer's lock makes one", 2, made)
    }

    @Test fun doNotDisturbAndCalls() {
        val any = DndRules.Policy(calls = true, senders = 0, repeat = false)
        val nobody = DndRules.Caller(contact = false, starred = false, again = false)
        assertTrue("off", DndRules.rings(1, null, null, nobody))
        assertTrue("unknown is off", DndRules.rings(0, null, null, nobody))
        assertFalse("total silence", DndRules.rings(3, true, any, nobody))
        assertFalse("alarms only", DndRules.rings(4, true, any, nobody))
        assertTrue(DndRules.rings(2, null, any, nobody))
        assertTrue("Android's own answer first", DndRules.rings(2, true, null, nobody))
        assertFalse(DndRules.rings(2, false, any, nobody))
        assertFalse("can't tell: silent", DndRules.rings(2, null, null, nobody))
        val stars = DndRules.Policy(calls = true, senders = 2, repeat = true)
        assertFalse(DndRules.rings(2, null, stars, nobody.copy(contact = true)))
        assertTrue(DndRules.rings(2, null, stars, nobody.copy(contact = true, starred = true)))
        assertTrue("called twice", DndRules.rings(2, null, stars, nobody.copy(again = true)))
        assertFalse(DndRules.rings(2, null, DndRules.Policy(false, 0, false), nobody))
    }

    @Test fun numberTypes() {
        assertEquals(listOf("work", "fax"), ContactsDump.phoneTypes(4))
        assertEquals(listOf("cell"), ContactsDump.phoneTypes(2))
        assertEquals(emptyList<String>(), ContactsDump.phoneTypes(0))
        assertEquals(listOf("home"), ContactsDump.placeTypes(1))
    }
}
