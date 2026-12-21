// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Let computers connect (Connection › Network and Bluetooth): for a computer that can't take
// connections (a managed Mac whose firewall refuses them) but can make them. This phone listens; the
// computer dials it and hands the connection to its own session server (shared/dialphone.js), as it
// does for Your own relay. Everything after that is the usual session with the computer as the
// server: TLS with its pinned certificate, the token, pairing, every feature. Here the connection
// goes behind a 127.0.0.1 port (Relay.pipe) and the session's normal client connects to it.
//
// Nothing listens while the switch is off. The listener says nothing to a stranger beyond ok / no,
// and a connection only becomes a session after TLS and the token (or a pairing both screens confirm).
//
//   computer → phone: "TDD1 <computer id>\n"      phone → computer: "ok\n" (then TLS, the phone as client) | "no\n"
package com.twindesk.android

import android.util.Log
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import kotlin.concurrent.thread

class DialIn(private val core: Core) {
    @Volatile var port = 0; private set
    private var server: ServerSocket? = null

    // The port listening now, or 0 when it can't (the beacon says it).
    @Synchronized fun start(): Int {
        server?.let { return port }
        val s = ServerSocket().apply { reuseAddress = true }
        if (runCatching { s.bind(InetSocketAddress(PORT)) }.isFailure && runCatching { s.bind(InetSocketAddress(0)) }.isFailure) {
            runCatching { s.close() }
            return 0
        }
        server = s
        port = s.localPort
        Log.i("TwinDesk", "dial-in: listening on $port")
        thread(isDaemon = true, name = "td-dial-srv") {
            while (!s.isClosed) {
                val c = runCatching { s.accept() }.getOrNull() ?: break
                thread(isDaemon = true, name = "td-dial-c") { runCatching { serve(c) }.onFailure { runCatching { c.close() } } }
            }
        }
        return port
    }

    @Synchronized fun stop() {
        runCatching { server?.close() }
        server = null
        port = 0
    }

    private fun serve(c: Socket) {
        c.tcpNoDelay = true
        c.soTimeout = 5000
        val line = StringBuilder()
        val ins = c.getInputStream()
        while (line.length < 96) {
            val b = ins.read()
            if (b < 0 || b == '\n'.code) break
            line.append(b.toChar())
        }
        val m = Regex("^TDD1 ([A-Za-z0-9_-]{1,64})$").find(line.toString().trim())
        val id = m?.groupValues?.get(1)
        if (id == null || !core.dialInAdmits()) {
            runCatching { c.getOutputStream().apply { write("no\n".toByteArray()); flush() } }
            runCatching { c.close() }
            return
        }
        c.getOutputStream().apply { write("ok\n".toByteArray()); flush() }
        c.soTimeout = 0
        Log.i("TwinDesk", "dial-in: a computer connected from ${c.inetAddress?.hostAddress}")
        core.onDialed(id, Relay.pipe(c))
    }

    companion object { const val PORT = 47807 }
}
