// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This TV's screen on the computer without wireless debugging (Mirroring › Native; the computer's
// side is shared/nativescreen.js). Android's MediaProjection capture drawn into the hardware H.264
// encoder, streamed over HTTPS on the session's port (POST /twindesk/mirror, certificate pinned)
// in scrcpy's 12-byte packets, so the computer's phoneview window decodes it directly.
// Input (mouse, keyboard, D-pad, Back, Home) comes back as phone.in (InputService, Accessibility).
package com.twindesk.tv

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.util.DisplayMetrics
import android.util.Log
import android.view.Display
import android.view.Surface
import com.twindesk.android.Proto
import com.twindesk.android.msg
import okhttp3.Call
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody
import okio.BufferedSink
import org.json.JSONObject
import java.nio.ByteBuffer
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong

class TvMirror(private val tv: Tv) {
    @Volatile var wanted = false; private set
    @Volatile var key = ""; private set
    @Volatile var maxSize = 0; private set
    @Volatile var bitrate = 8_000_000; private set
    @Volatile var fps = 60; private set
    @Volatile var error = ""; private set
    // The picture's size and the screen's (phone.in's pixels), while it runs.
    @Volatile var size = intArrayOf(0, 0, 0, 0)

    val on get() = MirrorService.running?.screenOn == true

    fun onClosed() {
        wanted = false
        key = ""
        error = ""
        MirrorService.stop(tv.ctx)
        tv.changed()
    }

    fun onMessage(t: String, m: JSONObject): Boolean {
        if (t != Proto.T.PHONE_MIRROR_WANT) return false
        val on = m.optBoolean("on")
        if (on && m.optBoolean("sync")) { MirrorService.running?.syncFrame(); return true }
        if (on) {
            maxSize = m.optInt("maxSize", 0).coerceIn(0, 4096)
            bitrate = m.optInt("bitrate", 8_000_000).coerceIn(500_000, 40_000_000)
            fps = m.optInt("fps", 60).coerceIn(10, 60)
        }
        want(on, m.optString("key").take(64))
        return true
    }

    private fun want(v: Boolean, k: String) {
        if (v && k.isNotEmpty() && k != key && wanted) {
            key = k
            MirrorService.running?.restartScreen()
            return
        }
        if (v == wanted) { tell(); return }
        wanted = v
        if (v) key = k
        error = ""
        val svc = MirrorService.running
        when {
            !v -> svc?.pauseScreen()
            svc != null -> svc.update()
            else -> startConsent(tv.ctx)
        }
        tell()
        tv.changed()
    }

    fun startConsent(ctx: Context) {
        val intent = Intent(ctx, MirrorConsentActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        runCatching { ctx.startActivity(intent) }.onFailure { failed(it.message ?: "couldn’t open screen capture prompt") }
    }

    fun stop() {
        wanted = false
        key = ""
        error = ""
        MirrorService.stop(tv.ctx)
        tell()
        tv.changed()
    }

    fun openOnComputer() {
        if (tv.link.connected) tv.send(msg(Proto.T.PHONE_MIRROR, "open" to true))
    }

    fun failed(why: String) {
        error = why
        tell()
        tv.changed()
    }

    fun tell() {
        if (!tv.link.connected) return
        val s = size
        tv.send(msg(
            Proto.T.PHONE_MIRROR_STATE,
            "on" to on,
            "waiting" to (wanted && MirrorService.running == null),
            "error" to error,
            "w" to s[0],
            "h" to s[1],
            "sw" to s[2],
            "sh" to s[3],
            "key" to key,
        ))
    }
}

class MirrorConsentActivity : Activity() {
    @Suppress("DEPRECATION")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val mpm = getSystemService(MediaProjectionManager::class.java)
        runCatching { startActivityForResult(mpm.createScreenCaptureIntent(), 1) }.onFailure {
            Tv.get(this).mirror.failed(it.message ?: "couldn’t ask to share the screen")
            finish()
        }
    }

    @Suppress("DEPRECATION")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        val tv = Tv.get(this)
        if (requestCode == 1 && resultCode == RESULT_OK && data != null) {
            MirrorService.start(this, resultCode, data)
        } else if (tv.mirror.wanted) {
            tv.mirror.failed("Screen sharing wasn’t allowed on the TV")
        }
        finish()
    }
}

class MirrorService : Service() {
    companion object {
        @Volatile var running: MirrorService? = null; private set
        private const val EXTRA_CODE = "code"
        private const val EXTRA_DATA = "data"

        fun start(ctx: Context, code: Int, data: Intent) {
            val intent = Intent(ctx, MirrorService::class.java)
                .putExtra(EXTRA_CODE, code)
                .putExtra(EXTRA_DATA, data)
            runCatching {
                if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(intent) else ctx.startService(intent)
            }.onFailure { Tv.get(ctx).mirror.failed(it.message ?: "couldn’t start screen sharing") }
        }

        fun stop(ctx: Context) {
            runCatching { ctx.stopService(Intent(ctx, MirrorService::class.java)) }
        }
    }

    private val main = Handler(Looper.getMainLooper())
    private var projection: MediaProjection? = null
    private var streamer: TvScreenStreamer? = null
    val screenOn get() = streamer?.running == true

    override fun onBind(intent: Intent?): IBinder? = null

    @Suppress("DEPRECATION")
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val tv = Tv.get(this)
        val nm = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= 26) {
            nm.createNotificationChannel(NotificationChannel("mirror", "Screen sharing", NotificationManager.IMPORTANCE_LOW))
        }
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val hostName = tv.link.host?.name ?: "your computer"
        val n = (if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, "mirror") else Notification.Builder(this).setPriority(Notification.PRIORITY_LOW))
            .setSmallIcon(R.drawable.ic_stat)
            .setContentTitle("Sharing TV screen to $hostName")
            .setContentIntent(open)
            .setOngoing(true)
            .build()
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(2, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
        } else {
            startForeground(2, n)
        }

        val code = intent?.getIntExtra(EXTRA_CODE, Activity.RESULT_CANCELED) ?: Activity.RESULT_CANCELED
        val data = if (Build.VERSION.SDK_INT >= 33) intent?.getParcelableExtra(EXTRA_DATA, Intent::class.java) else intent?.getParcelableExtra(EXTRA_DATA)
        if (data == null || !tv.mirror.wanted) {
            stopSelf()
            return START_NOT_STICKY
        }

        releaseAll()
        try {
            val mpm = getSystemService(MediaProjectionManager::class.java)
            val p = mpm.getMediaProjection(code, data) ?: throw IllegalStateException("no capture grant")
            p.registerCallback(object : MediaProjection.Callback() {
                override fun onStop() {
                    Log.i("TwinDeskTV", "MediaProjection stopped by system")
                    main.post { stopSelf() }
                }
            }, main)
            projection = p
            val sc = TvScreenStreamer(this, p, tv)
            streamer = sc
            running = this
            sc.start()
            tv.mirror.tell()
            tv.changed()
        } catch (e: Exception) {
            Log.w("TwinDeskTV", "mirror start failed: ${e.message}")
            tv.mirror.failed(e.message ?: "couldn’t share the screen")
            stopSelf()
        }
        return START_NOT_STICKY
    }

    fun update() {
        val tv = Tv.get(this)
        if (!tv.mirror.wanted) { pauseScreen(); return }
        val sc = streamer ?: return
        if (!sc.running) sc.start()
        tv.mirror.tell()
    }

    fun pauseScreen() {
        streamer?.stop()
        val tv = Tv.get(this)
        tv.mirror.tell()
        tv.changed()
    }

    fun restartScreen() {
        val sc = streamer ?: return
        sc.stop()
        if (Tv.get(this).mirror.wanted) sc.start()
    }

    fun syncFrame() {
        streamer?.sync()
    }

    private fun releaseAll() {
        streamer?.release()
        streamer = null
        runCatching { projection?.stop() }
        projection = null
    }

    override fun onDestroy() {
        if (running === this) running = null
        releaseAll()
        val tv = Tv.get(this)
        tv.mirror.size = intArrayOf(0, 0, 0, 0)
        tv.mirror.tell()
        tv.changed()
        super.onDestroy()
    }
}

class TvScreenStreamer(private val ctx: Context, private val projection: MediaProjection, private val tv: Tv) {
    private var display: VirtualDisplay? = null
    private var codec: MediaCodec? = null
    private var surface: Surface? = null
    private var encoder: Thread? = null
    private var sender: Thread? = null
    @Volatile private var call: Call? = null
    @Volatile var running = false; private set
    private val queue = LinkedBlockingQueue<ByteArray>()
    private val queued = AtomicLong(0)
    @Volatile private var dropping = false
    private var gen = 0
    private val main = Handler(Looper.getMainLooper())
    private val dm = ctx.getSystemService(DisplayManager::class.java)

    private val displayListener = object : DisplayManager.DisplayListener {
        override fun onDisplayAdded(id: Int) {}
        override fun onDisplayRemoved(id: Int) {}
        override fun onDisplayChanged(id: Int) {
            if (id != Display.DEFAULT_DISPLAY || !running) return
            val (sw, sh) = screen()
            val s = tv.mirror.size
            if (sw != s[2] || sh != s[3]) runCatching { encode() }.onFailure { fail(it) }
        }
    }

    fun start() {
        if (running) return
        running = true
        dropping = false
        queue.clear(); queued.set(0)
        try {
            encode()
            dm.registerDisplayListener(displayListener, main)
            send(tv.mirror.key)
        } catch (e: Exception) {
            fail(e)
        }
    }

    fun stop() {
        if (!running) return
        running = false
        runCatching { dm.unregisterDisplayListener(displayListener) }
        call?.cancel(); call = null
        stopEncoder()
        runCatching { display?.surface = null }
        queue.clear(); queued.set(0)
        tv.mirror.size = intArrayOf(0, 0, 0, 0)
    }

    fun release() {
        stop()
        runCatching { display?.release() }
        display = null
    }

    fun sync() {
        runCatching { codec?.setParameters(Bundle().apply { putInt(MediaCodec.PARAMETER_KEY_REQUEST_SYNC_FRAME, 0) }) }
    }

    private fun fail(e: Throwable) {
        Log.w("TwinDeskTV", "mirror: ${e.message}")
        stop()
        tv.mirror.failed(e.message ?: "couldn’t share the screen")
    }

    @Suppress("DEPRECATION")
    private fun screen(): Triple<Int, Int, Int> {
        val m = DisplayMetrics()
        dm.getDisplay(Display.DEFAULT_DISPLAY).getRealMetrics(m)
        return Triple(m.widthPixels, m.heightPixels, m.densityDpi)
    }

    private fun encode() {
        stopEncoder()
        val (sw, sh, dpi) = screen()
        val long = maxOf(sw, sh)
        val want = tv.mirror.maxSize.let { if (it in 1 until long) it else minOf(long, 1920) }
        var w = 0; var h = 0
        var c: MediaCodec? = null
        for (target in listOf(want, 1600, 1280)) {
            if (target > want) continue
            val scale = target.toDouble() / long
            w = (Math.round(sw * scale / 16.0) * 16).toInt().coerceAtLeast(16)
            h = (Math.round(sh * scale / 16.0) * 16).toInt().coerceAtLeast(16)
            c = runCatching { configure(w, h) }.getOrNull()
            if (c != null) break
        }
        val codec = c ?: throw IllegalStateException("The TV’s video encoder didn’t start")
        val input = codec.createInputSurface()
        codec.start()
        this.codec = codec
        surface = input
        val d = display
        if (d == null) {
            display = projection.createVirtualDisplay("TwinDeskTV", w, h, dpi, DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, input, null, null)
        } else {
            d.resize(w, h, dpi)
            d.surface = input
        }
        tv.mirror.size = intArrayOf(w, h, sw, sh)
        put(sessionPacket(w, h), true)
        val my = ++gen
        encoder = Thread({ drain(codec, my) }, "td-tv-mirror-enc").apply { start() }
        tv.mirror.tell()
    }

    private fun configure(w: Int, h: Int): MediaCodec {
        val f = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, w, h).apply {
            setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
            setInteger(MediaFormat.KEY_BIT_RATE, tv.mirror.bitrate)
            setInteger(MediaFormat.KEY_FRAME_RATE, tv.mirror.fps)
            setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 10)
            setLong(MediaFormat.KEY_REPEAT_PREVIOUS_FRAME_AFTER, 100_000)
            setFloat(MediaFormat.KEY_MAX_FPS_TO_ENCODER, tv.mirror.fps.toFloat())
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
        val c = codec ?: return
        codec = null
        runCatching { encoder?.join(300) }
        encoder = null
        runCatching { c.stop() }
        runCatching { c.release() }
        runCatching { surface?.release() }
        surface = null
    }

    private fun drain(c: MediaCodec, my: Int) {
        val info = MediaCodec.BufferInfo()
        while (running && gen == my) {
            val i = try { c.dequeueOutputBuffer(info, 100_000) } catch (_: Exception) { break }
            if (i < 0) continue
            try {
                if (info.size > 0) {
                    val buf: ByteBuffer = c.getOutputBuffer(i) ?: continue
                    buf.limit(info.offset + info.size); buf.position(info.offset)
                    val config = info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0
                    val keyFrame = info.flags and MediaCodec.BUFFER_FLAG_KEY_FRAME != 0
                    put(framePacket(info.presentationTimeUs, config, keyFrame, buf), config || keyFrame)
                }
            } finally {
                runCatching { c.releaseOutputBuffer(i, false) }
            }
        }
    }

    private fun put(p: ByteArray, important: Boolean) {
        if (queued.get() > MAX_QUEUED && !important) {
            if (!dropping) { dropping = true; sync() }
            return
        }
        if (dropping && !important) return
        if (important) dropping = false
        queued.addAndGet(p.size.toLong())
        queue.offer(p)
    }

    private fun send(key: String) {
        val client = tv.link.httpsStream() ?: throw IllegalStateException("not connected")
        val (address, port) = tv.link.endpoint() ?: throw IllegalStateException("not connected")
        val host = if (address.contains(':')) "[$address]" else address
        val body = object : RequestBody() {
            override fun contentType() = "application/octet-stream".toMediaType()
            override fun isOneShot() = true
            override fun writeTo(sink: BufferedSink) {
                while (running) {
                    val p = queue.poll(500, TimeUnit.MILLISECONDS) ?: continue
                    queued.addAndGet(-p.size.toLong())
                    sink.write(p)
                    if (queue.isEmpty()) sink.flush()
                }
            }
        }
        val req = Request.Builder().url("https://$host:$port/twindesk/mirror").header("x-twindesk-mirror", key).post(body).build()
        sender = Thread({
            try {
                val c = client.newCall(req)
                call = c
                tv.mirror.tell()
                c.execute().use { r -> if (!r.isSuccessful && running) throw IllegalStateException("The computer refused the picture (${r.code})") }
            } catch (e: Exception) {
                if (running) main.post { fail(e) }
            }
        }, "td-tv-mirror-send").apply { start() }
    }

    companion object {
        private const val MAX_QUEUED = 3L * 1024 * 1024

        fun sessionPacket(w: Int, h: Int): ByteArray =
            ByteBuffer.allocate(12).put(0, 0x80.toByte()).putInt(4, w).putInt(8, h).array()

        fun framePacket(ptsUs: Long, config: Boolean, key: Boolean, data: ByteBuffer): ByteArray {
            var flags = ptsUs.coerceAtLeast(0) and ((1L shl 61) - 1)
            if (config) flags = flags or (1L shl 62)
            if (key) flags = flags or (1L shl 61)
            val size = data.remaining()
            return ByteBuffer.allocate(12 + size).putLong(flags).putInt(size).put(data).array() // the frame copied once
        }
    }
}
