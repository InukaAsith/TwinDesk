// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The microphone for a plugin's page (TwinDesk.phone.record, docs/plugins.md): a short recording, kept in memory alone and given to the
// page. Nothing is written on the phone and nothing logged. It runs only between a tap in the page and the end of that recording.
package com.twindesk.android

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.MediaRecorder
import java.io.ByteArrayOutputStream
import java.io.DataOutputStream

// AAC frames as the files that carry them: 16 kHz, one channel, AAC-LC.
internal object Aac {
    const val RATE = 16000
    const val FRAME = 1024 // samples in one
    const val MOST = 180_000 // bytes: 240000 of base64
    private const val RATE_AT = 8 // 16 kHz in AAC's own list
    private val CONFIG = byteArrayOf((2 shl 3 or (RATE_AT shr 1)).toByte(), ((RATE_AT and 1) shl 7 or (1 shl 3)).toByte())

    // As far as it got: each frame with a header of its own (ADTS).
    fun adts(frames: List<ByteArray>): ByteArray {
        val o = ByteArrayOutputStream(frames.sumOf { it.size + 7 })
        for (f in frames) {
            val n = f.size + 7
            for (b in intArrayOf(0xFF, 0xF1, 1 shl 6 or (RATE_AT shl 2), 1 shl 6 or (n shr 11), n shr 3 and 0xFF, (n and 7) shl 5 or 0x1F, 0xFC)) o.write(b)
            o.write(f)
        }
        return o.toByteArray()
    }

    private fun box(name: String, write: DataOutputStream.() -> Unit): ByteArray {
        val body = ByteArrayOutputStream().also { DataOutputStream(it).write() }.toByteArray()
        return ByteArrayOutputStream(body.size + 8).also { o -> DataOutputStream(o).run { writeInt(body.size + 8); write(name.toByteArray(Charsets.US_ASCII)); write(body) } }.toByteArray()
    }
    private val MATRIX = intArrayOf(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000)
    private fun DataOutputStream.ints(vararg v: Int) { for (x in v) writeInt(x) }

    // The whole, as an .m4a: what Android's own writer makes, which needs a file for it.
    fun m4a(frames: List<ByteArray>): ByteArray {
        val long = frames.size * FRAME
        val head = box("ftyp") { write("M4A ".toByteArray()); writeInt(0); write("M4A mp42isom".toByteArray()) }
        fun moov(at: Int) = box("moov") {
            write(box("mvhd") { ints(0, 0, 0, RATE, long, 0x10000, 0x1000000, 0, 0, *MATRIX, 0, 0, 0, 0, 0, 0, 2) })
            write(box("trak") {
                write(box("tkhd") { ints(7, 0, 0, 1, 0, long, 0, 0, 0, 0x1000000, *MATRIX, 0, 0) })
                write(box("mdia") {
                    write(box("mdhd") { ints(0, 0, 0, RATE, long, 0x55C40000) })
                    write(box("hdlr") { ints(0, 0); write("soun".toByteArray()); ints(0, 0, 0); writeByte(0) })
                    write(box("minf") {
                        write(box("smhd") { ints(0, 0) })
                        write(box("dinf") { write(box("dref") { ints(0, 1); write(box("url ") { writeInt(1) }) }) })
                        write(box("stbl") {
                            write(box("stsd") { ints(0, 1); write(box("mp4a") {
                                ints(0, 1, 0, 0); writeShort(1); writeShort(16); writeInt(0); writeInt(RATE shl 16)
                                write(box("esds") {
                                    writeInt(0)
                                    write(byteArrayOf(3, 25, 0, 1, 0, 4, 17, 0x40, 0x15, 0, 0, 0)); ints(BITS, BITS)
                                    write(byteArrayOf(5, 2)); write(CONFIG); write(byteArrayOf(6, 1, 2))
                                })
                            }) })
                            write(box("stts") { ints(0, 1, frames.size, FRAME) })
                            write(box("stsc") { ints(0, 1, 1, frames.size, 1) })
                            write(box("stsz") { ints(0, 0, frames.size); for (f in frames) writeInt(f.size) })
                            write(box("stco") { ints(0, 1, at) })
                        })
                    })
                })
            })
        }
        val info = moov(head.size + moov(0).size + 8)
        return head + info + box("mdat") { for (f in frames) write(f) }
    }
    const val BITS = 24000
    // Whether one more frame still fits, as either kind of file.
    fun fits(frames: Int, bytes: Int) = bytes + frames * 7 + 2000 < MOST
}

// One recording. part: what there is so far, about every 2 seconds. done: the sound, or null and why not. Both on its own thread.
class PageSound(private val ctx: Context, private val part: ((ByteArray) -> Unit)?, private val done: (ByteArray?, String) -> Unit) {
    companion object {
        const val SECONDS = 45
        fun there(ctx: Context) = ctx.packageManager.hasSystemFeature(PackageManager.FEATURE_MICROPHONE)
        fun allowed(ctx: Context) = ctx.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        val taken get() = tr("Something else on this phone is using the microphone.")
    }
    @Volatile private var ends = false
    @Volatile private var drop: String? = null
    fun start() { Thread({ run() }, "page-sound").start() }
    // The end of it: the page gets the sound.
    fun stop() { ends = true }
    // Thrown away: why goes to the page.
    fun cancel(why: String) { drop = why; ends = true }

    @SuppressLint("MissingPermission") // asked before (PluginPages.kt)
    private fun run() {
        var mic: AudioRecord? = null
        var codec: MediaCodec? = null
        val frames = ArrayList<ByteArray>()
        var why = ""
        try {
            val audio = ctx.getSystemService(AudioManager::class.java)
            if (audio != null && audio.mode != AudioManager.MODE_NORMAL) { why = taken; return } // a call, or one ringing
            val size = maxOf(AudioRecord.getMinBufferSize(Aac.RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT), Aac.RATE)
            val m = AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, Aac.RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, size).also { mic = it }
            if (m.state != AudioRecord.STATE_INITIALIZED) { why = taken; return }
            val f = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, Aac.RATE, 1)
            f.setInteger(MediaFormat.KEY_BIT_RATE, Aac.BITS)
            f.setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC)
            val c = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC).also { codec = it }
            c.configure(f, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            c.start()
            m.startRecording()
            if (m.recordingState != AudioRecord.RECORDSTATE_RECORDING) { why = taken; return }
            val pcm = ByteArray(Aac.FRAME * 2)
            val info = MediaCodec.BufferInfo()
            var bytes = 0
            var heard = 0L // samples
            var told = 0L
            var full = false
            fun out(wait: Long): Boolean { // what the encoder has; true once that's all there will be
                while (true) {
                    val o = c.dequeueOutputBuffer(info, wait)
                    if (o == MediaCodec.INFO_TRY_AGAIN_LATER) return false
                    if (o < 0) continue
                    if (info.size > 0 && info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0 && !full) {
                        if (Aac.fits(frames.size + 1, bytes + info.size)) {
                            val b = ByteArray(info.size); c.getOutputBuffer(o)!!.apply { position(info.offset) }.get(b); frames += b; bytes += b.size
                        } else full = true
                    }
                    c.releaseOutputBuffer(o, false)
                    if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) return true
                }
            }
            fun feed(n: Int, end: Boolean): Boolean {
                val i = c.dequeueInputBuffer(20_000)
                if (i < 0) return false
                c.getInputBuffer(i)!!.apply { clear(); put(pcm, 0, n) }
                c.queueInputBuffer(i, 0, n, heard * 1_000_000 / Aac.RATE, if (end) MediaCodec.BUFFER_FLAG_END_OF_STREAM else 0)
                return true
            }
            while (!ends && !full && heard < SECONDS.toLong() * Aac.RATE) {
                var n = 0
                while (n < pcm.size && !ends) { val r = m.read(pcm, n, pcm.size - n); if (r <= 0) { ends = true; break }; n += r }
                if (n <= 0) break
                // Android gives an app silence while a call or another app has the microphone: at the start that's an error, later the end.
                if (m.activeRecordingConfiguration?.isClientSilenced == true) { if (heard < Aac.RATE) { why = taken; return }; break }
                while (!feed(n, false)) { out(0); if (drop != null) return }
                heard += n / 2
                out(0)
                if (part != null && heard - told >= 2L * Aac.RATE && !ends) { told = heard; part.invoke(Aac.adts(frames)) }
            }
            runCatching { m.stop() } // the phone's own sign goes now
            if (drop != null) return
            val until = System.nanoTime() + 2_000_000_000
            while (!feed(0, true) && System.nanoTime() < until) out(0)
            while (!out(20_000) && System.nanoTime() < until) { /* the last of it */ }
        } catch (e: Exception) {
            if (why.isEmpty()) why = tr("Couldn’t record")
        } finally {
            runCatching { mic?.release() }
            runCatching { codec?.release() }
            val no = drop ?: why.ifEmpty { if (frames.isEmpty()) tr("Couldn’t record") else "" }
            done(if (no.isEmpty()) Aac.m4a(frames) else null, no)
        }
    }
}
