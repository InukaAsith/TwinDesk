// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A plugin page's recording (PageSound.kt) with the device's own microphone and encoder: a part on the way, the whole as Android's own
// player reads it, and one thrown away. No file is left.
package com.twindesk.android

import android.media.MediaDataSource
import android.media.MediaExtractor
import android.media.MediaFormat
import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.nio.ByteBuffer
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

@RunWith(AndroidJUnit4::class)
class PageSoundRealTest {
    private val ctx = InstrumentationRegistry.getInstrumentation().targetContext

    @Test fun aRecording() {
        assertTrue("no microphone here", PageSound.there(ctx) && PageSound.allowed(ctx))
        val parts = LinkedBlockingQueue<ByteArray>()
        val ends = LinkedBlockingQueue<Pair<ByteArray?, String>>()
        val s = PageSound(ctx, { parts.add(it) }) { b, why -> ends.add(b to why) }
        s.start()
        val part = parts.poll(20, TimeUnit.SECONDS)
        assertTrue("no part: ${ends.peek()?.second}", part != null && part[0] == 0xFF.toByte() && part[1] == 0xF1.toByte())
        s.stop()
        val (b, why) = ends.poll(10, TimeUnit.SECONDS) ?: throw AssertionError("it never ended")
        assertEquals("", why)
        val x = MediaExtractor()
        x.setDataSource(object : MediaDataSource() {
            override fun readAt(at: Long, to: ByteArray, off: Int, n: Int): Int { if (at >= b!!.size) return -1; val k = minOf(n.toLong(), b.size - at).toInt(); System.arraycopy(b, at.toInt(), to, off, k); return k }
            override fun getSize() = b!!.size.toLong()
            override fun close() {}
        })
        val f = x.getTrackFormat(0)
        assertEquals(MediaFormat.MIMETYPE_AUDIO_AAC, f.getString(MediaFormat.KEY_MIME)); assertEquals(Aac.RATE, f.getInteger(MediaFormat.KEY_SAMPLE_RATE))
        x.selectTrack(0)
        var n = 0
        while (x.readSampleData(ByteBuffer.allocate(8192), 0) >= 0) { n++; x.advance() }
        assertTrue("$n frames", n >= 2 * Aac.RATE / Aac.FRAME)
        x.release()
    }

    @Test fun thrownAway() {
        val ends = LinkedBlockingQueue<Pair<ByteArray?, String>>()
        val s = PageSound(ctx, null) { b, why -> ends.add(b to why) }
        s.start(); SystemClock.sleep(700); s.cancel("gone")
        val (b, why) = ends.poll(10, TimeUnit.SECONDS) ?: throw AssertionError("it never ended")
        assertNull(b); assertEquals("gone", why)
    }
}
