// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The phone's sound for a computer with adb (PhoneServer.kt): Opus, or the samples as they are. While it runs the phone itself is silent
// (source "output"), as the system hands it all of the sound.
package com.twindesk.android

import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaCodec
import android.media.MediaFormat
import android.media.MediaRecorder
import android.os.Process
import java.io.DataOutputStream
import java.nio.ByteBuffer

class ShellSound(private val phone: ShellPhone) {
    @SuppressLint("MissingPermission", "NewApi") // the shell has it; PhoneServer asks for Android 12
    fun send(out: DataOutputStream, opus: Boolean, source: String) {
        Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
        val from = when (source) {
            "mic" -> MediaRecorder.AudioSource.MIC
            "output" -> MediaRecorder.AudioSource.REMOTE_SUBMIX
            else -> return none(out, "no sound from $source here")
        }
        val format = AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(RATE).setChannelMask(AudioFormat.CHANNEL_IN_STEREO).build()
        val r = runCatching {
            AudioRecord.Builder().setContext(phone.context).setAudioSource(from).setAudioFormat(format)
                .setBufferSizeInBytes(4 * AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_STEREO, AudioFormat.ENCODING_PCM_16BIT)).build().apply { startRecording() }
        }.getOrElse { return none(out, "sound: ${it.message}") }
        try {
            val c = if (opus) runCatching { encoder() }.getOrElse { return none(out, "opus: ${it.message}") } else null
            out.writeInt(if (c != null) OPUS else RAW)
            out.flush()
            if (c == null) raw(r, out) else packed(r, c, out)
        } finally { runCatching { r.release() } }
    }
    private fun none(out: DataOutputStream, why: String) { println(why); out.writeInt(0); out.flush() }

    private fun raw(r: AudioRecord, out: DataOutputStream) {
        val b = ByteArray(PIECE)
        var n = 0L
        while (true) {
            val got = r.read(b, 0, b.size)
            if (got <= 0) throw IllegalStateException("sound: $got")
            out.write(ScreenEncoder.frameHead(n * 1_000_000 / RATE, false, false, got) + b.copyOf(got)) // in one piece
            n += got / 4
        }
    }

    private fun encoder(): MediaCodec {
        val f = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_OPUS, RATE, 2).apply {
            setInteger(MediaFormat.KEY_BIT_RATE, 128_000)
            setInteger(MediaFormat.KEY_LATENCY, 1); setInteger(MediaFormat.KEY_PRIORITY, 0)
        }
        return MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_OPUS).apply { configure(f, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE); start() }
    }
    private fun packed(r: AudioRecord, c: MediaCodec, out: DataOutputStream) {
        kotlin.concurrent.thread(name = "td-server-listen", isDaemon = true) {
            runCatching {
                Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
                val b = ByteArray(PIECE)
                var n = 0L
                while (true) {
                    val got = r.read(b, 0, b.size)
                    if (got <= 0) break
                    val i = c.dequeueInputBuffer(200_000)
                    if (i >= 0) { c.getInputBuffer(i)!!.put(b, 0, got); c.queueInputBuffer(i, 0, got, n * 1_000_000 / RATE, 0) }
                    n += got / 4
                }
            }
        }
        val info = MediaCodec.BufferInfo()
        while (true) {
            val i = c.dequeueOutputBuffer(info, 1_000_000)
            if (i < 0) continue
            val b: ByteBuffer = c.getOutputBuffer(i)!!
            if (info.size > 0 && info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0) {
                val d = ByteArray(info.size)
                b.position(info.offset); b.get(d)
                out.write(ScreenEncoder.frameHead(info.presentationTimeUs, false, false, d.size) + d)
            }
            c.releaseOutputBuffer(i, false)
        }
    }

    private companion object {
        const val RATE = 48000
        const val PIECE = RATE / 200 * 4 // 5 ms
        const val OPUS = 0x6f707573
        const val RAW = 0x00726177
    }
}
