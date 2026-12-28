// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Flick page: Files and Photos, as a phone's own do it, and as the iPhone app's (ios/TwinDesk/UI/FlickPage.swift). A tap opens,
// up and down scrolls, a sideways drag or a hold lifts one, two fingers make the photos larger or smaller. Select, and only it,
// starts choosing: a tap or a sideways sweep then. The chosen wait on the shelf at the bottom, from both tabs and the system's pickers: drag them off any
// side of the screen, or Send does it (Flick.kt).
//   Nothing here runs or stays while the page isn't open: the list is read when it opens, the small pictures go with it.
package com.twindesk.android

import android.content.Context
import android.net.Uri
import android.os.Build
import android.text.format.DateUtils
import android.util.LruCache
import android.util.Size
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size as Area
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.AwaitPointerEventScope
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerId
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlin.math.abs

private val WIDTHS = listOf(190, 124, 84, 58) // dp a photo, from two fingers apart to together
private const val HOLD = 350L

internal object FlickText {
    // 0:07, 12:34, 1:02:03
    fun length(ms: Long): String {
        val s = (ms + 500) / 1000
        return if (s >= 3600) "%d:%02d:%02d".format(s / 3600, s / 60 % 60, s % 60) else "%d:%02d".format(s / 60, s % 60)
    }

    // The list with each day over its photos (a String over the entries of it).
    fun byDay(l: List<Flick.Entry>, day: (Long) -> String): List<Any> {
        val out = ArrayList<Any>(l.size + 64)
        var last = ""
        for (e in l) { val d = day(e.at); if (d != last) { out += d; last = d }; out += e }
        return out
    }
}

private fun dayOf(ctx: Context): (Long) -> String {
    val cal = java.util.Calendar.getInstance()
    var from = 1L; var to = 0L; var name = ""
    return { t ->
        if (t < from || t >= to) {
            cal.timeInMillis = t
            for (f in listOf(java.util.Calendar.HOUR_OF_DAY, java.util.Calendar.MINUTE, java.util.Calendar.SECOND, java.util.Calendar.MILLISECOND)) cal.set(f, 0)
            from = cal.timeInMillis; cal.add(java.util.Calendar.DAY_OF_MONTH, 1); to = cal.timeInMillis
            name = when {
                DateUtils.isToday(t) -> tr("Today")
                DateUtils.isToday(t + DateUtils.DAY_IN_MILLIS) -> tr("Yesterday")
                else -> DateUtils.formatDateTime(ctx, t, DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_SHOW_WEEKDAY)
            }
        }
        name
    }
}

// The Flick page, the height of the screen.
@Composable
internal fun ColumnScope.FlickBody(core: Core) {
    val ctx = LocalContext.current
    val perm = core.hub.perm("media")
    val small = remember { LruCache<Uri, ImageBitmap>(110) } // under 30 MB, gone with the page
    val shelf = Flick.shelf
    var selecting by remember { mutableStateOf(shelf.isNotEmpty()) }
    var settings by remember { mutableStateOf(false) }
    var album by remember { mutableStateOf("") }
    var find by remember { mutableStateOf("") }
    var tab by remember { mutableStateOf(core.store.prefsString("flick.tab", "files")) }
    val files = tab == "files"
    var shape by remember(tab) { mutableStateOf(core.store.prefsString("flick.$tab", if (files) "list" else "grid").takeIf { it == "list" || it == "grid" } ?: "grid") }
    var zoom by remember { mutableStateOf((core.store.prefsString("flick.zoom", "1").toIntOrNull() ?: 1).coerceIn(WIDTHS.indices)) }
    val all = if (Build.VERSION.SDK_INT < 30) perm else core.hub.perm("files") // Android 10 and older: with the photos' permission
    val came = core.files.recent.size // one that just came in shows at once
    val named = if (files) find.trim() else ""
    val list by produceState<List<Flick.Entry>?>(null, all, perm, tab, came, named) {
        if (named.isNotEmpty()) delay(200)
        value = if (files) withContext(Dispatchers.IO) { Flick.recent(ctx, named) } else if (perm == "ask") null else withContext(Dispatchers.IO) { Flick.newest(ctx) }
    }
    val l = list.orEmpty()
    val albums = remember(list, tab) { if (files) emptyList() else l.groupingBy { it.album }.eachCount().filterKeys { it.isNotEmpty() }.entries.sortedByDescending { it.value }.map { it.key }.take(30) }
    val rows = remember(list, tab, album) { if (files) l else FlickText.byDay(if (album.isEmpty()) l else l.filter { it.album == album }, dayOf(ctx)) }

    // From the system's own pickers: onto the shelf, by name.
    val took = { uris: List<Uri> ->
        if (uris.isNotEmpty()) core.bg.execute {
            val new = core.files.describe(uris).map { Flick.Entry(it.uri, it.name, it.size, System.currentTimeMillis(), Files.mimeOf(it.name).startsWith("video/")) }
            android.os.Handler(android.os.Looper.getMainLooper()).post { shelf.addAll(new.filter { n -> shelf.none { it.uri == n.uri } }); if (shelf.isNotEmpty()) selecting = true }
        }
    }
    val gallery = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia()) { took(it) }
    val browser = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { took(it) }
    val stop = { shelf.clear(); selecting = false }
    BackHandler(enabled = selecting) { stop() }

    Row(Modifier.fillMaxWidth().padding(bottom = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        val many = shelf.isNotEmpty()
        Text(if (many) trCount(shelf.size, "item") else tr("Flick"), color = pal.text, fontSize = if (many) 21.sp else 30.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
        Round(Ico.plus, if (files) tr("Choose files") else tr("Open gallery")) {
            runCatching { if (files) browser.launch(arrayOf("*/*")) else gallery.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo)) }
        }
        if (shape == "grid") Round(Ico.activity, tr("Show as a list")) { shape = "list"; core.store.setPrefsString("flick.$tab", "list") }
        else Round(Ico.deck, tr("Show as a grid")) { shape = "grid"; core.store.setPrefsString("flick.$tab", "grid") }
        Round(Ico.general, tr("Settings")) { settings = true }
        AppSecondary(if (selecting) tr("Cancel") else tr("Select")) { if (selecting) stop() else selecting = true }
    }
    if (settings) FlickSettings(core) { settings = false }
    Choice(listOf("files" to tr("Files"), "photos" to tr("Photos")), tab, Modifier.padding(bottom = 10.dp), fill = true) { if (it != tab) { tab = it; core.store.setPrefsString("flick.tab", it) } }
    if (files && all == "ask") MacCard { MacRow(tr("Show your recent files here"), tr("Allow access to files to list them on this page"), first = true, icon = Ico.files) { AppPrimary(tr("Allow")) { core.hub.askHere(if (Build.VERSION.SDK_INT < 30) "media" else "files") } } }
    if (!files && perm == "ask") MacCard { MacRow(tr("Show your photos here"), tr("Allow photos to choose them on this page"), first = true, icon = Ico.files) { AppPrimary(tr("Allow")) { core.hub.askHere("media") } } }
    if (files) FindBar(find) { find = it }
    else if (albums.size > 1) Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(bottom = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        for (a in listOf("") + albums) Text(
            a.ifEmpty { tr("All photos") }, color = if (a == album) pal.onAccent else pal.text, fontSize = 13.5.sp, maxLines = 1,
            modifier = Modifier.clip(RoundedCornerShape(50)).background(if (a == album) pal.accent else pal.chip).clickable { album = a }.semantics { selected = a == album }.padding(horizontal = 14.dp, vertical = 8.dp),
        )
    }
    if (list != null && l.isEmpty() && files && (all != "ask" || named.isNotEmpty())) Text(if (named.isEmpty()) tr("No recent files") else tr("Nothing found"), color = pal.muted, fontSize = 14.sp, modifier = Modifier.padding(6.dp))

    val haptic = LocalHapticFeedback.current
    val dens = LocalDensity.current.density
    val toggle = { e: Flick.Entry -> if (!shelf.remove(e)) shelf.add(e); selecting = true }
    val tap = { e: Flick.Entry -> if (selecting) toggle(e) else open(ctx, e) }
    val now by rememberUpdatedState(rows)
    var place by remember { mutableStateOf<LayoutCoordinates?>(null) }
    val spots = remember { HashMap<Uri, Rect>() } // on the shelf
    fun root() = place?.takeIf { it.isAttached }?.positionInRoot() ?: Offset.Zero
    val grid = remember(tab) { LazyGridState() }
    val lines = remember(tab) { LazyListState() }
    // The animation loaded and waiting while this page is open; again as the computer comes, goes or has another.
    LaunchedEffect(Flick.linked(core), core.pluginPages.scene, core.flickIn.on) { delay(350); Flick.shown(core, true) }
    androidx.compose.runtime.DisposableEffect(Unit) { onDispose { Flick.shown(core, false) } }
    LaunchedEffect(album, named) { grid.scrollToItem(0); lines.scrollToItem(0) }
    // Where each one on the screen is, in this list.
    fun rects(): List<Pair<Int, Rect>> =
        if (shape == "grid") grid.layoutInfo.visibleItemsInfo.map { it.index to Rect(Offset(it.offset.x.toFloat(), it.offset.y.toFloat()), Area(it.size.width.toFloat(), it.size.height.toFloat())) }
        else lines.layoutInfo.visibleItemsInfo.map { it.index to Rect(Offset(0f, it.offset.toFloat()), Area(place?.size?.width?.toFloat() ?: 0f, it.size.toFloat())) }
    fun entry(i: Int) = now.getOrNull(i) as? Flick.Entry
    fun at(o: Offset) = rects().firstOrNull { it.second.contains(o) }?.first
    // The picture's part of its row or tile.
    fun pic(r: Rect): Rect {
        val o = root()
        return if (shape == "grid") Rect(r.topLeft + o, Area(r.width, minOf(r.width, r.height))) else Rect(Offset(r.left + o.x + 12 * dens, r.top + o.y + 8 * dens), Area(46 * dens, 46 * dens))
    }
    fun lift(held: List<Flick.Entry>, from: (Uri) -> Rect?, o: Offset) {
        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
        val top = held.takeLast(3)
        Flick.lifted(core, Flick.Pile(held, top.map { small.get(it.uri) }, top.map { from(it.uri) }, o))
    }
    fun let(speed: VelocityTracker) {
        val p = Flick.pile ?: return
        if (!Flick.linked(core)) { Flick.takeBack(core); p.back = true; return } // the computer went meanwhile: nothing left
        val v = speed.calculateVelocity()
        val h = Flick.hold?.takeIf { it.went == 0L }
        val off = Flick.off(p.at.x, p.at.y, v.x, v.y, Flick.screen.width.toFloat(), Flick.screen.height.toFloat(), dens) ?: h?.let { Flick.Off(it.side, it.at) }
        if (off == null) { Flick.takeBack(core); p.back = true; return }
        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
        Flick.leave(core, p, off)
        Flick.post(core, p.entries)
        stop()
    }
    // The pile goes with the finger until it's let go. still: lifted there by a hold; let go before it moved, it's put back, at a
    // side of the screen too.
    suspend fun AwaitPointerEventScope.carry(id: PointerId, origin: () -> Offset, still: Offset? = null) {
        val speed = VelocityTracker()
        var moved = still == null
        var done = false
        try {
            while (true) {
                val c = awaitPointerEvent(PointerEventPass.Initial).changes.let { all -> all.forEach { it.consume() }; all.firstOrNull { it.id == id } } ?: break
                val o = origin() + c.position
                speed.addPosition(c.uptimeMillis, o)
                if (still != null && (o - still).getDistance() > viewConfiguration.touchSlop) moved = true
                if (moved) Flick.pile?.let { it.at = o; if (c.pressed) Flick.near(core, it, dens) }
                if (!c.pressed) { done = true; break }
            }
        } finally { // taken away by the system, or the page went: nothing is sent
            if (done && moved) let(speed) else Flick.pile?.let { Flick.takeBack(core); it.back = true }
        }
    }
    val touch = Modifier.pointerInput(tab) {
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
            if (Flick.pile != null) return@awaitEachGesture
            val i = at(down.position)
            val e0 = i?.let(::entry)
            // Two fingers: larger or smaller. Sideways: lifted (or swept over, choosing). Held: lifted. Up or down: the list's own.
            var o = down.position
            val slop = viewConfiguration.touchSlop
            suspend fun AwaitPointerEventScope.way(): String {
                var r = ""
                while (true) {
                    val ev = awaitPointerEvent(PointerEventPass.Initial).changes
                    if (ev.count { it.pressed } > 1) { r = "two"; break }
                    val c = ev[0]
                    if (!c.pressed) break
                    o = c.position
                    val d = o - down.position
                    if (abs(d.y) > slop && abs(d.y) >= abs(d.x)) break
                    if (abs(d.x) > slop * 0.8f && abs(d.x) > abs(d.y)) { if (e0 != null) { c.consume(); r = "side" }; break }
                }
                return r
            }
            // While the phone was busy, moves may be waiting behind the timer: they are looked at first.
            val how = withTimeoutOrNull(HOLD) { way() } ?: withTimeoutOrNull(40L) { way() } ?: "held"
            if (how == "two") {
                if (tab != "photos" || shape != "grid") return@awaitEachGesture
                var from = 0f
                while (true) {
                    val ev = awaitPointerEvent(PointerEventPass.Initial).changes
                    ev.forEach { it.consume() }
                    val on = ev.filter { it.pressed }
                    if (on.isEmpty()) break
                    if (on.size < 2) continue
                    val apart = (on[0].position - on[1].position).getDistance()
                    if (from == 0f) from = apart
                    val to = if (apart > from * 1.3f) zoom - 1 else if (apart < from * 0.77f) zoom + 1 else zoom
                    if (to != zoom && to in WIDTHS.indices) { zoom = to; from = apart; core.store.setPrefsString("flick.zoom", "$to"); haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove) }
                }
                return@awaitEachGesture
            }
            if (how == "" || e0 == null) return@awaitEachGesture
            if (e0 !in shelf && selecting && how == "side") {
                val was = shelf.toList()
                shelf.add(e0)
                haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                var last = i
                while (true) {
                    val near = o.y < 60 * dens || o.y > size.height - 60 * dens // at the top or the bottom: the list goes on
                    val moved = o != down.position
                    val e = if (near && moved) withTimeoutOrNull(16L) { awaitPointerEvent(PointerEventPass.Initial) } else awaitPointerEvent(PointerEventPass.Initial)
                    if (e != null) { e.changes.forEach { it.consume() }; o = e.changes[0].position; if (e.changes.none { it.pressed }) break }
                    if ((o - down.position).getDistance() < slop) continue
                    if (near) { val by = (if (o.y < 60 * dens) -9 else 9) * dens; if (shape == "grid") grid.dispatchRawDelta(by) else lines.dispatchRawDelta(by) }
                    val j = at(Offset(o.x.coerceIn(1f, size.width - 1f), o.y.coerceIn(1f, size.height - 1f))) ?: continue
                    if (j == last) continue
                    last = j
                    val part = now.subList(minOf(i, j), (maxOf(i, j) + 1).coerceAtMost(now.size)).filterIsInstance<Flick.Entry>().filter { it !in was }
                    shelf.clear(); shelf.addAll(was); shelf.addAll(part)
                    haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                }
                return@awaitEachGesture
            }
            // The one under the finger on top.
            val seen = rects().mapNotNull { (k, r) -> entry(k)?.let { it.uri to pic(r) } }.toMap()
            lift(if (e0 in shelf) shelf.filter { it != e0 } + e0 else listOf(e0), { seen[it] ?: spots[it] }, root() + o)
            carry(down.id, ::root, if (how == "held") root() + o else null)
        }
    }
    Box(Modifier.fillMaxWidth().weight(1f).clip(RoundedCornerShape(topStart = 18.dp, topEnd = 18.dp)).onGloballyPositioned { place = it }.then(touch)) {
        val key = { i: Int -> rows[i].let { (it as? Flick.Entry)?.uri?.toString() ?: "day $it" } }
        if (shape == "grid") LazyVerticalGrid(
            GridCells.Adaptive(if (files) 104.dp else WIDTHS[zoom].dp), Modifier.fillMaxSize(), state = grid,
            horizontalArrangement = Arrangement.spacedBy(if (files) 10.dp else 2.dp), verticalArrangement = Arrangement.spacedBy(if (files) 10.dp else 2.dp),
        ) {
            items(rows.size, key, span = { GridItemSpan(if (rows[it] is String) maxLineSpan else 1) }, contentType = { rows[it] is String }) { i ->
                when (val e = rows[i]) { is Flick.Entry -> Tile(e, e in shelf, files, !files && zoom == 0, small) { tap(e) }; else -> Day(e as String) }
            }
        }
        else LazyColumn(Modifier.fillMaxSize(), state = lines) {
            items(rows.size, key, contentType = { rows[it] is String }) { i -> when (val e = rows[i]) { is Flick.Entry -> Line(e, e in shelf, selecting, small) { tap(e) }; else -> Day(e as String) } }
        }
    }
    if (shelf.isNotEmpty()) Shelf(
        core, small, spots, { open(ctx, it) }, { e -> shelf.remove(e); spots.remove(e.uri); if (shelf.isEmpty()) selecting = false }, stop,
        send = {
            if (Flick.pile == null) {
                haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                val held = shelf.toList()
                val top = held.takeLast(3)
                Flick.throwUp(core, Flick.Pile(held, top.map { small.get(it.uri) }, top.map { spots[it.uri] }, Offset(Flick.screen.width / 2f, Flick.screen.height * 0.55f)))
                stop()
            }
        },
    ) { id, origin, o -> lift(shelf.toList(), { spots[it] }, o); carry(id, origin) }
}

private fun open(ctx: Context, e: Flick.Entry) {
    val mime = runCatching { ctx.contentResolver.getType(e.uri) }.getOrNull() ?: Files.mimeOf(e.name)
    if (runCatching { ctx.startActivity(Notify.viewIntent(e.uri, mime)) }.isFailure) Toast.makeText(ctx, tr("No app here opens {url}", "url" to e.name), Toast.LENGTH_SHORT).show()
}

// What goes, in a row. Dragged up they are all in the hand; along it, it scrolls.
@Composable
private fun Shelf(
    core: Core, small: LruCache<Uri, ImageBitmap>, spots: HashMap<Uri, Rect>, open: (Flick.Entry) -> Unit, off: (Flick.Entry) -> Unit, clear: () -> Unit, send: () -> Unit,
    drag: suspend AwaitPointerEventScope.(PointerId, () -> Offset, Offset) -> Unit,
) {
    var place by remember { mutableStateOf<LayoutCoordinates?>(null) }
    fun root() = place?.takeIf { it.isAttached }?.positionInRoot() ?: Offset.Zero
    val go by rememberUpdatedState(drag)
    Column(Modifier.fillMaxWidth().padding(top = 8.dp, bottom = 10.dp).clip(RoundedCornerShape(20.dp)).background(pal.card).padding(vertical = 10.dp)) {
        LazyRow(
            Modifier.fillMaxWidth().onGloballyPositioned { place = it }.pointerInput(Unit) {
                awaitEachGesture {
                    val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                    while (true) {
                        val c = awaitPointerEvent(PointerEventPass.Initial).changes.let { l -> if (l.size > 1) return@awaitEachGesture else l[0] }
                        if (!c.pressed || Flick.pile != null) return@awaitEachGesture
                        val d = c.position - down.position
                        if (abs(d.x) > viewConfiguration.touchSlop && abs(d.x) >= abs(d.y)) return@awaitEachGesture
                        if (-d.y > viewConfiguration.touchSlop) { c.consume(); go(down.id, ::root, root() + c.position); return@awaitEachGesture }
                    }
                }
            },
            contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 14.dp), horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            items(Flick.shelf, key = { it.uri.toString() }) { e ->
                val img = picture(e, small)
                val label = e.name.ifEmpty { if (e.video) tr("Video") else tr("Photo") }
                Box(Modifier.size(70.dp).graphicsLayer { alpha = if (Flick.pile?.uris?.contains(e.uri) == true) 0.25f else 1f }) {
                    Box(Modifier.align(Alignment.BottomStart).size(58.dp).onGloballyPositioned { spots[e.uri] = Rect(it.positionInRoot(), Area(it.size.width.toFloat(), it.size.height.toFloat())) }
                        .clip(RoundedCornerShape(12.dp)).background(pal.chip).clickable { open(e) }.semantics { contentDescription = label }) { if (img != null) Image(img, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
                    Box(Modifier.align(Alignment.TopEnd).size(32.dp).clip(CircleShape).clickable { off(e) }, contentAlignment = Alignment.Center) {
                        Box(Modifier.size(20.dp).clip(CircleShape).background(Color(0xFF55585E)), contentAlignment = Alignment.Center) { Icon(Ico.close, tr("Remove {name}", "name" to label), tint = Color.White, modifier = Modifier.size(12.dp)) }
                    }
                }
            }
        }
        Row(Modifier.fillMaxWidth().padding(start = 14.dp, end = 14.dp, top = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(tr("Drag one to take them all"), color = pal.muted, fontSize = 13.sp, modifier = Modifier.weight(1f))
            AppSecondary(tr("Clear")) { clear() }
            AppPrimary(tr("Send")) { send() }
        }
    }
}

@Composable
private fun FindBar(text: String, set: (String) -> Unit) = Row(
    Modifier.fillMaxWidth().padding(bottom = 10.dp).height(42.dp).clip(RoundedCornerShape(50)).background(pal.chip).padding(start = 14.dp, end = 4.dp),
    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
) {
    Icon(Ico.search, null, tint = pal.muted, modifier = Modifier.size(18.dp))
    Box(Modifier.weight(1f)) {
        if (text.isEmpty()) Text(tr("Search files"), color = pal.muted, fontSize = 15.sp)
        BasicTextField(text, set, Modifier.fillMaxWidth(), singleLine = true, textStyle = TextStyle(color = pal.text, fontSize = 15.sp), cursorBrush = SolidColor(pal.accent))
    }
    if (text.isNotEmpty()) Box(Modifier.size(36.dp).clip(CircleShape).clickable { set("") }, contentAlignment = Alignment.Center) { Icon(Ico.close, tr("Clear"), tint = pal.muted, modifier = Modifier.size(15.dp)) }
}

@Composable
private fun Day(name: String) = Text(name, color = pal.text, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.fillMaxWidth().padding(start = 6.dp, top = 14.dp, bottom = 8.dp))

// The gear on the Flick page.
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun FlickSettings(core: Core, close: () -> Unit) {
    @Suppress("UNUSED_VARIABLE") val tick = core.version.collectAsState().value // redraw on every Core change
    val v = SaveTo.chosen(core.store)
    val ctx = LocalContext.current
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { u ->
        val f = u?.let { treeFile(it) } ?: return@rememberLauncherForActivityResult
        val before = SaveTo.chosen(core.store)
        SaveTo.set(core.store, f)
        if (SaveTo.needsAccess(core.store)) {
            if (Build.VERSION.SDK_INT >= 30) core.hub.askHere("files")
            else { SaveTo.set(core.store, before.takeIf { it.isNotEmpty() }?.let { java.io.File(it) }); Toast.makeText(ctx, tr("Choose a folder inside Download"), Toast.LENGTH_LONG).show() }
        }
        core.changed()
    }
    ModalBottomSheet(onDismissRequest = close, containerColor = pal.card) {
        Column(Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, bottom = 28.dp)) {
            Text(tr("Flick"), color = pal.text, fontWeight = FontWeight.Bold, fontSize = 20.sp, modifier = Modifier.padding(bottom = 8.dp))
            SwitchRow(tr("Allow flicking to this device"), tr("Off: files flicked here are refused"), core.flickIn.here, first = true, icon = Ico.flick) { core.store.setFlag("flick.here", it); core.changed() }
            SwitchRow(tr("Flick animations"), tr("The light at the edge as files leave and come in"), core.flickIn.on, icon = Ico.activity) { core.store.setFlag("flick.in", it); core.changed() }
            val waits = SaveTo.needsAccess(core.store)
            MacRow(tr("Save files to"), if (waits) tr("{folder} needs access to all files. Until then: Download/TwinDesk", "folder" to v.substringAfterLast('/')) else SaveTo.name(core.store), icon = Ico.folder) {
                if (waits) AppPrimary(tr("Allow")) { core.hub.askHere("files") }
                else AppSecondary(tr("Change")) { runCatching { pick.launch(null) } }
            }
            if (v.isNotEmpty()) Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) { AppSecondary(tr("Use Download/TwinDesk")) { SaveTo.set(core.store, null); core.changed() } }
        }
    }
}

@Composable
private fun Round(icon: ImageVector, label: String, onClick: () -> Unit) =
    Box(Modifier.size(40.dp).clip(CircleShape).background(pal.chip).clickable(onClick = onClick), contentAlignment = Alignment.Center) { Icon(icon, label, tint = pal.text, modifier = Modifier.size(20.dp)) }

@Composable
private fun picture(e: Flick.Entry, small: LruCache<Uri, ImageBitmap>, large: Boolean = false): ImageBitmap? {
    val ctx = LocalContext.current
    val b by produceState(small.get(e.uri), e.uri, large) {
        if (value == null) value = withContext(Dispatchers.IO) { Flick.small(ctx, e.uri, e.name) }?.also { small.put(e.uri, it) }
        if (large) withContext(Dispatchers.IO) { runCatching { ctx.contentResolver.loadThumbnail(e.uri, Size(560, 560), null).asImageBitmap() }.getOrNull() }?.let { value = it }
    }
    return b
}

// Chosen: a tick, as in a phone's own Photos.
@Composable
private fun Tick(on: Boolean, modifier: Modifier = Modifier) =
    Box(modifier.size(22.dp).clip(CircleShape).background(if (on) pal.accent else Color.Transparent).border(1.5.dp, if (on) Color.White else pal.muted, CircleShape), contentAlignment = Alignment.Center) {
        if (on) Text("✓", color = pal.onAccent, fontSize = 12.sp, fontWeight = FontWeight.Bold)
    }

@Composable
private fun Tile(e: Flick.Entry, on: Boolean, named: Boolean, large: Boolean, small: LruCache<Uri, ImageBitmap>, tap: () -> Unit) {
    val img = picture(e, small, large)
    val label = if (named) e.name else if (e.video) tr("Video") else tr("Photo")
    val held = Flick.pile?.uris?.contains(e.uri) == true
    Column(Modifier.clickable(onClick = tap).semantics { contentDescription = label; selected = on }.graphicsLayer { alpha = if (held) 0f else 1f }, horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.fillMaxWidth().aspectRatio(1f).clip(RoundedCornerShape(if (named) 14.dp else 0.dp)).background(pal.chip)) {
            if (img != null) Image(img, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            if (on) Box(Modifier.fillMaxSize().background(Color.White.copy(alpha = 0.35f)))
            if (e.video && !on) Text(if (e.ms > 0) FlickText.length(e.ms) else "▶", color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, style = TextStyle(shadow = Shadow(Color.Black.copy(alpha = 0.7f), blurRadius = 6f)), modifier = Modifier.align(Alignment.BottomEnd).padding(5.dp))
            if (on) Tick(true, Modifier.align(Alignment.BottomEnd).padding(5.dp))
        }
        if (named) Text(e.name, color = pal.text, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.MiddleEllipsis, modifier = Modifier.padding(top = 4.dp))
    }
}

@Composable
private fun Line(e: Flick.Entry, on: Boolean, selecting: Boolean, small: LruCache<Uri, ImageBitmap>, tap: () -> Unit) {
    val ctx = LocalContext.current
    val img = picture(e, small)
    val held = Flick.pile?.uris?.contains(e.uri) == true
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).clickable(onClick = tap).semantics { selected = on }
            .background(if (on) pal.accentSoft else Color.Transparent).graphicsLayer { alpha = if (held) 0.25f else 1f }.padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.size(46.dp).clip(RoundedCornerShape(10.dp)).background(pal.chip)) { if (img != null) Image(img, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
        Column(Modifier.weight(1f)) {
            Text(e.name.ifEmpty { if (e.video) tr("Video") else tr("Photo") }, color = pal.text, fontSize = 15.sp, maxLines = 1, overflow = TextOverflow.MiddleEllipsis)
            Text(listOfNotNull(FileClip.size(e.size), DateUtils.getRelativeTimeSpanString(ctx, e.at).toString(), if (e.ms > 0) FlickText.length(e.ms) else null).joinToString(" · "), color = pal.muted, fontSize = 13.sp, maxLines = 1)
        }
        if (selecting) Tick(on)
    }
}
