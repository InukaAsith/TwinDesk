// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This phone for a computer that has adb: its screen, an app on a display of its own, sound, touch, keys, clipboard and more, with no
// Start to tap. Not part of the running app: adb starts it from the installed one's file, as the shell user (native/engine/scrcpy.cpp,
// Options::own):
//   CLASSPATH=<base.apk> app_process / com.twindesk.android.PhoneServer <version> scid=… video_bit_rate=… …
// It takes the words and speaks the packets that the computer's side already speaks with scrcpy-server, so either can do the work; the code
// is our own. The picture goes over TdStream (ScreenEncoder.kt), and through adb's socket until and unless that gets through.
//   stdin: the key for TdStream (64 hex digits, or an empty line: none), then held open; when it closes this ends.
//   stdout: "SOUND <port> <ms>": its sound goes there too, by the sound lane. "TDSTREAM <port> hands": what it's told on the third socket it also takes there ('W', the word's number, the word:
//   InOrder.kt); whatever else is for the log.
// What it can't do here (cameras, sound before Android 12) it says, and ends: the computer starts scrcpy-server then.
package com.twindesk.android

import android.annotation.SuppressLint
import android.net.LocalServerSocket
import android.net.LocalSocket
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.view.Surface
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.File
import kotlin.system.exitProcess

@SuppressLint("UnsafeDynamicallyLoadedCode")
object PhoneServer {
    private const val H264 = 0x68323634
    private val ending = ArrayList<() -> Unit>()

    @JvmStatic fun main(args: Array<String>) {
        Thread.setDefaultUncaughtExceptionHandler { _, e -> println("ERROR: ${e.message}"); e.printStackTrace(); end(1) }
        try {
            val o = args.drop(1).mapNotNull { a -> a.indexOf('=').takeIf { it > 0 }?.let { a.take(it) to a.substring(it + 1) } }.toMap()
            if (o["video_source"] == "camera") throw IllegalStateException("no cameras here yet")
            if (o["audio"] != "false" && Build.VERSION.SDK_INT < 31) throw IllegalStateException("no sound here before Android 12")
            val key = readlnOrNull().orEmpty().trim()
            kotlin.concurrent.thread(isDaemon = true) { while (System.`in`.read() >= 0) Unit; end(0) }
            @Suppress("DEPRECATION") Looper.prepareMainLooper()
            val there = runCatching { library() }.onFailure { println("no TdStream here: ${it.message}") }.isSuccess
            val phone = ShellPhone() // here: the system's own classes want a thread with a looper
            kotlin.concurrent.thread(name = "td-server") { serve(phone, o, if (there) key else "") }
            Looper.loop()
        } catch (e: Throwable) {
            println("ERROR: ${e.message}")
            end(1)
        }
    }

    // libtdview.so beside the app's file, or still in it. Not told on the command line: some Samsung phones abort in the encoder's
    // setup when that is long.
    private fun library() {
        val app = System.getenv("CLASSPATH")!!.substringBefore(':')
        val abi = (if (android.os.Process.is64Bit()) Build.SUPPORTED_64_BIT_ABIS else Build.SUPPORTED_32_BIT_ABIS)[0]
        val dir = File(File(app).parentFile, "lib/" + when (abi) { "arm64-v8a" -> "arm64"; "armeabi-v7a" -> "arm"; else -> abi })
        System.load(File(dir, "libtdview.so").takeIf { it.exists() }?.path ?: "$app!/lib/$abi/libtdview.so")
    }

    private fun end(code: Int): Nothing {
        synchronized(ending) { for (f in ending.reversed()) runCatching(f); ending.clear() }
        System.out.flush()
        Runtime.getRuntime().halt(code) // no thread is waited for
        exitProcess(code)
    }
    private fun atEnd(f: () -> Unit) = synchronized(ending) { ending += f }

    private fun serve(phone: ShellPhone, o: Map<String, String>, key: String) {
        val video = o["video"] != "false"; val audio = o["audio"] != "false"; val control = o["control"] != "false"
        val screen = if (video) Screen(phone, o) else null
        if (screen != null && key.length == 64) {
            val port = screen.encoder.open(ByteArray(32) { key.substring(it * 2, it * 2 + 2).toInt(16).toByte() })
            if (port != 0) println("TDSTREAM $port" + if (control) " hands" else "")
        }
        // Its sound by the sound lane as well (docs/protocol.md): a key of its own, as the picture's may not be used twice.
        val sound = if (audio) ShellSound(phone) else null
        if (sound != null && key.length == 64 && (o["audio_source"] ?: "output") == "output") {
            val port = sound.lane(java.security.MessageDigest.getInstance("SHA-256").digest("twindesk phone sound $key".toByteArray()))
            if (port != 0) println("SOUND $port ${ShellSound.LANE_MS}")
        }
        // One connection after the other, in this order; the first is told a byte that means nothing, as adb takes connections before we do.
        val door = LocalServerSocket("scrcpy_" + o["scid"])
        var first = true
        fun next(): LocalSocket = door.accept().also { if (first) { it.outputStream.write(0); first = false } }
        val v = if (video) next() else null
        val a = if (audio) next() else null
        val c = if (control) next() else null
        door.close()
        (v ?: a ?: c)?.outputStream?.write(ByteArray(64).also { b -> Build.MODEL.toByteArray().let { it.copyInto(b, 0, 0, minOf(63, it.size)) } })

        if (o["power_on"] != "false" && !phone.interactive()) phone.key(WAKEUP, 0)
        if (o["stay_awake"] == "true") {
            val was = phone.run("settings", "get", "global", "stay_on_while_plugged_in").trim()
            phone.run("settings", "put", "global", "stay_on_while_plugged_in", "7")
            atEnd { phone.run("settings", "put", "global", "stay_on_while_plugged_in", was.toIntOrNull()?.toString() ?: "0") }
        }
        if (o["keep_active"] == "true") kotlin.concurrent.thread(isDaemon = true) { while (true) { phone.active(); Thread.sleep(10_000) } }

        val hands = c?.let { PhoneHands(phone, screen, DataOutputStream(it.outputStream)) }
        if (hands != null) { screen?.told = hands::heard; atEnd { hands.close() } } // before its picture, and so its line, starts
        if (v != null && screen != null) {
            atEnd { screen.close() }
            screen.encoder.connection = true
            screen.encoder.start()
            screen.watch()
            kotlin.concurrent.thread(name = "td-server-video") {
                gone {
                    val out = DataOutputStream(v.outputStream.buffered(1 shl 16))
                    out.writeInt(H264)
                    out.flush()
                    while (true) { out.write(screen.encoder.next(500) ?: continue); if (!screen.encoder.more()) out.flush() }
                }
            }
        }
        if (a != null) kotlin.concurrent.thread(name = "td-server-sound") { gone { sound!!.send(DataOutputStream(a.outputStream), o["audio_codec"] != "raw", o["audio_source"] ?: "output") } }
        if (c != null && hands != null) {
            if (o["clipboard_autosync"] != "false") hands.watchClipboard()
            kotlin.concurrent.thread(name = "td-server-words") { gone { hands.read(DataInputStream(c.inputStream.buffered())) } }
            gone { hands.work() }
        }
    }
    // A connection that ends, ends all.
    private fun gone(f: () -> Unit) {
        try { f() } catch (e: java.io.IOException) { end(0) } catch (e: Throwable) { println("ERROR: ${e.message}"); e.printStackTrace(); end(1) }
    }

    const val WAKEUP = 224

    // What's shown: a display of the phone's, or a new one.
    class Screen(private val phone: ShellPhone, private val o: Map<String, String>) {
        private val fresh = o["new_display"]
        private val flex = o["flex_display"] == "true"
        private val on = HandlerThread("td-server-screen").apply { start() }.let { Handler(it.looper) }
        private var own: android.hardware.display.VirtualDisplay? = null
        private var mirror: ShellPhone.Mirror? = null
        private var w = 0; private var h = 0; private var dpi = 0 // the new one's
        @Volatile var id = o["display_id"]?.toIntOrNull() ?: 0; private set // where the hands go
        @Volatile private var now: ShellPhone.Info? = null

        init {
            if (fresh != null) { // "", "1080x2400", "1080x2400/420" or "/420"
                val main = phone.info(0)
                val (size, its) = (fresh.split('/') + "").let { it[0] to it[1] }
                val p = size.split('x').mapNotNull { it.toIntOrNull() }
                w = p.getOrNull(0) ?: main?.w ?: 1080
                h = p.getOrNull(1) ?: main?.h ?: 1920
                // Its density as large as the main one's would look on it.
                dpi = its.toIntOrNull() ?: main?.let { it.dpi * maxOf(w, h) / maxOf(it.w, it.h, 1) } ?: 320
                w = (w / 2 * 2).coerceIn(64, 8192); h = (h / 2 * 2).coerceIn(64, 8192)
            }
        }

        val encoder: ScreenEncoder = ScreenEncoder(object : ScreenEncoder.Of {
            override val maxSize = o["max_size"]?.toIntOrNull() ?: 0
            override val bitrate = (o["video_bit_rate"]?.toIntOrNull() ?: 8_000_000).coerceIn(500_000, 80_000_000)
            override val fps = (o["max_fps"]?.toDoubleOrNull()?.toInt() ?: 60).coerceIn(10, 120)
            override fun size(): ScreenEncoder.Size {
                if (fresh == null) return phone.info(id)?.let { now = it; ScreenEncoder.Size(it.w, it.h, it.dpi) } ?: throw IllegalStateException("no display $id")
                val i = own?.let { phone.info(id) }
                now = i
                val turned = i?.turned ?: 0
                // Its content turns on it: a phone held sideways.
                return if (turned % 2 == 1) ScreenEncoder.Size(h, w, dpi, turned) else ScreenEncoder.Size(w, h, dpi, turned)
            }
            override fun show(into: Surface, w: Int, h: Int, dpi: Int) {
                if (fresh == null) { mirror?.close(); mirror = phone.mirror(id, into, w, h); return }
                val d = own
                if (d != null) { d.surface = into; return }
                own = phone.display(this@Screen.w, this@Screen.h, dpi, into, fps).also { id = it.display.displayId; println("its own display: $id") }
            }
            override fun hide() { mirror?.close(); mirror = null; own?.surface = null }
            override fun sized(w: Int, h: Int, sw: Int, sh: Int) {}
            override fun failed(e: Throwable) { println("ERROR: ${e.message}"); end(1) }
            override fun told(b: ByteArray) { told?.invoke(b) }
        })
        @Volatile var told: ((ByteArray) -> Unit)? = null // over TdStream

        // Turned, folded or resized: a new picture of its size.
        fun watch() {
            on.postDelayed(object : Runnable {
                override fun run() {
                    val i = phone.info(id)
                    val was = now
                    if (fresh != null && i == null) return end(0)
                    if (i != null && was == null) now = i
                    else if (i != null && was != null && (i.w != was.w || i.h != was.h || i.turned != was.turned && fresh != null)) again()
                    on.postDelayed(this, 100)
                }
            }, 300)
        }
        private fun again() { try { encoder.again() } catch (e: Throwable) { println("ERROR: ${e.message}"); end(1) } }

        // The window there has another size now.
        fun resize(w: Int, h: Int) {
            if (fresh == null || !flex) return
            on.removeCallbacksAndMessages(RESIZE)
            on.postDelayed({
                val nw = (w / 2 * 2).coerceIn(64, 8192); val nh = (h / 2 * 2).coerceIn(64, 8192)
                if (nw != this.w || nh != this.h) { this.w = nw; this.h = nh; own?.resize(nw, nh, dpi); again() }
            }, RESIZE, 60)
        }
        fun close() { encoder.stop(); mirror?.close(); own?.release() }
        private companion object { val RESIZE = Any() }
    }
}
