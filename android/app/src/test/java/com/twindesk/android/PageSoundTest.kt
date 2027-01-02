package com.twindesk.android

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.ByteBuffer
import java.util.Base64

class PageSoundTest {
    // 200 frames of sizes that differ, one of them more than a header's low bits hold.
    private val frames = List(200) { i -> ByteArray(if (i == 7) 700 else 40 + i % 60) { (i * 31 + it).toByte() } }

    @Test fun everyFrameWithItsHeader() {
        val b = Aac.adts(frames)
        var at = 0
        for (f in frames) {
            assertEquals(0xFF, b[at].toInt() and 0xFF); assertEquals(0xF1, b[at + 1].toInt() and 0xFF)
            val n = (b[at + 3].toInt() and 3 shl 11) or (b[at + 4].toInt() and 0xFF shl 3) or (b[at + 5].toInt() and 0xFF shr 5)
            assertEquals(f.size + 7, n); assertArrayEquals(f, b.copyOfRange(at + 7, at + n)); at += n
        }
        assertEquals(b.size, at)
    }

    @Test fun theFileSaysWhereItsSoundIs() {
        val b = Aac.m4a(frames)
        fun find(name: String): Int { for (i in 0..b.size - 4) if (String(b, i, 4, Charsets.ISO_8859_1) == name) return i + 4; error(name) }
        val sizes = find("stsz"); val at = ByteBuffer.wrap(b).getInt(find("stco") + 8)
        assertEquals(frames.size, ByteBuffer.wrap(b).getInt(sizes + 8))
        assertEquals(find("mdat"), at)
        assertArrayEquals(frames.fold(ByteArray(0)) { x, y -> x + y }, b.copyOfRange(at, b.size))
        System.getenv("PAGE_SOUND")?.let { java.io.File(it).writeBytes(b) }
    }

    @Test fun itFitsInOneMessage() {
        val l = ArrayList<ByteArray>()
        var n = 0
        while (Aac.fits(l.size + 1, n + 90)) { l += ByteArray(90); n += 90 }
        for (b in listOf(Aac.m4a(l), Aac.adts(l))) assertTrue(Base64.getEncoder().encodeToString(b).length <= 240000)
        // 45 seconds of it at its rate have room.
        val all = PageSound.SECONDS * Aac.RATE / Aac.FRAME + 3
        assertTrue(Aac.fits(all, PageSound.SECONDS * Aac.BITS / 8 * 5 / 4)); assertFalse(Aac.fits(all, Aac.MOST))
    }
}
