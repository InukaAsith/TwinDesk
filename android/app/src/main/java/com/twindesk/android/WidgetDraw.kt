// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Draws the home screen widgets (Widgets.kt) as RemoteViews: the app's own colours (paletteOf: the theme and
// accent chosen in General › Appearance, Material You with the phone's), its line icons, light and dark.
// Every picture is a white shape coloured in place, so from Android 12 on the same drawing follows the
// phone's dark theme by itself; before that it's drawn again when the theme changes.
// Glass: the card see-through with a thin edge. A widget can't blur what is behind it.
package com.twindesk.android

import android.content.Context
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Shader
import android.appwidget.AppWidgetManager
import android.os.Build
import android.os.Bundle
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.asAndroidPath
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.VectorPath
import androidx.compose.ui.graphics.vector.toPath

object WidgetDraw {
    // The palettes for the phone's light and dark (the same one twice when a theme is chosen in the app).
    class Colors(val light: Palette, val dark: Palette, val night: Boolean)
    fun colors(ctx: Context): Colors {
        Look.load(ctx)
        val night = ctx.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
        return when (Look.theme) {
            "light" -> paletteOf(ctx, false).let { Colors(it, it, false) }
            "dark" -> paletteOf(ctx, true).let { Colors(it, it, true) }
            else -> Colors(paletteOf(ctx, false), paletteOf(ctx, true), night)
        }
    }

    // Changes when the drawing's colours do.
    fun look(ctx: Context): Int = colors(ctx).let { c -> listOf(c.light.accent, c.light.card, c.dark.accent, c.dark.card, c.light.text, if (Build.VERSION.SDK_INT >= 31) null else c.night).hashCode() }

    // ---- white shapes ----

    private val icons = HashMap<String, Bitmap>()
    private const val ICON_PX = 64

    private fun vector(name: String): ImageVector? = if (name.startsWith("deck/")) DeckCatalog.symbol(name.removePrefix("deck/")) else when (name) {
        "lock" -> Ico.lock; "sleep" -> Ico.sleep; "bell" -> Ico.bell; "play" -> Ico.play; "pause" -> Ico.pause; "prev" -> Ico.prev; "next" -> Ico.next
        "touchpad" -> Ico.touchpad; "display" -> Ico.display; "deck" -> Ico.deck; "clipboard" -> Ico.clipboard; "send" -> Ico.send; "camera" -> Ico.camera
        "dnd" -> Ico.dnd; "media" -> Ico.media; "link" -> Ico.link; "phone" -> Ico.phone; "shield" -> Ico.shield; "general" -> Ico.general; "files" -> Ico.files
        else -> null
    }

    private fun icon(name: String): Bitmap = icons.getOrPut(name) {
        val b = Bitmap.createBitmap(ICON_PX, ICON_PX, Bitmap.Config.ARGB_8888)
        val c = Canvas(b)
        val v = vector(name)
        if (v == null) { // a Deck tile with an emoji
            val p = Paint(Paint.ANTI_ALIAS_FLAG).apply { textSize = ICON_PX * 0.78f; textAlign = Paint.Align.CENTER; color = -1 }
            c.drawText(name.removePrefix("deck/"), ICON_PX / 2f, ICON_PX / 2f - (p.ascent() + p.descent()) / 2, p)
            return@getOrPut b
        }
        c.scale(ICON_PX / v.viewportWidth, ICON_PX / v.viewportHeight)
        val p = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = -1; strokeJoin = Paint.Join.ROUND }
        for (n in v.root) if (n is VectorPath) {
            val path = n.pathData.toPath().asAndroidPath()
            if (n.fill != null) { p.style = Paint.Style.FILL; c.drawPath(path, p) }
            if (n.stroke != null) { p.style = Paint.Style.STROKE; p.strokeWidth = n.strokeLineWidth; p.strokeCap = if (n.strokeLineCap == StrokeCap.Round) Paint.Cap.ROUND else Paint.Cap.BUTT; c.drawPath(path, p) }
        }
        b
    }

    // The whole length is one picture for every bar.
    private fun track() = icons.getOrPut("|track") { bar(1f) }
    fun forget() = icons.clear() // no widget any more

    private fun bar(part: Float): Bitmap {
        val w = 160; val h = 6
        val b = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        if (part > 0f) Canvas(b).drawRoundRect(RectF(0f, 0f, (w * part).coerceAtLeast(h.toFloat()), h.toFloat()), h / 2f, h / 2f, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = -1 })
        return b
    }

    private fun cover(a: Bitmap, px: Int): Bitmap {
        val b = Bitmap.createBitmap(px, px, Bitmap.Config.ARGB_8888)
        val k = px.toFloat() / minOf(a.width, a.height).coerceAtLeast(1)
        val sh = BitmapShader(a, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP).apply {
            setLocalMatrix(Matrix().apply { setScale(k, k); postTranslate((px - a.width * k) / 2, (px - a.height * k) / 2) })
        }
        Canvas(b).drawRoundRect(RectF(0f, 0f, px.toFloat(), px.toFloat()), px * 0.15f, px * 0.15f, Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG).apply { shader = sh })
        return b
    }

    // ---- one drawing ----

    private class Pen(val ctx: Context, val widget: Int, val s: Shown, val c: Colors, val w: Int, val h: Int, val live: Boolean) {
        fun view(layout: Int) = RemoteViews(ctx.packageName, layout)
        private fun color(rv: RemoteViews, id: Int, how: String, pick: (Palette) -> Color) {
            // Opaque: what's behind is a picture's own transparency (setImageAlpha), not its colour's.
            val l = pick(c.light).copy(alpha = 1f).toArgb(); val d = pick(c.dark).copy(alpha = 1f).toArgb()
            if (Build.VERSION.SDK_INT >= 31) rv.setColorInt(id, how, l, d) else rv.setInt(id, how, if (c.night) d else l)
        }
        fun tint(rv: RemoteViews, id: Int, pick: (Palette) -> Color) = color(rv, id, "setColorFilter", pick)
        fun text(rv: RemoteViews, id: Int, t: String, pick: (Palette) -> Color = { it.text }) { rv.setTextViewText(id, t); color(rv, id, "setTextColor", pick) }
        fun icon(rv: RemoteViews, id: Int, name: String, pick: (Palette) -> Color) {
            rv.setImageViewBitmap(id, WidgetDraw.icon(name))
            if (!name.startsWith("deck/") || vector(name) != null) tint(rv, id, pick)
        }
        fun tap(rv: RemoteViews, id: Int, act: String, host: String = s.link.id) { if (live) rv.setOnClickPendingIntent(id, Widgets.tap(ctx, widget, act, host)) }
        fun open(rv: RemoteViews, id: Int, tab: String) { if (live) rv.setOnClickPendingIntent(id, Widgets.open(ctx, widget, tab)) }
        fun show(rv: RemoteViews, id: Int, on: Boolean) = rv.setViewVisibility(id, if (on) View.VISIBLE else View.GONE)
        val chipAlpha = if (s.conf.glass) 150 else 255
    }

    private fun soft(p: Palette) = lerp(p.card, p.accent, 0.16f)
    private fun onAccent(p: Palette) = if (p.accent.luminance() > 0.45f) Color(0xFF1D1D1F) else Color.White
    private fun level(p: Palette, l: Int) = when (l) { 2 -> p.bad; 1 -> p.warn; else -> p.accent }

    // A placed one, for both ways the phone is held.
    fun widget(ctx: Context, id: Int, s: Shown, o: Bundle): RemoteViews {
        val minW = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0); val maxW = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, 0)
        val minH = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0); val maxH = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0)
        val c = colors(ctx)
        if (minW <= 0 || maxH <= 0) return draw(ctx, id, s, c, 220, 110)
        val upright = draw(ctx, id, s, c, minW, maxH)
        if (maxW <= 0 || minH <= 0 || (maxW == minW && maxH == minH)) return upright
        return RemoteViews(draw(ctx, id, s, c, maxW, minH), upright)
    }

    fun draw(ctx: Context, id: Int, s: Shown, c: Colors, w: Int, h: Int, live: Boolean = true): RemoteViews {
        val p = Pen(ctx, id, s, c, w, h, live)
        val root = p.view(R.layout.widget_root)
        p.tint(root, R.id.w_card) { it.card }
        root.setInt(R.id.w_card, "setImageAlpha", if (s.conf.glass) 176 else 255)
        p.show(root, R.id.w_edge, s.conf.glass)
        p.tint(root, R.id.w_edge) { if (it.text.luminance() > 0.5f) Color.White else Color.White }
        root.setInt(R.id.w_edge, "setImageAlpha", 90)
        root.removeAllViews(R.id.w_rows)
        p.open(root, android.R.id.background, if (s.kind == WidgetKind.MEDIA) "Media" else "Overview")
        if (!s.link.on) away(p, root)
        else when (s.kind) {
            WidgetKind.PERF -> perf(p, root)
            WidgetKind.MEDIA -> media(p, root)
            WidgetKind.SEND, WidgetKind.ACTIONS -> acts(p, root)
            WidgetKind.UNLOCK -> unlock(p, root)
        }
        return root
    }

    private fun head(p: Pen, root: RemoteViews, on: Boolean, name: String, side: String = "") {
        p.show(root, R.id.w_head, on)
        if (!on) return
        p.tint(root, R.id.w_dot) { if (p.s.link.on) it.good else it.faint }
        p.text(root, R.id.w_name, name)
        p.text(root, R.id.w_side, side) { it.muted }
    }

    // One thing said in the middle. button: its words and what it does.
    private fun say(p: Pen, root: RemoteViews, icon: String, title: String, line: String, strong: Boolean = false, button: Pair<String, String>? = null): RemoteViews {
        val v = p.view(R.layout.widget_state)
        p.show(v, R.id.s_box, p.w >= 130)
        p.tint(v, R.id.s_chip) { if (strong) it.accent else soft(it) }
        p.icon(v, R.id.s_icon, icon) { if (strong) onAccent(it) else it.accent }
        p.text(v, R.id.s_title, title)
        p.text(v, R.id.s_line, line) { it.muted }
        v.setInt(R.id.s_line, "setMaxLines", if (p.h < 64) 1 else if (p.h < 110) 2 else 4)
        p.show(v, R.id.s_line, line.isNotEmpty())
        p.show(v, R.id.s_button, button != null && p.w >= 200)
        if (button != null) {
            p.tint(v, R.id.s_pill) { it.accent }
            p.text(v, R.id.s_text, button.first) { onAccent(it) }
            p.tap(v, R.id.s_button, button.second)
        }
        root.addView(R.id.w_rows, v)
        return v
    }

    // No session with its computer: said plainly, nothing of before is left, and a tap connects.
    private fun away(p: Pen, root: RemoteViews) {
        val l = p.s.link
        val name = l.name.ifEmpty { tr("Your computer") }
        val (title, line) = when (l.state) {
            LinkState.NONE -> tr("No computer paired") to tr("Tap to pair one")
            LinkState.GONE -> tr("Not paired any more") to tr("Tap to choose a computer")
            LinkState.CONNECTING -> tr("Connecting…") to name
            LinkState.OTHER -> tr("{name} not connected", "name" to name) to tr("Tap to switch from {other}", "other" to l.other)
            LinkState.CLOSED -> tr("TwinDesk is closed") to tr("Tap to connect to {name}", "name" to name)
            else -> tr("{name} not connected", "name" to name) to tr("Tap to connect")
        }
        head(p, root, false, "")
        val wake = if (p.s.wake) tr("Wake") to "wake" else null
        say(p, root, "link", title, line, button = wake)
        root.setContentDescription(android.R.id.background, "$title. $line")
        when (l.state) {
            LinkState.NONE, LinkState.CONNECTING -> p.open(root, android.R.id.background, "Connection")
            LinkState.GONE -> p.tap(root, android.R.id.background, "setup")
            else -> p.tap(root, android.R.id.background, "connect")
        }
    }

    private val METRIC = mapOf("cpu" to "deck/cpu", "ram" to "deck/memory", "temp" to "deck/thermo", "net" to "link", "disk" to "files", "battery" to "deck/power")
    private fun metricName(id: String) = when (id) {
        "cpu" -> tr("CPU"); "ram" -> tr("Memory"); "temp" -> tr("Temperature"); "net" -> tr("Network"); "disk" -> tr("Disk"); else -> tr("Battery")
    }

    private fun rows(p: Pen, root: RemoteViews, g: Grid, cells: List<RemoteViews>) {
        cells.take(g.room).chunked(g.cols).forEach { some ->
            val row = p.view(R.layout.widget_row)
            some.forEach { row.addView(R.id.r_row, it) }
            repeat(g.cols - some.size) { row.addView(R.id.r_row, p.view(R.layout.widget_empty)) }
            root.addView(R.id.w_rows, row)
        }
    }

    private fun perf(p: Pen, root: RemoteViews) {
        if (!p.s.perf) {
            head(p, root, p.h >= 100, p.s.link.name)
            say(p, root, "general", tr("Not available"), tr("Update TwinDesk on {name}", "name" to p.s.link.name))
            return
        }
        val g = grid(p.w, p.h, p.s.metrics.size, 84, 46)
        head(p, root, g.header, p.s.link.name, p.s.time.ifEmpty { tr("Tap to read") })
        p.tap(root, android.R.id.background, "read") // the whole card; its name opens TwinDesk
        p.open(root, R.id.w_name, "Overview")
        rows(p, root, g, p.s.metrics.map { m ->
            val v = p.view(R.layout.widget_metric)
            p.tint(v, R.id.m_chip) { it.chip }
            v.setInt(R.id.m_chip, "setImageAlpha", p.chipAlpha)
            val name = metricName(m.id)
            // Without the line above, the first cell says when these were read.
            p.text(v, R.id.m_label, if (!g.header && m === p.s.metrics.first()) p.s.time.ifEmpty { tr("Tap to read") } else if (m.charging) tr("Charging") else name) { it.muted }
            METRIC[m.id]?.let { i -> p.icon(v, R.id.m_icon, if (vector(i) == null) "general" else i) { it.muted } }
            p.show(v, R.id.m_icon, g.cellW >= 96)
            p.text(v, R.id.m_value, if (m.id == "net" && g.cellH < 60) m.value.replace("\n", " ") else m.value)
            v.setTextViewTextSize(R.id.m_value, TypedValue.COMPLEX_UNIT_SP, if (m.id == "net" && m.value != DASH) (if (g.cellH < 60) 10f else 12f) else if (g.cellH >= 84 && g.cellW >= 100) 22f else 17f)
            val bar = m.part != null && g.cellH >= 56
            p.show(v, R.id.m_bar, bar)
            if (bar) {
                v.setImageViewBitmap(R.id.m_track, track()); p.tint(v, R.id.m_track) { lerp(it.chip, it.text, 0.14f) }
                v.setImageViewBitmap(R.id.m_fill, bar(m.part!!)); p.tint(v, R.id.m_fill) { level(it, m.level) }
            }
            v.setContentDescription(R.id.m_cell, "$name ${if (m.value == DASH) tr("Not known") else m.value}")
            v
        })
    }

    private fun media(p: Pen, root: RemoteViews) {
        val s = p.s
        val name = s.link.name
        val header = p.h >= 150
        head(p, root, header, name)
        if (s.why.isNotEmpty()) {
            if (s.why == "notif") say(p, root, "media", tr("Not available"), tr("Turn on Show in the notification shade in Media"))
            else say(p, root, "media", tr("Media is off"), tr("Turn it on in General › Modules"))
            return
        }
        if (s.title.isEmpty()) {
            say(p, root, "media", tr("Nothing playing"), name, button = tr("Play") to "toggle")
            return
        }
        val tall = p.h >= 230 && p.w < p.h * 1.5
        val wide = !tall && p.h >= 104
        val v = p.view(if (tall) R.layout.widget_media_tall else if (wide) R.layout.widget_media else R.layout.widget_media_strip)
        p.text(v, R.id.p_title, s.title)
        p.text(v, R.id.p_artist, if (header || s.artist.isEmpty()) s.artist else "${s.artist}, $name") { it.muted }
        p.tint(v, R.id.p_back) { soft(it) }
        p.icon(v, R.id.p_note, "media") { it.accent }
        val a = s.art
        p.show(v, R.id.p_box, p.w >= 190)
        p.show(v, R.id.p_art, a != null)
        p.show(v, R.id.p_back, a == null)
        p.show(v, R.id.p_note, a == null)
        if (a != null) v.setImageViewBitmap(R.id.p_art, cover(a, minOf(if (tall) 280 else 160, maxOf(48, minOf(a.width, a.height)))))
        val room = tall || wide || p.w >= 250
        p.show(v, R.id.p_prev, room)
        p.tint(v, R.id.p_chip) { it.accent }
        p.icon(v, R.id.p_prev_icon, "prev") { it.text }
        p.icon(v, R.id.p_play_icon, if (s.playing) "pause" else "play") { onAccent(it) }
        p.icon(v, R.id.p_next_icon, "next") { it.text }
        v.setContentDescription(R.id.p_prev, tr("Previous")); v.setContentDescription(R.id.p_play, if (s.playing) tr("Pause") else tr("Play")); v.setContentDescription(R.id.p_next, tr("Next"))
        p.tap(v, R.id.p_prev, "previous")
        p.tap(v, R.id.p_play, "toggle")
        p.tap(v, R.id.p_next, "next")
        root.addView(R.id.w_rows, v)
    }

    private fun acts(p: Pen, root: RemoteViews) {
        val all = p.s.acts
        if (all.isEmpty()) {
            head(p, root, false, "")
            say(p, root, "general", tr("No actions chosen"), tr("Tap to choose"))
            p.tap(root, android.R.id.background, "setup")
            return
        }
        val names = grid(p.w, p.h, all.size, 62, 66)
        val label = names.cellH >= 64
        val g = if (label) names else grid(p.w, p.h, all.size, 48, 44)
        head(p, root, g.header, p.s.link.name)
        rows(p, root, g, all.map { a ->
            val v = p.view(R.layout.widget_act)
            p.tint(v, R.id.a_chip) { if (a.on) it.accent else if (a.ready) soft(it) else it.chip }
            p.icon(v, R.id.a_icon, a.icon) { if (a.on) onAccent(it) else if (a.ready) it.accent else it.faint }
            p.show(v, R.id.a_label, label)
            p.text(v, R.id.a_label, a.label) { if (a.ready) it.text else it.faint }
            v.setContentDescription(R.id.a_cell, if (a.ready) a.label else a.label + ", " + tr("Not available"))
            if (a.ready) p.tap(v, R.id.a_cell, a.id) // not ready: the tap is the card's, which opens TwinDesk
            v
        })
    }

    private fun unlock(p: Pen, root: RemoteViews) {
        val name = p.s.link.name
        head(p, root, p.h >= 100, name)
        val small = p.h < 100
        val (title, line) = when (p.s.unlock) {
            UnlockState.LOCKED -> tr("Locked") to tr("Tap to unlock with your fingerprint")
            UnlockState.UNLOCKED -> tr("Unlocked") to (if (small) name else "")
            UnlockState.NO_FINGERPRINT -> tr("Not available") to tr("This phone has no fingerprint set up")
            UnlockState.OFF_HERE -> tr("Not available") to tr("Turn on Biometric unlock in General › Unlock")
            UnlockState.NOT_PRO -> tr("Not available") to tr("Requires TwinDesk Professional (free)")
            UnlockState.NOT_ADDED -> tr("Not available") to tr("Computer: Phone unlock › Add a device")
            UnlockState.KEY_LOST -> tr("Not available") to tr("Key lost. Add this phone again on {name}.", "name" to name)
            else -> tr("Not available") to tr(p.s.off.ifEmpty { "Not available right now" })
        }
        val locked = p.s.unlock == UnlockState.LOCKED
        say(p, root, if (locked) "lock" else if (p.s.unlock == UnlockState.UNLOCKED) "shield" else "lock", if (small && locked) tr("{name} is locked", "name" to name) else title, line, strong = locked)
        root.setContentDescription(android.R.id.background, "$name. $title. $line")
        if (locked) p.tap(root, android.R.id.background, "unlock")
        else if (p.s.unlock == UnlockState.OFF_HERE) p.open(root, android.R.id.background, "General")
    }

    // ---- the settings screen's example ----

    fun example(ctx: Context, kind: WidgetKind, conf: WidgetConf = WidgetConf(items = WidgetStore.default(kind)), name: String = tr("Your computer")): Shown {
        val s = Shown(kind, conf, LinkView(LinkState.ON, "", name))
        return when (kind) {
            WidgetKind.PERF -> s.copy(time = "12:30", metrics = listOf(
                Metric("cpu", percent(0.34f), 0.34f), Metric("ram", percent(0.61f), 0.61f), Metric("disk", percent(0.48f), 0.48f), Metric("battery", "82%", 0.82f)))
            WidgetKind.MEDIA -> s.copy(title = tr("Song title"), artist = tr("Artist"), playing = true)
            WidgetKind.UNLOCK -> s.copy(unlock = UnlockState.LOCKED)
            else -> s.copy(acts = conf.items.map { val (i, l) = names(ctx, it, false); ActShown(it, l, i, false, true) })
        }
    }
}
