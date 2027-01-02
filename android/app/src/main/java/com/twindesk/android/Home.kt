// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Home (phone and tablet), as on the computers (shared/ui/ui-home.js, ui-carddeck.js, ui-focus.js): the first
// page, a deck of cards to arrange. Three states:
//   connected  a computer or a phone is in session: its Home (what Overview was), its cards;
//   away       nothing is, but one was: it leads Home (last seen…, Connect, Not now), with what waits for it;
//   none       never connected, or let go: This phone, Nearby devices, Pair a computer, Explore, Get started.
// Customize Home (the link under the cards): drag a card by its handle, drag its
// right edge to resize it (half or whole on a phone; whole columns on a tablet), × hides it; Add card brings
// back a hidden one, any page as a shortcut, or a page's settings (Clipboard, Notifications…), whose
// Edit settings picks which show and in what order. Each state keeps its own arrangement; until it's
// arranged, the default that fits (nothing paired yet: no Paired devices) shows, and Reset gives it back.
package com.twindesk.android

import android.text.format.DateUtils
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.offset
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.foundation.systemGestureExclusion
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.zIndex
import androidx.compose.animation.togetherWith
import androidx.compose.animation.animateBounds
import androidx.compose.animation.animateContentSize
import androidx.compose.runtime.LaunchedEffect
import org.json.JSONArray
import org.json.JSONObject

// A page as Home sees it (MainActivity's Tab): its name (Tab.name), title, tile, whether it's there now, on.
class HomeTab(val name: String, val title: String, val icon: ImageVector, val colors: List<Color>, val shown: Boolean, val on: Boolean)

private fun open(tab: String) { MainActivity.openTab.value = tab }

// A card in a narrow place (half a phone, a third of a tablet): its compact layout.
private val LocalCompact = androidx.compose.runtime.compositionLocalOf { false }

@Composable private fun Primary(label: String, onClick: () -> Unit) = AppPrimary(label, onClick)
@Composable private fun Secondary(label: String, color: Color = pal.text, onClick: () -> Unit) = AppSecondary(label, color, onClick)

// ---- The device Home is about (ui-focus.js) ----

object Focus {
    private const val LAST = "focus.last" // { id, name, kind, at }
    private const val OFF = "focus.off" // the id let go with Not now
    class Dev(val id: String, val name: String, val kind: String, val at: Long)

    @Volatile private var cached: Dev? = null
    @Volatile private var read = false

    fun last(core: Core): Dev? {
        if (!read) {
            cached = runCatching { JSONObject(core.store.prefsString(LAST, "")) }.getOrNull()?.let {
                Dev(it.optString("id"), it.optString("name"), it.optString("kind", "computer"), it.optLong("at"))
            }?.takeIf { it.id.isNotEmpty() }
            read = true
        }
        return cached
    }

    // While something is connected: remembered, its last-seen time written at most once a minute.
    fun record(core: Core) {
        val h = core.host
        val p = core.peer
        val now = System.currentTimeMillis()
        val d = when {
            h != null -> Dev(h.id, h.name, "computer", now)
            p.connected && p.peerId.isNotEmpty() -> Dev(p.peerId, p.peerName, if (p.isTv) "tv" else if (p.peerOs == "ios") "ios" else "phone", now)
            else -> return
        }
        val was = last(core)
        if (was == null || was.id != d.id || was.name != d.name || was.kind != d.kind || now - was.at > 60_000) {
            core.store.setPrefsString(LAST, JSONObject().put("id", d.id).put("name", d.name).put("kind", d.kind).put("at", d.at).toString())
            cached = d
        }
        if (core.store.prefsString(OFF, "").isNotEmpty()) core.store.setPrefsString(OFF, "")
        if (!core.store.flag("home.used", false)) core.store.setFlag("home.used", true) // Get started is done
    }

    // The device last connected while nothing is (not let go, still paired).
    fun away(core: Core): Dev? {
        if (core.host != null || core.peer.connected) return null
        val d = last(core) ?: return null
        if (core.store.prefsString(OFF, "") == d.id) return null
        val paired = if (d.kind == "computer") core.hosts().any { it.id == d.id } else core.peer.isPaired(d.id)
        return d.takeIf { paired }
    }

    fun nearby(core: Core, d: Dev) = if (d.kind == "computer") core.isNear(d.id) else core.peer.on && core.peer.nearby().any { it.id == d.id }

    // Connect: a computer is tried wherever it is; a phone once it's nearby.
    fun connect(core: Core, d: Dev): Boolean {
        if (d.kind == "computer") { core.hosts().firstOrNull { it.id == d.id }?.let { core.connect(it); return true }; return false }
        core.peer.nearby().firstOrNull { it.id == d.id }?.let { core.peer.connect(it); return true }
        return false
    }

    fun letGo(core: Core) { last(core)?.let { core.store.setPrefsString(OFF, it.id) }; core.changed() }

    fun ago(at: Long): String = if (System.currentTimeMillis() - at < 60_000) tr("just now")
        else DateUtils.getRelativeTimeSpanString(at, System.currentTimeMillis(), DateUtils.MINUTE_IN_MILLIS).toString()
}

// ---- The deck ----

// A setting a settings card can show: a stable id (what Edit settings keeps), its row.
class HomeSetting(val id: String, val label: String, val hint: String, val get: () -> Boolean, val set: (Boolean) -> Unit)

class DeckCard(
    val id: String,
    val title: String,
    val group: String,
    val w: Int = 12, // of 12 columns (a phone: under 12 is half)
    val on: Boolean = true, // on Home until hidden
    val present: Boolean = true, // has something to show now; else it takes no place
    val fits: Boolean = true, // can stand level beside another (no lazy layout inside)
    val settings: List<HomeSetting>? = null,
    val whenShown: String = "", // a card that comes and goes: when it does, said in its place while customizing
    val content: @Composable () -> Unit,
)

private class Slot(val id: String, val w: Int, val hidden: Boolean)

private object DeckStore {
    fun load(core: Core, key: String): List<Slot>? = runCatching {
        val a = JSONArray(core.store.prefsString(key, "").ifEmpty { return null })
        (0 until a.length()).map { a.getJSONObject(it) }.map { Slot(it.getString("id"), it.optInt("w", 12), it.optBoolean("h")) }
    }.getOrNull()

    fun save(core: Core, key: String, list: List<Slot>?) =
        core.store.setPrefsString(key, list?.let { l -> JSONArray(l.map { JSONObject().put("id", it.id).put("w", it.w).put("h", it.hidden) }).toString() } ?: "")

    // Edit settings: { cardId: { off: [ids], order: [ids] } }
    fun rows(core: Core, key: String): JSONObject = runCatching { JSONObject(core.store.prefsString("$key.rows", "{}")) }.getOrDefault(JSONObject())
    fun saveRows(core: Core, key: String, o: JSONObject) = core.store.setPrefsString("$key.rows", o.toString())
}

// The person's arrangement over the cards there are now: theirs in their order, cards new to it after
// (as by default); nothing arranged yet, the default.
private fun arrange(saved: List<Slot>?, cards: List<DeckCard>): List<Slot> {
    val byId = cards.associateBy { it.id }
    val out = (saved ?: emptyList()).filter { it.id in byId }.toMutableList()
    for (c in cards) if (c.whenShown.isEmpty() && out.none { it.id == c.id }) out += Slot(c.id, c.w, !c.on)
    // The ones that come and go: at the top, until they're moved.
    return cards.filter { c -> c.whenShown.isNotEmpty() && out.none { it.id == c.id } }.map { Slot(it.id, it.w, !it.on) } + out
}

// The widths a card steps through: a phone, half or whole; a tablet, 4, 6, 8 or 12 columns.
// A phone: half or whole. A tablet: whole columns, 3 to 12 of 12.
private fun span(w: Int, wide: Boolean) = if (wide) w.coerceIn(3, 12) else if (w < 12) 6 else 12
private fun nextSpan(w: Int, wide: Boolean) = if (!wide) (if (w < 12) 12 else 6) else when { w < 4 -> 4; w < 6 -> 6; w < 8 -> 8; w < 12 -> 12; else -> 4 }
private fun snap(w: Float, wide: Boolean) = if (wide) Math.round(w).coerceIn(3, 12) else if (w < 9f) 6 else 12
private fun spanLabel(w: Int, wide: Boolean) = when (val n = span(w, wide)) { 12 -> tr("Full"); 6 -> "½"; else -> "$n/12" }

private val grip = lineIcon("grip", "M7.5 5h.1 M12.5 5h.1 M7.5 10h.1 M12.5 10h.1 M7.5 15h.1 M12.5 15h.1")
private val gearIco = Ico.general

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class, androidx.compose.animation.ExperimentalSharedTransitionApi::class)
@Composable
fun CardDeck(core: Core, key: String, cards: List<DeckCard>, wide: Boolean, label: String = tr("Customize Home")) {
    var saved by remember(key) { mutableStateOf(DeckStore.load(core, key)) }
    var edit by remember(key) { mutableStateOf(false) }
    var adding by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf<DeckCard?>(null) }
    var rowsRev by remember { mutableStateOf(0) }
    val slots = arrange(saved, cards)
    val byId = cards.associateBy { it.id }
    val commit = { l: List<Slot> -> saved = l; DeckStore.save(core, key, l) }

    // Dragging: the card follows the finger; let go over another card and it takes that one's place.
    val bounds = remember(key) { mutableStateMapOf<String, Rect>() }
    var dragId by remember { mutableStateOf<String?>(null) }
    var sizing by remember { mutableStateOf<String?>(null) } // the card whose edge is being dragged
    var deckWidth by remember { mutableStateOf(0f) }
    var drag by remember { mutableStateOf(Offset.Zero) }
    val visibleNow by rememberUpdatedState(slots.filter { !it.hidden && byId[it.id]?.let { c -> c.present || edit && c.whenShown.isNotEmpty() } == true }.map { it.id }.toSet())
    val slotsNow by rememberUpdatedState(slots)
    // Reads only state, so a handler made earlier still sees where the finger is now.
    val target = { id: String -> bounds[id]?.let { b -> val c = b.center + drag; bounds.entries.firstOrNull { it.key != id && it.key in visibleNow && it.value.contains(c) }?.key } }
    val over = dragId?.let { target(it) }

    androidx.compose.animation.AnimatedVisibility(edit,
        enter = androidx.compose.animation.expandVertically() + androidx.compose.animation.fadeIn(),
        exit = androidx.compose.animation.shrinkVertically() + androidx.compose.animation.fadeOut()) {
        Column(Modifier.fillMaxWidth().padding(bottom = 14.dp).clip(RoundedCornerShape(18.dp)).background(pal.accentSoft).padding(horizontal = 16.dp, vertical = 12.dp)) {
            Text(label, color = pal.text, fontWeight = FontWeight.SemiBold, fontSize = 15.sp, modifier = Modifier.padding(bottom = 10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Secondary(tr("Add card")) { adding = true }
                Secondary(tr("Reset")) { saved = null; DeckStore.save(core, key, null) }
                Spacer(Modifier.weight(1f))
                Primary(tr("Done")) { edit = false }
            }
        }
    }

    // In rows of 12 columns, each row's cards level with each other where they can be.
    val visible = slots.filter { !it.hidden && byId[it.id]?.let { c -> c.present || edit && c.whenShown.isNotEmpty() } == true }
    val rows = mutableListOf<MutableList<Slot>>()
    var used = 12
    for (s in visible) {
        val w = span(s.w, wide)
        if (used + w > 12) { rows += mutableListOf<Slot>(); used = 0 }
        rows.last().add(s)
        used += w
    }
    val order = visible.withIndex().associate { it.value.id to it.index }
    // Reordered or resized, a card moves and grows to its new place (animateBounds against the deck).
    androidx.compose.ui.layout.LookaheadScope { Column(Modifier.onGloballyPositioned { deckWidth = it.size.width.toFloat() }) {
    for (row in rows) {
        val level = row.size > 1 && row.all { byId[it.id]!!.fits }
        Row(Modifier.fillMaxWidth().then(if (level) Modifier.height(IntrinsicSize.Min) else Modifier), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            for (s in row) key(s.id) {
                val c = byId[s.id]!!
                val dragging = dragId == s.id
                // Coming in: each card a moment after the one before, rising into place.
                val appear = remember { androidx.compose.animation.core.Animatable(0f) }
                LaunchedEffect(Unit) {
                    kotlinx.coroutines.delay(minOf(order[s.id] ?: 0, 8) * 45L)
                    appear.animateTo(1f, androidx.compose.animation.core.tween(380, easing = androidx.compose.animation.core.FastOutSlowInEasing))
                }
                val lift by androidx.compose.animation.core.animateFloatAsState(if (dragging) 1f else 0f, label = "lift")
                Column(
                    Modifier.weight(span(s.w, wide).toFloat()).then(if (level) Modifier.fillMaxHeight() else Modifier)
                        .animateBounds(this@LookaheadScope)
                        .onGloballyPositioned { bounds[s.id] = it.boundsInRoot() }
                        .zIndex(if (dragging) 1f else 0f)
                        .graphicsLayer {
                            alpha = appear.value
                            translationY = (1f - appear.value) * 28.dp.toPx() + if (dragging) drag.y else 0f
                            if (dragging) translationX = drag.x
                            val k = 1f + 0.03f * lift
                            scaleX = k; scaleY = k
                            shadowElevation = 28f * lift
                            shape = RoundedCornerShape(26.dp); clip = false
                        }
                        .then(if (edit && over == s.id) Modifier.border(2.dp, pal.accent, RoundedCornerShape(26.dp)) else Modifier),
                ) {
                    androidx.compose.animation.AnimatedVisibility(edit,
                        enter = androidx.compose.animation.expandVertically() + androidx.compose.animation.fadeIn(),
                        exit = androidx.compose.animation.shrinkVertically() + androidx.compose.animation.fadeOut()) { Row(
                        Modifier.fillMaxWidth().padding(bottom = 6.dp).clip(RoundedCornerShape(50)).background(pal.card).border(1.dp, pal.line, RoundedCornerShape(50)).padding(start = 4.dp, end = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Box(
                            Modifier.size(40.dp).pointerInputDrag(s.id,
                                start = { dragId = s.id; drag = Offset.Zero },
                                move = { drag += it },
                                end = {
                                    val to = target(s.id)
                                    if (to != null) {
                                        val l = slotsNow.toMutableList()
                                        val from = l.indexOfFirst { it.id == s.id }
                                        val at = l.indexOfFirst { it.id == to }
                                        l.add(at, l.removeAt(from))
                                        commit(l)
                                    }
                                    dragId = null; drag = Offset.Zero
                                },
                            ),
                            contentAlignment = Alignment.Center,
                        ) { Icon(grip, tr("Move"), tint = pal.muted, modifier = Modifier.size(20.dp)) }
                        Text(c.title, color = pal.text, fontSize = 13.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                        if (c.settings != null) Box(Modifier.size(36.dp).clip(RoundedCornerShape(50)).clickable { editing = c }, contentAlignment = Alignment.Center) {
                            Icon(Ico.pencil, tr("Edit settings"), tint = pal.text, modifier = Modifier.size(16.dp))
                        }
                        // Its width: a tap steps it (or drag the right edge).
                        Text(spanLabel(s.w, wide), color = pal.accent, fontSize = 13.sp, fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.clip(RoundedCornerShape(50)).background(if (sizing == s.id) pal.accentSoft else Color.Transparent).clickable {
                                commit(slots.map { if (it.id == s.id) Slot(it.id, nextSpan(span(it.w, wide), wide), it.hidden) else it })
                            }.padding(horizontal = 10.dp, vertical = 8.dp))
                        Box(Modifier.size(36.dp).clip(RoundedCornerShape(50)).clickable { commit(slots.map { if (it.id == s.id) Slot(it.id, it.w, true) else it }) }, contentAlignment = Alignment.Center) {
                            Icon(Ico.close, tr("Hide"), tint = pal.muted, modifier = Modifier.size(16.dp))
                        }
                    } }
                    Box(Modifier.fillMaxWidth().then(if (level) Modifier.weight(1f) else Modifier)) {
                        @Suppress("UNUSED_EXPRESSION") rowsRev
                        Column(if (edit) Modifier.alpha(0.85f) else Modifier) { // a card with a note above it (an older computer's): one below the other
                            androidx.compose.runtime.CompositionLocalProvider(LocalCompact provides (span(s.w, wide) <= if (wide) 4 else 6)) {
                                if (c.present) c.content()
                                else HomeCard { Text(c.whenShown, color = pal.muted, fontSize = 13.sp, modifier = Modifier.padding(horizontal = 20.dp, vertical = 16.dp)) }
                            }
                        }
                        // Customizing: the card is shown, not used.
                        if (edit) Box(Modifier.matchParentSize().pointerInputSwallow())
                        // Customizing: a dashed outline round the card (as on the computers).
                        if (edit) {
                            val line = pal.muted.copy(alpha = 0.45f)
                            Box(Modifier.matchParentSize().drawBehind {
                                val inset = 16.dp.toPx() // the card's own gap under it
                                drawRoundRect(line, Offset(-3.dp.toPx(), -3.dp.toPx()), androidx.compose.ui.geometry.Size(size.width + 6.dp.toPx(), size.height - inset + 6.dp.toPx()),
                                    androidx.compose.ui.geometry.CornerRadius(25.dp.toPx()),
                                    style = androidx.compose.ui.graphics.drawscope.Stroke(1.5.dp.toPx(), pathEffect = androidx.compose.ui.graphics.PathEffect.dashPathEffect(floatArrayOf(10f, 8f))))
                            })
                        }
                        // Its right edge: drag to resize, by whole columns (a phone: half or whole).
                        if (edit) Box(
                            Modifier.align(Alignment.CenterEnd).offset(x = 16.dp).width(32.dp).fillMaxHeight().padding(bottom = 16.dp).systemGestureExclusion().pointerInput(s.id) { // not Android's Back swipe
                                var start = 0; var acc = 0f
                                detectHorizontalDragGestures(
                                    onDragStart = { start = span(slotsNow.first { it.id == s.id }.w, wide); acc = 0f; sizing = s.id },
                                    onDragEnd = { sizing = null; DeckStore.save(core, key, slotsNow) },
                                    onDragCancel = { sizing = null },
                                ) { ch, dx ->
                                    ch.consume(); acc += dx
                                    val col = if (deckWidth > 0) deckWidth / 12f else 1f
                                    val w = snap(start + acc / col, wide)
                                    if (w != span(slotsNow.first { it.id == s.id }.w, wide)) saved = slotsNow.map { if (it.id == s.id) Slot(it.id, w, it.hidden) else it }
                                }
                            },
                            contentAlignment = Alignment.Center,
                        ) {
                            // The edge to drag: an accent bar across the card's side, lit while dragged.
                            Box(Modifier.size(width = if (sizing == s.id) 7.dp else 5.dp, height = 40.dp).shadow(3.dp, RoundedCornerShape(50)).clip(RoundedCornerShape(50)).background(pal.accent))
                        }
                    }
                }
            }
            val rest = 12 - row.sumOf { span(it.w, wide) }
            if (rest > 0) Spacer(Modifier.weight(rest.toFloat()))
        }
    }
    } }
    if (visible.isEmpty()) Text(tr("No cards"), color = pal.muted, fontSize = 14.sp, modifier = Modifier.padding(vertical = 24.dp))

    if (!edit) Row(Modifier.fillMaxWidth().padding(top = 4.dp), horizontalArrangement = Arrangement.Center) {
        TextButton(onClick = { edit = true }) {
            Icon(gearIco, null, tint = pal.muted, modifier = Modifier.size(15.dp))
            Text(label, color = pal.muted, fontSize = 13.sp, modifier = Modifier.padding(start = 6.dp))
        }
    }

    // Add card: hidden cards by group (Connect, TwinDesk, This device…, Pages, Settings).
    if (adding) ModalBottomSheet(onDismissRequest = { adding = false }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = pal.card) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(start = 20.dp, end = 20.dp, bottom = 28.dp)) {
            Text(tr("Add card"), color = pal.text, fontWeight = FontWeight.Bold, fontSize = 20.sp, modifier = Modifier.padding(bottom = 8.dp))
            val hidden = slots.filter { it.hidden }.mapNotNull { byId[it.id] }.filter { it.present || it.whenShown.isNotEmpty() }
            if (hidden.isEmpty()) Text(tr("Every card is here."), color = pal.muted, fontSize = 14.sp, modifier = Modifier.padding(vertical = 12.dp))
            for ((g, list) in hidden.groupBy { it.group }) {
                Text(g, color = pal.muted, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = 12.dp, bottom = 6.dp))
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    for (c in list) Row(
                        Modifier.clip(RoundedCornerShape(50)).background(pal.chip.takeIf { it != Color.Transparent } ?: pal.content).clickable {
                            // Shown at the end, where it's seen.
                            commit(slots.filter { it.id != c.id } + Slot(c.id, slots.first { it.id == c.id }.w, false))
                        }.padding(horizontal = 14.dp, vertical = 9.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(Ico.plus, null, tint = pal.accent, modifier = Modifier.size(15.dp))
                        Text(c.title, color = pal.text, fontSize = 14.sp, modifier = Modifier.padding(start = 6.dp))
                    }
                }
            }
        }
    }

    // Edit settings: which of a settings card's settings show here, and their order.
    editing?.let { c ->
        ModalBottomSheet(onDismissRequest = { editing = null }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = pal.card) {
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(start = 20.dp, end = 20.dp, bottom = 28.dp)) {
                Text(tr("Edit {card}", "card" to c.title), color = pal.text, fontWeight = FontWeight.Bold, fontSize = 20.sp, modifier = Modifier.padding(bottom = 8.dp))
                @Suppress("UNUSED_EXPRESSION") rowsRev
                val all = DeckStore.rows(core, key)
                val mine = all.optJSONObject(c.id) ?: JSONObject()
                val off = mine.optJSONArray("off")?.let { a -> (0 until a.length()).map { a.getString(it) } }?.toMutableSet() ?: mutableSetOf()
                val order = orderOf(c.settings!!, mine).map { it.id }.toMutableList()
                val save = {
                    all.put(c.id, JSONObject().put("off", JSONArray(off.toList())).put("order", JSONArray(order)))
                    DeckStore.saveRows(core, key, all); rowsRev++
                }
                order.forEachIndexed { i, id ->
                    val st = c.settings.first { it.id == id }
                    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(st.label, color = pal.text, fontSize = 15.sp, modifier = Modifier.weight(1f))
                        Mini(Ico.left, tr("Move up"), i > 0, rotate = 90f) { order.add(i - 1, order.removeAt(i)); save() }
                        Mini(Ico.right, tr("Move down"), i < order.lastIndex, rotate = 90f) { order.add(i + 1, order.removeAt(i)); save() }
                        MacSwitch(id !in off, { if (it) off.remove(id) else off.add(id); save() })
                    }
                }
            }
        }
    }
}

@Composable
private fun Mini(icon: ImageVector, label: String, enabled: Boolean, rotate: Float = 0f, onClick: () -> Unit) =
    Box(Modifier.size(36.dp).clip(RoundedCornerShape(50)).clickable(enabled = enabled, onClick = onClick), contentAlignment = Alignment.Center) {
        Icon(icon, label, tint = if (enabled) pal.text else pal.faint, modifier = Modifier.size(16.dp).graphicsLayer { rotationZ = rotate })
    }

private fun orderOf(settings: List<HomeSetting>, cfg: JSONObject): List<HomeSetting> {
    val order = cfg.optJSONArray("order")?.let { a -> (0 until a.length()).map { a.getString(it) } } ?: emptyList()
    return settings.sortedBy { s -> order.indexOf(s.id).let { if (it < 0) 1000 + settings.indexOf(s) else it } }
}

private fun Modifier.pointerInputSwallow() = this.pointerInput("swallow") { detectTapGestures { } }
private fun Modifier.pointerInputDrag(key: String, start: () -> Unit, move: (Offset) -> Unit, end: () -> Unit) = this.pointerInput(key) {
    detectDragGestures(onDragStart = { start() }, onDragEnd = end, onDragCancel = end) { ch, d -> ch.consume(); move(d) }
}

// ---- Cards' pieces ----

// A card of Home's own: one surface (as MacCard's) that fills its place in a level row.
@Composable
private fun HomeCard(title: String = "", sub: String = "", onClick: (() -> Unit)? = null, content: @Composable ColumnScope.() -> Unit) {
    // fillMaxHeight: only where the height is set (a level row); in the page's scroll it does nothing.
    Column(Modifier.fillMaxWidth().fillMaxHeight().padding(bottom = 16.dp)) {
        Column(
            Modifier.fillMaxWidth().fillMaxHeight().animateContentSize(androidx.compose.animation.core.spring(stiffness = androidx.compose.animation.core.Spring.StiffnessMediumLow))
                .clip(RoundedCornerShape(26.dp)).background(pal.card)
                .then(if (Modern.on) Modifier else Modifier.border(1.dp, pal.line, RoundedCornerShape(26.dp)))
                .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier),
        ) {
            if (title.isNotEmpty()) Column(Modifier.padding(start = 20.dp, end = 20.dp, top = 16.dp, bottom = 6.dp)) {
                Text(title, color = pal.text, fontWeight = FontWeight.SemiBold, fontSize = 16.sp)
                if (sub.isNotEmpty()) Text(sub, color = pal.muted, fontSize = 12.5.sp, modifier = Modifier.padding(top = 1.dp))
            }
            content()
        }
    }
}

@Composable
private fun DevRow(icon: ImageVector, name: String, sub: String, first: Boolean, action: @Composable () -> Unit) {
    if (!first) Box(Modifier.padding(start = 70.dp, end = 20.dp).fillMaxWidth().height(0.5.dp).background(pal.line))
    val compact = LocalCompact.current
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        if (!compact && icon != Ico.search) Tile(icon, listOf(pal.accent, pal.accent), 40)
        Column(Modifier.weight(1f).padding(start = if (compact) 4.dp else 12.dp, end = 8.dp)) {
            Text(name, color = pal.text, fontSize = 15.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (sub.isNotEmpty()) Text(sub, color = pal.muted, fontSize = 12.5.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        action()
    }
}

@Composable
private fun LinkRow(icon: ImageVector?, title: String, sub: String = "", first: Boolean = false, go: () -> Unit) {
    if (!first) Box(Modifier.padding(start = if (icon != null) 70.dp else 20.dp, end = 20.dp).fillMaxWidth().height(0.5.dp).background(pal.line))
    Row(Modifier.fillMaxWidth().clickable(onClick = go).padding(horizontal = 16.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        if (icon != null) Box(Modifier.padding(end = 14.dp)) { Tile(icon, listOf(pal.accent, pal.accent), 38) }
        Column(Modifier.weight(1f).padding(start = if (icon == null) 4.dp else 0.dp)) {
            Text(title, color = pal.text, fontSize = 15.sp)
            if (sub.isNotEmpty()) Text(sub, color = pal.muted, fontSize = 12.5.sp)
        }
        Text("›", color = pal.faint, fontSize = 20.sp)
    }
}

@Composable
private fun Spin() = CircularProgressIndicator(Modifier.size(20.dp), color = pal.accent, strokeWidth = 2.dp)

private fun kindIcon(kind: String) = when (kind) { "computer" -> Ico.display; "tv" -> Ico.remote; else -> Ico.phone }

// ---- Home ----

@Composable
internal fun HomePage(core: Core, v: Int, tabs: List<HomeTab>, wide: Boolean) {
    @Suppress("UNUSED_EXPRESSION") v
    val host = core.host
    val peer = core.peer
    val away = Focus.away(core)
    val state = when { host != null -> "pc"; peer.connected -> if (peer.isTv) "tv" else "phone"; away != null -> "away"; else -> "idle" }
    val (title, status, dot) = when (state) {
        "pc", "phone", "tv" -> Triple(tr("Home"), "", pal.good) // the card below says who and how
        "away" -> Triple(tr("Home"), if (Focus.nearby(core, away!!)) tr("Nearby, not connected") else tr("Away · last seen {when}", "when" to Focus.ago(away!!.at)), if (Focus.nearby(core, away!!)) pal.warn else pal.faint)
        else -> Triple(tr("Home"), tr("No device connected"), pal.faint)
    }
    androidx.compose.animation.AnimatedContent(state, transitionSpec = { fadeInOut() }, label = "head") { _ ->
        Column(Modifier.fillMaxWidth().padding(start = 4.dp, bottom = 14.dp)) {
            Text(title, color = pal.text, fontSize = 32.sp, lineHeight = 38.sp, letterSpacing = (-0.4).sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (status.isNotEmpty()) Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 2.dp)) {
                Dot(dot, 6)
                Text(status, color = pal.muted, fontSize = 12.5.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = 6.dp))
            }
        }
    }

    // Above the cards, not one of them: the computer ringing this phone, a pairing under way, a blocked network.
    if (core.dev.ringing) Row(
        Modifier.fillMaxWidth().padding(bottom = 16.dp).clip(RoundedCornerShape(12.dp)).background(pal.bad.copy(alpha = 0.12f)).padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(tr("{name} is ringing this phone", "name" to (host?.name ?: tr("Your computer"))), color = pal.text, fontSize = 14.sp, modifier = Modifier.weight(1f))
        Primary(tr("Stop")) { core.dev.stopRing() }
    }
    core.link.pair?.takeIf { host == null && it.phase != "code" }?.let { p ->
        Row(Modifier.fillMaxWidth().padding(bottom = 16.dp).clip(RoundedCornerShape(12.dp)).background(pal.accentSoft).padding(horizontal = 14.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(if (p.phase == "failed") p.error else tr("Pairing with {name}", "name" to p.name) + "…", color = if (p.phase == "failed") pal.bad else pal.text, fontSize = 14.sp, modifier = Modifier.weight(1f))
            Secondary(if (p.phase == "failed") "OK" else tr("Cancel")) { core.link.cancelPairing() }
        }
    }
    if (core.discovery.lanBlocked) LanBlockedNote()

    // One deck per state; switching state crossfades the decks.
    val deck = if (state == "away") "idle" else state
    androidx.compose.animation.AnimatedContent(deck, transitionSpec = { fadeInOut() }, label = "deck") { d ->
        Column {
            when (d) {
                "pc" -> core.host?.let { CardDeck(core, "home.deck.pc", computerCards(core, v, it, tabs, wide), wide) }
                "phone", "tv" -> CardDeck(core, "home.deck.$d", phoneCards(core, v, tabs, wide), wide)
                else -> CardDeck(core, "home.deck.idle", idleCards(core, v, Focus.away(core), tabs, wide), wide)
            }
        }
    }
}

private fun fadeInOut() = (androidx.compose.animation.fadeIn(androidx.compose.animation.core.tween(260, delayMillis = 60)) +
    androidx.compose.animation.slideInVertically(androidx.compose.animation.core.tween(320)) { it / 24 }) togetherWith
    androidx.compose.animation.fadeOut(androidx.compose.animation.core.tween(140))

// Pages as shortcuts (any page there is now), as tiles.
private fun pageCards(tabs: List<HomeTab>, wide: Boolean): List<DeckCard> = tabs.filter { it.shown && it.name != "Overview" }.map { t ->
    DeckCard("page:${t.name}", tr(t.title), tr("Pages"), w = if (wide) 4 else 6, on = false) {
        HomeCard(onClick = { open(t.name) }) {
            Column(Modifier.padding(16.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Tile(t.icon, t.colors, 36)
                    Spacer(Modifier.weight(1f))
                    if (t.on) Dot(pal.good, 8)
                }
                Text(tr(t.title), color = pal.text, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 10.dp))
                Text(if (t.on) tr("On") else tr("Open"), color = pal.muted, fontSize = 12.5.sp)
            }
        }
    }
}

// A page's settings as a card: its tile and name (to its page), and the settings picked for Home.
@Composable
private fun SettingsCard(core: Core, key: String, id: String, t: HomeTab, settings: List<HomeSetting>) {
    val cfg = DeckStore.rows(core, key).optJSONObject(id) ?: JSONObject()
    val off = cfg.optJSONArray("off")?.let { a -> (0 until a.length()).map { a.getString(it) } }?.toSet() ?: emptySet()
    val shown = orderOf(settings, cfg).filter { it.id !in off }
    HomeCard {
        Row(Modifier.fillMaxWidth().clickable { open(t.name) }.padding(start = 16.dp, end = 16.dp, top = 14.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Tile(t.icon, t.colors, 30)
            Text(tr(t.title), color = pal.text, fontWeight = FontWeight.SemiBold, fontSize = 16.sp, modifier = Modifier.weight(1f).padding(start = 12.dp))
            Text("›", color = pal.faint, fontSize = 20.sp)
        }
        if (shown.isEmpty()) Text(tr("No settings selected"), color = pal.muted, fontSize = 13.sp, modifier = Modifier.padding(start = 20.dp, end = 20.dp, bottom = 14.dp))
        shown.forEachIndexed { i, s -> SwitchRow(s.label, s.hint, s.get(), first = i == 0) { s.set(it); core.changed() } }
    }
}

private fun computerCards(core: Core, v: Int, host: Host, tabs: List<HomeTab>, wide: Boolean): List<DeckCard> {
    val name = host.name
    val tab = tabs.associateBy { it.name }
    val dev = tr("This device")
    val cards = mutableListOf(
        DeckCard("hero", tr("Connection"), dev) {
            val accent = pal.accent
            if (Modern.on) HeroCard { HeroBody(core, v, core.store.deviceName, host, core.link, accent) }
            else MacCard { HeroBody(core, v, core.store.deviceName, host, core.link, accent) }
        },
        DeckCard("computer", name, dev, present = core.dev.computer != null) { ComputerCard(core, name) },
        DeckCard("mesh", tr("Computers"), dev) { MeshCard(core, v) },
        DeckCard("tiles", tr("Shortcuts"), dev, fits = false) { TilesCard(core) },
    )
    cards.addAll(0, liveCards(core, v, host, tabs))
    // Settings cards: the switches of the pages there are now.
    val sync = core.sync
    val sets = listOf(
        "Clipboard" to listOf(
            HomeSetting("in", tr("Receive from {name}", "name" to name), "", { sync.get("clipboard", "in") }) { sync.set("clipboard", "in", it) },
            HomeSetting("out", tr("Send to {name}", "name" to name), "", { sync.get("clipboard", "out") }) { sync.set("clipboard", "out", it) },
            HomeSetting("pictures", tr("Pictures"), "", { core.clip.picturesOn }) { core.clip.setPictures(it) },
        ),
        "Notifications" to listOf(
            HomeSetting("out", tr("Show this device’s notifications on {name}", "name" to name), "", { sync.get("notifs", "out") }) { sync.set("notifs", "out", it) },
            HomeSetting("in", tr("Show {name}’s notifications here", "name" to name), "", { sync.get("notifs", "in") }) { sync.set("notifs", "in", it) },
            HomeSetting("hide", tr("Hide the message text"), "", { core.store.flag("notifs.hideText", false) }) { core.store.setFlag("notifs.hideText", it) },
        ),
        "Sound" to listOf(
            HomeSetting("in", tr("Play {name}’s sound here", "name" to name), "", { sync.get("audio", "in") }) { sync.set("audio", "in", it) },
            HomeSetting("out", tr("Play this device’s sound on {name}", "name" to name), "", { sync.get("audio", "out") }) { sync.set("audio", "out", it) },
        ),
        "Keyboard" to listOf(
            HomeSetting("on", tr("Keyboard"), tr("Type on whichever device the pointer is on."), { sync.value("keyboard") == "true" }) { sync.setValue("keyboard", it) },
        ),
        "Calls" to listOf(HomeSetting("on", tr("Calls"), tr("On {name}", "name" to name), { core.hub.on("calls") }) { core.hub.set("calls", it) }),
        "Messages" to listOf(HomeSetting("on", tr("Messages"), tr("On {name}", "name" to name), { core.hub.on("messages") }) { core.hub.set("messages", it) }),
        "Photos" to listOf(HomeSetting("on", tr("Photos"), tr("On {name}", "name" to name), { core.hub.on("media") }) { core.hub.set("media", it) }),
        "FileAccess" to listOf(HomeSetting("on", tr("File access"), tr("On {name}", "name" to name), { core.hub.on("files") }) { core.hub.set("files", it) }),
        "Rezume" to listOf(
            HomeSetting("on", "ReZume", "", { core.rezume.on }) { core.rezume.set("on", it) },
            HomeSetting("web", tr("Web pages"), "", { core.rezume.opt("web") }) { core.rezume.set("web", it) },
            HomeSetting("docs", tr("Documents"), "", { core.rezume.opt("docs") }) { core.rezume.set("docs", it) },
            HomeSetting("apps", tr("Apps"), "", { core.rezume.opt("apps") }) { core.rezume.set("apps", it) },
        ),
    )
    for ((page, list) in sets) {
        val t = tab[page]?.takeIf { it.shown } ?: continue
        val id = "set:$page"
        cards += DeckCard(id, tr("{page} settings", "page" to tr(t.title)), tr("Settings"), w = 12, on = false, settings = list) { SettingsCard(core, "home.deck.pc", id, t, list) }
    }
    return cards + pageCards(tabs, wide)
}

// The cards that come and go by themselves, as on the computers (shared/ui/ui-live-cards.js): each only while it has
// something to show, at the top. They read what the app knows already: nothing runs for them.
private fun liveCards(core: Core, v: Int, host: Host?, tabs: List<HomeTab>): List<DeckCard> {
    val dev = tr("This device")
    val has = { name: String -> tabs.any { it.name == name && it.shown } }
    val list = mutableListOf<DeckCard>()
    if (host != null) {
        val c = core.dev.computer
        val batt = c?.optInt("battery", -1) ?: -1
        list += DeckCard("live:battery", tr("Low battery"), dev, present = batt in 0..20 && c?.optBoolean("charging") != true, whenShown = tr("Shows when its battery is low")) {
            LiveCard(tr("Low battery"), host.name + ", " + tr("{percent}% and not charging", "percent" to batt), null, level = batt)
        }
        if (has("Screen")) {
            list += DeckCard("live:receive", tr("Receive screen"), dev, present = core.screen.viewing, whenShown = tr("Shows while its screen is open here")) {
                LiveCard(tr("Receive screen"), tr("On {device}", "device" to core.store.deviceName), Ico.display, tr("Open")) { open("Screen") }
            }
            list += DeckCard("live:share", tr("Share screen"), dev, present = core.mirror.on, whenShown = tr("Shows while another device sees this screen")) {
                LiveCard(tr("Share screen"), tr("On {device}", "device" to host.name), Ico.phone, tr("Open")) { open("Screen") }
            }
        }
        if (has("Apps")) {
            val n = core.pcApps.windows.count { !it.popup }
            list += DeckCard("live:apps", tr("Apps"), dev, present = n > 0, whenShown = tr("Shows while apps from one computer are open on the other")) {
                LiveCard(tr("Apps"), tr("{count} open here", "count" to n), Ico.apps, tr("Open")) { open("Apps") }
            }
        }
    }
    if (has("Drop")) {
        val n = core.drop.unread()
        list += DeckCard("live:drop", "Drop", dev, present = n > 0, whenShown = tr("Shows when something new is in Drop")) {
            LiveCard("Drop", tr("{count} new", "count" to n), Ico.message, tr("Open")) { open("Drop") }
        }
    }
    // Its id is from before the others: where it was moved to is kept.
    if (has("Files")) list += DeckCard("waiting", tr("Transfers"), dev, whenShown = tr("Shows while files are on their way"),
        present = core.files.waiting.isNotEmpty() || core.files.moving || core.files.parts.waiting.isNotEmpty()) { WaitingToSend(core, v) }
    return list
}

// One line: what it is, which device or how much, and its button.
@Composable
private fun LiveCard(title: String, sub: String, icon: ImageVector?, label: String = "", level: Int = -1, go: () -> Unit = {}) = HomeCard {
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 14.dp), verticalAlignment = Alignment.CenterVertically) {
        if (icon != null) Tile(icon, listOf(pal.accent, pal.accent), 40)
        else { // a battery, filled as far as it is
            val line = pal.muted; val fill = pal.bad
            androidx.compose.foundation.Canvas(Modifier.size(width = 40.dp, height = 22.dp)) {
                val s = 1.8.dp.toPx(); val w = size.width - 4.dp.toPx(); val r = androidx.compose.ui.geometry.CornerRadius(6.dp.toPx())
                drawRoundRect(line, Offset(s / 2, s / 2), androidx.compose.ui.geometry.Size(w - s, size.height - s), r, style = androidx.compose.ui.graphics.drawscope.Stroke(s))
                drawRoundRect(line, Offset(w + 1.5.dp.toPx(), size.height * 0.32f), androidx.compose.ui.geometry.Size(2.dp.toPx(), size.height * 0.36f), androidx.compose.ui.geometry.CornerRadius(1.dp.toPx()))
                val i = 4.dp.toPx()
                drawRoundRect(fill, Offset(i, i), androidx.compose.ui.geometry.Size(maxOf(4.dp.toPx(), (w - 2 * i) * level.coerceIn(0, 100) / 100f), size.height - 2 * i), androidx.compose.ui.geometry.CornerRadius(3.dp.toPx()))
            }
        }
        Column(Modifier.weight(1f).padding(horizontal = 14.dp)) {
            Text(title, color = pal.text, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(sub, color = pal.muted, fontSize = 13.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        if (label.isNotEmpty()) Secondary(label, onClick = go)
    }
}

private fun phoneCards(core: Core, v: Int, tabs: List<HomeTab>, wide: Boolean): List<DeckCard> {
    val dev = tr("This device")
    return liveCards(core, v, null, tabs) + listOf(
        DeckCard("hero", tr("Connection"), dev) {
            val accent = pal.accent
            if (Modern.on) HeroCard { HeroBody(core, v, core.store.deviceName, null, core.link, accent) }
            else MacCard { HeroBody(core, v, core.store.deviceName, null, core.link, accent) }
        },
        DeckCard("peer", core.peer.peerName.ifEmpty { tr("Phone") }, dev, fits = false) { Column { PeerPage(core, v, "Overview", head = false) } },
    ) + pageCards(tabs, wide)
}

// Nothing connected: the last device (away), this phone, the devices nearby, pairing, Explore, Get started.
private fun idleCards(core: Core, v: Int, away: Focus.Dev?, tabs: List<HomeTab>, wide: Boolean): List<DeckCard> {
    val paired = core.hosts().isNotEmpty() || core.peer.paired().isNotEmpty()
    val conn = tr("Connect")
    val td = "TwinDesk"
    val half = if (wide) 6 else 12
    return liveCards(core, v, null, tabs) + listOf(
        DeckCard("away", tr("Last connected"), conn, present = away != null) { if (away != null) AwayCard(core, v, away, tabs) },
        DeckCard("me", tr("This phone"), conn) { MeCard(core, v) },
        DeckCard("nearby", tr("Nearby devices"), conn) { DevicesCard(core, v, "nearby") },
        DeckCard("pair", tr("Pair a computer"), conn) { PairCard() },
        DeckCard("paired", tr("Paired devices"), conn, w = 12, on = paired) { DevicesCard(core, v, "paired") },
        DeckCard("found", tr("New devices"), conn, w = half, on = false) { DevicesCard(core, v, "found") },
        DeckCard("explore", tr("Explore TwinDesk"), td, w = 12, present = core.moduleOn("explore")) { ExploreCard(tabs) },
        DeckCard("start", tr("Get started"), td, w = 12, present = !core.store.flag("home.used", false) && !paired) { StartCard() },
    ) + pageCards(tabs, wide)
}

// ---- Nothing connected: the cards ----

@Composable
private fun AwayCard(core: Core, v: Int, d: Focus.Dev, tabs: List<HomeTab>) {
    @Suppress("UNUSED_EXPRESSION") v
    val near = Focus.nearby(core, d)
    val connecting = core.link.state == "connecting" && core.link.host?.id == d.id || core.peer.waitingFor == d.id
    HomeCard {
        Row(Modifier.fillMaxWidth().padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            DevicePicture(d.kind == "phone", near)
            Column(Modifier.weight(1f).padding(horizontal = 16.dp)) {
                Text(d.name, color = pal.text, fontSize = 20.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Dot(if (near) pal.good else pal.faint, 7)
                    Text(if (connecting) tr("Connecting…") else if (near) tr("Nearby, not connected") else tr("Away, last seen {when}", "when" to Focus.ago(d.at)),
                        color = pal.muted, fontSize = 12.5.sp, modifier = Modifier.padding(start = 6.dp))
                }
            }
        }
        Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            if (connecting) Spin()
            else if (d.kind == "computer" || near) Primary(tr("Connect")) { Focus.connect(core, d) }
            Secondary(tr("Not now")) { Focus.letGo(core) }
        }
        // What waits for it here.
        val waiting = core.files.waiting.size
        var first = true
        if (waiting > 0) { LinkRow(Ico.send, if (waiting == 1) tr("1 send waiting") else tr("{n} sends waiting", "n" to waiting), first = true) { open("Files") }; first = false }
        if (d.kind == "computer" && tabs.any { it.name == "Clipboard" && it.shown }) { LinkRow(Ico.history, tr("Clipboard history"), first = first) { History.view.value = "clip" }; first = false }
        if (tabs.any { it.name == "Activity" && it.shown }) LinkRow(Ico.activity, tr("Activity"), first = first) { open("Activity") }
    }
}

@Composable
private fun MeCard(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v
    val ip = remember(v) { core.adb.address() }
    val ble = core.bleOn && core.ble.allowed()
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val asker = androidx.activity.compose.rememberLauncherForActivityResult(androidx.activity.result.contract.ActivityResultContracts.RequestMultiplePermissions()) { core.changed() }
    val ask: (Array<String>) -> Unit = { asker.launch(it) }
    val dark = pal.text.luminance() > 0.5f
    val tint = lerp(pal.accent, Color(0xFF5E5CE6), 0.4f).copy(alpha = if (dark) 0.5f else 0.85f)
    if (LocalCompact.current) return HomeCard(onClick = { open("Connection") }) {
        Column(Modifier.padding(16.dp)) {
            Box(Modifier.size(width = 36.dp, height = 48.dp).clip(RoundedCornerShape(9.dp)).background(tint), contentAlignment = Alignment.Center) {
                Icon(Ico.phone, null, tint = Color.White, modifier = Modifier.size(22.dp))
            }
            Text(core.store.deviceName, color = pal.text, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 10.dp))
            for ((ic, label, on) in listOf(Triple(Ico.phone, tr("Phones"), core.peer.on), Triple(Ico.bluetooth, tr("Bluetooth"), core.bleOn))) Row(Modifier.padding(top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(ic, null, tint = pal.accent, modifier = Modifier.size(14.dp))
                Text(label, color = pal.muted, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f).padding(start = 5.dp))
                MacSwitch(on, { if (ic === Ico.phone) core.peer.setOn(it) else setBle(core, ctx, it, ask) })
            }
        }
    }
    HomeCard {
        Row(Modifier.fillMaxWidth().padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            // The phone itself, drawn (as the computers show their desktop picture).
            DevicePicture(true, true)
            Column(Modifier.weight(1f).padding(horizontal = 14.dp)) {
                Text(core.store.deviceName, color = pal.text, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(listOf(android.os.Build.MODEL, ip).filter { it.isNotEmpty() }.joinToString(" · "), color = pal.muted, fontSize = 12.5.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        // Who can find it: other phones, and devices off this network over Bluetooth.
        MacRow(tr("Connect with phones"), if (core.peer.on) tr("Phones, tablets and TVs nearby can find this one") else tr("Off: hidden from other devices"), icon = Ico.phone) { MacSwitch(core.peer.on, { core.peer.setOn(it) }) }
        MacRow(tr("Discoverable over Bluetooth"), if (ble) tr("On any network nearby") else if (core.bleOn) tr("Allow Nearby devices permission in General") else tr("On this network"), icon = Ico.bluetooth) { MacSwitch(ble, { setBle(core, ctx, it, ask) }) }
    }
}

// Bluetooth on asks for Nearby devices where Android hasn't been asked yet.
private fun setBle(core: Core, ctx: android.content.Context, on: Boolean, ask: (Array<String>) -> Unit) {
    core.store.setFlag("ble", on)
    core.changed()
    val need = (Ble.permissions() + BleServe.permissions()).distinct().filter { ctx.checkSelfPermission(it) != android.content.pm.PackageManager.PERMISSION_GRANTED }
    if (on && need.isNotEmpty()) ask(need.toTypedArray())
}

// Devices: nearby (paired ones nearby, then new computers), paired (all), found (new computers only).
@Composable
private fun DevicesCard(core: Core, v: Int, which: String) {
    @Suppress("UNUSED_EXPRESSION") v
    class D(val id: String, val icon: ImageVector, val name: String, val sub: String, val label: String, val busy: Boolean, val go: () -> Unit)
    val link = core.link
    val peer = core.peer
    val list = mutableListOf<D>()
    val away = Focus.away(core)?.id // it has its own card
    if (which != "found") {
        for (h in core.hosts()) {
            val near = core.isNear(h.id)
            if ((which == "nearby" && !near) || h.id == away) continue
            list += D(h.id, Ico.display, h.name, if (near) tr("Paired · Nearby") else tr("Paired · Not nearby"), tr("Connect"), link.state == "connecting" && link.host?.id == h.id) { core.connect(h) }
        }
        val nearPhones = if (peer.on) peer.nearby() else emptyList()
        for (f in peer.paired()) {
            val near = nearPhones.firstOrNull { it.id == f.id }
            if ((which == "nearby" && near == null) || f.id == away) continue
            list += D(f.id, Ico.phone, f.name, if (near != null) tr("Paired · Nearby") else tr("Paired · Not nearby"), tr("Connect"), peer.waitingFor == f.id) { near?.let { peer.connect(it) } }
        }
    }
    if (which != "paired") {
        val hosts = core.hosts()
        for (f in core.nearby().filter { f -> hosts.none { it.id == f.id } }) {
            list += D(f.id, Ico.display, f.name, if (f.os == "mac") "Mac" else if (f.os == "linux") "Linux" else "PC", tr("Pair"), false) { core.pair(f) }
        }
    }
    val (title, sub, empty) = when (which) {
        "paired" -> Triple(tr("Paired devices"), "", tr("No paired devices yet"))
        "found" -> Triple(tr("New devices"), tr("Computers nearby, not paired yet"), tr("Looking for computers…"))
        else -> Triple(tr("Nearby devices"), "", tr("Looking for devices…"))
    }
    HomeCard(title, sub) {
        if (list.isEmpty()) DevRow(Ico.search, empty, "", true) { Spin() }
        list.take(6).forEachIndexed { i, d ->
            DevRow(d.icon, d.name, d.sub, i == 0) {
                if (d.busy) Spin()
                else if (d.label == tr("Pair")) Primary(d.label, d.go) else Secondary(d.label, onClick = d.go)
            }
        }
        if (which == "nearby") { // at the foot of the card, however few devices
            Spacer(Modifier.weight(1f))
            CardFoot(tr("All devices")) { open("Connection") }
        }
    }
}

// A card's last line, on its bottom edge: a way to the whole list.
@Composable
private fun CardFoot(title: String, go: () -> Unit) {
    Box(Modifier.fillMaxWidth().height(0.5.dp).background(pal.line))
    Row(Modifier.fillMaxWidth().clickable(onClick = go).padding(horizontal = 20.dp, vertical = 13.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(title, color = pal.text, fontSize = 14.sp, fontWeight = FontWeight.Medium, modifier = Modifier.weight(1f))
        Text("›", color = pal.faint, fontSize = 20.sp)
    }
}

// The two ways to pair, each with its picture: the computer's QR code in the camera, or its address.
@Composable
private fun PairCard() {
    val ctx = LocalContext.current
    HomeCard(tr("Pair a computer"), tr("Mac, Windows or Linux")) {
        PairWay({ QrPicture() }, tr("Scan QR code"), tr("Computer: Connection › Pair a phone"), first = true) { scanQr(ctx) }
        PairWay({ AddressPicture() }, tr("Pair by address"), "", first = false) { open("Connection") }
    }
}

@Composable
private fun PairWay(picture: @Composable () -> Unit, title: String, sub: String, first: Boolean, go: () -> Unit) {
    if (!first) Box(Modifier.padding(horizontal = 20.dp).fillMaxWidth().height(0.5.dp).background(pal.line))
    Row(Modifier.fillMaxWidth().clickable(onClick = go).padding(horizontal = 16.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        if (!LocalCompact.current) picture()
        Column(Modifier.weight(1f).padding(horizontal = 14.dp)) {
            Text(title, color = pal.text, fontSize = 15.sp, fontWeight = FontWeight.Medium)
            if (sub.isNotEmpty()) Text(sub, color = pal.muted, fontSize = 12.5.sp)
        }
        Text("›", color = pal.faint, fontSize = 20.sp)
    }
}

// A QR code in the camera's corners.
@Composable
private fun QrPicture() {
    val ink = pal.text; val edge = pal.accent
    Box(Modifier.size(width = 84.dp, height = 72.dp).clip(RoundedCornerShape(16.dp)).background(pal.accentSoft), contentAlignment = Alignment.Center) {
        androidx.compose.foundation.Canvas(Modifier.size(52.dp)) {
            val u = size.width / 52f
            val sq = { x: Float, y: Float, w: Float, h: Float -> drawRoundRect(ink, Offset(x * u, y * u), androidx.compose.ui.geometry.Size(w * u, h * u), androidx.compose.ui.geometry.CornerRadius(0.8f * u)) }
            val stroke = androidx.compose.ui.graphics.drawscope.Stroke(3f * u, cap = androidx.compose.ui.graphics.StrokeCap.Round, join = androidx.compose.ui.graphics.StrokeJoin.Round)
            for ((x, y) in listOf(12f to 12f, 30f to 12f, 12f to 30f)) {
                drawRoundRect(ink, Offset((x + 1) * u, (y + 1) * u), androidx.compose.ui.geometry.Size(8 * u, 8 * u), androidx.compose.ui.geometry.CornerRadius(1.6f * u), style = androidx.compose.ui.graphics.drawscope.Stroke(2f * u))
                sq(x + 3.5f, y + 3.5f, 3f, 3f)
            }
            for ((x, y) in listOf(24f to 13f, 24f to 19f, 13f to 24f, 19f to 25f, 25f to 25f, 31f to 24f, 37f to 26f, 24f to 31f, 30f to 31f, 36f to 32f, 26f to 37f, 32f to 37f, 37f to 37f)) sq(x, y, 3f, 3f)
            // The camera's corners.
            val a = 2f * u; val b = 50f * u; val l = 10f * u; val q = 5f * u
            for ((sx, sy) in listOf(1f to 1f, -1f to 1f, 1f to -1f, -1f to -1f)) {
                val x = if (sx > 0) a else b; val y = if (sy > 0) a else b
                drawPath(androidx.compose.ui.graphics.Path().apply {
                    moveTo(x, y + sy * l); lineTo(x, y + sy * q); quadraticBezierTo(x, y, x + sx * q, y); lineTo(x + sx * l, y)
                }, edge, style = stroke)
            }
        }
    }
}

// A computer's screen with its address on it.
@Composable
private fun AddressPicture() {
    Box(Modifier.size(width = 84.dp, height = 72.dp).clip(RoundedCornerShape(16.dp)).background(pal.accentSoft), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Box(Modifier.size(width = 62.dp, height = 38.dp).border(2.5.dp, pal.text, RoundedCornerShape(6.dp)), contentAlignment = Alignment.Center) {
                Text("192.168.1.20", color = pal.accent, fontSize = 7.5.sp, lineHeight = 9.sp, fontWeight = FontWeight.Bold, maxLines = 1)
            }
            Box(Modifier.size(width = 5.dp, height = 6.dp).background(pal.text))
            Box(Modifier.size(width = 26.dp, height = 3.dp).clip(RoundedCornerShape(2.dp)).background(pal.text))
        }
    }
}

@Composable
private fun StartCard() {
    HomeCard(tr("Get started")) {
        LinkRow(Ico.shield, tr("Permissions"), tr("What TwinDesk may do on this phone"), first = true) { open("General") }
        LinkRow(Ico.general, tr("Set up wireless debugging"), tr("Screen, mouse and keyboard")) { Guide.open.value = true }
        LinkRow(Ico.about, tr("About TwinDesk")) { open("About") }
    }
}

// ---- Explore (shared/ui/ui-explore.js): what each kind of device can do with this phone ----

private class Kind(val id: String, val name: String, val icon: ImageVector, val pages: List<Pair<String, String>>)

private fun kinds() = listOf(
    Kind("computer", tr("Computer"), Ico.display, listOf(
        "Screen" to tr("Second display, or the computer’s screen"),
        "Cursor" to tr("Computer’s pointer on this screen"),
        "Keyboard" to tr("Type on whichever device the pointer is on."),
        "Remote" to tr("Touchpad, air mouse, presenter, gamepad"),
        "Clipboard" to tr("Copy on one device and paste on the other."),
        "Notifications" to tr("See notifications from both devices."),
        "Files" to tr("Send, copy and drag files."),
        "Rezume" to tr("Continue web pages, documents and apps"),
        "Calls" to tr("Calls on the computer"),
        "Messages" to tr("SMS on the computer"),
        "Photos" to tr("Photos and videos on the computer"),
        "Sound" to tr("Play audio from one device on the other."),
        "Media" to tr("Now playing and volume"),
        "Camera" to tr("Webcam for the computer"),
    )),
    Kind("phone", tr("Android"), Ico.phone, listOf(
        "Screen" to tr("Its screen"),
        "Clipboard" to tr("Copy on one phone, paste on the other"),
        "Notifications" to tr("Notifications both ways"),
        "Files" to tr("Send files both ways"),
        "Messages" to tr("Its text messages"),
        "Photos" to tr("Its photos and videos"),
        "Sound" to tr("Play audio from one device on the other."),
    )),
    Kind("ios", tr("iPhone"), Ico.phone, listOf(
        "Screen" to tr("Its screen, when shared"),
        "Clipboard" to tr("Copy on one phone, paste on the other"),
        "Notifications" to tr("Notifications both ways"),
        "Files" to tr("Send files both ways"),
        "Photos" to tr("Its photos and videos"),
    )),
    Kind("tv", tr("TV"), Ico.remote, listOf(
        "Remote" to tr("Touchpad and keyboard"),
    )),
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ExploreCard(tabs: List<HomeTab>) {
    var kind by remember { mutableStateOf<Kind?>(null) }
    HomeCard(tr("Explore TwinDesk"), tr("What each device can do")) {
        val ks = kinds()
        for (line in if (LocalCompact.current) ks.chunked(2) else listOf(ks)) Row(Modifier.fillMaxWidth().padding(start = 10.dp, end = 10.dp, top = 4.dp, bottom = 10.dp)) {
            for (k in line) Column(
                Modifier.weight(1f).clip(RoundedCornerShape(16.dp)).clickable { kind = k }.padding(vertical = 8.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Tile(k.icon, listOf(pal.accent, pal.accent), 52)
                Text(k.name, color = pal.text, fontSize = 12.5.sp, maxLines = 1, modifier = Modifier.padding(top = 6.dp))
            }
        }
    }
    kind?.let { k ->
        ModalBottomSheet(onDismissRequest = { kind = null }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = pal.card) {
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(start = 20.dp, end = 20.dp, bottom = 28.dp)) {
                Text(k.name, color = pal.text, fontWeight = FontWeight.Bold, fontSize = 20.sp, modifier = Modifier.padding(bottom = 8.dp))
                val all = tabs.associateBy { it.name }
                for ((page, line) in k.pages) {
                    val t = all[page] ?: continue
                    Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Tile(t.icon, t.colors, 34)
                        Column(Modifier.weight(1f).padding(start = 12.dp)) {
                            Text(tr(t.title), color = pal.text, fontSize = 15.sp, fontWeight = FontWeight.Medium)
                            Text(line, color = pal.muted, fontSize = 12.5.sp)
                        }
                    }
                }
                Row(Modifier.fillMaxWidth().padding(top = 14.dp), horizontalArrangement = Arrangement.End) {
                    Primary(if (k.id == "computer") tr("Pair a computer") else tr("Connect")) { kind = null; open("Connection") }
                }
            }
        }
    }
}

// ---- The tablet's sidebar: the last device while away (shared/ui/ui-focus.js) ----

@Composable
internal fun AwayTile(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v
    val d = Focus.away(core) ?: return
    val near = Focus.nearby(core, d)
    val connecting = core.link.state == "connecting" && core.link.host?.id == d.id || core.peer.waitingFor == d.id
    val shape = RoundedCornerShape(22.dp)
    Row(
        Modifier.padding(bottom = 14.dp).fillMaxWidth().clip(shape).background(pal.card).border(1.dp, pal.line, shape)
            .clickable(enabled = !connecting) { if (!near || !Focus.connect(core, d)) open("Overview") }.padding(start = 10.dp, top = 8.dp, bottom = 8.dp, end = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Tile(kindIcon(d.kind), emptyList(), 34)
        Column(Modifier.padding(start = 10.dp).weight(1f)) {
            Text(d.name, color = pal.text, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(if (connecting) tr("Connecting…") else if (near) tr("Nearby · Tap to connect") else tr("Away · {when}", "when" to Focus.ago(d.at)), color = pal.muted, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (connecting) Box(Modifier.size(32.dp), contentAlignment = Alignment.Center) { Spin() }
        else Box(Modifier.size(32.dp).clip(RoundedCornerShape(50)).clickable { Focus.letGo(core) }, contentAlignment = Alignment.Center) {
            Icon(Ico.close, tr("Not now"), tint = pal.faint, modifier = Modifier.size(14.dp))
        }
    }
}
