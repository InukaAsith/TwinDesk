// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Library page (Library.kt): the music and videos of every computer. Search and tabs, a list that comes a page at a
// time, what plays at the foot, and the player over it: the controls, Play on, the queue. A tap plays on the computer picked.
package com.twindesk.android

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusManager
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject

private object LibIco {
    val mix = lineIcon("lib.mix", "M3 6h2.5c4 0 5 8 9 8H17 M15 12l2 2-2 2 M3 14h2.5c1.4 0 2.4-1 3.2-2.3 M11.3 8.3C12.100 7 13.100 6 14.500 6H17 M15 4l2 2-2 2")
    val rep = lineIcon("lib.rep", "M4 9.500V8a2 2 0 0 1 2-2h9 M13 4l2 2-2 2 M16 10.500V12a2 2 0 0 1-2 2H5 M7 12l-2 2 2 2")
    val list = lineIcon("lib.list", "M3.500 5.500h13 M3.500 10h13 M3.500 14.500h8")
    val down = lineIcon("lib.down", "M4.500 7.500 10 13l5.500-5.500")
    val film = lineIcon("lib.film", "M3 4.500h14v11H3z M8.500 7.500v5l4-2.500z")
    val get = lineIcon("lib.get", "M10 3.500v9 M6 9l4 4 4-4 M4 16.500h12")
    val kept = lineIcon("lib.kept", "M4.500 10.500 8.500 14.500 15.500 6.500")
    val person = lineIcon("lib.person", "M10 3a3.200 3.200 0 1 0 0 6.400A3.200 3.200 0 0 0 10 3z M4 17c.500-3.300 2.900-5 6-5s5.500 1.700 6 5")
}

// One place in the library: what it lists, and how it's asked for.
private class Spot(val tab: String, val kind: String, val title: String, val by: JSONObject = JSONObject(), val sub: String = "", val dev: String = "", val at: String = "") {
    val scroll = LazyListState()
    var q by mutableStateOf("")
    val songs: Boolean get() = kind == "songs" || (kind == "folders" && dev.isNotEmpty())
    // The songs in it, as the computer finds them.
    fun query(): JSONObject = JSONObject().put("q", q).put("by", if (kind == "folders" && dev.isNotEmpty()) JSONObject().put("in", JSONArray(listOf(dev, at))) else by)
}

private const val PAGE = 100
// What a Spot shows: page after page, as it's scrolled.
private class Rows(val lib: Library, val spot: Spot, val q: String) {
    var total by mutableIntStateOf(-1)
    var length by mutableDoubleStateOf(0.0)
    var why by mutableStateOf("")
    val pages = mutableStateMapOf<Int, List<JSONObject>>()
    private val asked = HashSet<Int>()
    fun at(i: Int): JSONObject? { need(i / PAGE); return pages[i / PAGE]?.getOrNull(i % PAGE) }
    fun need(n: Int) {
        if (!asked.add(n)) return
        val o = JSONObject().put("q", q).put("at", n * PAGE).put("n", PAGE)
        val got: (Any?, String?) -> Unit = { d, e ->
            val r = d as? JSONObject
            if (r == null) { why = e ?: "?"; asked.remove(n) } else { why = ""; pages[n] = r.optJSONArray("rows").objs(); total = r.optInt("total"); length = r.optDouble("length", 0.0) }
        }
        when (spot.kind) {
            "artist", "album", "genre", "year", "show" -> lib.lib("groups", o.put("kind", spot.kind).put("by", spot.by), done = got)
            "songs" -> lib.lib("list", o.put("by", spot.by), done = got)
            "folders" -> lib.lib("tree", spot.dev, spot.at) { d, e ->
                val dirs = (d as? JSONObject)?.optJSONArray("rows").objs().map { if (spot.dev.isEmpty()) it.put("name", lib.nameOf(it.optString("dev"))) else it }.filter { q.isBlank() || it.optString("name").contains(q.trim(), true) }
                if (d == null) got(null, e) else if (spot.dev.isEmpty()) { pages[0] = dirs; total = dirs.size } else lib.lib("list", o.put("by", spot.query().getJSONObject("by")).put("n", 500)) { s, _ ->
                    val l = (s as? JSONObject)?.optJSONArray("rows").objs(); pages.clear(); (dirs + l).chunked(PAGE).forEachIndexed { k, p -> pages[k] = p; asked.add(k) }; total = dirs.size + l.size
                }
            }
            "lists" -> { val l = (if (lib.ready) lib.sum?.lists.orEmpty() else lib.down.shelf.lists.values.map { p -> Triple(p.id, p.name, p.ids.count { it in lib.down }) }).filter { q.isBlank() || it.second.contains(q.trim(), true) }; pages[0] = l.map { JSONObject().put("id", it.first).put("name", it.second).put("n", it.third) }; total = l.size }
        }
    }
}

private fun home(tab: String) = when (tab) {
    "songs" -> Spot(tab, "songs", tr("Songs")); "films" -> Spot(tab, "songs", tr("Videos"), JSONObject().put("video", 1)); "artist" -> Spot(tab, tab, tr("Artists")); "album" -> Spot(tab, tab, tr("Albums"))
    "down" -> Spot(tab, "songs", tr("Downloads"), JSONObject().put("dl", 1))
    "genre" -> Spot(tab, tab, tr("Genres")); "year" -> Spot(tab, tab, tr("Years")); "folders" -> Spot(tab, tab, tr("Folders")); else -> Spot("lists", "lists", tr("Playlists"))
}
private val TABS = listOf("songs", "artist", "album", "lists", "down", "films", "folders", "genre", "year")
private val ALONE = listOf("down", "films", "artist", "album", "lists", "genre", "year") // without a computer: what is on this phone
private fun named(tab: String) = when (tab) { "songs" -> tr("Songs"); "films" -> tr("Videos"); "artist" -> tr("Artists"); "album" -> tr("Albums"); "genre" -> tr("Genres"); "year" -> tr("Years"); "folders" -> tr("Folders"); "down" -> tr("Downloads"); else -> tr("Playlists") }
private fun songs(n: Int) = if (n == 1) tr("1 song") else tr("{count} songs", "count" to "%,d".format(I18n.locale(), n))

// Kept while the app runs: coming back to the page finds it as it was.
private object LibraryAt { var trail by mutableStateOf<List<Spot>>(emptyList()); var player by mutableStateOf(false) }

@Composable
fun ColumnScope.LibraryPage(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v
    val lib = core.library
    DisposableEffect(Unit) { lib.page(true); onDispose { lib.page(false) } }
    var settings by rememberSaveable { mutableStateOf(false) }
    if (settings) {
        BackHandler { settings = false }
        BackHead(tr("Library")) { settings = false }
        MacCard { SwitchRow(tr("Show in the notification shade"), tr("Controls and volume keys, on the lock screen too"), lib.notifOn, first = true) { lib.setNotif(it) }
            SwitchRow(tr("Only on Wi-Fi"), tr("On mobile data, this phone plays only what it already has. Controlling the computers still works."), lib.phone.wifiOnly) { lib.phone.setWifiOnly(it) }
            Choose(tr("Songs fetched ahead"), tr("The next ones in the queue, so a lost connection doesn’t stop the music."), lib.phone.aheadOf, LibraryPlayer.AHEADS, { "$it" }) { lib.phone.setAhead(it) }
            Choose(tr("Limit for downloads"), tr("{size} used", "size" to bytes(core, lib.down.used)), lib.down.limit, LibraryDownloads.LIMITS, { "$it GB" }) { lib.down.setLimit(it) }
            if (lib.down.shelf.size > 0) MacRow(tr("Remove all downloads"), both(lib.down.shelf.size - lib.down.shelf.films, lib.down.shelf.films)) { var sure by remember { mutableStateOf(false) }; AppSecondary(tr("Remove"), pal.bad) { sure = true }
                if (sure) AlertDialog({ sure = false }, containerColor = pal.card, title = { Text(tr("Remove all downloads"), color = pal.text) }, text = { Text(tr("The songs stay on your computers."), color = pal.muted) },
                    confirmButton = { TextButton({ sure = false; lib.down.removeAll() }) { Text(tr("Remove"), color = pal.bad) } }, dismissButton = { TextButton({ sure = false }) { Text(tr("Cancel"), color = pal.muted) } }) } }
        return
    }
    if (LibraryAt.player && lib.player?.let { lib.ready || it.dev == LibraryPlayer.DEV } == true) { BackHandler { LibraryAt.player = false }; PlayerPane(core, lib, lib.player!!) { LibraryAt.player = false }; return }
    if (!lib.ready && lib.down.shelf.size == 0) {
        PageHead(tr("Library"), tr("The music and videos of all your computers."), onGear = { settings = true })
        Note(when {
            core.host == null -> tr("Not connected. Connect to a computer to see its library.")
            lib.old -> tr("Update the Media Library plugin on {name} to use it from this phone.", "name" to them(core))
            else -> tr("Turn on the Media Library plugin on {name}, under Plugins.", "name" to them(core))
        })
        Spacer(Modifier.weight(1f))
        lib.player?.takeIf { it.dev == LibraryPlayer.DEV && it.id.isNotEmpty() }?.let { NowBar(core, lib, it) { LibraryAt.player = true } }
        return
    }
    val tabs = if (lib.ready) TABS else if (lib.down.shelf.films > 0) ALONE else ALONE - "films"
    if (LibraryAt.trail.isEmpty() || LibraryAt.trail[0].tab !in tabs) LibraryAt.trail = listOf(home(tabs[0]))
    val spot = LibraryAt.trail.last()
    val back = { LibraryAt.trail = LibraryAt.trail.dropLast(1) }
    if (LibraryAt.trail.size > 1) BackHandler { back() }

    // Head: where we are. On a phone held sideways, one row with the search in it: the height is for the list.
    val short = shortScreen()
    if (short) Row(verticalAlignment = Alignment.CenterVertically) {
        if (LibraryAt.trail.size > 1) Sign(Ico.left, tr("Back"), pal.accent, onClick = back)
        Box(Modifier.weight(1f)) { Search(spot.q, if (LibraryAt.trail.size > 1) spot.title else tr("Search")) { spot.q = it } }
        Sign(Ico.general, tr("Settings"), pal.muted) { settings = true }
    } else Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(bottom = 10.dp)) {
        if (LibraryAt.trail.size > 1) Sign(Ico.left, tr("Back"), pal.accent, onClick = back)
        Text(if (LibraryAt.trail.size > 1) spot.title else tr("Library"), fontSize = if (LibraryAt.trail.size > 1) 22.sp else 30.sp, fontWeight = FontWeight.SemiBold, color = pal.text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
        Sign(Ico.general, tr("Settings"), pal.muted) { settings = true }
    }
    if (!short) Search(spot.q, tr("Search")) { spot.q = it }
    Row(Modifier.padding(vertical = if (short) 6.dp else 10.dp).fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        for (t in tabs) {
            val on = spot.tab == t
            Text(named(t), color = if (on) pal.onAccent else pal.text, fontSize = 14.sp, fontWeight = FontWeight.Medium, maxLines = 1,
                modifier = Modifier.clip(RoundedCornerShape(50)).background(if (on) pal.accent else pal.chip).clickable { LibraryAt.trail = listOf(home(t)) }.padding(horizontal = 14.dp, vertical = 9.dp))
        }
    }

    // Typed: a moment later, not at every letter.
    var q by remember(spot) { mutableStateOf(spot.q) }
    LaunchedEffect(spot, spot.q) { if (spot.q != q) { delay(250); q = spot.q; spot.scroll.scrollToItem(0) } }
    val rev = lib.sum // a new one only when something in the library changed
    var kept by remember(spot) { mutableStateOf<Rows?>(null) }
    val own = if (!lib.ready || spot.by.has("dl")) lib.down.version else -1 // this phone's own list
    val rows = remember(spot, q, rev, lib.ready, own) { Rows(lib, spot, q) }
    LaunchedEffect(rows) { rows.need(spot.scroll.firstVisibleItemIndex / PAGE) }
    LaunchedEffect(rows, rows.total) { if (rows.total >= 0) kept = rows }
    val show = if (rows.total >= 0) rows else kept?.takeIf { it.q == q } ?: rows // the old ones stay until the new come

    if (!lib.ready && !keyboardUp() && !short) Text(tr("Not connected: only what is on this phone."), color = pal.muted, fontSize = 13.sp, modifier = Modifier.padding(bottom = 8.dp))
    if (spot.tab == "down" && lib.down.waiting > 0 && !keyboardUp()) Row(Modifier.fillMaxWidth().padding(bottom = 6.dp).clip(RoundedCornerShape(14.dp)).background(pal.card).padding(start = 14.dp, end = 6.dp, top = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(listOf(tr("On the way: {songs}", "songs" to coming(lib)), if (lib.down.full) tr("The limit for downloads is reached.") else if (!lib.ready) tr("Waiting for the connection") else if (lib.phone.wifiOnly && !core.phoneDrive.onWifi()) tr("Waiting for Wi-Fi") else "").filter { it.isNotEmpty() }.joinToString(" · "), color = pal.text, fontSize = 14.sp, modifier = Modifier.weight(1f))
        TextButton({ lib.down.cancel() }) { Text(tr("Cancel"), color = pal.accent) }
    }
    if (spot.tab == "down" && lib.down.films.now.isNotEmpty() && !keyboardUp()) LinearProgressIndicator({ lib.down.films.part }, Modifier.fillMaxWidth().padding(bottom = 8.dp), color = pal.accent, trackColor = pal.chip)
    if (!(short && keyboardUp()) && (show.total > 0 || spot.sub.isNotEmpty())) Row(Modifier.fillMaxWidth().padding(bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        val n = maxOf(0, show.total)
        Text(listOf(spot.sub, if (spot.by.has("dl")) tr("{size} used", "size" to bytes(core, lib.down.used)) else "", if (spot.by.has("dl")) both(n - lib.down.shelf.films, lib.down.shelf.films) else if (spot.kind == "songs" && !spot.by.has("video")) songs(n) else "%,d".format(I18n.locale(), n)).filter { it.isNotEmpty() }.joinToString(" · "), color = pal.muted, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
        if (spot.songs && !spot.by.has("video") && n > 0) {
            if (lib.ready && !spot.by.has("dl")) GetAll(core, lib, spot, n, show.length)
            AppSecondary(tr("Shuffle")) { lib.play(spot.query(), mix = true) }
            Spacer(Modifier.width(8.dp))
            AppPrimary(tr("Play")) { lib.play(spot.query()) }
        }
    }
    val playing = lib.player?.id
    Box(Modifier.fillMaxWidth().weight(1f)) {
        if (show.total == 0 || (show.total < 0 && show.why.isNotEmpty())) Column(Modifier.fillMaxSize().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
            Text(if (show.why.isNotEmpty()) show.why else if (q.isNotBlank()) tr("Nothing found") else tr("Nothing here yet"), color = pal.muted, fontSize = 15.sp, textAlign = TextAlign.Center)
        }
        LazyColumn(Modifier.fillMaxSize(), state = spot.scroll) {
            items(maxOf(0, show.total)) { i ->
                val r = show.at(i)
                when {
                    r == null -> Spacer(Modifier.height(60.dp))
                    r.has("i") -> { val s = lib.songOf(r); SongRow(core, lib, s, s.id == playing, spot.by.has("album")) { if (s.on && !s.bad) lib.play(spot.query(), s.id, if (spot.kind == "songs") i else -1) else lib.said(if (s.bad) tr("This file is damaged.") else tr("The computer that has it is off.")) } }
                    else -> GroupRow(lib, spot, r) { LibraryAt.trail = LibraryAt.trail + it }
                }
            }
        }
    }
    if (lib.word.isNotEmpty()) Text(lib.word, color = pal.text, fontSize = 13.sp, modifier = Modifier.padding(top = 6.dp).fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(pal.chip).padding(horizontal = 14.dp, vertical = 9.dp))
    if (!keyboardUp()) lib.player?.let { NowBar(core, lib, it) { LibraryAt.player = true } }
}

// While someone types, what plays and the app's bar make room: a phone's keyboard leaves only that for the results.
@Composable
internal fun keyboardUp() = WindowInsets.ime.getBottom(LocalDensity.current) > 0

// A phone held sideways.
@Composable
private fun shortScreen() = LocalConfiguration.current.screenHeightDp < 480

@Composable
private fun Sign(icon: ImageVector, label: String, tint: Color, big: Dp = 24.dp, on: Boolean = true, onClick: () -> Unit) =
    Box(Modifier.size(48.dp).clip(CircleShape).clickable(enabled = on, onClickLabel = label, onClick = onClick), contentAlignment = Alignment.Center) {
        Icon(icon, label, tint = if (on) tint else tint.copy(alpha = 0.35f), modifier = Modifier.size(big))
    }

@Composable
private fun Search(q: String, hint: String, focus: FocusManager = LocalFocusManager.current, onChange: (String) -> Unit) = Row(
    Modifier.fillMaxWidth().height(48.dp).clip(RoundedCornerShape(50)).background(pal.card).padding(start = 16.dp, end = 2.dp), verticalAlignment = Alignment.CenterVertically,
) {
    Icon(Ico.search, null, tint = pal.muted, modifier = Modifier.size(18.dp))
    Box(Modifier.padding(start = 8.dp).weight(1f)) {
        if (q.isEmpty()) Text(hint, color = pal.muted, fontSize = 16.sp)
        BasicTextField(q, { onChange(it.take(200)) }, singleLine = true, textStyle = TextStyle(color = pal.text, fontSize = 16.sp), cursorBrush = SolidColor(pal.accent), modifier = Modifier.fillMaxWidth().semantics { contentDescription = hint },
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search), keyboardActions = KeyboardActions(onSearch = { focus.clearFocus() }))
    }
    if (q.isNotEmpty()) Sign(Ico.close, tr("Clear"), pal.muted, 16.dp) { onChange("") }
}

// A song's cover, or a sign for it. Asked for when it's first seen.
@Composable
private fun Cover(lib: Library, id: String, sign: ImageVector, size: Dp, big: Boolean = false, modifier: Modifier = Modifier) {
    val v by lib.core.version.collectAsState() // it comes later than its row, which stays the same
    @Suppress("UNUSED_EXPRESSION") v
    val pic = if (id.isEmpty()) null else lib.pics.get(id, big) ?: if (big) lib.pics.get(id) else null
    LaunchedEffect(id, big, lib.ready) { lib.pics.want(id, big) }
    Box(modifier.then(if (size > 0.dp) Modifier.size(size) else Modifier).clip(RoundedCornerShape(if (big) 24.dp else 9.dp)).background(pal.chip), contentAlignment = Alignment.Center) {
        if (pic != null) Image(remember(pic) { pic.asImageBitmap() }, null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
        else Icon(sign, null, tint = pal.muted, modifier = Modifier.size(if (big) 72.dp else 20.dp))
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun SongRow(core: Core, lib: Library, s: Library.Song, playing: Boolean, inAlbum: Boolean, onPlay: () -> Unit) {
    var menu by remember { mutableStateOf(false) }
    var lists by remember { mutableStateOf(false) }
    var film by remember { mutableStateOf(false) }
    Row(
        Modifier.fillMaxWidth().height(60.dp).clip(RoundedCornerShape(12.dp)).combinedClickable(onLongClick = { menu = true }, onClick = onPlay).padding(start = 6.dp).alpha(if (s.on && !s.bad) 1f else 0.5f),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (inAlbum && !s.film) Text(if (s.track > 0) "${s.track}" else "", color = pal.muted, fontSize = 14.sp, textAlign = TextAlign.Center, modifier = Modifier.width(34.dp))
        else Cover(lib, if (s.pic && s.on) s.id else "", if (s.film) LibIco.film else Ico.media, 46.dp)
        Column(Modifier.padding(start = 12.dp).weight(1f)) {
            Text(s.title, color = if (playing) pal.accent else pal.text, fontSize = 15.sp, fontWeight = if (playing) FontWeight.SemiBold else FontWeight.Normal, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(s.who.ifEmpty { if (s.film) tr("Video") else tr("Unknown artist") }, color = pal.muted, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (s.id in lib.down) Icon(LibIco.kept, tr("Downloaded"), tint = pal.accent, modifier = Modifier.padding(start = 8.dp).size(16.dp)) else if (lib.down.coming(s.id)) Icon(LibIco.get, tr("Downloading"), tint = pal.faint, modifier = Modifier.padding(start = 8.dp).size(16.dp))
        if (s.length > 0) Text(Library.time(s.length), color = pal.muted, fontSize = 12.sp, modifier = Modifier.padding(start = 8.dp))
        Box {
            Sign(Ico.more, tr("More"), pal.muted, 20.dp) { menu = true }
            DropdownMenu(menu, { menu = false }) {
                val ids = JSONArray(listOf(s.id))
                val add = { next: Boolean -> menu = false; lib.player?.let { p -> lib.ask("add", "dev" to p.dev, "ids" to ids, "next" to next) { _, e -> lib.said(e ?: if (next) tr("Next in the queue") else tr("Added to the queue")) } }; Unit }
                DropdownMenuItem({ Text(tr("Play next")) }, { add(true) })
                DropdownMenuItem({ Text(tr("Add to the queue")) }, { add(false) })
                if (lib.ready) DropdownMenuItem({ Text(tr("Add to a playlist")) }, { menu = false; lists = true })
                if (s.id in lib.down || lib.down.coming(s.id)) DropdownMenuItem({ Text(tr("Remove the download")) }, { menu = false; lib.down.remove(listOf(s.id)) })
                else if (lib.ready && s.film && !s.bad) DropdownMenuItem({ Text(tr("Download")) }, { menu = false; film = true })
                else if (lib.ready && !s.bad) DropdownMenuItem({ Text(tr("Download")) }, { menu = false; lib.down.take(listOf(s.id)) { _, e -> if (e != null) lib.said(e) } })
            }
        }
    }
    if (lists) ToPlaylist(lib, s) { lists = false }
    if (film) GetFilm(core, lib, s) { film = false }
}

private fun bytes(core: Core, n: Long) = android.text.format.Formatter.formatShortFileSize(core.ctx, n)

private fun both(songs: Int, films: Int) = listOf(if (songs > 0 || films == 0) songs(songs) else "", if (films == 1) tr("1 video") else if (films > 1) tr("{count} videos", "count" to "%,d".format(I18n.locale(), films)) else "").filter { it.isNotEmpty() }.joinToString(", ")
// What is on its way; the video that comes now by its name.
private fun coming(lib: Library): String {
    val (songs, films) = lib.down.waitingNames(); val now = films.firstOrNull { it.optString("i") == lib.down.films.now }
    return listOf(if (now != null) "${lib.songOf(now).title} ${(lib.down.films.part * 100).toInt()}%" else "", if (songs > 0 || films.size > (if (now != null) 1 else 0)) both(songs, films.size - if (now != null) 1 else 0) else "").filter { it.isNotEmpty() }.joinToString(", ")
}

// A video onto this phone: as it is, or smaller; and in which language, when only one can come along.
@Composable
private fun GetFilm(core: Core, lib: Library, s: Library.Song, onDone: () -> Unit) {
    var info by remember { mutableStateOf<JSONObject?>(null) }
    var size by remember { mutableStateOf(0L) }
    var why by remember { mutableStateOf("") }
    var small by remember { mutableStateOf<Boolean?>(null) }
    var audio by remember { mutableIntStateOf(0) }
    LaunchedEffect(s.id) {
        lib.ask("film", "id" to s.id, ms = 45_000) { d, e -> info = d as? JSONObject; info?.let { audio = it.optInt("first"); if (small == null) small = !LibraryFilm.plays(it, audio) || (it.optBoolean("tools") && lib.down.used + size > lib.down.limit * 1_000_000_000L) }; if (info == null) why = e ?: "?" }
        lib.ask("read", "id" to s.id, "at" to 0, "most" to 1000) { d, _ -> size = (d as? JSONObject)?.optLong("size") ?: 0; if (small == false && info?.optBoolean("tools") == true && lib.down.used + size > lib.down.limit * 1_000_000_000L) small = true }
    }
    val o = info; val plays = o != null && LibraryFilm.plays(o, audio); val tools = o?.optBoolean("tools") == true
    val tracks = o?.let { LibraryFilm.tracks(it, "audio") }.orEmpty()
    @Composable fun way(name: String, about: String, on: Boolean, pick: () -> Unit) = Row(Modifier.fillMaxWidth().padding(top = 8.dp).clip(RoundedCornerShape(12.dp)).background(if (on) pal.accentSoft else pal.chip).clickable(onClick = pick).padding(horizontal = 14.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(name, color = pal.text, fontSize = 16.sp, modifier = Modifier.weight(1f)); Text(about, color = pal.muted, fontSize = 14.sp)
    }
    AlertDialog(onDone, containerColor = pal.card, title = { Text(tr("Download {name}", "name" to s.title), color = pal.text, maxLines = 2, overflow = TextOverflow.Ellipsis) }, text = {
        Column(Modifier.verticalScroll(rememberScrollState())) {
            if (why.isNotEmpty()) Text(why, color = pal.bad)
            else if (o == null) Text("…", color = pal.muted)
            else {
                if (plays) way(tr("As it is"), if (size > 0) bytes(core, size) else "", small == false) { small = false }
                // Made by the computer: worth it when it's smaller, needed when the phone can't play it.
                val about = LibraryFilmLoad.about(o, size); val tall = o.optJSONObject("raw")?.optInt("h") ?: 0
                if (tools && (!plays || size == 0L || about < size * 0.8)) way(if (tall > 720 || tall == 0) tr("Smaller (720p)") else if (plays) tr("Smaller") else tr("Converted"), if (about > 0) "~" + bytes(core, about) else "", small == true) { small = true }
                if (!plays && !tools) Text(tr("The computer that has it needs ffmpeg for this."), color = pal.bad, modifier = Modifier.padding(top = 8.dp))
                if (small == true && tracks.size > 1) { Text(tr("Language"), color = pal.muted, fontSize = 13.sp, modifier = Modifier.padding(top = 14.dp)); for ((i, t) in tracks.withIndex()) way(t.name, "", audio == i) { audio = i } }
                Text(tr("{size} used", "size" to "${bytes(core, lib.down.used)} / ${lib.down.limit} GB"), color = pal.muted, fontSize = 14.sp, modifier = Modifier.padding(top = 14.dp))
            }
        }
    }, confirmButton = { TextButton({ onDone(); lib.lib("rows", JSONArray(listOf(s.id))) { d, e -> val r = (d as? JSONArray)?.optJSONObject(0); if (r == null) lib.said(e ?: "?") else lib.down.takeFilm(r, small == true, audio) } }, enabled = o != null && (plays || tools)) { Text(tr("Download"), color = if (o != null && (plays || tools)) pal.accent else pal.faint) } },
        dismissButton = { TextButton(onDone) { Text(tr("Cancel"), color = pal.muted) } })
}

// One of a few numbers.
@Composable
private fun Choose(label: String, hint: String, now: Int, all: List<Int>, name: (Int) -> String, onPick: (Int) -> Unit) = MacRow(label, hint) {
    var open by remember { mutableStateOf(false) }
    Box {
        AppSecondary(name(now)) { open = true }
        DropdownMenu(open, { open = false }) { for (n in all) DropdownMenuItem({ Text(name(n), color = if (n == now) pal.accent else pal.text) }, { open = false; onPick(n) }) }
    }
}

// The song that plays, wherever it does, kept on this phone.
@Composable
private fun Keep(core: Core, lib: Library, s: Library.Song) {
    val v by core.version.collectAsState() // the song stays the same while its download goes on
    @Suppress("UNUSED_EXPRESSION") v
    var menu by remember(s.id) { mutableStateOf(false) }
    var film by remember(s.id) { mutableStateOf(false) }
    if (film) GetFilm(core, lib, s) { film = false }
    val here = s.id in lib.down; val coming = lib.down.coming(s.id)
    Box {
        when {
            here -> Sign(LibIco.kept, tr("Downloaded"), pal.accent) { menu = true }
            coming -> Sign(LibIco.get, tr("Downloading"), pal.faint) { menu = true }
            else -> Sign(LibIco.get, tr("Download"), pal.text, on = lib.ready && !s.bad) { if (s.film) film = true else lib.down.take(listOf(s.id)) { _, e -> if (e != null) lib.said(e) } }
        }
        DropdownMenu(menu && (here || coming), { menu = false }) { DropdownMenuItem({ Text(tr("Remove the download")) }, { menu = false; lib.down.remove(listOf(s.id)) }) }
    }
}

// All that is shown, onto this phone; or off it.
@Composable
private fun GetAll(core: Core, lib: Library, spot: Spot, n: Int, length: Double) {
    var open by remember(spot) { mutableStateOf(false) }
    Sign(LibIco.get, tr("Download"), pal.accent, 22.dp) { open = true }
    if (!open) return
    AlertDialog({ open = false }, containerColor = pal.card, title = { Text(tr("Download {songs}?", "songs" to songs(n)), color = pal.text) },
        text = {
            Column {
                if (length > 0) Text(tr("About {size}.", "size" to bytes(core, (length * 24_000).toLong())), color = pal.muted, fontSize = 15.sp) // most are 192 kbit/s
                Text(tr("{size} used", "size" to "${bytes(core, lib.down.used)} / ${lib.down.limit} GB"), color = pal.muted, fontSize = 15.sp)
            }
        },
        confirmButton = { TextButton({ open = false; lib.down.add(spot.query(), spot.title) { k, e -> lib.said(e ?: if (k > 0) tr("On the way: {songs}", "songs" to songs(k)) else tr("Those are here already.")) } }) { Text(tr("Download"), color = pal.accent) } },
        dismissButton = { TextButton({ open = false }) { Text(tr("Cancel"), color = pal.muted) } })
}

@Composable
private fun ToPlaylist(lib: Library, s: Library.Song, onDone: () -> Unit) {
    var name by remember { mutableStateOf("") }
    val done = { e: String? -> lib.said(e ?: tr("Added to the playlist")); onDone() }
    AlertDialog(onDismissRequest = onDone, containerColor = pal.card, title = { Text(tr("Add to a playlist"), color = pal.text) }, text = {
        Column {
            LazyColumn(Modifier.weight(1f, fill = false)) {
                itemsIndexed(lib.sum?.lists.orEmpty()) { _, l ->
                    Text(l.second, color = pal.text, fontSize = 16.sp, modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).clickable { lib.lib("listAdd", l.first, JSONArray(listOf(s.id))) { _, e -> done(e) } }.padding(12.dp))
                }
            }
            Box(Modifier.padding(top = 8.dp).fillMaxWidth().height(48.dp).clip(RoundedCornerShape(12.dp)).background(pal.chip).padding(horizontal = 14.dp), contentAlignment = Alignment.CenterStart) {
                if (name.isEmpty()) Text(tr("New playlist"), color = pal.muted, fontSize = 16.sp)
                BasicTextField(name, { name = it.take(100) }, singleLine = true, textStyle = TextStyle(color = pal.text, fontSize = 16.sp), cursorBrush = SolidColor(pal.accent), modifier = Modifier.fillMaxWidth())
            }
        }
    }, confirmButton = { TextButton({ lib.lib("listNew", name.trim(), JSONArray(listOf(s.id))) { _, e -> done(e) } }, enabled = name.isNotBlank()) { Text(tr("Create"), color = if (name.isNotBlank()) pal.accent else pal.faint) } },
        dismissButton = { TextButton(onDone) { Text(tr("Cancel"), color = pal.muted) } })
}

@Composable
private fun GroupRow(lib: Library, spot: Spot, r: JSONObject, onOpen: (Spot) -> Unit) {
    val name = r.str("name", 200)
    val n = r.optInt("n")
    val sub = when (spot.kind) {
        "album" -> listOf(r.str("who", 200), r.optInt("y").takeIf { it > 0 }?.toString().orEmpty(), songs(n)).filter { it.isNotEmpty() }.joinToString(" · ")
        else -> if (spot.kind == "folders" || spot.kind == "show" || spot.kind == "lists") "%,d".format(I18n.locale(), n) else songs(n)
    }
    val open = {
        val k = r.opt("k")
        onOpen(when (spot.kind) {
            "folders" -> if (spot.dev.isEmpty()) Spot(spot.tab, "folders", name, dev = r.optString("dev")) else Spot(spot.tab, "folders", name, dev = spot.dev, at = if (spot.at.isEmpty()) r.optString("name") else "${spot.at}/${r.optString("name")}")
            "lists" -> Spot(spot.tab, "songs", name, JSONObject().put("list", r.optString("id")))
            else -> Spot(spot.tab, "songs", name, JSONObject().put(spot.kind, k), if (spot.kind == "album") r.str("who", 200) else "")
        })
    }
    val sign = when (spot.kind) { "folders" -> if (spot.dev.isEmpty()) Ico.display else Ico.folder; "lists" -> LibIco.list; "artist" -> LibIco.person; else -> Ico.media }
    Row(Modifier.fillMaxWidth().height(60.dp).clip(RoundedCornerShape(12.dp)).clickable(onClick = open).padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Cover(lib, r.optString("c"), sign, 46.dp)
        Column(Modifier.padding(start = 12.dp).weight(1f)) {
            Text(name, color = pal.text, fontSize = 15.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(sub, color = pal.muted, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Icon(Ico.right, null, tint = pal.faint, modifier = Modifier.size(16.dp))
    }
}

// ---- what plays ----

@Composable
private fun NowBar(core: Core, lib: Library, p: Library.Player, onOpen: () -> Unit) {
    val s = p.song
    Row(
        Modifier.padding(top = 8.dp).fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(pal.card).clickable(onClickLabel = tr("Open the player"), onClick = onOpen).padding(start = 10.dp, top = if (shortScreen()) 0.dp else 8.dp, bottom = if (shortScreen()) 0.dp else 8.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Cover(lib, if (s?.pic == true) s.id else "", if (s?.film == true) LibIco.film else Ico.media, if (shortScreen()) 32.dp else 44.dp)
        Column(Modifier.padding(start = 12.dp).weight(1f)) {
            Text(s?.title ?: tr("Nothing playing"), color = pal.text, fontSize = 15.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(listOf(p.name, s?.who.orEmpty()).filter { it.isNotEmpty() }.joinToString(" · "), color = pal.muted, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Sign(if (p.playing) Ico.pause else Ico.play, if (p.playing) tr("Pause") else tr("Play"), pal.accent, on = p.id.isNotEmpty()) { lib.ctl("toggle") }
        Sign(Ico.next, tr("Next"), pal.text, on = p.id.isNotEmpty()) { lib.ctl("next") }
    }
}

@Composable
private fun ColumnScope.PlayerPane(core: Core, lib: Library, p: Library.Player, onClose: () -> Unit) {
    var queue by rememberSaveable { mutableStateOf(false) }
    Row(verticalAlignment = Alignment.CenterVertically) {
        Sign(LibIco.down, tr("Back"), pal.text, onClick = onClose)
        Spacer(Modifier.weight(1f))
        PlayOn(lib, p)
        Spacer(Modifier.weight(1f))
        Sign(LibIco.list, tr("Queue"), if (queue) pal.accent else pal.text) { queue = !queue }
    }
    // Held sideways, the picture (or the queue) is beside the buttons.
    if (shortScreen()) Row(Modifier.weight(1f).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(20.dp)) {
        Column(Modifier.weight(0.8f).fillMaxHeight()) { Showing(lib, p, queue) }
        Column(Modifier.weight(1f).fillMaxHeight().verticalScroll(rememberScrollState())) { Controls(core, lib, p) }
    } else { Showing(lib, p, queue); Controls(core, lib, p) }
}

@Composable
private fun ColumnScope.Showing(lib: Library, p: Library.Player, queue: Boolean) {
    val s = p.song
    if (queue) Queue(lib, p, Modifier.weight(1f)) else Box(Modifier.weight(1f).fillMaxWidth().padding(vertical = if (shortScreen()) 4.dp else 16.dp), contentAlignment = Alignment.Center) {
        val here = p.dev == LibraryPlayer.DEV && s?.film == true
        val ctx = LocalContext.current
        Cover(lib, if (s?.pic == true) s.id else "", if (s?.film == true) LibIco.film else Ico.media, 0.dp, big = true, modifier = Modifier.aspectRatio(if (s?.film == true) 16f / 9 else 1f, matchHeightConstraintsFirst = shortScreen()).fillMaxSize().then(if (here) Modifier.clickable(onClickLabel = tr("Full screen")) { lib.phone.run(JSONObject().put("do", "resume")); FilmActivity.open(ctx) } else Modifier))
        if (here) Icon(Ico.play, tr("Full screen"), tint = Color.White, modifier = Modifier.size(64.dp).clip(CircleShape).background(Color(0x99000000)).padding(16.dp))
    }
}

@Composable
private fun ColumnScope.Controls(core: Core, lib: Library, p: Library.Player) {
    val s = p.song
    val has = p.id.isNotEmpty()
    Row(verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(s?.title ?: tr("Nothing playing"), color = pal.text, fontSize = 21.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(p.note.ifEmpty { listOf(s?.who.orEmpty(), s?.album.orEmpty()).filter { it.isNotEmpty() }.joinToString(" · ") }, color = if (p.note.isEmpty()) pal.muted else pal.bad, fontSize = 15.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        if (s != null) Keep(core, lib, s)
    }

    var now by remember { mutableDoubleStateOf(p.pos) }
    var held by remember { mutableFloatStateOf(-1f) } // while the finger is on it
    LaunchedEffect(p) { while (true) { now = p.pos; if (!p.playing) break; delay(500) } }
    val len = if (p.length > 0) p.length else 1.0
    Slider(if (held >= 0) held else (now / len).toFloat().coerceIn(0f, 1f), { held = it }, enabled = has && p.length > 0, onValueChangeFinished = { val to = held * len; now = to; lib.ctl("seek", "to" to to) { held = -1f } }, colors = sliders(), modifier = Modifier.padding(top = 10.dp))
    Row { Text(Library.time(if (held >= 0) held * len else now), color = pal.muted, fontSize = 12.sp, modifier = Modifier.weight(1f)); Text(if (p.length > 0) Library.time(p.length) else "", color = pal.muted, fontSize = 12.sp) }

    Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
        Sign(LibIco.mix, tr("Shuffle"), if (p.mix) pal.accent else pal.muted, on = has) { lib.ctl("mix", "on" to !p.mix) }
        Sign(Ico.prev, tr("Previous"), pal.text, 28.dp, has) { lib.ctl("prev") }
        Box(Modifier.size(72.dp).clip(CircleShape).background(pal.accent.copy(alpha = if (has) 1f else 0.35f)).clickable(enabled = has, onClickLabel = if (p.playing) tr("Pause") else tr("Play")) { lib.ctl("toggle") }, contentAlignment = Alignment.Center) {
            Icon(if (p.playing) Ico.pause else Ico.play, if (p.playing) tr("Pause") else tr("Play"), tint = pal.onAccent, modifier = Modifier.size(30.dp))
        }
        Sign(Ico.next, tr("Next"), pal.text, 28.dp, has) { lib.ctl("next") }
        Box(contentAlignment = Alignment.TopEnd) {
            Sign(LibIco.rep, when (p.repeat) { "all" -> tr("Repeating all"); "one" -> tr("Repeating this song"); else -> tr("Repeat") }, if (p.repeat != "off") pal.accent else pal.muted, on = has) { lib.ctl("rep", "how" to when (p.repeat) { "off" -> "all"; "all" -> "one"; else -> "off" }) }
            if (p.repeat == "one") Text("1", color = pal.accent, fontSize = 11.sp, fontWeight = FontWeight.Bold, modifier = Modifier.padding(top = 6.dp, end = 8.dp))
        }
    }
    var vol by remember(p.volume, p.dev) { mutableFloatStateOf(p.volume / 100f) }
    Row(verticalAlignment = Alignment.CenterVertically) {
        Icon(Ico.audio, tr("Volume"), tint = pal.muted, modifier = Modifier.size(20.dp))
        Slider(vol, { vol = it }, onValueChangeFinished = { lib.ctl("vol", "to" to Math.round(vol * 100)) }, colors = sliders(), modifier = Modifier.padding(start = 12.dp).weight(1f))
    }
    if (lib.word.isNotEmpty()) Text(lib.word, color = pal.muted, fontSize = 13.sp)
}

@Composable
private fun sliders() = SliderDefaults.colors(thumbColor = pal.accent, activeTrackColor = pal.accent, inactiveTrackColor = pal.trackOff)

// The computer that plays. Another one picked while something plays: move it, or only control that one.
@Composable
private fun PlayOn(lib: Library, p: Library.Player) {
    var open by remember { mutableStateOf(false) }
    var to by remember { mutableStateOf<Library.Player?>(null) }
    Box {
        Row(Modifier.clip(RoundedCornerShape(50)).background(pal.chip).clickable(onClickLabel = tr("Play on")) { open = true }.padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(if (p.dev == LibraryPlayer.DEV) Ico.phone else Ico.display, null, tint = pal.accent, modifier = Modifier.size(16.dp))
            Text(p.name, color = pal.text, fontSize = 14.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = 8.dp))
        }
        DropdownMenu(open, { open = false }) {
            for (x in lib.players) DropdownMenuItem({
                Column {
                    Text(x.name, color = if (x.dev == p.dev) pal.accent else pal.text)
                    if (x.playing) Text(x.song?.title ?: tr("Playing"), color = pal.muted, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }, { open = false; if (x.dev != p.dev) { if (p.playing) to = x else lib.pick(x.dev) } })
        }
    }
    to?.let { x ->
        AlertDialog(onDismissRequest = { to = null }, containerColor = pal.card,
            title = { Text(tr("Play on {name}", "name" to x.name), color = pal.text) },
            text = { Text(tr("“{song}” is playing on {name}.", "song" to (p.song?.title ?: ""), "name" to p.name), color = pal.muted) },
            confirmButton = { TextButton({ to = null; lib.move(p.dev, x.dev) { e -> if (e != null) lib.said(e) else lib.pick(x.dev) } }) { Text(tr("Move it"), color = pal.accent) } },
            dismissButton = { TextButton({ to = null; lib.pick(x.dev) }) { Text(tr("Leave it there"), color = pal.muted) } })
    }
}

// The whole queue, opened at what plays; its songs come a hundred at a time, as they're reached.
@Composable
private fun Queue(lib: Library, p: Library.Player, modifier: Modifier) {
    val pages = remember(p.dev) { mutableStateMapOf<Int, List<JSONObject>>() }
    val asked = remember(p.dev, p.queue, p.count) { HashSet<Int>() } // the queue changed: what was there stays until the new comes
    val now = rememberUpdatedState(asked)
    val scroll = remember(p.dev) { LazyListState(maxOf(0, p.index - 2)) }
    fun need(n: Int) { if (asked.add(n)) lib.ask("queue", "dev" to p.dev, "at" to n * 100) { d, _ -> if (now.value === asked) { val o = d as? JSONObject; if (o == null) asked.remove(n) else pages[n] = o.optJSONArray("rows").objs() } } }
    // Another song plays: to it, unless it's in sight already.
    var last by remember(p.dev) { mutableIntStateOf(p.index) }
    LaunchedEffect(p.dev, p.index) { if (p.index != last) { last = p.index; if (scroll.layoutInfo.visibleItemsInfo.none { it.index == p.index }) scroll.animateScrollToItem(maxOf(0, p.index - 2)) } }
    LazyColumn(modifier.fillMaxWidth(), scroll) {
        items(p.count) { at ->
            LaunchedEffect(asked, at / 100) { need(at / 100) }
            val s = pages[at / 100]?.getOrNull(at % 100)?.let(lib::songOf)
            Row(Modifier.fillMaxWidth().height(52.dp).clip(RoundedCornerShape(12.dp)).background(if (at == p.index) pal.accentSoft else Color.Transparent).clickable(enabled = at != p.index, onClickLabel = tr("Play")) { lib.ctl("go", "to" to at) }.padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(s?.title.orEmpty(), color = pal.text, fontSize = 15.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(s?.who.orEmpty(), color = pal.muted, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                if (s != null && s.length > 0) Text(Library.time(s.length), color = pal.muted, fontSize = 12.sp)
            }
        }
    }
}
