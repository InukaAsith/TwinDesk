// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files both ways, as the phone app's Files.kt without folders' targets, the outbox or fx2: the computer's
// file.offer lands in Downloads › TwinDesk; ours go out from a picker or another app's Share. Each file's
// bytes go as one HTTPS stream on the session's port when the computer gave a token (welcome {fx},
// "fast files", shared/fastfile.js), else as file.chunk on the session. The SHA-256 is checked either way.
package com.twindesk.tv

import android.content.ContentValues
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.util.Log
import android.webkit.MimeTypeMap
import com.twindesk.android.Proto
import com.twindesk.android.hex
import com.twindesk.android.msg
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody
import okio.BufferedSink
import org.json.JSONObject
import java.io.IOException
import java.io.OutputStream
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors

class Files(private val tv: Tv) {
    // uri: the MediaStore row (Android 10 and later); file: Downloads/TwinDesk/… itself on Android 8 and 9.
    private class Incoming(val id: String, val batch: String, val name: String, val size: Long, val out: OutputStream, val uri: Uri?, val file: java.io.File? = null) {
        val hash: MessageDigest = MessageDigest.getInstance("SHA-256")
        var got = 0L
        var seq = 0
        @Volatile var pulling = false
        @Volatile var heldEnd: JSONObject? = null
        @Volatile var stop: (() -> Unit)? = null
    }
    private class Outgoing(val id: String, val uri: Uri, val name: String, val size: Long) { @Volatile var state = "offered" }
    private class Batch(val id: String, val count: Int) { var done = 0; var ok = true; var first = "" }

    private val io = Executors.newSingleThreadExecutor { r -> Thread(r, "tv-files").apply { isDaemon = true } }
    private val pulls = Executors.newCachedThreadPool { r -> Thread(r, "tv-files-fx").apply { isDaemon = true } }
    private val incoming = ConcurrentHashMap<String, Incoming>()
    private val batches = ConcurrentHashMap<String, Batch>()
    private val outgoing = CopyOnWriteArrayList<Outgoing>()
    @Volatile private var fxBroken = false
    @Volatile var line = ""; private set // what the TV shows: "Receiving 2 files…", "Received photo.jpg"
    val busy get() = incoming.isNotEmpty() || outgoing.isNotEmpty()

    // The latest lines, newest first (the Files tab).
    val recent = java.util.concurrent.CopyOnWriteArrayList<String>()
    private fun note(s: String) {
        line = s
        if (!s.endsWith("…")) { recent.add(0, s); while (recent.size > 8) recent.removeAt(recent.size - 1) }
        tv.changed()
    }

    fun onWelcome() { fxBroken = false }

    fun onClosed() = io.execute {
        for (f in incoming.values) { f.stop?.invoke(); runCatching { f.out.close() }; drop(f) }
        incoming.clear()
        batches.clear()
        outgoing.clear()
    }

    fun onMessage(t: String, m: JSONObject): Boolean {
        when (t) {
            Proto.T.FILE_OFFER -> io.execute { offer(m) }
            Proto.T.FILE_CHUNK -> io.execute { chunk(m) }
            Proto.T.FILE_END -> io.execute { end(m) }
            Proto.T.FILE_PULL -> io.execute { pull(m) }
            Proto.T.FILE_CANCEL -> io.execute {
                abort(m.optString("id"), "cancelled", false)
                outgoing.removeAll { it.id == m.optString("id") }
            }
            Proto.T.FILE_ACCEPT -> outgoing.find { it.id == m.optString("id") }?.let { it.state = "accepted"; io.execute { pump() } }
            Proto.T.FILE_REFUSE -> outgoing.removeAll { it.id == m.optString("id") }
            Proto.T.FILE_DONE, Proto.T.FILES_DONE -> {}
            else -> return false
        }
        return true
    }

    // ---- in ----

    private fun clean(s: String): String {
        var n = s.replace(Regex("[\\u0000-\\u001f/:\\\\]"), "_").trim()
        if (n.isEmpty() || n == "." || n == "..") n = "file"
        return n.take(200)
    }

    private fun mimeOf(name: String) = MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase()) ?: "application/octet-stream"

    private fun offer(m: JSONObject) {
        val id = m.optString("id")
        if (id.isEmpty() || incoming.containsKey(id)) return
        val drop = m.optString("drop")
        if (drop != "send" && drop != "drag") return refuse(id, "not_allowed")
        val size = m.optLong("size", -1)
        if (size < 0 || size > Proto.FILE_MAX_BYTES) return refuse(id, "too_big")
        if (Build.VERSION.SDK_INT < 29 && tv.ctx.checkSelfPermission(android.Manifest.permission.WRITE_EXTERNAL_STORAGE) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            note("Open TwinDesk TV and allow storage to receive files")
            return refuse(id, "not_allowed")
        }
        val batchId = (if (drop == "drag") m.optString("drag") else m.optString("batch")).ifEmpty { id }
        val rel = m.optString("rel").ifEmpty { m.optString("name") }.split('/').filter { it.isNotEmpty() }.map(::clean)
        if (rel.isEmpty()) return refuse(id, "bad_name")
        val batch = batches.getOrPut(batchId) { Batch(batchId, m.optInt("count", 1).coerceAtLeast(1)) }
        val name = rel.last()
        if (batch.first.isEmpty()) batch.first = name
        try {
            incoming[id] = if (Build.VERSION.SDK_INT >= 29) {
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, name)
                    put(MediaStore.Downloads.MIME_TYPE, mimeOf(name))
                    put(MediaStore.Downloads.RELATIVE_PATH, (listOf("Download", "TwinDesk") + rel.dropLast(1)).joinToString("/") + "/")
                    put(MediaStore.Downloads.IS_PENDING, 1)
                }
                val uri = tv.ctx.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: throw IOException("no space")
                Incoming(id, batchId, name, size, tv.ctx.contentResolver.openOutputStream(uri)!!, uri)
            } else {
                // Android 8 and 9: the folder itself, with the storage permission (asked for in MainActivity).
                @Suppress("DEPRECATION")
                val dir = java.io.File(android.os.Environment.getExternalStoragePublicDirectory(android.os.Environment.DIRECTORY_DOWNLOADS), (listOf("TwinDesk") + rel.dropLast(1)).joinToString("/"))
                dir.mkdirs()
                var file = java.io.File(dir, name)
                var i = 2
                val dot = name.lastIndexOf('.')
                while (file.exists()) file = java.io.File(dir, if (dot > 0) "${name.substring(0, dot)} ${i++}${name.substring(dot)}" else "$name ${i++}")
                Incoming(id, batchId, file.name, size, file.outputStream(), null, file)
            }
            tv.send(msg(Proto.T.FILE_ACCEPT, "id" to id))
            note(if (batch.count == 1) "Receiving $name…" else "Receiving ${batch.count} files…")
        } catch (e: Exception) {
            Log.w("TwinDeskTV", "offer $name: ${e.message}")
            refuse(id, "not_allowed")
            finished(batch, false)
        }
    }

    // A file that didn't arrive whole: gone again.
    private fun drop(f: Incoming) {
        f.uri?.let { runCatching { tv.ctx.contentResolver.delete(it, null, null) } }
        f.file?.delete()
    }

    private fun refuse(id: String, why: String) { tv.send(msg(Proto.T.FILE_REFUSE, "id" to id, "why" to why)) }

    private fun chunk(m: JSONObject) {
        val f = incoming[m.optString("id")] ?: return
        if (f.pulling) return abort(f.id, "out of order", true)
        try {
            val data = android.util.Base64.decode(m.optString("data"), android.util.Base64.DEFAULT)
            if (m.optInt("seq") != f.seq++ || f.got + data.size > f.size) return abort(f.id, "out of order", true)
            f.out.write(data)
            f.hash.update(data)
            f.got += data.size
        } catch (e: Exception) {
            abort(f.id, e.message ?: "write failed", true)
        }
    }

    private fun end(m: JSONObject) {
        val f = incoming[m.optString("id")] ?: return
        if (f.pulling) { f.heldEnd = m; return }
        incoming.remove(f.id)
        val batch = batches[f.batch]
        val ok = f.got == f.size && f.hash.digest().hex() == m.optString("sha256")
        runCatching { f.out.close() }
        if (!ok) {
            drop(f)
            tv.send(msg(Proto.T.FILE_DONE, "id" to f.id, "ok" to false, "error" to "checksum"))
            batch?.let { finished(it, false) }
            return
        }
        if (f.uri != null) tv.ctx.contentResolver.update(f.uri, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null)
        else f.file?.let { android.media.MediaScannerConnection.scanFile(tv.ctx, arrayOf(it.path), arrayOf(mimeOf(it.name)), null) }
        tv.send(msg(Proto.T.FILE_DONE, "id" to f.id, "ok" to true, "path" to "Download/TwinDesk/${f.name}"))
        batch?.let { finished(it, true) }
    }

    private fun abort(id: String, why: String, tell: Boolean) {
        val f = incoming.remove(id) ?: return
        f.stop?.invoke()
        runCatching { f.out.close() }
        drop(f)
        if (tell) tv.send(msg(Proto.T.FILE_CANCEL, "id" to id))
        Log.w("TwinDeskTV", "file ${f.name}: $why")
        batches[f.batch]?.let { finished(it, false) }
    }

    private fun finished(b: Batch, ok: Boolean) {
        b.done++
        if (!ok) b.ok = false
        if (b.done < b.count) return
        batches.remove(b.id)
        tv.send(msg(Proto.T.FILES_DONE, "batch" to b.id, "ok" to b.ok, "where" to "Download/TwinDesk", "files" to b.done))
        note(if (!b.ok) "Some files didn’t arrive" else if (b.count == 1) "Received ${b.first} in Downloads › TwinDesk" else "Received ${b.count} files in Downloads › TwinDesk")
    }

    // file.pull {id}: GET its bytes (fast files). {failed} when we can't: the computer sends file.chunk.
    private fun pull(m: JSONObject) {
        val id = m.optString("id")
        val f = incoming[id]
        val token = tv.link.fxToken
        val end = tv.link.endpoint()
        val client = tv.link.https()
        if (m.has("fx2") || f == null || fxBroken || token.isEmpty() || end == null || client == null || f.pulling || f.got > 0 || f.seq > 0) {
            tv.send(msg(Proto.T.FILE_PULL, "id" to id, "failed" to true).apply { if (m.has("fx2")) put("fx2", 1) })
            return
        }
        f.pulling = true
        pulls.execute {
            var error: String? = null
            var wrote = false
            try {
                val h = if (end.first.contains(':')) "[${end.first}]" else end.first
                val call = client.newCall(Request.Builder().url("https://$h:${end.second}${Proto.FX_PATH}${Uri.encode(f.id)}").header(Proto.FX_HEADER, token).build())
                f.stop = { call.cancel() }
                call.execute().use { res ->
                    if (res.code != 200) throw IOException("HTTP ${res.code}")
                    res.body.byteStream().use { s ->
                        val buf = ByteArray(256 * 1024)
                        while (true) {
                            val n = s.read(buf)
                            if (n < 0) break
                            if (incoming[f.id] !== f) throw IOException("cancelled")
                            if (f.got + n > f.size) throw IOException("more than offered")
                            wrote = true
                            f.out.write(buf, 0, n)
                            f.hash.update(buf, 0, n)
                            f.got += n
                        }
                    }
                }
            } catch (e: Exception) { error = e.message ?: "transfer failed" }
            io.execute {
                f.pulling = false
                if (error != null) {
                    if (wrote || incoming[f.id] !== f) return@execute abort(f.id, error, true)
                    fxBroken = true
                    tv.send(msg(Proto.T.FILE_PULL, "id" to f.id, "failed" to true))
                    return@execute
                }
                f.heldEnd?.let { f.heldEnd = null; end(it) }
            }
        }
    }

    // ---- out ----

    fun send(uris: List<Uri>) = io.execute {
        if (!tv.link.connected || uris.isEmpty()) return@execute
        val items = uris.mapNotNull { u ->
            runCatching {
                tv.ctx.contentResolver.query(u, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
                    if (!c.moveToFirst()) null else Triple(u, c.getString(0) ?: "file", if (c.isNull(1)) -1L else c.getLong(1))
                }
            }.getOrNull()?.takeIf { it.third >= 0 }
        }
        if (items.isEmpty()) return@execute
        val batch = UUID.randomUUID().toString()
        val bytes = items.sumOf { it.third }
        items.forEachIndexed { i, (u, name, size) ->
            val id = UUID.randomUUID().toString()
            outgoing.add(Outgoing(id, u, name, size))
            tv.send(msg(Proto.T.FILE_OFFER, "id" to id, "name" to name, "size" to size, "drop" to "send", "batch" to batch, "rel" to name, "index" to i, "count" to items.size, "bytes" to bytes))
        }
        note(if (items.size == 1) "Sending ${items[0].second}…" else "Sending ${items.size} files…")
    }

    private fun pump() {
        while (true) {
            val f = outgoing.firstOrNull { it.state == "accepted" } ?: return
            f.state = "sending"
            val sha = try { if (!fxBroken && tv.link.fxToken.isNotEmpty()) upload(f) else null } catch (e: Early) {
                Log.w("TwinDeskTV", "fast file ${f.name}: ${e.message}: file.chunk for this session")
                fxBroken = true
                null
            } catch (e: Exception) {
                Log.w("TwinDeskTV", "send ${f.name}: ${e.message}")
                tv.send(msg(Proto.T.FILE_CANCEL, "id" to f.id))
                outgoing.remove(f)
                continue
            }
            if (sha != null) tv.send(msg(Proto.T.FILE_END, "id" to f.id, "sha256" to sha))
            else chunks(f)
            outgoing.remove(f)
            if (outgoing.isEmpty()) note("Sent to ${tv.link.host?.name ?: "the computer"}")
        }
    }

    private class Early(message: String) : IOException(message)

    private fun upload(f: Outgoing): String {
        val token = tv.link.fxToken
        val end = tv.link.endpoint() ?: throw Early("not connected")
        val client = tv.link.https() ?: throw Early("not connected")
        val md = MessageDigest.getInstance("SHA-256")
        var sent = 0L
        val body = object : RequestBody() {
            override fun contentType() = "application/octet-stream".toMediaType()
            override fun contentLength() = f.size
            override fun isOneShot() = true
            override fun writeTo(sink: BufferedSink) {
                tv.ctx.contentResolver.openInputStream(f.uri)!!.use { s ->
                    val buf = ByteArray(256 * 1024)
                    val out = sink.outputStream()
                    while (true) {
                        if (!outgoing.contains(f)) throw IOException("cancelled")
                        val n = s.read(buf)
                        if (n < 0) break
                        if (sent + n > f.size) throw IOException("the file grew")
                        md.update(buf, 0, n)
                        out.write(buf, 0, n)
                        sent += n
                    }
                }
            }
        }
        val h = if (end.first.contains(':')) "[${end.first}]" else end.first
        try {
            val code = client.newCall(Request.Builder().url("https://$h:${end.second}${Proto.FX_PATH}${Uri.encode(f.id)}").header(Proto.FX_HEADER, token).put(body).build()).execute().use { it.code }
            if (code != 200) throw if (sent == 0L) Early("HTTP $code") else IOException("HTTP $code")
        } catch (e: Early) { throw e } catch (e: IOException) {
            if (sent == 0L && outgoing.contains(f)) throw Early(e.message ?: "no answer")
            throw e
        }
        if (sent != f.size) throw IOException("the file shrank")
        return md.digest().hex()
    }

    private fun chunks(f: Outgoing) {
        val md = MessageDigest.getInstance("SHA-256")
        var seq = 0
        try {
            tv.ctx.contentResolver.openInputStream(f.uri)!!.use { s ->
                val buf = ByteArray(Proto.FILE_CHUNK_BYTES)
                while (true) {
                    if (!outgoing.contains(f) || !tv.link.connected) return
                    while (tv.link.queued() > 1024 * 1024) Thread.sleep(5)
                    var n = 0
                    while (n < buf.size) { val r = s.read(buf, n, buf.size - n); if (r < 0) break; n += r }
                    if (n <= 0) break
                    md.update(buf, 0, n)
                    tv.send(msg(Proto.T.FILE_CHUNK, "id" to f.id, "seq" to seq++, "data" to android.util.Base64.encodeToString(buf, 0, n, android.util.Base64.NO_WRAP)))
                    if (n < buf.size) break
                }
            }
            tv.send(msg(Proto.T.FILE_END, "id" to f.id, "sha256" to md.digest().hex()))
        } catch (e: Exception) {
            Log.w("TwinDeskTV", "send ${f.name}: ${e.message}")
            tv.send(msg(Proto.T.FILE_CANCEL, "id" to f.id))
        }
    }
}
