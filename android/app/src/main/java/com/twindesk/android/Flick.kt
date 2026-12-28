// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Flick (docs/flick.md): files and photos held above the Flick page (FlickPage.kt). At a side of the screen they are half here and
// half on the computer, moving along with the hand; let go there, or flicked off, they go to it, and come in on the opposite side of
// its screen, at the same place along it (`flick`, shared/flick.js; the files go as Send files does). Pulled back in, nothing is
// sent. With another phone (Peer.kt) in place of the computer it is the same.
package com.twindesk.android

import android.content.ContentUris
import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import android.provider.BaseColumns
import android.provider.MediaStore
import android.util.Base64
import android.util.Size
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutLinearInEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size as Area
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asComposeRenderEffect
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.util.UUID
import kotlin.math.hypot

private const val NEAR_DP = 34f

const val FLICK = "flick-" // how the id of a flicked batch begins (shared/flick-land.js)

object Flick {
    // Where it leaves the screen: the side, and the place along it from the top or the left (0 to 1).
    data class Off(val side: String, val at: Float)

    const val FAST = 800f // dp/s: a flick
    const val BORDER = NEAR_DP // dp: at a side, held or let go

    // The hand let go at (x, y), moving (vx, vy) px/s, on a w × h px screen. null: put down, not flicked.
    fun off(x: Float, y: Float, vx: Float, vy: Float, w: Float, h: Float, density: Float): Off? {
        if (w <= 0 || h <= 0) return null
        val px = x.coerceIn(0f, w)
        val py = y.coerceIn(0f, h)
        if (hypot(vx, vy) >= FAST * density) { // on along its way, to the first side it meets
            val tx = if (vx > 0) (w - px) / vx else if (vx < 0) px / -vx else Float.MAX_VALUE
            val ty = if (vy > 0) (h - py) / vy else if (vy < 0) py / -vy else Float.MAX_VALUE
            return if (tx < ty) Off(if (vx > 0) "right" else "left", ((py + vy * tx) / h).coerceIn(0f, 1f))
            else Off(if (vy > 0) "bottom" else "top", ((px + vx * ty) / w).coerceIn(0f, 1f))
        }
        val near = listOf("left" to px, "right" to w - px, "top" to py, "bottom" to h - py).minByOrNull { it.second }!!
        if (near.second > BORDER * density) return null
        return Off(near.first, if (near.first == "left" || near.first == "right") py / h else px / w)
    }

    fun opposite(side: String) = when (side) { "left" -> "right"; "right" -> "left"; "top" -> "bottom"; else -> "top" }

    // The files held above the page, while they are. from: where each picture was lifted from.
    class Pile(val entries: List<Entry>, pics: List<ImageBitmap?>, val from: List<Rect?>, at: Offset) {
        val count = entries.size
        val uris = entries.mapTo(HashSet()) { it.uri }
        var pics by mutableStateOf(pics)
        var at by mutableStateOf(at)
        val far = HashMap<String, Float>() // side -> the furthest from it so far
        val fly = Animatable(0f) // 0 held, 1 off the screen (to), or back in its place (back)
        var to by mutableStateOf<Offset?>(null)
        var back by mutableStateOf(false)
        @Volatile var files: JSONArray? = null // with their small pictures, once made
    }
    var pile by mutableStateOf<Pile?>(null)

    // Held at a side of the screen: half here, half there.
    class Hold(val id: String, val side: String, at: Float) {
        var at by mutableStateOf(at)
        var sent = 0L
        var went by mutableStateOf(0L) // let go: when
    }
    var hold by mutableStateOf<Hold?>(null)
    var web by mutableStateOf<FlickScene?>(null) // a plugin's animation, in place of our files
    var under by mutableStateOf<FlickScene?>(null) // the light at the edge and the screen bent there, under it
    private var still = "" // the screen as the files were lifted off it
    private const val AT_MS = 33 // the hand along the edge, told at most this often
    private const val AWAY = 112f // …and this far: pulled back in
    private const val REACH = 84f // dp: the held picture's own side is at the screen's by now, so there it begins
    private const val TOWARD = 20f // …once the hand has gone this much towards it: a picture lifted near a side stays held
    // far: the furthest from that side the hand has been since it was lifted, or pulled back in.
    fun begins(d: Float, far: Float, density: Float) = d <= BORDER * density || (d <= REACH * density && far - d >= TOWARD * density)

    // The page that lights the edge and the plugin's, loaded and waiting while the Flick page is open: they begin at once.
    private var spare: FlickScene? = null
    private var spareWeb: FlickScene? = null
    private var open = false
    private fun lamp(core: Core) = runCatching { FlickScene(core.ctx, core, null) { under?.destroy(); under = null; if (hold?.went == 0L) plain = true; warm(core) } }.getOrNull()
    private fun play(core: Core, sc: PluginPages.Scene) = runCatching { FlickScene(core.ctx, core, sc) { web?.destroy(); web = null; warm(core) } }.getOrNull()
    fun warm(core: Core) {
        if (!open || !linked(core) || !core.flickIn.on) return cool()
        core.pluginPages.again()
        val sc = core.pluginPages.scene
        if (spare?.dead == true) { spare?.destroy(); spare = null }
        if (spareWeb != null && (spareWeb?.scene !== sc || spareWeb?.dead == true)) { spareWeb?.destroy(); spareWeb = null }
        if (spare == null && under == null && (sc == null || sc.light != null)) spare = lamp(core)
        if (spareWeb == null && web == null && sc != null) spareWeb = play(core, sc)
    }
    private fun cool() { spare?.destroy(); spare = null; spareWeb?.destroy(); spareWeb = null }
    fun shown(core: Core, on: Boolean) { open = on; warm(core) }
    var plain by mutableStateOf(false) // the page can't draw here (no graphics): our own simple light instead

    var screen = IntSize.Zero

    // album: the folder it's in; ms: how long a video is.
    data class Entry(val uri: Uri, val name: String, val size: Long, val at: Long, val video: Boolean = false, val album: String = "", val ms: Long = 0)

    // The chosen ones, from both tabs and the system's pickers: they stay until sent or taken off, whichever page is open.
    val shelf = androidx.compose.runtime.mutableStateListOf<Entry>()

    // Where it goes: the computer, or the other phone (one of them has the session).
    fun linked(core: Core) = core.link.connected || core.peer.connected
    private fun say(core: Core, vararg m: Pair<String, Any?>) { msg("flick", *m).let { if (core.link.connected) core.send(it) else core.peer.send(it) } }
    private fun slow(core: Core) = core.link.connected && core.link.ble

    // The newest photos and videos.
    fun newest(ctx: Context, max: Int = 5000): List<Entry> = runCatching {
        val type = MediaStore.Files.FileColumns.MEDIA_TYPE
        val out = ArrayList<Entry>()
        ctx.contentResolver.query(
            MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL),
            arrayOf(BaseColumns._ID, type, MediaStore.MediaColumns.DISPLAY_NAME, MediaStore.MediaColumns.SIZE, MediaStore.MediaColumns.DATE_ADDED, MediaStore.MediaColumns.BUCKET_DISPLAY_NAME, MediaStore.MediaColumns.DURATION),
            "$type IN (${MediaStore.Files.FileColumns.MEDIA_TYPE_IMAGE}, ${MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO})", null,
            "${MediaStore.MediaColumns.DATE_ADDED} DESC, ${BaseColumns._ID} DESC",
        )?.use { c ->
            while (c.moveToNext() && out.size < max) {
                val video = c.getInt(1) == MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO
                out += Entry(ContentUris.withAppendedId(if (video) MediaStore.Video.Media.EXTERNAL_CONTENT_URI else MediaStore.Images.Media.EXTERNAL_CONTENT_URI, c.getLong(0)), c.getString(2) ?: "", c.getLong(3), c.getLong(4) * 1000, video, c.getString(5) ?: "", if (video) c.getLong(6) else 0)
            }
        }
        out
    }.getOrDefault(emptyList())

    // The newest files: everything in Downloads, and what isn't a photo or a video elsewhere. Without access to all
    // files Android shows only TwinDesk's own. named: only those with it in their name.
    fun recent(ctx: Context, named: String = "", max: Int = 400): List<Entry> = runCatching {
        val type = MediaStore.Files.FileColumns.MEDIA_TYPE
        val path = if (android.os.Build.VERSION.SDK_INT >= 29) MediaStore.MediaColumns.RELATIVE_PATH else MediaStore.MediaColumns.DATA
        val out = ArrayList<Entry>()
        ctx.contentResolver.query(
            MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL),
            arrayOf(BaseColumns._ID, MediaStore.MediaColumns.DISPLAY_NAME, MediaStore.MediaColumns.SIZE, MediaStore.MediaColumns.DATE_MODIFIED, type),
            "${MediaStore.MediaColumns.SIZE} > 0 AND ${MediaStore.MediaColumns.MIME_TYPE} IS NOT NULL AND $path NOT LIKE '%Android/%' AND " +
                "($path LIKE '%Download/%' OR $type NOT IN (${MediaStore.Files.FileColumns.MEDIA_TYPE_IMAGE}, ${MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO}))" + (if (named.isEmpty()) "" else " AND ${MediaStore.MediaColumns.DISPLAY_NAME} LIKE ? ESCAPE '\\'"),
            if (named.isEmpty()) null else arrayOf("%" + named.replace(Regex("[\\\\%_]")) { "\\" + it.value } + "%"), "${MediaStore.MediaColumns.DATE_MODIFIED} DESC, ${BaseColumns._ID} DESC",
        )?.use { c ->
            while (c.moveToNext() && out.size < max) {
                val name = c.getString(1) ?: continue
                if (name.startsWith(".")) continue
                out += Entry(ContentUris.withAppendedId(MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL), c.getLong(0)), name, c.getLong(2), c.getLong(3) * 1000, c.getInt(4) == MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO)
            }
        }
        out
    }.getOrDefault(emptyList())

    // What it looks like: the system's own small picture (photos, videos, covers of songs), else made from the file itself (a PDF's
    // first page, an app's icon, the picture inside an Office file, the first lines of a text), else a page as that kind of file has.
    fun small(ctx: Context, uri: Uri, name: String = "", px: Int = 256): ImageBitmap? {
        runCatching { ctx.contentResolver.loadThumbnail(uri, Size(px, px), null).asImageBitmap() }.getOrNull()?.let { return it }
        val n = name.ifEmpty { runCatching { ctx.contentResolver.query(uri, arrayOf(MediaStore.MediaColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null } }.getOrNull() ?: "" }
        return runCatching { inside(ctx, uri, kind(n))?.asImageBitmap() }.getOrNull() ?: runCatching { paper(n).asImageBitmap() }.getOrNull()
    }

    private val TEXTS = setOf("TXT", "MD", "CSV", "JSON", "XML", "LOG", "INI", "YML", "YAML", "HTML", "CSS", "JS", "TS", "KT", "JAVA", "PY", "C", "CPP", "H", "SH", "SRT")
    private val PACKED = setOf("DOCX", "PPTX", "XLSX", "ODT", "ODS", "ODP", "PAGES", "NUMBERS", "KEY")

    private fun inside(ctx: Context, uri: Uri, k: String): Bitmap? = when (k) {
        "PDF" -> ctx.contentResolver.openFileDescriptor(uri, "r")?.use { fd ->
            android.graphics.pdf.PdfRenderer(fd).use { pdf ->
                pdf.openPage(0).use { p ->
                    val f = 256f / maxOf(p.width, p.height)
                    Bitmap.createBitmap((p.width * f).toInt().coerceAtLeast(1), (p.height * f).toInt().coerceAtLeast(1), Bitmap.Config.ARGB_8888).also { it.eraseColor(android.graphics.Color.WHITE); p.render(it, null, null, android.graphics.pdf.PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY) }
                }
            }
        }
        "APK" -> ctx.contentResolver.openFileDescriptor(uri, "r")?.use { fd ->
            val path = "/proc/self/fd/${fd.fd}"
            ctx.packageManager.getPackageArchiveInfo(path, 0)?.applicationInfo?.let { a ->
                a.sourceDir = path; a.publicSourceDir = path
                val d = a.loadIcon(ctx.packageManager)
                Bitmap.createBitmap(256, 256, Bitmap.Config.ARGB_8888).also { b -> d.setBounds(32, 32, 224, 224); d.draw(android.graphics.Canvas(b).apply { drawColor(0xFFEFF3F8.toInt()) }) }
            }
        }
        in PACKED -> ctx.contentResolver.openInputStream(uri)?.use { i ->
            java.util.zip.ZipInputStream(i.buffered()).use { z ->
                var out: Bitmap? = null
                for (n in 0 until 60) {
                    val e = z.nextEntry ?: break
                    if (e.name.matches(Regex("(docProps/thumbnail|Thumbnails/thumbnail|preview|QuickLook/Thumbnail)\\.(jpe?g|png)"))) { out = android.graphics.BitmapFactory.decodeStream(z); break }
                }
                out
            }
        }
        in TEXTS -> ctx.contentResolver.openInputStream(uri)?.use { i ->
            val b = ByteArray(900); val n = i.read(b).coerceAtLeast(0)
            val lines = String(b, 0, n, Charsets.UTF_8).replace("\t", "  ").lines().flatMap { it.chunked(30) }.take(15)
            if (lines.all { it.isBlank() }) null else Bitmap.createBitmap(256, 256, Bitmap.Config.ARGB_8888).also { m ->
                val c = android.graphics.Canvas(m); c.drawColor(0xFFEDF1F7.toInt())
                val p = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply { color = 0xFF333A44.toInt(); textSize = 14f; typeface = android.graphics.Typeface.MONOSPACE }
                lines.forEachIndexed { j, l -> c.drawText(l.take(30), 12f, 28f + j * 16f, p) }
            }
        }
        else -> null
    }

    fun kind(name: String) = name.substringAfterLast('.', "").uppercase().takeIf { it.length in 1..5 } ?: "FILE"

    // A sheet of paper with a turned corner: a drawing for the kind of file, and its letters below. back: what's behind it.
    private class Look(val color: Long, val line: String, vararg val kinds: String)
    private val LOOKS = listOf(
        Look(0xFFE5484D, "M5 6h14 M5 10.7h14 M5 15.4h14 M5 20h8", "PDF"),
        Look(0xFF2F6FED, "M5 6h14 M5 10.7h14 M5 15.4h14 M5 20h8", "DOC", "DOCX", "ODT", "RTF", "PAGES", "TXT", "MD", "EPUB"),
        Look(0xFF1E9E5A, "M4 5h16v14H4z M4 9.7h16 M4 14.4h16 M10 5v14", "XLS", "XLSX", "CSV", "ODS", "NUMBERS"),
        Look(0xFFE8692A, "M3 5h18v11H3z M12 16v4 M8 20h8 M10 8.2v4.6l4.2-2.3z", "PPT", "PPTX", "ODP", "KEY"),
        Look(0xFFB7791F, "M12 3v2 M12 7.5v2 M12 12v2 M9.5 16.5h5V21h-5z", "ZIP", "RAR", "7Z", "TAR", "GZ", "XZ", "ISO"),
        Look(0xFFD6409F, "M9 17.5V6l10-2v11.5 M9 17.5a2.5 2.5 0 1 1-5 0a2.5 2.5 0 1 1 5 0z M19 15.5a2.5 2.5 0 1 1-5 0a2.5 2.5 0 1 1 5 0z", "MP3", "M4A", "WAV", "FLAC", "OGG", "OPUS", "AAC"),
        Look(0xFF7C5CE6, "M3 6h18v12H3z M10 9.3v5.4l4.7-2.7z", "MP4", "MOV", "MKV", "AVI", "WEBM", "3GP", "M4V"),
        Look(0xFF0E9BB8, "M4 5h16v14H4z M4 16l5-5 4 4 3-3 4 4 M15.5 9h.1", "JPG", "JPEG", "PNG", "GIF", "HEIC", "HEIF", "WEBP", "SVG", "BMP", "TIFF", "DNG", "PSD"),
        Look(0xFF2FA36B, "M5 5h5v5H5z M14 5h5v5h-5z M5 14h5v5H5z M14 14h5v5h-5z", "APK", "APKS", "XAPK", "EXE", "MSI", "DMG", "DEB", "IPA"),
        Look(0xFF5B6B82, "M9 7l-5 5 5 5 M15 7l5 5-5 5", "JSON", "XML", "HTML", "CSS", "JS", "TS", "KT", "JAVA", "PY", "C", "CPP", "H", "SH", "YML", "YAML", "SQL"),
    )
    private val OTHER = Look(0xFF6E7781, "M5 6h14 M5 10.7h14 M5 15.4h14 M5 20h8")

    fun paper(name: String, back: Int = 0): Bitmap {
        val k = kind(name)
        val look = LOOKS.firstOrNull { k in it.kinds } ?: OTHER
        val b = Bitmap.createBitmap(256, 256, Bitmap.Config.ARGB_8888)
        val c = android.graphics.Canvas(b)
        c.drawColor(back)
        val p = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG)
        val path = { d: String -> androidx.core.graphics.PathParser.createPathFromPathData(d) }
        p.color = android.graphics.Color.WHITE
        p.setShadowLayer(9f, 0f, 3f, 0x40000000)
        c.drawPath(path("M60 16H152L206 70V226a14 14 0 0 1-14 14H64a14 14 0 0 1-14-14V30a14 14 0 0 1 14-14z"), p)
        p.clearShadowLayer()
        p.color = 0xFFD5DDE8.toInt()
        c.drawPath(path("M152 16L206 70H164a12 12 0 0 1-12-12z"), p)
        p.color = look.color.toInt()
        p.style = android.graphics.Paint.Style.STROKE; p.strokeWidth = 1.9f; p.strokeCap = android.graphics.Paint.Cap.ROUND; p.strokeJoin = android.graphics.Paint.Join.ROUND
        c.save(); c.translate(86f, 82f); c.scale(3.5f, 3.5f); c.drawPath(path(look.line), p); c.restore()
        p.style = android.graphics.Paint.Style.FILL; p.textAlign = android.graphics.Paint.Align.CENTER; p.typeface = android.graphics.Typeface.DEFAULT_BOLD; p.textSize = 34f
        if (k != "FILE") c.drawText(k, 128f, 218f, p)
        return b
    }

    // ---- the edge ----

    private fun files(p: Pile, thumbs: Boolean): JSONArray = JSONArray().also { l ->
        p.entries.takeLast(3).reversed().forEachIndexed { i, e ->
            val f = JSONObject().put("name", e.name)
            if (thumbs) p.pics.getOrNull(p.pics.size - 1 - i)?.let { b -> thumb(b) }?.let { f.put("thumb", it) }
            l.put(f)
        }
    }

    // Lifted: its pictures as the computer gets them are made meanwhile, so that they are there by the time it's at the edge.
    fun lifted(core: Core, p: Pile) {
        endLight()
        still = ""
        if (core.flickIn.on && linked(core)) FlickStill.take { s -> if (pile === p) { still = s; under?.still(s) } } // before the pile is on it
        pile = p
        core.bg.execute {
            val top = p.entries.takeLast(3)
            p.pics = p.pics.mapIndexed { i, b -> b ?: small(core.ctx, top[i].uri, top[i].name) }
            p.files = files(p, !slow(core))
            hold?.let { h -> if (pile === p) pictures(core, p, h) }
            // The one on top is shown larger than it was: a sharper picture of it.
            if (pile === p) runCatching { core.ctx.contentResolver.loadThumbnail(top.last().uri, Size(640, 640), null).asImageBitmap() }.getOrNull()?.let { b -> p.pics = p.pics.dropLast(1) + b }
        }
    }

    // The light at the edge here: the computer's own animation where a plugin gave it one, else ours (FlickLight).
    private fun light(core: Core, p: Pile, h: Hold, what: String) {
        core.pluginPages.again()
        val sc = core.pluginPages.scene
        web?.destroy(); web = null
        under?.destroy(); under = null
        if (!core.flickIn.on) return
        plain = false
        if (sc == null || sc.light != null) {
            if (spare?.dead == true) { spare?.destroy(); spare = null }
            under = spare ?: lamp(core)
            spare = null
            if (under == null) plain = true
            under?.begin(what, h.side, h.at, screen.width, screen.height, true, p.count, JSONArray(), core.pluginPages.light)
            if (still.isNotEmpty()) under?.still(still)
        }
        if (sc == null) return
        web = spareWeb?.takeIf { it.scene === sc && !it.dead } ?: play(core, sc)
        if (web !== spareWeb) spareWeb?.destroy()
        spareWeb = null
        web?.begin(what, h.side, h.at, screen.width, screen.height, true, p.count, p.files ?: files(p, false))
    }
    private fun endLight() { hold = null; web?.destroy(); web = null; under?.destroy(); under = null }
    private fun pictures(core: Core, p: Pile, h: Hold) {
        val l = p.files ?: return
        if (!slow(core)) say(core, "do" to "pics", "id" to h.id, "files" to l)
        android.os.Handler(android.os.Looper.getMainLooper()).post { web?.pictures(l) }
    }

    // The hand is at (x, y): at a side both screens show it, and along it; away from it neither does.
    fun near(core: Core, p: Pile, density: Float) {
        val w = screen.width.toFloat(); val h = screen.height.toFloat()
        if (w <= 0 || h <= 0 || !linked(core)) return
        val x = p.at.x.coerceIn(0f, w); val y = p.at.y.coerceIn(0f, h)
        val dist = mapOf("left" to x, "right" to w - x, "top" to y, "bottom" to h - y)
        val along = { side: String -> if (side == "left" || side == "right") y / h else x / w }
        val now = hold?.takeIf { it.went == 0L }
        if (now != null) {
            if (dist.getValue(now.side) <= AWAY * density) {
                now.at = along(now.side)
                web?.at(now.at); under?.at(now.at)
                val t = android.os.SystemClock.uptimeMillis()
                if (t - now.sent >= (if (slow(core)) AT_MS * 3 else AT_MS)) { now.sent = t; say(core, "do" to "at", "id" to now.id, "at" to now.at.toDouble()) }
                return
            }
            takeBack(core)
            p.far.clear()
        }
        for ((side, d) in dist) if (d > (p.far[side] ?: 0f)) p.far[side] = d
        val n = dist.minByOrNull { it.value }!!
        if (!begins(n.value, p.far.getValue(n.key), density)) return
        val q = Hold(UUID.randomUUID().toString().take(12), n.key, along(n.key))
        hold = q
        say(core, "do" to "hold", "id" to q.id, "side" to opposite(q.side), "at" to q.at.toDouble(), "count" to p.count, "files" to (p.files ?: files(p, false)))
        light(core, p, q, "hold")
    }

    fun takeBack(core: Core) {
        val h = hold ?: return
        if (h.went > 0) return
        hold = null
        web?.off(); under?.off()
        say(core, "do" to "off", "id" to h.id)
    }

    // The files, and what the computer draws. Not over Bluetooth with pictures: they'd wait in front of the rest.
    fun leave(core: Core, p: Pile, off: Off) {
        val size = screen
        val far = 170 * core.ctx.resources.displayMetrics.density
        p.to = when (off.side) {
            "left" -> Offset(-far, off.at * size.height)
            "right" -> Offset(size.width + far, off.at * size.height)
            "top" -> Offset(off.at * size.width, -far)
            else -> Offset(off.at * size.width, size.height + far)
        }
        if (hold?.side != off.side) takeBack(core)
        val h = hold ?: Hold(UUID.randomUUID().toString().take(12), off.side, off.at).also { hold = it; light(core, p, it, "hold") }
        web?.at(off.at); web?.go(off.at)
        under?.at(off.at); under?.go(off.at)
        h.at = off.at
        h.went = android.os.SystemClock.uptimeMillis()
        go(core, h.id, p, off)
    }
    private fun go(core: Core, id: String, p: Pile, off: Off) =
        say(core, "do" to "go", "id" to id, "side" to opposite(off.side), "at" to off.at.toDouble(), "count" to p.count, "files" to (p.files ?: files(p, false)))

    fun post(core: Core, l: List<Entry>) = core.bg.execute {
        val items = core.files.describe(l.map { it.uri })
        val id = FLICK + UUID.randomUUID()
        if (core.link.connected || !core.peer.connected) core.files.send(items, "send", id) else core.peer.sendFiles(items, id)
    }

    // Send: up off the top of the screen, as a hand would. The files go at once, whatever becomes of the picture.
    fun throwUp(core: Core, p: Pile) {
        post(core, p.entries)
        val top = Off("top", 0.5f)
        if (!core.flickIn.on || !linked(core)) { if (linked(core)) core.bg.execute { p.files = files(p, !slow(core)); go(core, UUID.randomUUID().toString().take(12), p, top) }; return }
        lifted(core, p)
        kotlinx.coroutines.MainScope().launch {
            val d = core.ctx.resources.displayMetrics.density
            delay(340)
            val from = p.at
            val to = Offset(screen.width / 2f, 8 * d)
            val t0 = android.os.SystemClock.uptimeMillis()
            while (pile === p) {
                val k = ((android.os.SystemClock.uptimeMillis() - t0) / 240f).coerceAtMost(1f)
                p.at = from + (to - from) * (k * k)
                if (k >= 1f) break
                delay(8)
            }
            if (pile !== p) return@launch
            near(core, p, d)
            delay(320)
            if (pile === p) leave(core, p, top)
        }
    }

    private fun thumb(p: ImageBitmap): String? = runCatching {
        val out = ByteArrayOutputStream()
        val b = p.asAndroidBitmap().let { b -> // a page is see-through around it, a JPEG isn't
            if (!b.hasAlpha() || b.config == Bitmap.Config.HARDWARE) b
            else Bitmap.createBitmap(b.width, b.height, Bitmap.Config.ARGB_8888).also { f -> android.graphics.Canvas(f).apply { drawColor(0xFFEEF3FA.toInt()); drawBitmap(b, 0f, 0f, null) } }
        }
        b.compress(Bitmap.CompressFormat.JPEG, 78, out)
        Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP).takeIf { it.length <= 64 * 1024 }
    }.getOrNull()
}

private fun mix(a: Float, b: Float, k: Float) = a + (b - a) * k

// The page behind a file held at a side of the screen: blurred towards that side. Only while it's held there (Android 12 and later).
@Composable
internal fun Modifier.flickBlur(core: Core): Modifier {
    if (android.os.Build.VERSION.SDK_INT < 31) return this
    val h = Flick.hold?.takeIf { it.went == 0L && core.flickIn.on && Flick.under == null }
    val much = androidx.compose.animation.core.animateFloatAsState(if (h != null) 1f else 0f, tween(260), label = "blur")
    var side by remember { mutableStateOf("left") }
    LaunchedEffect(h?.side) { h?.let { side = it.side } }
    if (h == null && much.value <= 0.01f) return this
    return graphicsLayer { renderEffect = if (much.value > 0.01f) sideBlur(h?.side ?: side, size.width, size.height, 16 * density, much.value) else null }
}

@androidx.annotation.RequiresApi(31)
private fun sideBlur(side: String, w: Float, h: Float, r: Float, k: Float): androidx.compose.ui.graphics.RenderEffect {
    val (x0, y0, x1, y1) = when (side) { "left" -> listOf(0f, 0f, w * 0.75f, 0f); "right" -> listOf(w, 0f, w * 0.25f, 0f); "top" -> listOf(0f, 0f, 0f, h * 0.45f); else -> listOf(0f, h, 0f, h * 0.55f) }
    val a = (255 * k).toInt().coerceIn(0, 255) shl 24
    val fade = android.graphics.LinearGradient(x0, y0, x1, y1, intArrayOf(a, a, 0), floatArrayOf(0f, 0.35f, 1f), android.graphics.Shader.TileMode.CLAMP)
    val fx = android.graphics.RenderEffect.createBlurEffect(r, r, android.graphics.Shader.TileMode.CLAMP)
    val part = android.graphics.RenderEffect.createBlendModeEffect(fx, android.graphics.RenderEffect.createShaderEffect(fade), android.graphics.BlendMode.DST_IN)
    return android.graphics.RenderEffect.createBlendModeEffect(android.graphics.RenderEffect.createOffsetEffect(0f, 0f), part, android.graphics.BlendMode.SRC_OVER).asComposeRenderEffect()
}

// TwinDesk's own light at the edge: tall along it, a bell around the file; let go, it bursts and a ring of it runs over the screen.
@Composable
private fun FlickLight(core: Core) {
    val h = Flick.hold ?: return
    val up = remember(h) { Animatable(0f) }
    val go = remember(h) { Animatable(0f) }
    LaunchedEffect(h) { up.animateTo(1f, tween(300)) }
    if (h.went > 0) LaunchedEffect(h) { go.animateTo(1f, tween(900, easing = androidx.compose.animation.core.LinearEasing)); if (Flick.hold === h) Flick.hold = null }
    if (!core.flickIn.on || !Flick.plain || Flick.web != null) return
    val tint = core.pluginPages.light?.let { Color(it) } ?: Color.White
    androidx.compose.foundation.Canvas(Modifier.fillMaxSize()) {
        val w = size.width; val tall = size.height; val m = minOf(w, tall)
        val across = h.side == "left" || h.side == "right"
        val c = Offset(when (h.side) { "left" -> 0f; "right" -> w; else -> h.at * w }, when (h.side) { "top" -> 0f; "bottom" -> tall; else -> h.at * tall })
        val a = up.value * (1 - (go.value / 0.45f).coerceAtMost(1f))
        if (a > 0.01f) {
            val deep = m * 0.34f
            val end = when (h.side) { "left" -> Offset(deep, 0f); "right" -> Offset(w - deep, 0f); "top" -> Offset(0f, deep); else -> Offset(0f, tall - deep) }
            val from = when (h.side) { "right" -> Offset(w, 0f); "bottom" -> Offset(0f, tall); else -> Offset.Zero }
            drawRect(Brush.linearGradient(0f to Color.White.copy(alpha = 0.72f * a), 0.3f to tint.copy(alpha = 0.34f * a), 1f to Color.Transparent, start = from, end = end))
            val reach = m * (0.46f + 0.5f * go.value)
            drawCircle(Brush.radialGradient(0f to Color.White.copy(alpha = 0.9f * a), 0.45f to tint.copy(alpha = 0.4f * a), 1f to Color.Transparent, center = c, radius = reach), reach, c)
        }
        val t = go.value * 0.9f - 0.06f
        if (t > 0) {
            val far = (if (across) maxOf(w, tall) else m) * (0.12f + 1.1f * t + 1.2f * t * t)
            val k = (t / 0.08f).coerceAtMost(1f) * (1 - ((t - 0.3f) / 0.45f).coerceIn(0f, 1f)) * 0.75f
            if (k > 0.01f) drawCircle(Brush.radialGradient(0.72f to Color.Transparent, 0.86f to tint.copy(alpha = 0.18f * k), 0.95f to tint.copy(alpha = 0.66f * k), 1f to Color.Transparent, center = c, radius = far), far, c)
        }
    }
}

// The pile above the whole page: in App's own box, last. Each picture comes from its place in the list and takes its own shape;
// at a side of the screen the pile sits on it, half here.
@Composable
internal fun FlickHand(core: Core) {
    Box(Modifier.fillMaxSize().onSizeChanged { Flick.screen = it }) {
        FlickLight(core)
        val under = Flick.under
        if (under != null) androidx.compose.runtime.key(under) { androidx.compose.ui.viewinterop.AndroidView({ under.view }, Modifier.fillMaxSize()) }
        val web = Flick.web
        if (web != null) androidx.compose.runtime.key(web) { androidx.compose.ui.viewinterop.AndroidView({ web.view }, Modifier.fillMaxSize()) }
        val p = Flick.pile ?: return@Box
        val up = remember(p) { Animatable(0f) }
        val snap = remember(p) { Animatable(0f) }
        LaunchedEffect(p) { up.animateTo(1f, spring(dampingRatio = 0.72f, stiffness = 420f)) }
        val held = Flick.hold?.takeIf { it.went == 0L }
        var side by remember(p) { mutableStateOf("left") }
        LaunchedEffect(p, held?.side) { if (held != null) { side = held.side; snap.animateTo(1f, spring(dampingRatio = 0.8f, stiffness = 600f)) } else if (p.to == null) snap.animateTo(0f, tween(140)) }
        if (p.to != null) LaunchedEffect(p) {
            p.fly.animateTo(1f, tween(210, easing = FastOutLinearInEasing))
            if (Flick.pile === p) Flick.pile = null
        }
        if (p.back) LaunchedEffect(p) {
            up.animateTo(0f, tween(210))
            if (Flick.pile === p) Flick.pile = null
        }
        if (web != null && web.shown && (held != null || p.to != null)) return@Box // the plugin's page draws it too
        val dens = LocalDensity.current
        val large = with(dens) { 158.dp.toPx() }
        val edge = Flick.screen
        val k = p.fly.value
        // Where the hand has it: the finger, or on the edge beside it.
        val hand = p.at.let { a ->
            val on = when (side) { "left" -> Offset(0f, a.y); "right" -> Offset(edge.width.toFloat(), a.y); "top" -> Offset(a.x, 0f); else -> Offset(a.x, edge.height.toFloat()) }
            Offset(mix(a.x, on.x, snap.value), mix(a.y, on.y, snap.value))
        }
        val at = p.to?.let { Offset(mix(hand.x, it.x, k), mix(hand.y, it.y, k)) } ?: hand
        val n = p.pics.size
        p.pics.forEachIndexed { i, b ->
            val ratio = if (b != null) (b.width.toFloat() / b.height).coerceIn(0.5f, 2f) else 1f
            val full = if (ratio > 1) Area(large, large / ratio) else Area(large * ratio, large)
            val from = p.from.getOrNull(i)
            val u = up.value
            val u1 = u.coerceIn(0f, 1f)
            val c = from?.let { Offset(mix(it.center.x, at.x, u1), mix(it.center.y, at.y, u1)) } ?: at
            val wide = (if (from != null) mix(from.width, full.width, u) else full.width * u).coerceAtLeast(1f)
            val tall = (if (from != null) mix(from.height, full.height, u) else full.height * u).coerceAtLeast(1f)
            val round = RoundedCornerShape(with(dens) { (14 * u1).dp })
            Box(
                Modifier.size(with(dens) { wide.toDp() }, with(dens) { tall.toDp() }).graphicsLayer {
                    translationX = c.x - wide / 2; translationY = c.y - tall / 2
                    rotationZ = (i - (n - 1)) * 7f * u1
                    alpha = if (from == null) u1 else 1f
                    shadowElevation = 18.dp.toPx() * u1; this.shape = round; clip = true
                }.background(pal.chip),
            ) { if (b != null) Image(b, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
        }
        if (p.count > 1) {
            val b = p.pics.lastOrNull()
            val ratio = if (b != null) (b.width.toFloat() / b.height).coerceIn(0.5f, 2f) else 1f
            Box(Modifier.size(28.dp).graphicsLayer {
                translationX = at.x + (if (ratio > 1) large else large * ratio) / 2 - 14.dp.toPx(); translationY = at.y - (if (ratio > 1) large / ratio else large) / 2 - 14.dp.toPx(); alpha = up.value.coerceIn(0f, 1f)
            }.clip(CircleShape).background(pal.accent), contentAlignment = Alignment.Center) {
                Text("${p.count}", color = pal.onAccent, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
            }
        }
    }
}

// The first time: a photo lifted off a phone, half here and half there, and landing on the computer. Until Done.
@Composable
internal fun androidx.compose.foundation.layout.BoxScope.FlickIntro(done: () -> Unit) {
    val t by androidx.compose.animation.core.rememberInfiniteTransition(label = "flick").animateFloat(0f, 1f,
        androidx.compose.animation.core.infiniteRepeatable(tween(3600, easing = androidx.compose.animation.core.LinearEasing)), label = "t")
    fun part(a: Float, b: Float) = ((t - a) / (b - a)).coerceIn(0f, 1f).let { it * it * (3 - 2 * it) }
    Column(
        Modifier.matchParentSize().background(Color.Black.copy(alpha = 0.95f)).pointerInput(Unit) { awaitEachGesture { do { val e = awaitPointerEvent(); e.changes.forEach { it.consume() } } while (e.changes.any { it.pressed }) } }.padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(16.dp, Alignment.CenterVertically),
    ) {
        androidx.compose.foundation.Canvas(Modifier.size(300.dp, 190.dp)) {
            val d = density
            val pc = Rect(Offset(4 * d, 34 * d), Area(178 * d, 112 * d))
            val ph = Rect(Offset(222 * d, 10 * d), Area(74 * d, 160 * d))
            val r = androidx.compose.ui.geometry.CornerRadius(12 * d)
            fun screen(b: Rect) = androidx.compose.ui.graphics.Path().apply { addRoundRect(androidx.compose.ui.geometry.RoundRect(b, r)) }
            val tone = listOf(Color(0xFF0A84FF), Color(0xFF30D158), Color(0xFFFF9F0A), Color(0xFFBF5AF2), Color(0xFFFF375F), Color(0xFF64D2FF))
            val lift = part(0.10f, 0.20f); val edge = part(0.18f, 0.40f); val gone = part(0.58f, 0.66f); val end = 1 - part(0.92f, 1f)
            val hold = edge * (1 - gone)
            val y = ph.top + 62 * d + 14 * d * kotlin.math.sin(part(0.38f, 0.58f) * 3.1416f)
            val s = 22 * d + 16 * d * lift
            drawRoundRect(Color(0xFF14213A), pc.topLeft, pc.size, r)
            drawRoundRect(Color(0xFF1C1C1E), ph.topLeft, ph.size, r)
            clipPath(screen(pc)) {
                val glow = Offset(pc.right, y)
                drawCircle(Brush.radialGradient(listOf(Color.White.copy(alpha = 0.95f * hold), Color.Transparent), glow, 74 * d), 74 * d, glow)
                val run = part(0.58f, 0.80f)
                if (run > 0 && run < 1) drawCircle(Color.White.copy(alpha = 0.6f * (1 - run)), 30 * d + 170 * d * run, glow, style = androidx.compose.ui.graphics.drawscope.Stroke(9 * d))
                val x = pc.right + 40 * d * (1 - edge) - 92 * d * part(0.58f, 0.74f)
                if (edge > 0) drawRoundRect(tone[0].copy(alpha = end), Offset(x - s / 2, y - s / 2), Area(s, s), androidx.compose.ui.geometry.CornerRadius(6 * d))
            }
            clipPath(screen(ph)) {
                for (i in 0 until 12) if (i != 4) drawRoundRect(tone[(i + 5) % 6].copy(alpha = 0.75f - 0.35f * hold), Offset(ph.left + 5 * d + (i % 3) * 22 * d, ph.top + 28 * d + (i / 3) * 24 * d), Area(20 * d, 22 * d), androidx.compose.ui.geometry.CornerRadius(3 * d))
                val glow = Offset(ph.left, y)
                drawCircle(Brush.radialGradient(listOf(Color.White.copy(alpha = 0.95f * hold), Color.Transparent), glow, 56 * d), 56 * d, glow)
                val x = mix(ph.left + 37 * d, ph.left, edge) - 40 * d * gone
                val y0 = mix(ph.top + 63 * d, y, edge)
                if (gone < 1) drawRoundRect(tone[0].copy(alpha = end), Offset(x - s / 2, y0 - s / 2), Area(s, s), androidx.compose.ui.geometry.CornerRadius(6 * d))
                if (gone < 1) drawCircle(Color.White.copy(alpha = 0.85f * lift), 6 * d, Offset(x + 4 * d, y0 + 5 * d))
            }
            for (b in listOf(pc, ph)) drawRoundRect(Color.White.copy(alpha = 0.5f), b.topLeft, b.size, r, style = androidx.compose.ui.graphics.drawscope.Stroke(1.6f * d))
        }
        Text(tr("Off this screen, onto the computer"), color = Color.White, fontSize = 19.sp, fontWeight = FontWeight.SemiBold, textAlign = androidx.compose.ui.text.style.TextAlign.Center)
        Text(tr("Drag a photo or a file to any side of the screen. Let go there, or flick it."), color = Color.White.copy(alpha = 0.8f), fontSize = 14.5.sp, textAlign = androidx.compose.ui.text.style.TextAlign.Center)
        AppPrimary(tr("Done"), done)
    }
}
