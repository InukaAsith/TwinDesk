// The Library page's small rules (Library.kt): which plugin knows phones, and times as they are read.
package com.twindesk.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LibraryTest {
    @Test fun versionsByNumbers() {
        for (v in listOf("2.1.0", "2.1.1", "2.10.0", "3.0")) assertTrue(v, Library.atLeast(v, "2.1.0"))
        for (v in listOf("2.0.3", "2.0.10", "1.9.9", "2", "x", "")) assertFalse(v, Library.atLeast(v, "2.1.0"))
    }

    @Test fun times() {
        assertEquals("0:00", Library.time(-3.0)); assertEquals("0:09", Library.time(9.9)); assertEquals("3:07", Library.time(187.0)); assertEquals("1:02:05", Library.time(3725.0))
    }
}
