// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A synced folder's bytes (SyncLink.kt): HTTPS on the session's port, with the session's own client, whose
// certificate check is the paired computer's (Link.fx()), so neither a file nor the token goes to anyone else.
// No wake lock and no Wi-Fi lock (Awake.kt is for files someone sends): a phone that sleeps in the middle
// stops there, and the file comes from its start another time.
package com.twindesk.android

import okhttp3.Call
import okhttp3.MediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okio.BufferedSink
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap

class SyncHttp(
    private val base: String, // https://address:port
    private val token: String,
    private val client: OkHttpClient,
) : SyncTransport {
    private val calls: MutableSet<Call> = ConcurrentHashMap.newKeySet()
    @Volatile private var cancelled = false

    private fun <T> call(r: Request, f: (okhttp3.Response) -> T): T {
        val c = client.newCall(r)
        calls.add(c)
        try {
            if (cancelled) throw IOException("cancelled")
            return c.execute().use(f)
        } finally { calls.remove(c) }
    }

    private fun request(path: String) = Request.Builder().url(base + path).header(SyncLink.HEADER, token)

    override fun get(pathAndQuery: String, to: File): Boolean = call(request(pathAndQuery).build()) { r ->
        if (r.code != 200) return@call false
        FileOutputStream(to).use { out ->
            val i = r.body.byteStream()
            val buf = ByteArray(128 * 1024)
            while (true) {
                val n = i.read(buf)
                if (n < 0) break
                out.write(buf, 0, n)
            }
            out.fd.sync() // on the disk before it takes a file's place
        }
        true
    }

    override fun put(pathAndQuery: String, from: File): Boolean {
        val size = from.length()
        val body = object : RequestBody() {
            override fun contentType(): MediaType? = null
            override fun contentLength() = size
            override fun isOneShot() = true
            override fun writeTo(sink: BufferedSink) = FileInputStream(from).use { i ->
                val buf = ByteArray(128 * 1024)
                var left = size
                while (left > 0) {
                    val n = i.read(buf, 0, minOf(left, buf.size.toLong()).toInt())
                    if (n < 0) throw IOException("the file changed")
                    sink.write(buf, 0, n)
                    left -= n
                }
            }
        }
        return call(request(pathAndQuery).put(body).build()) { it.code == 200 }
    }

    override fun cancel() {
        cancelled = true
        for (c in calls) runCatching { c.cancel() }
    }
}
