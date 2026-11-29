// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This phone's internet for the computer (#361; shared/phonenet.js there): the computer's browsers
// and apps make their connections through this phone, so they leave through its mobile data or
// Wi-Fi and through a VPN running here (NetBird, WireGuard, a work VPN), on the same Wi-Fi or this
// phone's hotspot. No hotspot setup, root or VPN permission of our own.
//   - As a session starts this says it can (phonenet.state {can: true}); a computer too old to know
//     it never asks, and nothing here runs.
//   - The computer asks (phonenet {on, token}) once it's switched on there: a relay listens on this
//     phone's networks on a port of its own, said back with the addresses (Wi-Fi, hotspot) and
//     whether a VPN is up.
//   - Each connection proves it knows the token for that host and port, once:
//     TDN1 <nonce> <host> <port> <HMAC(token, "c<nonce> <host> <port>")>. The name is looked up
//     here (the VPN's own names work), the connection made, OK said, then bytes both ways.
//   - The session ends or phonenet {on: false}: the relay closes and every connection with it.
package com.twindesk.android

import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import org.json.JSONArray
import org.json.JSONObject
import java.io.InputStream
import java.io.OutputStream
import java.net.Inet4Address
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.security.MessageDigest
import java.util.Collections
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

class PhoneNet(core: Core) : Feature(core) {
    @Volatile private var token = ""
    @Volatile private var server: ServerSocket? = null
    @Volatile var state = "off"; private set // off | on | error
    @Volatile private var why = ""
    private var lastSent = ""
    private val nonces = LinkedHashSet<String>()
    private val open: MutableSet<Socket> = Collections.synchronizedSet(HashSet())

    override fun onWelcome(host: Host) {
        stop()
        lastSent = ""
        tell()
    }

    override fun onClosed() {
        stop()
        lastSent = ""
    }

    override fun onMessage(t: String, m: JSONObject): Boolean {
        if (t != Proto.T.PHONENET) return false
        val tok = m.str("token", 128)
        if (m.optBoolean("on") && tok.matches(Regex("[0-9a-f]{32,128}"))) start(tok) else { stop(); tell() }
        return true
    }

    private fun start(tok: String) {
        token = tok
        if (server == null) {
            try {
                val s = ServerSocket()
                s.reuseAddress = true
                s.bind(InetSocketAddress(0), 64)
                server = s
                Thread({ acceptLoop(s) }, "phonenet").apply { isDaemon = true }.start()
            } catch (e: Exception) {
                set("error", e.message ?: "couldn’t listen")
                return
            }
        }
        set("on", "")
    }

    private fun stop() {
        token = ""
        runCatching { server?.close() }
        server = null
        synchronized(open) { for (s in open) runCatching { s.close() }; open.clear() }
        synchronized(nonces) { nonces.clear() }
        state = "off"
        why = ""
    }

    private fun set(s: String, w: String) {
        state = s
        why = w
        tell()
        core.changed()
    }

    fun tell() {
        if (!core.link.connected) return
        val port = server?.localPort ?: 0
        val m = msg(Proto.T.PHONENET_STATE, "can" to true, "state" to state, "why" to why, "port" to port, "addrs" to JSONArray(addrs()), "vpn" to vpnUp())
        val key = m.toString()
        if (key == lastSent) return
        lastSent = key
        core.send(m)
    }

    // This phone's IPv4 addresses on its Wi-Fi, hotspot and USB tethering (not the VPN's or mobile data's).
    private fun addrs(): List<String> = runCatching {
        NetworkInterface.getNetworkInterfaces().toList().filter { it.isUp && !it.isLoopback && !it.isVirtual && !it.name.startsWith("tun") && !it.name.startsWith("rmnet") && !it.name.startsWith("ccmni") }
            .flatMap { i -> i.inetAddresses.toList().filterIsInstance<Inet4Address>().map { it.hostAddress ?: "" } }
            .filter { it.isNotEmpty() }.take(8)
    }.getOrDefault(emptyList())

    private fun vpnUp(): Boolean = runCatching {
        val cm = core.ctx.getSystemService(ConnectivityManager::class.java)
        @Suppress("DEPRECATION")
        cm.allNetworks.any { cm.getNetworkCapabilities(it)?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) == true }
    }.getOrDefault(false)

    private fun acceptLoop(s: ServerSocket) {
        while (!s.isClosed) {
            val c = try { s.accept() } catch (e: Exception) { break }
            Thread({ serve(c) }, "phonenet-c").apply { isDaemon = true }.start()
        }
    }

    private fun readLine(ins: InputStream, max: Int): String? {
        val sb = StringBuilder()
        while (sb.length < max) {
            val b = ins.read()
            if (b < 0) return null
            if (b == '\n'.code) return sb.toString()
            sb.append(b.toChar())
        }
        return null
    }

    private fun hmac(key: String, s: String): String {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(key.toByteArray(), "HmacSHA256"))
        return mac.doFinal(s.toByteArray()).joinToString("") { "%02x".format(it) }
    }

    private fun serve(c: Socket) {
        open.add(c)
        var up: Socket? = null
        try {
            c.soTimeout = 10_000
            c.tcpNoDelay = true
            val ins = c.getInputStream()
            val out = c.getOutputStream()
            val parts = (readLine(ins, 600) ?: return).trim().split(' ')
            if (parts.size != 5 || parts[0] != "TDN1") return
            val (_, nonce, host, portS, got) = parts
            val port = portS.toIntOrNull() ?: return
            val tok = token
            if (tok.isEmpty() || port !in 1..65535 || !nonce.matches(Regex("[0-9a-f]{32}")) || !host.matches(Regex("[A-Za-z0-9._:\\-\\[\\]]{1,253}"))) return
            if (!MessageDigest.isEqual(got.toByteArray(), hmac(tok, "c$nonce $host $port").toByteArray())) return
            synchronized(nonces) {
                if (!nonces.add(nonce)) return
                if (nonces.size > 8192) nonces.remove(nonces.first())
            }
            up = try {
                Socket().apply { connect(InetSocketAddress(host.trim('[', ']'), port), 10_000); tcpNoDelay = true }
            } catch (e: Exception) {
                runCatching { out.write("ERR ${e.javaClass.simpleName}\n".toByteArray()) }
                return
            }
            open.add(up)
            out.write("OK\n".toByteArray())
            out.flush()
            c.soTimeout = 0
            val u = up
            val back = Thread({ pump(u.getInputStream(), out); runCatching { c.shutdownOutput() } }, "phonenet-down").apply { isDaemon = true; start() }
            pump(ins, u.getOutputStream())
            runCatching { u.shutdownOutput() }
            back.join()
        } catch (_: Exception) {
        } finally {
            runCatching { c.close() }
            up?.let { runCatching { it.close() }; open.remove(it) }
            open.remove(c)
        }
    }

    private fun pump(i: InputStream, o: OutputStream) {
        val buf = ByteArray(32 * 1024)
        try {
            while (true) {
                val n = i.read(buf)
                if (n < 0) break
                o.write(buf, 0, n)
                o.flush()
            }
        } catch (_: Exception) {}
    }
}
