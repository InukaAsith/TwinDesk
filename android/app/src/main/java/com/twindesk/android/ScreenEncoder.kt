// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A screen of this phone, encoded and sent to the computer: over TdStream (docs/tdstream.md) while it gets through, else one after the
// other on a connection (next()). Mirror.kt's, with the capture grant, and PhoneServer.kt's, started through adb. What goes out either
// way are 12-byte heads and the encoder's H.264, as the computer's phone window takes them (native/engine/packets.h).
package com.twindesk.android

import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.os.Process
import android.os.SystemClock
import android.util.Log
import android.view.Surface
import java.nio.ByteBuffer
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong

class ScreenEncoder(private val of: Of) {
    // turned: quarter turns the screen's picture still needs, as an app's own display draws its content sideways.
    class Size(val w: Int, val h: Int, val dpi: Int, val turned: Int = 0)
    interface Of {
        val maxSize: Int // the longer side; 0: as it is
        val bitrate: Int
        val fps: Int
        fun size(): Size // upright
        fun show(into: Surface, w: Int, h: Int, dpi: Int) // the screen, drawn into it from now on. Its own size when it's turned
        fun hide() // into nothing
        fun sized(w: Int, h: Int, sw: Int, sh: Int) // the picture's and the screen's
        fun failed(e: Throwable) // on any thread
        fun told(b: ByteArray) {} // the computer said it over TdStream. On a thread of its own, and soon done
    }

    @Volatile var running = false; private set
    @Volatile var connection = false // may pictures wait for next()? They do while TdStream carries none
    @Volatile private var line = 0L
    @Volatile private var up = false // the computer is heard there
    @Volatile private var way = NONE
    @Volatile private var lost = true // the way is a new one: nothing before its key frame is of any use
    private var opened = 0L
    private var codec: MediaCodec? = null
    private var surface: Surface? = null
    private var gate: EncodeGate? = null
    private var encoder: Thread? = null
    private var rate = 0
    @Volatile private var head = ByteArray(0) // the picture's size and the decoder's setup, before each key frame
    private val queue = LinkedBlockingQueue<ByteArray>()
    private val queued = AtomicLong(0)
    private val said = LongArray(2)
    @Volatile private var gen = 0 // encoder generation: a rotation makes a new one
    private var steering: HandlerThread? = null
    private var ears: Thread? = null

    // TdStream with this key, one no other stream ever had: our port, or 0. Before start().
    fun open(key: ByteArray): Int {
        val most = of.bitrate
        line = TdNative.shareOpen(key, of.fps, most, minOf(most, 500_000), most)
        opened = SystemClock.elapsedRealtime()
        return if (line == 0L) 0 else TdNative.sharePort(line)
    }

    // ms without a word from the computer on TdStream.
    fun silent(): Long {
        val h = line
        if (h == 0L) return Long.MAX_VALUE
        val s = LongArray(2)
        TdNative.shareStats(h, s)
        return if (s[1] < 0) SystemClock.elapsedRealtime() - opened else s[1]
    }
    val heard get() = up

    fun start() {
        if (running) return
        running = true
        way = NONE; lost = true; up = false
        queue.clear(); queued.set(0)
        try { encode() } catch (e: Throwable) { stop(); throw e }
        val h = line
        if (h != 0L) ears = Thread({
            runCatching { Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_DISPLAY) }
            while (line == h) TdNative.shareHeard(h, 200)?.let { of.told(it) }
        }, "td-mirror-ears").apply { start() }
        steering = HandlerThread("td-mirror-steer").apply { start(); Handler(looper).let { it.post(Steer(it)) } }
    }

    // The screen turned or changed its size.
    fun again() { if (running) encode() }

    fun stop() {
        val was = running
        running = false
        steering?.quit(); runCatching { steering?.join(500) }
        steering = null
        if (was) runCatching { of.hide() }
        stopEncoder()
        val h = line
        line = 0L
        val e = ears
        ears = null
        runCatching { e?.join(2000) }
        if (h != 0L && e?.isAlive != true) TdNative.shareClose(h) // still in there: kept, rather than taken away under it
        queue.clear(); queued.set(0)
    }

    fun sync() {
        runCatching { codec?.setParameters(Bundle().apply { putInt(MediaCodec.PARAMETER_KEY_REQUEST_SYNC_FRAME, 0) }) }
    }

    // For the connection: what's to be sent next, or null after that long. more(): is there any behind it?
    fun next(ms: Long): ByteArray? = queue.poll(ms, TimeUnit.MILLISECONDS)?.also { queued.addAndGet(-it.size.toLong()) }
    fun more() = !queue.isEmpty()

    // The encoder follows the line, ten times a second.
    private inner class Steer(private val on: Handler) : Runnable {
        override fun run() {
            val h = line
            if (!running || h == 0L) return
            TdNative.shareStats(h, said)
            up = said[1] in 0..3000
            val now = if (way == LINE) said[0].toInt() else of.bitrate
            if (kotlin.math.abs(now - rate) > rate / 12) {
                rate = now
                runCatching { codec?.setParameters(Bundle().apply { putInt(MediaCodec.PARAMETER_KEY_VIDEO_BITRATE, now) }) }
            }
            on.postDelayed(this, if (up) 100 else 20)
        }
    }

    // Room for a picture? On the gate's thread. A key frame is asked of the encoder just before the picture it's for.
    private fun may(): Boolean {
        val h = line
        val now = if (h != 0L && up) LINE else if (connection) QUEUE else NONE
        if (now == NONE) return false
        if (now != way) { lost = true; way = now }
        return if (now == LINE) when (TdNative.shareNext(h)) { 0 -> false; 2 -> { sync(); true } else -> { if (lost) sync(); true } }
        else (queued.get() <= mostQueued() / 2).also { if (it && lost) sync() }
    }

    private fun encode() {
        stopEncoder()
        val s = of.size()
        val long = maxOf(s.w, s.h)
        val want = of.maxSize.let { if (it in 1 until long) it else minOf(long, 1920) }
        var w = 0; var h = 0
        var c: MediaCodec? = null
        for (target in listOf(want, 1600, 1280)) { // some encoders take only up to their own size
            if (target > want) continue
            val scale = target.toDouble() / long
            w = (Math.round(s.w * scale / 16.0) * 16).toInt().coerceAtLeast(16)
            h = (Math.round(s.h * scale / 16.0) * 16).toInt().coerceAtLeast(16)
            c = runCatching { configure(w, h, true) }.getOrNull() ?: runCatching { configure(w, h, false) }.getOrNull()
            if (c != null) break
        }
        val codec = c ?: throw IllegalStateException("The phone’s video encoder didn’t start")
        val input = codec.createInputSurface()
        codec.start()
        this.codec = codec
        surface = input
        lost = true
        rate = of.bitrate
        head = sessionPacket(w, h)
        // Without the graphics for it: the screen straight into the encoder, and only the connection, which can wait.
        val sideways = s.turned % 2 == 1
        val (tw, th) = if (sideways) h to w else w to h
        val pace = EncodePace(of.fps)
        gate = runCatching { EncodeGate(input, w, h, tw, th, s.turned, pace, ::may) { e -> if (running) of.failed(e) } }
            .onFailure { Log.w("TwinDesk", "mirror: ${it.message}") }.getOrNull()
        if (gate == null) {
            if (s.turned != 0) throw IllegalStateException("The phone’s graphics didn’t start")
            way = QUEUE
        }
        of.show(gate?.surface ?: input, tw, th, s.dpi)
        of.sized(w, h, s.w, s.h)
        val my = ++gen
        encoder = Thread({ drain(codec, my, pace) }, "td-mirror-enc").apply { start() }
    }

    // quick: each picture out at once, none held back. An encoder may refuse what it doesn't know.
    private fun configure(w: Int, h: Int, quick: Boolean): MediaCodec {
        val f = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, w, h).apply {
            setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
            setInteger(MediaFormat.KEY_BIT_RATE, of.bitrate)
            setInteger(MediaFormat.KEY_FRAME_RATE, of.fps)
            setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 10)
            setLong(MediaFormat.KEY_REPEAT_PREVIOUS_FRAME_AFTER, 100_000) // a still screen still sends now and then
            setFloat(MediaFormat.KEY_MAX_FPS_TO_ENCODER, of.fps * 1.5f) // the gate keeps the rate; what it lets through mustn't be left out here
            if (quick) { setInteger(MediaFormat.KEY_LATENCY, 1); setInteger(MediaFormat.KEY_PRIORITY, 0); if (of.fps > 60) setInteger(MediaFormat.KEY_OPERATING_RATE, of.fps) }
        }
        val c = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
        try {
            c.configure(f, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        } catch (e: Exception) {
            c.release(); throw e
        }
        return c
    }

    private fun stopEncoder() {
        gen++
        gate?.close(); gate = null
        val c = codec ?: return
        codec = null
        runCatching { encoder?.join(300) }
        encoder = null
        runCatching { c.stop() }
        runCatching { c.release() }
        runCatching { surface?.release() }
        surface = null
    }

    private fun drain(c: MediaCodec, my: Int, pace: EncodePace) {
        runCatching { Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_DISPLAY) }
        val info = MediaCodec.BufferInfo()
        while (running && gen == my) {
            val i = try { c.dequeueOutputBuffer(info, 100_000) } catch (e: Exception) { break }
            if (i < 0) continue
            if (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0) pace.came(info.presentationTimeUs)
            try {
                if (info.size > 0) c.getOutputBuffer(i)?.let { picture(it, info) }
            } finally {
                runCatching { c.releaseOutputBuffer(i, false) }
            }
        }
    }

    private fun picture(buf: ByteBuffer, info: MediaCodec.BufferInfo) {
        if (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0) {
            head = head.copyOf(12) + frameHead(0, true, false, info.size) + bytes(buf, info)
            return
        }
        val key = info.flags and MediaCodec.BUFFER_FLAG_KEY_FRAME != 0
        if (lost && !key) return
        val own = frameHead(info.presentationTimeUs, false, key, info.size)
        val before = if (key) head + own else own
        val h = line
        if (way == LINE && h != 0L) {
            lost = false
            TdNative.sharePush(h, info.presentationTimeUs, key, before, buf, info.offset, info.size)
        } else if (way == QUEUE) {
            // Late pictures are worse than none: behind by too much, skip to the next key frame, asked for now.
            if (!key && queued.get() > mostQueued()) { lost = true; return sync() }
            lost = false
            val p = before + bytes(buf, info)
            queued.addAndGet(p.size.toLong())
            queue.offer(p)
        }
    }
    private fun bytes(buf: ByteBuffer, info: MediaCodec.BufferInfo): ByteArray {
        val d = ByteArray(info.size)
        buf.position(info.offset); buf.get(d)
        return d
    }

    // A fifth of a second of picture, and never less than one large one.
    private fun mostQueued() = (of.bitrate / 8L / 5).coerceIn(256L * 1024, 3L * 1024 * 1024)

    companion object {
        private const val NONE = 0
        private const val LINE = 1
        private const val QUEUE = 2

        fun sessionPacket(w: Int, h: Int): ByteArray =
            ByteBuffer.allocate(12).put(0, 0x80.toByte()).putInt(4, w).putInt(8, h).array()

        fun frameHead(ptsUs: Long, config: Boolean, key: Boolean, size: Int): ByteArray {
            var flags = ptsUs.coerceAtLeast(0) and ((1L shl 61) - 1)
            if (config) flags = flags or (1L shl 62)
            if (key) flags = flags or (1L shl 61)
            return ByteBuffer.allocate(12).putLong(flags).putInt(size).array()
        }

        fun framePacket(ptsUs: Long, config: Boolean, key: Boolean, data: ByteArray): ByteArray = frameHead(ptsUs, config, key, data.size) + data
    }
}
