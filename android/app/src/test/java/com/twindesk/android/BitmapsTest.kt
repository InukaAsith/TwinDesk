// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Bitmaps.kt: how far a picture is sampled down so its longest side fits.
package com.twindesk.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class BitmapsTest {
    @Test
    fun smallPicturesAreDecodedWhole() {
        assertEquals(1, Bitmaps.sampleFor(200, 100, Bitmaps.ICON))
        assertEquals(1, Bitmaps.sampleFor(256, 256, Bitmaps.ICON))
    }

    @Test
    fun hugePicturesAreSampledUnderTheLimit() {
        val s = Bitmaps.sampleFor(50_000, 50_000, Bitmaps.ICON)
        assertTrue(50_000 / s <= Bitmaps.ICON)
        assertEquals(256, s)
        assertEquals(2, Bitmaps.sampleFor(8000, 6000, Bitmaps.CLIP))
    }
}
