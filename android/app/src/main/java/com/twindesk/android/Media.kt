// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Photos and videos on the computer (Hub.kt): the phone's gallery a page at a time (media.list),
// small pictures for the grid (media.thumb, the ones on screen first), a big one to look at
// (media.view), the files themselves to the computer's Downloads (media.save, as Send), and
// removing them (media.delete: right away with All files access, else Android's confirmation,
// tapped from a notification here).
// Nothing runs on its own: it answers what the computer asks while its page is open.
package com.twindesk.android

import android.content.ContentUris
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.BaseColumns
import android.provider.MediaStore
import android.provider.MediaStore.Files.FileColumns as F
import android.provider.MediaStore.MediaColumns as C
import android.util.Base64
import android.util.Size
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream

class Media(private val hub: Hub, private val core: Core) {
    private val cr = core.ctx.contentResolver
    private val want = ArrayDeque<String>() // pictures still to send, the computer's order
    private var pumping = false
    @Volatile private var stopped = false

    fun stop() {
        stopped = true
        synchronized(want) { want.clear() }
    }

    // One page of the gallery, newest first. `before` is where the last page ended ("<date>:<id>").
    fun list(m: JSONObject): JSONObject {
        val kind = m.str("kind", 20)
        val n = m.optInt("n", 120).coerceIn(1, 500)
        val before = m.str("before", 40)
        val sel = StringBuilder(
            when (kind) {
                "photos" -> "${F.MEDIA_TYPE} = ${F.MEDIA_TYPE_IMAGE}"
                "videos" -> "${F.MEDIA_TYPE} = ${F.MEDIA_TYPE_VIDEO}"
                "screenshots" -> "${F.MEDIA_TYPE} = ${F.MEDIA_TYPE_IMAGE} AND (${C.RELATIVE_PATH} LIKE '%Screenshots%' OR ${C.BUCKET_DISPLAY_NAME} = 'Screenshots')"
                else -> "${F.MEDIA_TYPE} IN (${F.MEDIA_TYPE_IMAGE}, ${F.MEDIA_TYPE_VIDEO})"
            },
        )
        val args = ArrayList<String>()
        // One album's (Photos' albums, media.albums): its bucket.
        val album = m.str("album", 24).takeIf { Regex("^-?\\d{1,20}$").matches(it) }
        if (album != null) {
            sel.append(" AND ${C.BUCKET_ID} = ?")
            args += album
        }
        val (bd, bi) = before.split(':').let { (it.getOrNull(0)?.toLongOrNull() ?: 0L) to (it.getOrNull(1)?.toLongOrNull() ?: 0L) }
        if (bd > 0) {
            sel.append(" AND (${C.DATE_ADDED} < ? OR (${C.DATE_ADDED} = ? AND ${BaseColumns._ID} < ?))")
            args += listOf(bd.toString(), bd.toString(), bi.toString())
        }
        val items = JSONArray()
        var last = ""
        var more = false
        cr.query(
            MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL),
            arrayOf(BaseColumns._ID, F.MEDIA_TYPE, C.DATE_ADDED, C.DATE_TAKEN, C.WIDTH, C.HEIGHT, C.SIZE, C.DISPLAY_NAME, C.DURATION, C.BUCKET_DISPLAY_NAME, C.ORIENTATION),
            sel.toString(), args.toTypedArray(), "${C.DATE_ADDED} DESC, ${BaseColumns._ID} DESC",
        )?.use { c ->
            while (c.moveToNext()) {
                if (items.length() >= n) { more = true; break }
                val id = c.getLong(0)
                val video = c.getInt(1) == F.MEDIA_TYPE_VIDEO
                val added = c.getLong(2)
                val taken = c.getLong(3)
                val turned = c.getInt(10) % 180 != 0
                items.put(
                    JSONObject().put("id", (if (video) "v" else "i") + id).put("video", video).put("at", if (taken > 0) taken else added * 1000)
                        .put("w", if (turned) c.getInt(5) else c.getInt(4)).put("h", if (turned) c.getInt(4) else c.getInt(5))
                        .put("size", c.getLong(6)).put("name", c.getString(7) ?: "").put("dur", c.getLong(8)).put("album", c.getString(9) ?: ""),
                )
                last = "$added:$id"
            }
        }
        return msg(Proto.T.MEDIA_LIST, "kind" to kind, "before" to before, "items" to items, "more" to more, "next" to last).apply { if (album != null) put("album", album) }
    }

    // The albums (Camera, Screenshots, WhatsApp Images…): each one's name, how many and its newest
    // as the cover, the biggest first.
    fun albums(): JSONObject {
        data class A(val id: String, var name: String, var n: Int, val cover: String)
        val by = LinkedHashMap<String, A>()
        cr.query(
            MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL),
            arrayOf(BaseColumns._ID, F.MEDIA_TYPE, C.BUCKET_ID, C.BUCKET_DISPLAY_NAME),
            "${F.MEDIA_TYPE} IN (${F.MEDIA_TYPE_IMAGE}, ${F.MEDIA_TYPE_VIDEO})", null, "${C.DATE_ADDED} DESC, ${BaseColumns._ID} DESC",
        )?.use { c ->
            while (c.moveToNext()) {
                val b = c.getString(2) ?: continue
                val a = by[b]
                if (a != null) { a.n++; continue }
                val id = (if (c.getInt(1) == F.MEDIA_TYPE_VIDEO) "v" else "i") + c.getLong(0)
                by[b] = A(b, (c.getString(3) ?: "").ifEmpty { "Other" }, 1, id)
            }
        }
        val items = JSONArray()
        for (a in by.values.sortedByDescending { it.n }.take(200)) items.put(JSONObject().put("id", a.id).put("name", a.name.take(100)).put("n", a.n).put("cover", a.cover))
        return msg(Proto.T.MEDIA_ALBUMS, "items" to items)
    }

    private fun uri(id: String): Uri? {
        val n = id.drop(1).toLongOrNull() ?: return null
        return when (id.firstOrNull()) {
            'i' -> ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, n)
            'v' -> ContentUris.withAppendedId(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, n)
            else -> null
        }
    }

    // These next: the ones still waiting from before are dropped (scrolled past).
    fun thumbs(ids: JSONArray?) {
        val list = (0 until (ids?.length() ?: 0)).map { ids!!.optString(it).take(40) }.filter { it.isNotEmpty() }.take(300)
        synchronized(want) {
            want.clear()
            want.addAll(list)
            if (pumping || list.isEmpty()) return
            pumping = true
        }
        hub.run { pump() }
    }

    // One at a time, while the link has little queued: input and the rest never wait behind them.
    private fun pump() {
        try {
            while (!stopped && core.link.connected && !core.link.ble) {
                val id = synchronized(want) { want.removeFirstOrNull() } ?: break
                while (core.link.queued() > 256 * 1024 && !stopped) Thread.sleep(5)
                val data = runCatching { jpeg(cr.loadThumbnail(uri(id)!!, Size(256, 256), null), 72) }.getOrNull()
                core.send(msg(Proto.T.MEDIA_THUMB, "id" to id, "data" to data))
            }
        } finally {
            synchronized(want) { pumping = false; if (want.isNotEmpty() && !stopped) { pumping = true; hub.run { pump() } } }
        }
    }

    // A big picture to look at (a video's frame).
    fun view(id: String): String? = runCatching {
        val u = uri(id)!!
        val b = if (id.startsWith("v")) cr.loadThumbnail(u, Size(1280, 1280), null)
        else ImageDecoder.decodeBitmap(ImageDecoder.createSource(cr, u)) { d, info, _ ->
            val s = info.size
            val k = 1600.0 / maxOf(s.width, s.height)
            if (k < 1) d.setTargetSize((s.width * k).toInt().coerceAtLeast(1), (s.height * k).toInt().coerceAtLeast(1))
            d.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        }
        jpeg(b, 85)
    }.getOrNull()

    // The files themselves, to the computer's Downloads (as Send to computer).
    fun save(ids: JSONArray?) {
        val uris = (0 until (ids?.length() ?: 0)).mapNotNull { uri(ids!!.optString(it)) }.take(500)
        if (uris.isNotEmpty()) core.files.send(core.files.describe(uris), "send")
    }

    // Remove these from the phone. Answers media.delete {ids: the ones gone, failed, confirm: how many
    // wait for Delete to be tapped here}.
    fun delete(ids: JSONArray?): JSONObject {
        val asked = (0 until (ids?.length() ?: 0)).map { ids!!.optString(it).take(40) }.filter { uri(it) != null }.distinct().take(300)
        val gone = JSONArray()
        val left = ArrayList<Pair<String, Uri>>()
        val direct = Build.VERSION.SDK_INT < 30 || Environment.isExternalStorageManager()
        for (id in asked) {
            val u = uri(id)!!
            val ok = direct && runCatching { cr.delete(u, null, null) > 0 }.getOrDefault(false)
            if (ok) gone.put(id) else left += id to u
        }
        var confirm = 0
        if (left.isNotEmpty() && Build.VERSION.SDK_INT >= 30) {
            runCatching {
                val pi = MediaStore.createDeleteRequest(cr, left.map { it.second })
                Notify.mediaDelete(core.ctx, core.host?.name ?: tr("Your computer"), left.size, pi)
                confirm = left.size
            }
        }
        return msg(Proto.T.MEDIA_DELETE, "ids" to gone, "failed" to left.size - confirm, "confirm" to confirm)
    }

    // ---- Photo backup (the computer asks; nothing here runs on its own) ----

    // One album's items, light (media.index): newest first, `before` where the last page ended.
    fun index(m: JSONObject): JSONObject {
        val album = m.str("album", 80)
        val before = m.str("before", 40)
        val n = m.optInt("n", 500).coerceIn(1, 1000)
        val videos = m.optBoolean("videos")
        val items = JSONArray()
        var last = ""
        var more = false
        if (Regex("^-?\\d{1,20}$").matches(album)) {
            val sel = StringBuilder("${C.BUCKET_ID} = ? AND ${F.MEDIA_TYPE} " + if (videos) "IN (${F.MEDIA_TYPE_IMAGE}, ${F.MEDIA_TYPE_VIDEO})" else "= ${F.MEDIA_TYPE_IMAGE}")
            val args = arrayListOf(album)
            val (bd, bi) = before.split(':').let { (it.getOrNull(0)?.toLongOrNull() ?: 0L) to (it.getOrNull(1)?.toLongOrNull() ?: 0L) }
            if (bd > 0) {
                sel.append(" AND (${C.DATE_ADDED} < ? OR (${C.DATE_ADDED} = ? AND ${BaseColumns._ID} < ?))")
                args += listOf(bd.toString(), bd.toString(), bi.toString())
            }
            cr.query(
                MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL),
                arrayOf(BaseColumns._ID, F.MEDIA_TYPE, C.DATE_ADDED, C.DATE_TAKEN, C.SIZE, C.DISPLAY_NAME),
                sel.toString(), args.toTypedArray(), "${C.DATE_ADDED} DESC, ${BaseColumns._ID} DESC",
            )?.use { c ->
                while (c.moveToNext()) {
                    if (items.length() >= n) { more = true; break }
                    val id = (if (c.getInt(1) == F.MEDIA_TYPE_VIDEO) "v" else "i") + c.getLong(0)
                    val added = c.getLong(2)
                    val taken = c.getLong(3)
                    items.put(JSONObject().put("key", id).put("id", id).put("name", c.getString(5) ?: "").put("at", if (taken > 0) taken else added * 1000)
                        .put("size", c.getLong(4)).put("video", id.startsWith("v")))
                    last = "$added:${c.getLong(0)}"
                }
            }
        }
        return msg(Proto.T.MEDIA_INDEX, "album" to album, "before" to before, "items" to items, "more" to more, "next" to last)
    }

    // Which of these are still in the library (media.has): a photo moved to another album still is.
    fun has(keys: JSONArray?): JSONObject {
        val asked = (0 until (keys?.length() ?: 0)).map { keys!!.optString(it).take(40) }.filter { uri(it) != null }.distinct().take(300)
        val there = JSONArray()
        for ((pre, ids) in asked.groupBy { it.first() }) {
            val nums = ids.mapNotNull { it.drop(1).toLongOrNull() }
            if (nums.isEmpty()) continue
            val base = if (pre == 'v') MediaStore.Video.Media.EXTERNAL_CONTENT_URI else MediaStore.Images.Media.EXTERNAL_CONTENT_URI
            cr.query(base, arrayOf(BaseColumns._ID), "${BaseColumns._ID} IN (${nums.joinToString(",")})", null, null)?.use { c ->
                while (c.moveToNext()) there.put("$pre${c.getLong(0)}")
            }
        }
        return msg(Proto.T.MEDIA_HAS, "keys" to there)
    }

    // One file to the computer's backup folder: file.offer drop 'backup' of the batch it named.
    fun backup(id: String, batch: String) {
        val u = uri(id)
        val items = if (u == null) emptyList() else runCatching { core.files.describe(listOf(u)) }.getOrDefault(emptyList())
        if (batch.isEmpty() || items.isEmpty() || !core.files.send(items, "backup", batch)) {
            core.send(msg(Proto.T.MEDIA_BACKUP, "batch" to batch, "ok" to false, "gone" to items.isEmpty()))
        }
    }

    private fun jpeg(b: Bitmap, q: Int): String {
        val out = ByteArrayOutputStream()
        b.compress(Bitmap.CompressFormat.JPEG, q, out)
        return "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    }
}
