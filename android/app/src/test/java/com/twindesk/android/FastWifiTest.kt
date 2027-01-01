// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The direct link for big files (FastWifi.kt): when it counts as slower than the router, and the smaller ranges.
package com.twindesk.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class FastWifiTest {
    private val mb = 1024L * 1024

    // before, then `after` bytes a second on the new way: after how many seconds it's given up (-1: never in a minute).
    private fun run(before: Long, after: (Int) -> Long): Int {
        val m = WayMeter()
        var t = 1_000_000L
        repeat(10) { m.add(t, before); t += 1000 }
        m.moved(t, m.speed(t))
        for (i in 0 until 60) { if (after(i) > 0) m.add(t, after(i)); t += 1000; if (m.slower(t)) return i }
        return -1
    }

    @Test fun keptWhenFaster() {
        assertEquals(-1, run(20 * mb) { 60 * mb })
        assertEquals(-1, run(20 * mb) { 19 * mb }) // as good as
        assertEquals(-1, run(20 * mb) { if (it < 8) 5 * mb else 60 * mb }) // slow while it changes over
    }

    @Test fun leftWhenSlower() = assertTrue(run(20 * mb) { 10 * mb } in 10..16)

    @Test fun theEndIsNotSlow() = assertEquals(-1, run(20 * mb) { if (it < 9) 60 * mb else if (it % 3 == 0) 0 else mb })

    @Test fun neverBeforeIt() {
        val m = WayMeter()
        for (i in 0L..60) { m.add(i * 1000, 1); assertFalse(m.slower(i * 1000)) }
    }

    @Test fun smallRanges() {
        for (size in listOf(9 * mb, 100 * mb + 5, 8192 * mb + 1, 100000 * mb + 5)) {
            val l = Fx2.runs(size, emptySet(), true)
            assertEquals(size, l.sumOf { it.len })
            var at = 0L
            for (r in l) { assertEquals(at, r.off); assertEquals(r.i * r.seg, r.off); at += r.len; assertTrue(r.len <= maxOf(16 * mb, Fx2.segSize(size))) }
        }
        assertEquals(4, Fx2.runs(100 * mb, emptySet()).size) // the switch off: as before
    }
}
