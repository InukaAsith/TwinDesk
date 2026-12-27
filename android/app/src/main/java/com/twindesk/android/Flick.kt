// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Flick (docs/flick.md): the recent files, or the photos, on the Flick page. Tap to choose, hold one to lift all that are chosen, and flick them
// off any side of the screen: they go to the computer, and come in on the opposite side of its screen, at the same place
// along it (`flick`, shared/flick.js; the files go as Send files does). Open gallery adds from the system's picker.
//   Nothing here runs or stays while the page isn't open: the list is read when it opens, the small pictures go with it.
package com.twindesk.android

import android.content.ContentUris
import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import android.provider.BaseColumns
import android.provider.MediaStore
import android.util.Base64
import android.util.LruCache
import android.util.Size
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutLinearInEasing
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.PointerInputScope
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.util.UUID
import kotlin.math.hypot

object Flick {
    // Where it leaves the screen: the side, and the place along it from the top or the left (0 to 1).
    data class Off(val side: String, val at: Float)

    const val FAST = 800f // dp/s: a flick
    const val BORDER = 24f // dp: let go this close to a side counts too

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

    // The files held above the page, while they are.
    class Pile(val pics: List<ImageBitmap?>, val count: Int, at: Offset) {
        var at by mutableStateOf(at)
        val fly = Animatable(0f) // 0 held, 1 off the screen
        var to by mutableStateOf<Offset?>(null)
    }
    var pile by mutableStateOf<Pile?>(null)
    var screen = IntSize.Zero

    data class Pic(val uri: Uri, val video: Boolean)

    // The newest photos and videos.
    fun newest(ctx: Context, max: Int = 1500): List<Pic> = runCatching {
        val type = MediaStore.Files.FileColumns.MEDIA_TYPE
        val out = ArrayList<Pic>()
        ctx.contentResolver.query(
            MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL), arrayOf(BaseColumns._ID, type),
            "$type IN (${MediaStore.Files.FileColumns.MEDIA_TYPE_IMAGE}, ${MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO})", null,
            "${MediaStore.MediaColumns.DATE_ADDED} DESC, ${BaseColumns._ID} DESC",
        )?.use { c ->
            while (c.moveToNext() && out.size < max) {
                val video = c.getInt(1) == MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO
                out += Pic(ContentUris.withAppendedId(if (video) MediaStore.Video.Media.EXTERNAL_CONTENT_URI else MediaStore.Images.Media.EXTERNAL_CONTENT_URI, c.getLong(0)), video)
            }
        }
        out
    }.getOrDefault(emptyList())

    data class Doc(val uri: Uri, val name: String, val size: Long, val at: Long)

    // The newest files: everything in Downloads, and what isn't a photo or a video elsewhere. Without access to all
    // files Android shows only TwinDesk's own.
    fun recent(ctx: Context, max: Int = 200): List<Doc> = runCatching {
        val type = MediaStore.Files.FileColumns.MEDIA_TYPE
        val path = if (android.os.Build.VERSION.SDK_INT >= 29) MediaStore.MediaColumns.RELATIVE_PATH else MediaStore.MediaColumns.DATA
        val out = ArrayList<Doc>()
        ctx.contentResolver.query(
            MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL),
            arrayOf(BaseColumns._ID, MediaStore.MediaColumns.DISPLAY_NAME, MediaStore.MediaColumns.SIZE, MediaStore.MediaColumns.DATE_MODIFIED),
            "${MediaStore.MediaColumns.SIZE} > 0 AND ${MediaStore.MediaColumns.MIME_TYPE} IS NOT NULL AND $path NOT LIKE '%Android/%' AND " +
                "($path LIKE '%Download/%' OR $type NOT IN (${MediaStore.Files.FileColumns.MEDIA_TYPE_IMAGE}, ${MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO}))",
            null, "${MediaStore.MediaColumns.DATE_MODIFIED} DESC, ${BaseColumns._ID} DESC",
        )?.use { c ->
            while (c.moveToNext() && out.size < max) {
                val name = c.getString(1) ?: continue
                if (name.startsWith(".")) continue
                out += Doc(ContentUris.withAppendedId(MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL), c.getLong(0)), name, c.getLong(2), c.getLong(3) * 1000)
            }
        }
        out
    }.getOrDefault(emptyList())

    // Its picture, or for a file without one a page with its kind on it.
    fun small(ctx: Context, uri: Uri): ImageBitmap? = runCatching { ctx.contentResolver.loadThumbnail(uri, Size(256, 256), null).asImageBitmap() }.getOrNull()
        ?: runCatching { paper(ctx.contentResolver.query(uri, arrayOf(MediaStore.MediaColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null } ?: "") }.getOrNull()

    fun kind(name: String) = name.substringAfterLast('.', "").uppercase().takeIf { it.length in 1..5 } ?: "FILE"

    private fun paper(name: String): ImageBitmap {
        val k = kind(name)
        val color = when (k) {
            "PDF" -> 0xFFE5484D; "DOC", "DOCX", "TXT", "MD", "RTF", "ODT" -> 0xFF3B82F6; "XLS", "XLSX", "CSV", "ODS" -> 0xFF22A565
            "PPT", "PPTX", "ODP" -> 0xFFF2762E; "ZIP", "RAR", "7Z", "TAR", "GZ" -> 0xFFB7791F; "MP3", "M4A", "WAV", "FLAC", "OGG", "OPUS" -> 0xFFD6409F; "APK", "APKS" -> 0xFF3DA35D
            else -> 0xFF6E7781
        }.toInt()
        val b = Bitmap.createBitmap(256, 256, Bitmap.Config.ARGB_8888)
        val c = android.graphics.Canvas(b)
        c.drawColor(color)
        val p = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply { this.color = android.graphics.Color.WHITE; textAlign = android.graphics.Paint.Align.CENTER; typeface = android.graphics.Typeface.DEFAULT_BOLD }
        p.textSize = if (k.length <= 3) 88f else if (k.length == 4) 70f else 56f
        c.drawText(k, 128f, 128f - (p.ascent() + p.descent()) / 2, p)
        return b.asImageBitmap()
    }

    // The files, and what the computer draws. Not over Bluetooth with pictures: they'd wait in front of the rest.
    fun send(core: Core, uris: List<Uri>, pics: List<ImageBitmap?>, off: Off?) = core.bg.execute {
        val items = core.files.describe(uris)
        if (items.isEmpty()) return@execute
        if (off != null && core.link.connected) {
            val files = JSONArray()
            items.take(3).forEachIndexed { i, it ->
                val f = JSONObject().put("name", it.name)
                if (!core.link.ble) pics.getOrNull(i)?.let { p -> thumb(p) }?.let { t -> f.put("thumb", t) }
                files.put(f)
            }
            core.send(msg("flick", "id" to UUID.randomUUID().toString().take(12), "do" to "go", "side" to opposite(off.side), "at" to off.at.toDouble(), "count" to items.size, "files" to files))
        }
        core.files.send(items, "send")
    }

    private fun thumb(p: ImageBitmap): String? = runCatching {
        val out = ByteArrayOutputStream()
        p.asAndroidBitmap().compress(Bitmap.CompressFormat.JPEG, 78, out)
        Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP).takeIf { it.length <= 64 * 1024 }
    }.getOrNull()
}

// The Flick page's card.
@Composable
internal fun FlickCard(core: Core, name: String) {
    val ctx = LocalContext.current
    val perm = core.hub.perm("media")
    val small = remember { LruCache<Uri, ImageBitmap>(90) } // about 20 MB, gone with the page
    val chosen = remember { mutableStateListOf<Uri>() }
    var tab by remember { mutableStateOf(core.store.prefsString("flick.tab", "files")) }
    val all = if (android.os.Build.VERSION.SDK_INT < 30) perm else core.hub.perm("files") // Android 10 and older: with the photos' permission
    val came = core.files.recent.size // one that just came in shows at once
    val pics by produceState(emptyList<Flick.Pic>(), perm, tab) { if (tab == "photos" && perm != "ask") value = withContext(Dispatchers.IO) { Flick.newest(ctx) } }
    val docs by produceState<List<Flick.Doc>?>(null, all, tab, came) { if (tab == "files") value = withContext(Dispatchers.IO) { Flick.recent(ctx) } }
    val gallery = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia()) { l -> chosen.addAll(l.filter { it !in chosen }) }

    MacCard(tr("Flick to {name}", "name" to name)) {
        Choice(listOf("files" to tr("Files"), "photos" to tr("Photos")), tab, Modifier.padding(horizontal = 14.dp, vertical = 12.dp), fill = true) { tab = it; core.store.setPrefsString("flick.tab", it) }
        if (tab == "files") {
            val l = docs.orEmpty()
            if (all == "ask") MacRow(tr("Show your recent files here"), tr("Allow access to files to list them on this page"), first = true, icon = Ico.files) { AppPrimary(tr("Allow")) { core.hub.askHere(if (android.os.Build.VERSION.SDK_INT < 30) "media" else "files") } }
            if (l.isNotEmpty()) LazyColumn(Modifier.fillMaxWidth().heightIn(max = 288.dp)) {
                items(l, key = { it.uri.toString() }) { d -> DocRow(core, d, d.uri in chosen, chosen, small) }
            } else if (docs != null && all != "ask") MacRow(tr("No recent files"), "", first = true)
            if (chosen.isNotEmpty()) Tray(core, chosen, small)
            else if (l.isNotEmpty()) MacRow(tr("Hold and flick"), tr("Hold a file and flick it off any side of the screen. Tap to choose several"))
            return@MacCard
        }
        if (perm == "ask") MacRow(tr("Show your photos here"), tr("Allow photos to choose them on this page"), first = true, icon = Ico.files) { AppPrimary(tr("Allow")) { core.hub.askHere("media") } }
        else if (pics.isNotEmpty()) LazyVerticalGrid(
            GridCells.Adaptive(84.dp), Modifier.fillMaxWidth().height(272.dp),
            horizontalArrangement = Arrangement.spacedBy(3.dp), verticalArrangement = Arrangement.spacedBy(3.dp),
        ) {
            items(pics, key = { it.uri.toString() }) { p -> PicTile(core, p, p.uri in chosen, chosen, small) }
        }
        if (chosen.isNotEmpty()) Tray(core, chosen, small)
        else MacRow(tr("Hold and flick"), tr("Hold a photo and flick it off any side of the screen. Tap to choose several"), first = perm != "ask" && pics.isEmpty())
        MacRow(tr("Open gallery"), tr("Choose from albums and the cloud"), icon = Ico.apps) { AppSecondary(tr("Open")) { gallery.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo)) } }
    }
}

@Composable
private fun picture(uri: Uri, small: LruCache<Uri, ImageBitmap>): ImageBitmap? {
    val ctx = LocalContext.current
    val b by produceState(small.get(uri), uri) { if (value == null) value = withContext(Dispatchers.IO) { Flick.small(ctx, uri) }?.also { small.put(uri, it) } }
    return b
}

// A recent file: tap to choose, hold to lift.
@Composable
private fun DocRow(core: Core, d: Flick.Doc, on: Boolean, chosen: MutableList<Uri>, small: LruCache<Uri, ImageBitmap>) {
    val ctx = LocalContext.current
    val img = picture(d.uri, small)
    Row(
        Modifier.fillMaxWidth().clickable { if (!chosen.remove(d.uri)) chosen.add(d.uri) }
            .lift(core, chosen, small, afterHold = true) { if (d.uri !in chosen) chosen.add(d.uri) }
            .semantics { selected = on }
            .background(if (on) pal.accentSoft else Color.Transparent).padding(horizontal = 16.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.size(42.dp).clip(RoundedCornerShape(10.dp)).background(pal.chip)) { if (img != null) Image(img, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
        Column(Modifier.weight(1f)) {
            Text(d.name, color = pal.text, fontSize = 15.sp, maxLines = 1, overflow = TextOverflow.MiddleEllipsis)
            Text("${FileClip.size(d.size)}, ${android.text.format.DateUtils.getRelativeTimeSpanString(ctx, d.at)}", color = pal.muted, fontSize = 13.sp, maxLines = 1)
        }
        if (on) Box(Modifier.size(22.dp).clip(CircleShape).background(pal.accent), contentAlignment = Alignment.Center) {
            Text("${chosen.indexOf(d.uri) + 1}", color = pal.onAccent, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
        }
    }
}

@Composable
private fun PicTile(core: Core, p: Flick.Pic, on: Boolean, chosen: MutableList<Uri>, small: LruCache<Uri, ImageBitmap>) {
    val img = picture(p.uri, small)
    val label = if (p.video) tr("Video") else tr("Photo")
    Box(
        Modifier.aspectRatio(1f).clickable { if (!chosen.remove(p.uri)) chosen.add(p.uri) }
            .lift(core, chosen, small, afterHold = true) { if (p.uri !in chosen) chosen.add(p.uri) }
            .semantics { contentDescription = label; selected = on }
            .background(pal.chip),
    ) {
        if (img != null) Image(img, null, Modifier.fillMaxSize().graphicsLayer { val s = if (on) 0.88f else 1f; scaleX = s; scaleY = s }.clip(RoundedCornerShape(if (on) 10.dp else 0.dp)), contentScale = ContentScale.Crop)
        if (p.video) Text("▶", color = Color.White, fontSize = 13.sp, modifier = Modifier.align(Alignment.BottomStart).padding(6.dp))
        if (on) Box(Modifier.align(Alignment.TopEnd).padding(4.dp).size(22.dp).clip(CircleShape).background(pal.accent).border(1.5.dp, Color.White, CircleShape), contentAlignment = Alignment.Center) {
            Text("${chosen.indexOf(p.uri) + 1}", color = pal.onAccent, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
        }
    }
}

// What is chosen: a pile to flick, or Send.
@Composable
private fun ColumnScope.Tray(core: Core, chosen: MutableList<Uri>, small: LruCache<Uri, ImageBitmap>) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Box(Modifier.size(64.dp).lift(core, chosen, small, afterHold = false) {}, contentAlignment = Alignment.Center) {
            Stack(chosen.takeLast(3).map { picture(it, small) }, 44)
        }
        Text(trCount(chosen.size, "item"), color = pal.text, fontSize = 15.sp, modifier = Modifier.weight(1f))
        AppSecondary(tr("Clear")) { chosen.clear() }
        AppPrimary(tr("Send")) { val l = chosen.toList(); chosen.clear(); Flick.send(core, l, emptyList(), null) }
    }
}

@Composable
private fun Stack(pics: List<ImageBitmap?>, size: Int) {
    pics.forEachIndexed { i, b ->
        val turn = (i - (pics.size - 1)) * 9f
        Box(Modifier.size(size.dp).graphicsLayer { rotationZ = turn; shadowElevation = 6.dp.toPx(); shape = RoundedCornerShape(10.dp); clip = true }.background(pal.chip).border(1.5.dp, Color.White, RoundedCornerShape(10.dp))) {
            if (b != null) Image(b, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        }
    }
}

// Held (or, in the tray, dragged): all that are chosen come along with the hand, and go where they're flicked.
@Composable
private fun Modifier.lift(core: Core, chosen: MutableList<Uri>, small: LruCache<Uri, ImageBitmap>, afterHold: Boolean, first: () -> Unit): Modifier {
    val haptic = LocalHapticFeedback.current
    val density = LocalDensity.current.density
    val begin by rememberUpdatedState(first)
    val ctx = LocalContext.current
    var place by remember { mutableStateOf<LayoutCoordinates?>(null) }
    val speed = remember { VelocityTracker() }
    fun root(o: Offset) = (place?.takeIf { it.isAttached }?.positionInRoot() ?: Offset.Zero) + o
    val start = { o: Offset ->
        begin()
        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
        speed.resetTracking()
        Flick.pile = Flick.Pile(chosen.takeLast(3).map { small.get(it) }, chosen.size, root(o))
    }
    val end: () -> Unit = end@{
        val p = Flick.pile ?: return@end
        val v = speed.calculateVelocity()
        val s = Flick.screen
        val off = Flick.off(p.at.x, p.at.y, v.x, v.y, s.width.toFloat(), s.height.toFloat(), density)
        if (off == null) { Flick.pile = null; return@end }
        val uris = chosen.toList()
        chosen.clear()
        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
        val far = 140 * density
        p.to = when (off.side) {
            "left" -> Offset(-far, off.at * s.height)
            "right" -> Offset(s.width + far, off.at * s.height)
            "top" -> Offset(off.at * s.width, -far)
            else -> Offset(off.at * s.width, s.height + far)
        }
        // The pictures by the files' order; the ones not seen yet are made in send's thread.
        core.bg.execute { Flick.send(core, uris, uris.take(3).map { small.get(it) ?: Flick.small(ctx, it) }, off) }
    }
    val drag: suspend PointerInputScope.() -> Unit = {
        val move = { ch: androidx.compose.ui.input.pointer.PointerInputChange ->
            ch.consume()
            val r = root(ch.position)
            speed.addPosition(ch.uptimeMillis, r)
            Flick.pile?.at = r
        }
        val cancel = { Flick.pile = null }
        if (afterHold) detectDragGesturesAfterLongPress(start, end, cancel) { ch, _ -> move(ch) }
        else detectDragGestures(start, end, cancel) { ch, _ -> move(ch) }
    }
    return onGloballyPositioned { place = it }.pointerInput(Unit, drag)
}

// The pile above the whole page: in App's own box, last.
@Composable
internal fun FlickHand() {
    Box(Modifier.fillMaxSize().onSizeChanged { Flick.screen = it }) {
        val p = Flick.pile ?: return@Box
        val up = remember(p) { Animatable(0.6f) }
        LaunchedEffect(p) { up.animateTo(1f, spring(dampingRatio = 0.55f, stiffness = 500f)) }
        if (p.to != null) LaunchedEffect(p) {
            p.fly.animateTo(1f, tween(190, easing = FastOutLinearInEasing))
            if (Flick.pile === p) Flick.pile = null
        }
        val half = with(LocalDensity.current) { 60.dp.toPx() }
        Box(
            Modifier.size(120.dp).graphicsLayer {
                val k = p.fly.value
                val to = p.to ?: p.at
                translationX = p.at.x + (to.x - p.at.x) * k - half
                translationY = p.at.y + (to.y - p.at.y) * k - half * 1.5f * (1 - k) - half * k // a little above the finger
                val s = up.value * (1 - 0.25f * k)
                scaleX = s; scaleY = s
            },
            contentAlignment = Alignment.Center,
        ) {
            Stack(p.pics, 92)
            if (p.count > 1) Box(Modifier.align(Alignment.TopEnd).size(26.dp).clip(CircleShape).background(pal.accent), contentAlignment = Alignment.Center) {
                Text("${p.count}", color = pal.onAccent, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
            }
        }
    }
}
