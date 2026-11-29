// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Discovery on UDP DISCOVERY_PORT, as the phone app's (a guest, os android) with tv:1 in the beacon, so
// computers draw a TV in their lists. Runs only while the app is on screen or a session is up (Tv.kt).
package com.twindesk.tv

import android.content.Context
import android.net.wifi.WifiManager
import android.util.Log
import com.twindesk.android.Proto
import org.json.JSONObject
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.util.concurrent.ConcurrentHashMap
import kotlin.concurrent.thread

data class Found(val id: String, val name: String, val os: String, val address: String, val port: Int, val fp: String, val lastSeen: Long, val invited: Boolean)

class Discovery(
    private val ctx: Context,
    private val self: () -> Pair<String, String>, // id, name
    private val onChange: () -> Unit,
    private val onInvite: (Found) -> Unit,
    private val peerPort: () -> Int = { 0 }, // the phones' host (Phones.kt), 0 while it isn't running
) {
    val found = ConcurrentHashMap<String, Found>()
    @Volatile private var sock: DatagramSocket? = null
    @Volatile private var running = false
    @Volatile var error = ""; private set
    private var lock: WifiManager.MulticastLock? = null

    fun start() {
        if (running) return
        running = true
        lock = (ctx.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager)
            .createMulticastLock("twindesk-tv").apply { setReferenceCounted(false); runCatching { acquire() } }
        thread(name = "tv-discovery", isDaemon = true) { receiveLoop() }
        thread(name = "tv-beacon", isDaemon = true) {
            while (running) {
                beacon()
                prune()
                runCatching { Thread.sleep(Proto.BEACON_MS) }
            }
        }
    }

    fun stop() {
        if (!running) return
        running = false
        sock?.close()
        sock = null
        runCatching { lock?.release() }
        found.clear()
    }

    fun list(): List<Found> = found.values.sortedWith(compareByDescending<Found> { it.invited }.thenBy { it.name.lowercase() })

    fun clearInvite(id: String) { found[id]?.let { if (it.invited) found[id] = it.copy(invited = false) } }

    private fun beaconMsg(): JSONObject {
        val (id, name) = self()
        return JSONObject().put("t", Proto.T.BEACON).put("v", Proto.VERSION).put("id", id).put("name", name)
            .put("os", Proto.OS).put("role", "guest").put("port", Proto.PORT).put("fp", "").put("tv", 1)
            // For phones (their Connect with Android): ap, and phost while the TV hosts them.
            .put("ap", 1).apply { peerPort().takeIf { it > 0 }?.let { put("phost", it) } }
    }

    private fun beacon() { val m = beaconMsg(); for (t in targets()) send(m, t) }

    private fun probe() {
        val m = JSONObject().put("t", Proto.T.PROBE).put("v", Proto.VERSION).put("id", self().first)
        for (t in targets()) send(m, t)
    }

    private fun targets(): Set<String> {
        val out = mutableSetOf("255.255.255.255")
        runCatching {
            for (ni in NetworkInterface.getNetworkInterfaces()) {
                if (!ni.isUp || ni.isLoopback) continue
                for (ia in ni.interfaceAddresses) {
                    val b = ia.broadcast
                    if (ia.address is Inet4Address && b != null) b.hostAddress?.let { out.add(it) }
                }
            }
        }
        return out
    }

    private fun send(m: JSONObject, address: String, port: Int = Proto.DISCOVERY_PORT) {
        val s = sock ?: return
        runCatching {
            val b = m.toString().toByteArray()
            s.send(DatagramPacket(b, b.size, InetAddress.getByName(address), port))
        }
    }

    private fun receiveLoop() {
        while (running) {
            try {
                val s = DatagramSocket(null).apply { reuseAddress = true; broadcast = true; bind(InetSocketAddress(Proto.DISCOVERY_PORT)) }
                sock = s
                error = ""
                beacon()
                probe()
                val buf = ByteArray(4096)
                while (running) {
                    val p = DatagramPacket(buf, buf.size)
                    s.receive(p)
                    val from = p.address.hostAddress ?: continue
                    runCatching { handle(String(p.data, 0, p.length), from, p.port) }
                }
            } catch (e: Exception) {
                if (!running) return
                error = "Can’t listen (${e.message})"
                Log.w("TwinDeskTV", "discovery: ${e.message}")
                runCatching { sock?.close() }
                onChange()
                runCatching { Thread.sleep(5000) }
            }
        }
    }

    private fun handle(text: String, address: String, port: Int) {
        val m = runCatching { JSONObject(text) }.getOrNull() ?: return
        if (m.optInt("v") != Proto.VERSION || m.optString("id").isEmpty() || m.optString("id") == self().first) return
        val t = m.optString("t")
        if (t == Proto.T.PROBE) return send(beaconMsg(), address, port)
        // A phone asks the TV to host (its Connect): it already does while this runs; say where.
        if (t == "peer.ask") {
            val p = peerPort()
            if (p > 0) send(JSONObject().put("t", "peer.hosting").put("v", Proto.VERSION).put("id", self().first).put("name", self().second).put("port", p), address)
            return
        }
        if (t != Proto.T.BEACON && t != Proto.T.INVITE) return
        val os = m.optString("os", "mac")
        if (os == Proto.OS || os == "ios") return // phones: a TV doesn't list them here
        if (t == Proto.T.BEACON && m.optString("role", "host") != "host") return
        val id = m.getString("id")
        val old = found[id]
        val d = Found(
            id, m.optString("name").take(100).ifEmpty { when (os) { "mac" -> "Mac"; "linux" -> "Linux"; else -> "PC" } }, os, address,
            m.optInt("port", Proto.PORT).takeIf { it in 1..65535 } ?: Proto.PORT, Proto.normFingerprint(m.optString("fp")),
            System.currentTimeMillis(), (old?.invited ?: false) || t == Proto.T.INVITE,
        )
        found[id] = d
        if (t == Proto.T.INVITE) onInvite(d)
        if (old == null || old.name != d.name || old.address != d.address || old.invited != d.invited) onChange()
    }

    private fun prune() {
        val now = System.currentTimeMillis()
        var changed = false
        for ((id, d) in found) if (now - d.lastSeen > Proto.DEVICE_STALE_MS) { found.remove(id); changed = true }
        if (changed) onChange()
    }
}
