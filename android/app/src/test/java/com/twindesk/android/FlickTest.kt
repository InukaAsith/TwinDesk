// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Where a flick leaves the screen (Flick.kt), on a 1000 × 2000 px screen at 2 px/dp: 1600 px/s is a flick.
package com.twindesk.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class FlickTest {
    private fun off(x: Int, y: Int, vx: Int, vy: Int) = Flick.off(x.toFloat(), y.toFloat(), vx.toFloat(), vy.toFloat(), 1000f, 2000f, 2f)

    @Test fun straight() {
        assertEquals(Flick.Off("top", 0.3f), off(300, 1000, 0, -3000))
        assertEquals(Flick.Off("bottom", 0.3f), off(300, 1000, 0, 3000))
        assertEquals(Flick.Off("left", 0.75f), off(500, 1500, -3000, 0))
        assertEquals(Flick.Off("right", 0.75f), off(500, 1500, 3000, 0))
    }

    @Test fun slanted() {
        assertEquals(Flick.Off("top", 0.75f), off(500, 500, 1500, -3000)) // 250 px right on its way up 500
        assertEquals("right", off(900, 1000, 2000, -2000)!!.side)
    }

    @Test fun corner() {
        val o = off(500, 500, 3000, -3000)!!
        assertEquals(1f, if (o.side == "top") o.at else 1 - o.at, 0.001f)
    }

    @Test fun putDown() {
        assertNull(off(500, 1000, 0, 0))
        assertNull(off(500, 1000, 700, 700)) // slow
        assertNull(off(80, 1000, 0, 0)) // 40 dp from the side
    }

    @Test fun letGoAtTheSide() {
        assertEquals(Flick.Off("left", 0.5f), off(20, 1000, 0, 0))
        assertEquals(Flick.Off("bottom", 0.5f), off(500, 2100, 0, 0)) // past it
    }

    @Test fun theOtherSide() = assertEquals(listOf("right", "left", "bottom", "top"), listOf("left", "right", "top", "bottom").map { Flick.opposite(it) })

    // It begins as the held picture's side reaches the screen's, not for one only lifted near it (2 px to a dp).
    @Test
    fun beginsAsThePictureReachesTheSide() {
        assertEquals(listOf(true, true, false, false), listOf(Flick.begins(160f, 400f, 2f), Flick.begins(60f, 60f, 2f), Flick.begins(130f, 135f, 2f), Flick.begins(200f, 600f, 2f)))
    }
}
