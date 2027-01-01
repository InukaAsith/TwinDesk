// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The computer's Direct Wi-Fi for big files (its General page, off by default; native/engine/fastlink.h,
// docs/protocol.md "A direct link for big files"): while big files go over the same Wi-Fi the computer
// hosts a Wi-Fi Direct network beside its own, this phone joins it beside its own too, and the ranges not
// begun yet go to the computer's address there (Files.kt). The session stays where it is. Slower than the
// router, or gone: the ranges go on the way they went before, and it isn't tried again with this computer
// until TwinDesk starts anew (joining over and over hung a phone's Wi-Fi: Netlink.kt).
package com.twindesk.android

import android.util.Log
import org.json.JSONObject
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

// Bytes a second, and whether the new way is worth keeping.
class WayMeter {
    private val seconds = java.util.TreeMap<Long, Long>() // second -> bytes
    private var best = 0L
    private var since = 0L // on the new way from this second; 0: not on it

    @Synchronized fun add(now: Long, n: Long) {
        seconds.merge(now / 1000, n, Long::plus)
        while (seconds.size > WINDOW * 2) seconds.pollFirstEntry()
    }

    // Over the last whole seconds (the one that runs isn't over).
    @Synchronized fun speed(now: Long): Long {
        val s = now / 1000
        return seconds.subMap(s - WINDOW, s).values.sum() / WINDOW
    }

    @Synchronized fun moved(now: Long, before: Long) { best = before; since = now / 1000 }

    // true: slower there than before. Once what was under way has gone and the window holds only the new way, and only
    // while bytes came in every second of it: the end of the files isn't the way's fault.
    @Synchronized fun slower(now: Long): Boolean {
        val s = now / 1000
        if (since == 0L || s - since < SETTLE + WINDOW) return false
        val l = seconds.subMap(s - WINDOW, s)
        return l.size == WINDOW.toInt() && l.values.sum() / WINDOW < best * 9 / 10
    }

    companion object {
        const val WINDOW = 5L
        const val SETTLE = 10L
    }
}

class FastWifi(core: Core) : Feature(core) {
    @Volatile var asked = false; private set // the computer's switch is on: big files go in smaller ranges
    @Volatile private var address: String? = null // the computer's on the link, while ranges may go there
    private val inUse = java.util.concurrent.atomic.AtomicInteger()
    @Volatile private var joined = false // or joining
    private var leaving = ""
    private var turn = 0
    private var latest = 0 // the last join's
    private var meter = WayMeter()
    private var ticker: ScheduledFuture<*>? = null
    private val bad = HashSet<String>() // computers it didn't work with

    companion object {
        const val ENOUGH = 80_000_000L // bytes a second over the router: a direct link isn't faster
    }

    override fun onWelcome(host: Host) = reset()
    override fun onClosed() = reset()

    private fun reset() {
        asked = false
        leave()
    }

    override fun onMessage(t: String, m: JSONObject): Boolean {
        if (t != Proto.T.NET_FAST) return false
        when {
            m.optBoolean("on") -> asked = true
            m.optBoolean("ask") -> answer()
            m.optBoolean("off") -> leave()
            m.optString("ssid").isNotEmpty() -> {
                val n = synchronized(this) { joined = true; leaving = ""; latest = ++turn; turn }
                Thread({ join(n, m.optString("ssid").take(32), m.optString("pass").take(63)) }, "td-fast-wifi").apply { isDaemon = true }.start()
            }
        }
        return true
    }

    private fun ordinary(): Boolean {
        val a = core.link.endpoint()?.first ?: return false
        return core.link.connected && !core.link.ble && !core.link.wired && Netlink.GROUP_NETS.none { a.startsWith(it) }
    }

    private fun answer() {
        val d = core.net.direct
        val wifi = core.ctx.applicationContext.getSystemService(android.net.wifi.WifiManager::class.java)?.isWifiEnabled == true
        val error = when {
            core.host?.let { synchronized(bad) { it.id in bad } } == true -> "it didn’t work before"
            !d.supported() -> "the phone has no Wi-Fi Direct"
            !d.allowed() -> "Nearby devices isn’t allowed on the phone"
            else -> null
        }
        if (error != null) { core.link.send(msg(Proto.T.NET_FAST, "can" to false, "error" to error)); return }
        // Not now: fast enough, no Wi-Fi (Ethernet, a network of its own), or a link made for something else.
        if (!wifi || !ordinary() || core.net.linked || joined || meter.speed(System.currentTimeMillis()) >= ENOUGH) core.link.send(msg(Proto.T.NET_FAST, "can" to false, "later" to true))
        else core.link.send(msg(Proto.T.NET_FAST, "can" to true))
    }

    private fun join(n: Int, ssid: String, pass: String) {
        val before = meter.speed(System.currentTimeMillis())
        try {
            core.net.direct.join(ssid, pass, core.host?.name ?: "The computer")
            if (n != turn) return quit(n) // let go meanwhile
            val a = reach() ?: throw Exception("the computer doesn’t answer there")
            synchronized(this) {
                if (n != turn) return quit(n)
                meter.moved(System.currentTimeMillis(), before)
                address = a
                ticker?.cancel(false)
                ticker = core.bg.scheduleWithFixedDelay({ tick() }, 1, 1, TimeUnit.SECONDS)
            }
            Log.i("TwinDesk", "fast wifi: files go to $a (they went at ${before / 1000} KB/s)")
            core.link.send(msg(Proto.T.NET_FAST, "ok" to true))
        } catch (e: Exception) {
            if (n == turn) giveUp(e.message ?: "failed") else quit(n)
        }
    }

    // The computer's address on the link (it's the group's owner), once its files engine answers there.
    private fun reach(): String? {
        val port = core.link.fx()?.let { it.plain?.fx2Port?.takeIf { p -> p > 0 } ?: it.fx2Port }?.takeIf { it > 0 } ?: return null
        repeat(10) {
            val a = core.net.direct.owner()
            if (a != null && runCatching { java.net.Socket().use { s -> s.connect(java.net.InetSocketAddress(a, port), 1000) } }.isSuccess) return a
            Thread.sleep(500)
        }
        return null
    }

    // For a range: the address it goes to, null for the session's own. done() after each one that had one.
    fun begin(): String? = synchronized(this) { address?.also { inUse.incrementAndGet() } }
    fun done(ok: Boolean) {
        inUse.decrementAndGet()
        if (!ok && address != null) giveUp("a range stopped there")
    }

    fun moved(n: Long) = meter.add(System.currentTimeMillis(), n)

    private fun tick() {
        if (address != null && meter.slower(System.currentTimeMillis())) {
            Log.i("TwinDesk", "fast wifi: slower than the router")
            synchronized(this) { address = null; leaving = "it was slower than the router" }
        }
        if (leaving.isNotEmpty() && inUse.get() <= 0) giveUp(leaving) // what was under way there is through
    }

    private fun giveUp(why: String) {
        Log.i("TwinDesk", "fast wifi: $why")
        core.host?.let { synchronized(bad) { bad.add(it.id) } }
        if (core.link.connected) core.link.send(msg(Proto.T.NET_FAST, "off" to true, "error" to why))
        leave()
    }

    private fun leave() {
        val n: Int
        synchronized(this) {
            address = null; leaving = ""
            ticker?.cancel(false); ticker = null
            turn++
            n = latest
            if (!joined) return
            joined = false
        }
        core.bg.execute { quit(n) }
    }

    // Not when another was joined since, or a link for the session itself is made by now (Netlink.kt): that took this one down.
    private fun quit(n: Int) {
        if (n == latest && !core.net.linked) core.net.direct.stop()
    }
}
