// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Random

class EncodePaceTest {
    private class Got(val fps: Double, val oldest: Double) // ms between the screen drawing a picture and it being encoded, the worst

    // Four seconds of a screen with that many pictures a second, and an encoder that takes `each` us for one and works on `beside` at once;
    // it gives none out before `holds` more are in.
    private fun run(screen: Int, fps: Int, each: Long, beside: Int = 1, holds: Int = 0): Got {
        val r = Random(7)
        val pace = EncodePace(fps)
        class In(val at: Long, val drawn: Long, val done: Long)
        val inside = ArrayList<In>()
        val free = LongArray(beside)
        var fresh = -1L; var look = 0L; var out = 0; var oldest = 0L; var n = 0
        var next = 0L
        for (now in 0L until 4_000_000L step 100) {
            if (now >= next) { fresh = now; look = now; n++; next = n * 1_000_000L / screen + r.nextInt(1600) }
            while (inside.size > holds && inside[0].done <= now) {
                val p = inside.removeAt(0)
                pace.came(p.at)
                if (now > 1_000_000) { out++; oldest = maxOf(oldest, now - p.drawn) }
            }
            if (fresh < 0 || now < look) continue
            val w = pace.wait(now)
            if (w > 0) { look = now + (w + 999) / 1000 * 1000; continue }
            pace.went(now)
            val k = free.indices.minByOrNull { free[it] }!!
            free[k] = maxOf(free[k], now) + each
            inside += In(now, fresh, free[k])
            fresh = -1
        }
        return Got(out / 3.0, oldest / 1000.0)
    }
    private fun check(g: Got, fps: ClosedFloatingPointRange<Double>, ms: Double) =
        assertTrue("${g.fps} a second, ${g.oldest} ms", g.fps in fps && g.oldest <= ms)

    @Test fun `as many as asked for`() {
        check(run(120, 120, 6_000), 117.0..121.0, 15.0)
        check(run(120, 60, 6_000), 58.0..62.0, 19.0)
        check(run(90, 60, 6_000), 57.0..62.0, 19.0)
        check(run(60, 120, 6_000), 59.0..61.0, 9.0)
        check(run(120, 120, 14_000, beside = 2), 115.0..121.0, 27.0) // slow for one, but two at a time
    }
    @Test fun `an encoder that can't keep up gets the newest, and no queue`() {
        check(run(120, 120, 12_000), 80.0..84.0, 49.0) // unpaced: as old as its queue is long
        check(run(120, 60, 25_000), 38.0..41.0, 62.0)
    }
    @Test fun `one that holds some back doesn't stop it`() {
        check(run(60, 60, 5_000, holds = 2), 58.0..61.0, 60.0)
        check(run(120, 120, 5_000, holds = 3), 115.0..121.0, 45.0)
    }
}
