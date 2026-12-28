// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.io.File

class FlickPageTest {
    @Test fun videoLengths() {
        assertEquals("0:00", FlickText.length(0))
        assertEquals("0:07", FlickText.length(7_200))
        assertEquals("12:34", FlickText.length(754_000))
        assertEquals("1:02:03", FlickText.length(3_723_000))
    }

    @Test fun chosenFolder() {
        val r = "/storage/emulated/0"
        assertEquals("Download/Work", SaveTo.under("$r/Download/Work", r))
        assertEquals("Download/a/b", SaveTo.under("$r/Download/a/b", r))
        assertNull(SaveTo.under("$r/Download", r))
        assertNull(SaveTo.under("$r/Downloads2/x", r))
        assertNull(SaveTo.under("$r/Pictures", r))
    }

    @Test fun nothingIsOverwritten() {
        val d = kotlin.io.path.createTempDirectory("saveto").toFile()
        try {
            val f = File(d, "in/a.txt")
            assertEquals(f, SaveTo.free(f))
            f.writeText("1")
            assertEquals("a 2.txt", SaveTo.free(f).name)
            SaveTo.free(f).writeText("2")
            assertEquals("a 3.txt", SaveTo.free(f).name)
        } finally { d.deleteRecursively() }
    }
}
