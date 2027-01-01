// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This phone's sound on the computer without wireless debugging: Android's playback capture
// (Android 10+, through a screen capture grant, asked for on the phone each time), Opus through
// MediaCodec, over the session (phone.sound). The computer asks for it (phone.sound.want) while
// "Play this device's sound" is on and adb can't carry it; when adb can, it says off again.
// Apps that don't allow capture (some streaming apps, calls) stay silent there. The phone's own
// speaker: Quiet below (Sound › Only on the computer, on by default).
// The same grant shows the screen there (Mirror.kt): SoundService holds it for either or both, and
// one Start covers both when they're asked for together.
package com.twindesk.android

import android.Manifest
import android.app.Activity
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioPlaybackCaptureConfiguration
import android.media.AudioRecord
import android.media.MediaCodec
import android.media.MediaFormat
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Bundle
import android.os.IBinder
import android.util.Base64
import android.util.Log
import org.json.JSONArray

private const val RATE = 48000
private const val FRAME = 960 // 20 ms
private const val MAX_QUEUED = 96 * 1024L // bytes waiting on the socket: past this, sound is dropped (late sound is worse than none)

class PhoneSound(core: Core) : Feature(core) {
    @Volatile var wanted = false; private set // the computer asks for it
    val on get() = SoundService.running?.soundOn == true
    @Volatile var error = ""; private set

    init { Quiet.back(core) } // a capture that ended with the app (a crash, a forced stop): the volume comes back

    override fun onClosed() = want(false)

    override fun onMessage(t: String, m: org.json.JSONObject): Boolean {
        if (t == Proto.T.PHONE_SOUND_LANE) { SoundService.running?.joined(m.optInt("port")); return true }
        if (t != Proto.T.PHONE_SOUND_WANT) return false
        want(m.optBoolean("on"))
        return true
    }

    private fun want(v: Boolean) {
        if (v == wanted) return
        wanted = v
        error = ""
        Capture.changed(core)
        tell()
        core.changed()
    }

    // Start (the notification, or the app): the capture grant, then the service.
    fun start(ctx: Context) {
        ctx.startActivity(Intent(ctx, SoundActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    fun stop() {
        SoundService.stop(core.ctx)
    }

    // Asked for and not yet playing (the grant is held for the screen alone, or not yet given).
    val waiting get() = wanted && !on

    fun ok() = failed("") // started: an earlier error is gone

    fun failed(why: String) {
        error = why
        tell()
        core.changed()
    }

    // phone.sound.state {on, waiting (for Start here), error, codec}
    fun tell() {
        if (!core.link.connected) return
        core.send(msg(Proto.T.PHONE_SOUND_STATE, "on" to on, "waiting" to (wanted && SoundService.running == null), "error" to error, "codec" to (SoundService.running?.codec ?: "")))
    }
}

// The grant: microphone permission (Android wants it for any capture), then the screen capture
// prompt (which, for sound, is the only way in).
class SoundActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Notify.cancelSound(this)
        val core = Core.get(this)
        val s = SoundService.running
        if (s != null) { s.update(); finish(); return } // already held: it takes what's wanted now
        // The microphone permission only for the sound (Android wants it for any sound capture).
        if (core.sound.wanted && checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 1)
        else ask()
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED) ask()
        else {
            val core = Core.get(this)
            core.sound.failed("Allow the microphone permission for TwinDesk on the phone (Android asks it for any sound capture)")
            if (core.mirror.wanted) ask() else finish() // the screen goes on without it
        }
    }

    private fun ask() {
        val mpm = getSystemService(MediaProjectionManager::class.java)
        @Suppress("DEPRECATION")
        startActivityForResult(mpm.createScreenCaptureIntent(), 2)
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        @Suppress("DEPRECATION")
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == 2 && resultCode == RESULT_OK && data != null) {
            runCatching { startForegroundService(Intent(this, SoundService::class.java).putExtra("code", resultCode).putExtra("data", data)) }
                .onFailure { failed(it.message ?: "couldn’t start") }
        } else if (requestCode == 2) failed("Not started on the phone")
        finish()
    }

    private fun failed(why: String) {
        val core = Core.get(this)
        if (core.sound.wanted) core.sound.failed(why)
        if (core.mirror.wanted) core.mirror.failed(why)
    }
}

// Holds the capture (Android wants a foreground service of type mediaProjection for it): the sound,
// the screen (ScreenStreamer, Mirror.kt), or both, each while the computer wants it; when neither is
// wanted any more, the grant ends with the service.
class SoundService : Service() {
    private var projection: MediaProjection? = null
    private var record: AudioRecord? = null
    private var codecs: MediaCodec? = null
    @Volatile private var capturing = false
    @Volatile var codec = ""; private set
    private var thread: Thread? = null
    private var screen: ScreenStreamer? = null
    private lateinit var core: Core

    private var lane: LaneSay? = null

    fun joined(port: Int) { lane?.joined(port) }

    val soundOn get() = capturing
    val screenOn get() = screen?.running == true

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        core = Core.get(this)
        val name = core.host?.name ?: tr("your computer")
        try {
            startForeground(Notify.ID_SOUND, Notify.soundOn(this, name, core.mirror.wanted, core.sound.wanted), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
        } catch (e: Exception) {
            failed(e.message ?: "couldn’t start"); stopSelf(); return START_NOT_STICKY
        }
        if (running != null) return START_NOT_STICKY
        @Suppress("DEPRECATION")
        val data: Intent? = intent?.getParcelableExtra("data")
        val code = intent?.getIntExtra("code", 0) ?: 0
        if (data == null || (!core.sound.wanted && !core.mirror.wanted)) { stopSelf(); return START_NOT_STICKY }
        try {
            val p = getSystemService(MediaProjectionManager::class.java).getMediaProjection(code, data) ?: throw IllegalStateException("no capture grant")
            projection = p
            p.registerCallback(object : MediaProjection.Callback() {
                override fun onStop() { stopSelf() } // stopped from the status bar or the lock screen
            }, android.os.Handler(android.os.Looper.getMainLooper()))
        } catch (e: Exception) {
            Log.w("TwinDesk", "capture: ${e.message}")
            failed(e.message ?: "couldn’t capture"); end(); stopSelf()
            return START_NOT_STICKY
        }
        running = this
        update()
        return START_NOT_STICKY
    }

    private fun failed(why: String) {
        if (core.sound.wanted) core.sound.failed(why)
        if (core.mirror.wanted) core.mirror.failed(why)
    }

    // What the computer wants now: the sound and the screen start or stop; nothing wanted ends it.
    fun update() {
        val p = projection ?: return
        if (!core.sound.wanted && !core.mirror.wanted) { stopSelf(); return }
        if (core.sound.wanted && !capturing) {
            try { beginSound(p); core.sound.ok() } catch (e: Exception) {
                Log.w("TwinDesk", "sound: ${e.message}"); endSound(); core.sound.failed(e.message ?: "couldn’t capture")
            }
        } else if (!core.sound.wanted && capturing) endSound()
        val sc = screen ?: ScreenStreamer(this, p, core).also { screen = it }
        if (core.mirror.wanted && !sc.running) sc.start()
        else if (!core.mirror.wanted && sc.running) sc.stop()
        runCatching { Notify.nm(this).notify(Notify.ID_SOUND, Notify.soundOn(this, core.host?.name ?: tr("your computer"), screenOn, capturing)) }
        core.sound.tell()
        core.mirror.tell()
        core.changed()
    }

    fun syncFrame() { screen?.sync() }

    // A new window there (its own key): the stream again, to it.
    fun restartScreen() {
        val sc = screen ?: return
        sc.stop()
        if (core.mirror.wanted) sc.start()
    }

    @Suppress("MissingPermission") // asked for in SoundActivity
    private fun beginSound(p: MediaProjection) {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED)
            throw IllegalStateException("Allow the microphone permission for TwinDesk on the phone (Android asks it for any sound capture)")
        val cfg = AudioPlaybackCaptureConfiguration.Builder(p)
            .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
            .addMatchingUsage(AudioAttributes.USAGE_GAME)
            .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
            .build()
        val fmt = AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(RATE).setChannelMask(AudioFormat.CHANNEL_IN_STEREO).build()
        val min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_STEREO, AudioFormat.ENCODING_PCM_16BIT)
        val r = AudioRecord.Builder().setAudioFormat(fmt).setBufferSizeInBytes(maxOf(min, FRAME * 4 * 8)).setAudioPlaybackCaptureConfig(cfg).build()
        if (r.state != AudioRecord.STATE_INITIALIZED) { r.release(); throw IllegalStateException("Android refused the sound capture") }
        record = r
        // Opus (Android 10's own encoder); raw PCM where a phone has none.
        codecs = runCatching {
            MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_OPUS).apply {
                configure(MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_OPUS, RATE, 2).apply {
                    setInteger(MediaFormat.KEY_BIT_RATE, 128_000)
                }, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
                start()
            }
        }.getOrNull()
        codec = if (codecs != null) "opus" else "pcm"
        lane = LaneSay(core).also { it.open() }
        r.startRecording()
        capturing = true
        Quiet.hush(core)
        thread = Thread({ loop(r) }, "td-sound").apply { start() }
    }

    // In pieces of 5 ms: by the sound lane as they come, else four together over the session.
    private fun loop(r: AudioRecord) {
        android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_URGENT_AUDIO)
        val pcm = ByteArray(FRAME * 4)
        val piece = java.nio.ByteBuffer.allocateDirect(FRAME).order(java.nio.ByteOrder.nativeOrder())
        val wifi = WifiFast(this).also { it.hold(true) }
        try { pieces(r, pcm, piece) } finally { wifi.hold(false) }
    }

    private fun pieces(r: AudioRecord, pcm: ByteArray, piece: java.nio.ByteBuffer) {
        val info = MediaCodec.BufferInfo()
        val out = JSONArray()
        var batched = 0
        while (capturing) {
            var n = 0
            while (n < pcm.size && capturing) {
                piece.clear()
                val k = r.read(piece, minOf(piece.capacity(), pcm.size - n)) // waits for it
                if (k <= 0) { if (k < 0) capturing = false; break }
                if (lane?.push(piece, k) == true) { n = 0; batched = 0; while (out.length() > 0) out.remove(0); continue }
                piece.position(0)
                piece.get(pcm, n, k)
                n += k
            }
            if (n < pcm.size) continue
            val c = codecs
            if (c == null) out.put(Base64.encodeToString(pcm, Base64.NO_WRAP))
            else {
                val i = c.dequeueInputBuffer(10_000)
                if (i >= 0) {
                    c.getInputBuffer(i)!!.apply { clear(); put(pcm) }
                    c.queueInputBuffer(i, 0, pcm.size, 0, 0)
                }
                while (true) {
                    val o = c.dequeueOutputBuffer(info, 0)
                    if (o < 0) break
                    if (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0 && info.size > 0) {
                        val b = ByteArray(info.size)
                        c.getOutputBuffer(o)!!.apply { position(info.offset); get(b) }
                        out.put(Base64.encodeToString(b, Base64.NO_WRAP))
                    }
                    c.releaseOutputBuffer(o, false)
                }
            }
            // Two frames a message (40 ms): fewer messages, little delay.
            if (++batched < 2 || out.length() == 0) continue
            batched = 0
            if (core.link.queued() < MAX_QUEUED) core.send(msg(Proto.T.PHONE_SOUND, "codec" to codec, "p" to JSONArray(out.toString())))
            while (out.length() > 0) out.remove(0)
        }
    }

    private fun endSound() {
        if (capturing) Quiet.back(core)
        capturing = false
        runCatching { thread?.join(500) }
        thread = null
        lane?.close(); lane = null
        runCatching { record?.stop() }
        runCatching { record?.release() }
        runCatching { codecs?.stop() }
        runCatching { codecs?.release() }
        record = null; codecs = null
    }

    private fun end() {
        endSound()
        runCatching { screen?.release() }
        screen = null
        runCatching { projection?.stop() }
        projection = null
    }

    override fun onDestroy() {
        end()
        if (running === this) running = null
        val core = Core.get(this)
        if ((core.sound.wanted || core.mirror.wanted) && core.link.connected) Notify.sound(this, core.host?.name ?: tr("your computer"), core.mirror.wanted) // stopped here: Start again from there
        core.sound.tell()
        core.mirror.tell()
        core.changed()
        super.onDestroy()
    }

    companion object {
        @Volatile var running: SoundService? = null; private set
        fun stop(ctx: Context) {
            runCatching { ctx.stopService(Intent(ctx, SoundService::class.java)) }
        }
    }
}

// The phone's speaker while its sound plays on the computer (Sound › Only on the computer). Android's
// playback capture is a fixed-volume mix, so the media volume at 0 silences the speaker and not the
// computer. The volume to give back is kept in the store until it's given back, so a capture that
// ended with the app (a crash) still gets it back on the next start. If the person turned the volume
// up meanwhile, that's what they want: it stays.
object Quiet {
    private const val KEY = "sound.quiet.was"
    fun on(core: Core) = core.store.flag("sound.quiet", true)
    fun setOn(core: Core, v: Boolean) {
        core.store.setFlag("sound.quiet", v)
        if (SoundService.running?.soundOn == true) { if (v) hush(core) else back(core) }
        core.changed()
    }

    private fun am(core: Core) = core.ctx.getSystemService(android.media.AudioManager::class.java)

    fun hush(core: Core) {
        if (!on(core)) return
        runCatching {
            val a = am(core)
            val now = a.getStreamVolume(android.media.AudioManager.STREAM_MUSIC)
            if (core.store.prefsString(KEY, "").isEmpty()) core.store.setPrefsString(KEY, now.toString())
            if (now != 0) a.setStreamVolume(android.media.AudioManager.STREAM_MUSIC, 0, 0)
        }
    }

    fun back(core: Core) {
        val was = core.store.prefsString(KEY, "").toIntOrNull() ?: return
        runCatching {
            val a = am(core)
            if (a.getStreamVolume(android.media.AudioManager.STREAM_MUSIC) == 0) a.setStreamVolume(android.media.AudioManager.STREAM_MUSIC, was, 0)
        }
        core.store.setPrefsString(KEY, "")
    }
}
