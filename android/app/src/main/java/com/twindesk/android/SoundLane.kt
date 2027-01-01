// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Sound over TdStream's sound lane (docs/protocol.md "The sound lane", native/screen/android/lane.cpp): encrypted UDP, 5 ms of sound in
// a packet, and each carries the two before it, so a lost one holds nothing back. Where it can't get through (the USB cable, a network
// that blocks it, an older computer) sound goes as before: a computer's through WebRTC in audio.html, this phone's over the session.
package com.twindesk.android

import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import org.json.JSONObject
import java.nio.ByteBuffer

// A computer's sound here. On the main thread.
class LaneHear(private val ms: Int, private val up: () -> Unit, private val lost: (begun: Boolean) -> Unit) {
    private val main = Handler(Looper.getMainLooper())
    private var h = 0L
    private var since = 0L
    private var on = false
    private val said = LongArray(2)
    private val look = object : Runnable {
        override fun run() {
            if (h == 0L) return
            TdNative.laneStats(h, said)
            val now = SystemClock.elapsedRealtime()
            when {
                !on && said[0] in 0..GONE -> // not its sound: nothing may be playing yet
                    { on = true; up() }
                !on && now - since > WAIT -> { close(); lost(false); return }
                on && said[0] > GONE -> { close(); lost(true); return } // the computer offers it anew
            }
            main.postDelayed(this, if (on) 1000 else 50)
        }
    }

    // Our port, or 0: it can't.
    fun open(key: ByteArray, ip: String, port: Int, hold: Int): Int {
        h = TdNative.laneHear(key, ms, hold)
        if (h == 0L) return 0
        if (!TdNative.laneTo(h, ip, port)) { close(); return 0 }
        since = SystemClock.elapsedRealtime()
        main.postDelayed(look, 50)
        return TdNative.lanePort(h)
    }
    fun close() {
        main.removeCallbacks(look)
        val was = h
        h = 0
        if (was != 0L) kotlin.concurrent.thread(name = "lane-close") { TdNative.laneClose(was) } // the speaker may take a while to let go
    }

    companion object {
        const val WAIT = 1200L // ms to get through
        const val GONE = 3000L
        // What an offer says about it: {port, key, ms}; null: nothing that can be used.
        fun of(m: JSONObject): Offer? {
            val l = m.optJSONObject("lane") ?: return null
            val port = l.optInt("port")
            val ms = l.optInt("ms")
            val key = TdPicture.key(l.optString("key"))
            return if (port in 1..65535 && ms in 2..60 && key != null) Offer(port, key, ms) else null
        }
    }
    class Offer(val port: Int, val key: ByteArray, val ms: Int)
}

// This phone's sound, there: made while it's captured (Sound.kt), used from the moment the computer is heard on it.
class LaneSay(private val core: Core) {
    private var h = 0L
    private val said = LongArray(2)
    private var askedAt = 0L
    private var on = false
    private val key = ByteArray(32).also { java.security.SecureRandom().nextBytes(it) }

    // It says where it is; a computer that knows it joins and says its own port (joined).
    @Synchronized fun open() {
        if (!TdNative.there || core.link.wired || core.link.ble) return
        h = TdNative.laneSay(key)
        if (h != 0L) core.send(msg(Proto.T.PHONE_SOUND_LANE, "port" to TdNative.lanePort(h), "key" to key.joinToString("") { "%02x".format(it) }, "ms" to 5))
    }
    @Synchronized fun joined(port: Int) {
        val ip = core.host?.address.orEmpty()
        if (h != 0L && ip.isNotEmpty() && !core.link.wired && !core.link.ble) TdNative.laneTo(h, ip, port)
    }
    // true: it went by the lane. Else it goes over the session.
    @Synchronized fun push(pcm: ByteBuffer, bytes: Int): Boolean {
        if (h == 0L) return false
        val now = SystemClock.elapsedRealtime()
        if (now - askedAt >= if (on) 500 else 50) {
            askedAt = now
            TdNative.laneStats(h, said)
            on = said[0] in 0..LaneHear.GONE
        }
        if (on) TdNative.lanePush(h, pcm, bytes)
        return on
    }
    @Synchronized fun close() {
        if (h != 0L) TdNative.laneClose(h)
        h = 0
        on = false
    }
}
