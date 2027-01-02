// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The building blocks of the app's window, drawn like TwinDesk on the Mac (mac/control.css):
// the same colours in light and dark, a sidebar of coloured icon tiles in groups, cards of rows
// (label and hint on the left, the control on the right), page headings with one main switch,
// the direction cards ("Mac → Tablet") and the layout picker.
package com.twindesk.android

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.painter.BitmapPainter
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

// ---- colours (mac/control.css :root) ----

data class Palette(
    val accent: Color, val accentSoft: Color, val content: Color, val sidebar: Color, val card: Color, val line: Color,
    val text: Color, val muted: Color, val faint: Color, val good: Color, val warn: Color, val bad: Color, val trackOff: Color, val hover: Color,
    val chip: Color = Color.Transparent, // inner containers and tonal buttons (the phone's look)
    val sheet: Color = Color.Transparent, // the page: beside the tablet's sidebar, or the whole phone
) {
    // On the accent: white, or dark on a light one (Material You's in the dark theme).
    val onAccent: Color get() = if (accent.luminance() > 0.32f) androidx.compose.ui.graphics.lerp(accent, Color.Black, 0.78f) else Color.White
}

private val Light = Palette(
    accent = Color(0xFF0A84FF), accentSoft = Color(0x1F0A84FF), content = Color(0xFFF2F2F5), sidebar = Color(0xFFE8E8ED), card = Color.White,
    line = Color(0x14000000), text = Color(0xFF1D1D1F), muted = Color(0xFF6E6E73), faint = Color(0xFFA1A1A6),
    good = Color(0xFF30B94D), warn = Color(0xFFE8A10C), bad = Color(0xFFE5373A), trackOff = Color(0x1F000000), hover = Color(0x0D000000),
)
private val Dark = Palette(
    accent = Color(0xFF0A84FF), accentSoft = Color(0x380A84FF), content = Color(0xFF1E1E1F), sidebar = Color(0xFF2B2B2D), card = Color(0xFF2A2A2C),
    line = Color(0x12FFFFFF), text = Color(0xFFF5F5F7), muted = Color(0xFF98989D), faint = Color(0xFF6C6C70),
    good = Color(0xFF32D74B), warn = Color(0xFFFFB340), bad = Color(0xFFFF453A), trackOff = Color(0x29FFFFFF), hover = Color(0x0FFFFFFF),
)

val LocalPalette = staticCompositionLocalOf { Light }
val pal: Palette @Composable get() = LocalPalette.current

// The look (General › Appearance, as on the computers: shared/look.js): the theme (system, light,
// dark) and the accent colour, "" following the phone's own (Material You, Android 12+; else blue).
// A local preference, never synchronized.
// The Material 3 Expressive look, on the phone and the tablet alike (TwinDesk Web has it too): bigger
// soft cards without borders, a faint shadow, pill buttons. Off: the older Mac-like one.
object Modern { var on = true }

object Look {
    val THEMES = listOf("system", "light", "dark")
    val ACCENTS = listOf(0xFF0A84FF, 0xFF5E5CE6, 0xFFBF5AF2, 0xFFFF375F, 0xFFFF453A, 0xFFFF9F0A, 0xFF30D158, 0xFF00C7BE, 0xFF8E8E93)
    private const val FALLBACK = 0xFF0A84FF
    var theme by androidx.compose.runtime.mutableStateOf("system")
    var accent by androidx.compose.runtime.mutableStateOf(0L) // 0: the system's
    private var prefs: android.content.SharedPreferences? = null

    fun load(ctx: android.content.Context) {
        if (prefs != null) return
        val p = ctx.applicationContext.getSharedPreferences("look", android.content.Context.MODE_PRIVATE)
        prefs = p
        theme = p.getString("theme", "system").takeIf { it in THEMES } ?: "system"
        accent = p.getLong("accent", 0L)
    }
    fun pickTheme(v: String) { theme = if (v in THEMES) v else "system"; prefs?.edit()?.putString("theme", theme)?.apply() }
    fun pickAccent(v: Long) { accent = v; prefs?.edit()?.putLong("accent", v)?.apply() }

    // The phone's accent colour, for "System".
    fun system(ctx: android.content.Context, dark: Boolean): Color =
        if (android.os.Build.VERSION.SDK_INT >= 31) {
            (if (dark) androidx.compose.material3.dynamicDarkColorScheme(ctx) else androidx.compose.material3.dynamicLightColorScheme(ctx)).primary
        } else Color(FALLBACK)
}

// The app's colours, light or dark (the pages, and the home screen widgets: WidgetDraw.kt).
internal fun paletteOf(ctx: android.content.Context, dark: Boolean): Palette {
    Look.load(ctx)
    val a = if (Look.accent != 0L) Color(Look.accent) else Look.system(ctx, dark)
    val base = (if (dark) Dark else Light)
    // Plain surfaces, a touch of the accent in them (half of it grey, so a bright one doesn't colour the page): the
    // window, the page on it, its cards, and what is in a card. No gradients, no shadows.
    val tone = androidx.compose.ui.graphics.lerp(a, Color(0xFF808080), if (dark) 0.2f else 0.35f)
    val on = { c: Color, f: Float -> androidx.compose.ui.graphics.lerp(c, tone, f) }
    val up = { c: Color, f: Float -> androidx.compose.ui.graphics.lerp(c, Color.White, f) }
    val outer = on(if (dark) Color(0xFF0C0C0E) else Color.White, if (dark) 0.045f else 0.11f)
    val sheet = if (dark) up(outer, 0.035f) else on(Color.White, 0.025f)
    val card = if (dark) up(on(sheet, 0.03f), 0.045f) else on(Color.White, 0.10f)
    return base.copy(
        accent = a, accentSoft = a.copy(alpha = if (dark) 0.28f else 0.16f),
        content = outer, sidebar = outer, sheet = sheet, card = card,
        chip = if (dark) up(card, 0.06f) else on(Color.White, 0.19f),
        line = if (dark) Color(0x14FFFFFF) else Color(0x0F000000),
    )
}

@Composable
fun Theme(content: @Composable () -> Unit) {
    val ctx = androidx.compose.ui.platform.LocalContext.current
    Look.load(ctx)
    val dark = when (Look.theme) { "light" -> false; "dark" -> true; else -> isSystemInDarkTheme() }
    val p = paletteOf(ctx, dark)
    val scheme = (if (dark) darkColorScheme() else lightColorScheme()).copy(
        primary = p.accent, onPrimary = p.onAccent, surface = p.content, background = p.content,
        onSurface = p.text, onSurfaceVariant = p.muted, outline = p.faint, surfaceContainer = p.card,
        primaryContainer = p.accentSoft, onPrimaryContainer = p.accent, secondaryContainer = p.accentSoft, onSecondaryContainer = p.accent,
    )
    val dir = if (I18n.isRtl) LayoutDirection.Rtl else LayoutDirection.Ltr
    CompositionLocalProvider(LocalPalette provides p, LocalLayoutDirection provides dir) { MaterialTheme(colorScheme = scheme, content = content) }
}

// ---- icons: mac/control.js ICONS, the same 20×20 line drawings ----

internal fun lineIcon(name: String, d: String): ImageVector = ImageVector.Builder(name, 24.dp, 24.dp, 20f, 20f).apply {
    addPath(
        pathData = PathParser().parsePathString(d).toNodes(), fill = null, stroke = SolidColor(Color.Black),
        strokeLineWidth = 1.8f, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round,
    )
}.build()

object Ico {
    val overview = lineIcon("overview", "M3 9.5 10 4l7 5.5V17H3z M8 17v-4h4v4")
    val link = lineIcon("link", "M8.5 11.5a3.2 3.2 0 0 0 4.5 0l2.5-2.5a3.2 3.2 0 0 0-4.5-4.5l-.8.8 M11.5 8.5a3.2 3.2 0 0 0-4.5 0L4.5 11a3.2 3.2 0 0 0 4.5 4.5l.8-.8")
    val display = lineIcon("display", "M3 4h14v9H3z M7 17h6 M10 13v4")
    val cursor = lineIcon("cursor", "M5 3l10 6-4.5 1.2L8.5 15z")
    val terminal = lineIcon("terminal", "M2.5 4h15v12h-15z M5.5 7.5l2.5 2.5-2.5 2.5 M10 13h4")
    val keyboard = lineIcon("keyboard", "M2.5 6h15v8h-15z M5.5 9h1 M8.5 9h1 M11.5 9h1 M14.5 9h0 M6.5 11.5h7")
    val rezume = lineIcon("rezume", "M2 4.5h8v6H2z M1 12.5h10 M13.5 6.5h4.5v10h-4.5z M15.2 14.5h1.1 M3.5 16h6 M8 14.4l1.6 1.6L8 17.6")
    val apps = lineIcon("apps", "M3.5 3.5h5v5h-5z M11.5 3.5h5v5h-5z M3.5 11.5h5v5h-5z M14 11v6 M11 14h6")
    val plugins = lineIcon("puzzle", "M4.5 7h1.6a2.3 2.3 0 1 1 4.3 0H12a1.8 1.8 0 0 1 1.8 1.8v1.7a2.3 2.3 0 1 1 0 4.2v1a1.8 1.8 0 0 1-1.8 1.8H4.5a1.8 1.8 0 0 1-1.8-1.8V8.8A1.8 1.8 0 0 1 4.5 7z")
    val deck = lineIcon("deck", "M3 3h6v6H3z M11 3h6v6h-6z M3 11h6v6H3z M11 11h6v6h-6z")
    val remote = lineIcon("remote", "M6.5 6.5h7a4 4 0 0 1 4 4v1.5a2.8 2.8 0 0 1-5 1.7L11.4 12H8.6l-1.1 1.7a2.8 2.8 0 0 1-5-1.7v-1.5a4 4 0 0 1 4-4z M6 8.5v3 M4.5 10h3 M13 9.5h0 M14.5 11h0")
    val clipboard = lineIcon("clipboard", "M6 4h8v13H6z M8 3h4v2.5H8z M8 9h4 M8 12h4")
    val flick = lineIcon("flick", "M8.5 4h8v12h-8z M2.5 7h3.5 M1.5 10h4.5 M2.5 13h3.5")
    val files = lineIcon("files", "M3 5h5l1.5 2H17v9H3z")
    val audio = lineIcon("audio", "M4 8h3l4-3v10l-4-3H4z M14 7.5c1 .8 1 4.2 0 5 M16 5.5c2.2 1.8 2.2 7.2 0 9")
    // A gear (the computers' own, shared/ui/ui-feed.js), not rays: those read as brightness.
    val globe = lineIcon("globe", "M10 3a7 7 0 1 1 0 14a7 7 0 0 1 0-14z M3 10h14 M10 3c-3.4 3.9-3.4 10.1 0 14 M10 3c3.4 3.9 3.4 10.1 0 14")
    val general = lineIcon("general", "M16.02 8.14 L18.04 8.37 L18.04 11.63 L16.02 11.86 L15.57 12.94 L16.83 14.53 L14.53 16.83 L12.94 15.57 L11.86 16.02 L11.63 18.04 L8.37 18.04 L8.14 16.02 L7.06 15.57 L5.47 16.83 L3.17 14.53 L4.43 12.94 L3.98 11.86 L1.96 11.63 L1.96 8.37 L3.98 8.14 L4.43 7.06 L3.17 5.47 L5.47 3.17 L7.06 4.43 L8.14 3.98 L8.37 1.96 L11.63 1.96 L11.86 3.98 L12.94 4.43 L14.53 3.17 L16.83 5.47 L15.57 7.06Z M12.5 10a2.5 2.5 0 1 1-5 0a2.5 2.5 0 1 1 5 0z")
    val about = lineIcon("about", "M10 2.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15z M10 9v5 M10 6.2v.1")
    val activity = lineIcon("activity", "M3.5 5h13 M3.5 10h13 M3.5 15h8") // a short list, as on the computers
    val bell = lineIcon("bell", "M5.5 13.5V9a4.5 4.5 0 0 1 9 0v4.5l1.5 1.5h-12z M8.5 16.5a1.5 1.5 0 0 0 3 0")
    val phone = lineIcon("phone", "M6.5 2.5h7a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1z M9 15h2")
    val more = lineIcon("more", "M4.5 10h.1 M10 10h.1 M15.5 10h.1")
    val call = lineIcon("call", "M6 3h2.5l1.2 3.2-1.7 1.3a9 9 0 0 0 4.5 4.5l1.3-1.7 3.2 1.2V16a1 1 0 0 1-1 1A13 13 0 0 1 3 4a1 1 0 0 1 1-1z")
    val message = lineIcon("message", "M3 4.5h14v9H8.5L5 16.5v-3H3z")
    val camera = lineIcon("camera", "M2.5 6h10v8h-10z M12.5 8.5l5-2.5v8l-5-2.5")
    val photo = lineIcon("photo", "M3 4.5h14v11H3z M3 13l4-4 3.5 3.5 2-2L17 14.5 M12.5 7.5h.1")
    val folder = lineIcon("folder", "M2.5 5h5.5l1.5 2h8v9.5h-15z")
    val playPause = lineIcon("playPause", "M3 5l7 5-7 5z M13 5v10 M17 5v10")
    val media = lineIcon("media", "M7.5 14.5V4.5l9-2v10 M7.5 14.5a2.2 2.2 0 1 1-4.4 0 2.2 2.2 0 0 1 4.4 0z M16.5 12.5a2.2 2.2 0 1 1-4.4 0 2.2 2.2 0 0 1 4.4 0z")
    val play = lineIcon("play", "M6 4l10 6-10 6z")
    val pause = lineIcon("pause", "M7 4.5v11 M13 4.5v11")
    val prev = lineIcon("prev", "M4.5 4.5v11 M16 4.5l-8 5.5 8 5.5z")
    val next = lineIcon("next", "M15.5 4.5v11 M4 4.5l8 5.5-8 5.5z")
    // The Overview's shortcuts (Shortcuts.kt).
    val mic = lineIcon("mic", "M10 2.5a2.5 2.5 0 0 1 2.5 2.5v5a2.5 2.5 0 0 1-5 0V5A2.5 2.5 0 0 1 10 2.5z M5 9.5a5 5 0 0 0 10 0 M10 14.5v3 M7.5 17.5h5")
    val touchpad = lineIcon("touchpad", "M3 4h14v9.5H3z M3 13.5h14v2.5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z M10 13.5V17")
    val gamepad = lineIcon("gamepad", "M6.5 6.5h7a4 4 0 0 1 4 4v1.5a2.8 2.8 0 0 1-5 1.7L11.4 12H8.6l-1.1 1.7a2.8 2.8 0 0 1-5-1.7v-1.5a4 4 0 0 1 4-4z M6 8.5v3 M4.5 10h3 M13 9.5h0 M14.5 11h0")
    // A phone pointing at a screen, and a slide with a pointer.
    val air = lineIcon("air", "M7 6.5h4.5v10H7z M8.5 14.5h1.5 M13.5 5.5a3 3 0 0 1 0 4 M15.5 3.5a6 6 0 0 1 0 8")
    val present = lineIcon("present", "M2.5 3.5h15v9.5h-15z M10 13v3.5 M7 17h6 M6 10l3-3 2 2 3-3")
    val send = lineIcon("send", "M3 5h5l1.5 2H17v9H3z M10 14.5v-5 M7.8 11.5 10 9.3l2.2 2.2")
    val lock = lineIcon("lock", "M5 9h10v8H5z M7 9V6.5a3 3 0 0 1 6 0V9 M10 12v2")
    val sleep = lineIcon("sleep", "M15 13.8A6.6 6.6 0 0 1 6.8 5.3a6.6 6.6 0 1 0 8.2 8.5z M10.3 6.2h2.9l-2.9 3.4h2.9 M14.6 2.6h2.6l-2.6 3h2.6")
    val dnd = lineIcon("dnd", "M10 2.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15z M6.5 10h7")
    val bluetooth = lineIcon("bluetooth", "M6 6.5l8 7-4 3.5V3l4 3.5-8 7")
    val pencil = lineIcon("pencil", "M4 16l1-4 8.5-8.5 3 3L8 15z M11.5 5.5l3 3")
    val plus = lineIcon("plus", "M10 4.5v11 M4.5 10h11")
    val minus = lineIcon("minus", "M5 10h10")
    val close = lineIcon("close", "M5 5l10 10 M15 5 5 15")
    // Clipboard and notification history: a clock with a list.
    val search = lineIcon("search", "M8.5 3.5a5 5 0 1 1 0 10a5 5 0 1 1 0-10z M12.2 12.2 16.5 16.5")
    val history = lineIcon("history", "M10 3a7 7 0 1 1-6.6 4.7 M3 3.5v4h4 M10 6.5V10l2.5 2")
    // The viewer's bar.
    val extend = lineIcon("extend", "M2.5 5h9v8h-9z M14 7h3.5v8H8v-2 M5 16h4")
    val stop = lineIcon("stop", "M5.5 5.5h9v9h-9z")
    val desktops = lineIcon("desktops", "M3 4h6v5H3z M11 4h6v5h-6z M3 11h6v5H3z M11 11h6v5h-6z")
    val touch = lineIcon("touch", "M8 11V5.5a1.5 1.5 0 0 1 3 0V10l4 1.2a1.6 1.6 0 0 1 1 1.9l-.9 3.4a1 1 0 0 1-1 .8H9.5L5.6 13a1.3 1.3 0 0 1 2-1.7z M5.5 7a4 4 0 0 1 8 0")
    val keys = lineIcon("keys", "M3 5.5h6v9H3z M11 5.5h6v9h-6z M4.8 11 6 8.5 7.2 11 M14 8.5v3 M12.8 10h2.4")
    val stats = lineIcon("stats", "M4 16v-5 M8 16V7 M12 16v-7 M16 16V4")
    val screenshot = lineIcon("screenshot", "M3 7V4h3 M14 4h3v3 M17 13v3h-3 M6 16H3v-3 M10 7.3a2.7 2.7 0 1 0 0 5.4 2.7 2.7 0 0 0 0-5.4z")
    val rotate = lineIcon("rotate", "M15.8 7.5A6.5 6.5 0 0 0 4 8 M16.5 4v3.7h-3.7 M4.2 12.5A6.5 6.5 0 0 0 16 12 M3.5 16v-3.7h3.7")
    val unlock = lineIcon("unlock", "M5 9h10v8H5z M7 9V6.5a3 3 0 0 1 5.8-1 M10 12v2")
    val left = lineIcon("left", "M12.5 4.5 7 10l5.5 5.5")
    val right = lineIcon("right", "M7.5 4.5 13 10l-5.5 5.5")
    val shield = lineIcon("shield", "M10 2.5l6 2.5v4.5c0 4-2.7 6.7-6 8-3.3-1.3-6-4-6-8V5z M7.5 10l2 2 3.5-3.5")
}

// The icons' pictures: a shape in its colours behind a pane of glass, as on the computers (shared/ui/ui-icons.js). Still
// pictures, drawn from the same shapes, so they cost what any picture does.
private val GLASS = mapOf(
    "overview" to R.drawable.glass_overview, "link" to R.drawable.glass_link, "call" to R.drawable.glass_call, "message" to R.drawable.glass_message,
    "photo" to R.drawable.glass_photo, "folder" to R.drawable.glass_folder, "display" to R.drawable.glass_display, "cursor" to R.drawable.glass_cursor,
    "touchpad" to R.drawable.glass_cursor, "keyboard" to R.drawable.glass_keyboard, "remote" to R.drawable.glass_remote, "apps" to R.drawable.glass_apps,
    "deck" to R.drawable.glass_deck, "clipboard" to R.drawable.glass_clipboard, "bell" to R.drawable.glass_bell, "files" to R.drawable.glass_files,
    "send" to R.drawable.glass_files, "rezume" to R.drawable.glass_rezume, "activity" to R.drawable.glass_activity, "audio" to R.drawable.glass_audio,
    "camera" to R.drawable.glass_camera, "general" to R.drawable.glass_general, "about" to R.drawable.glass_about, "phone" to R.drawable.glass_phone,
    "lock" to R.drawable.glass_lock, "sleep" to R.drawable.glass_sleep, "dnd" to R.drawable.glass_dnd, "mic" to R.drawable.glass_mic,
    "gamepad" to R.drawable.glass_gamepad, "air" to R.drawable.glass_air, "present" to R.drawable.glass_present, "media" to R.drawable.glass_media,
    "play" to R.drawable.glass_play, "pause" to R.drawable.glass_pause, "next" to R.drawable.glass_next, "bluetooth" to R.drawable.glass_bluetooth,
    "flick" to R.drawable.glass_flick, "puzzle" to R.drawable.glass_plugins, "history" to R.drawable.glass_history, "globe" to R.drawable.glass_globe, "shield" to R.drawable.glass_shield,
)

// Each decoded once for the whole app, no larger than this screen shows it (painterResource would do it again in every place,
// at full size), and kept in the graphics memory only..
object GlassIcons {
    private const val LARGEST = 46 // dp
    private val kept = java.util.concurrent.ConcurrentHashMap<Int, BitmapPainter>()

    fun get(context: Context, id: Int): BitmapPainter = kept.getOrPut(id) {
        val res = context.applicationContext.resources
        val opts = BitmapFactory.Options()
        val px = LARGEST * res.displayMetrics.density
        if (px < 144) { opts.inScaled = true; opts.inDensity = 144; opts.inTargetDensity = Math.ceil(px.toDouble()).toInt() } else opts.inScaled = false
        val bitmap = BitmapFactory.decodeResource(res, id, opts)
        BitmapPainter((bitmap.copy(Bitmap.Config.HARDWARE, false)?.also { bitmap.recycle() } ?: bitmap).asImageBitmap(), filterQuality = FilterQuality.Medium)
    }

    fun warm(context: Context) { Thread({ GLASS.values.toSet().forEach { runCatching { get(context, it) } } }, "icons").start() }
}

// A page's or shortcut's icon. One without a picture (a Deck tile's sign): white on its colour.
@Composable
fun Tile(icon: ImageVector, colors: List<Color>, size: Int = 26, alpha: Float = 1f) {
    GLASS[icon.name]?.let { return Image(GlassIcons.get(LocalContext.current, it), null, Modifier.size(size.dp), alpha = alpha) }
    Box(
        Modifier.size(size.dp).alpha(alpha).clip(RoundedCornerShape((size * 0.32f).dp)).background(Brush.verticalGradient(colors)),
        contentAlignment = Alignment.Center,
    ) { Icon(icon, null, tint = Color.White, modifier = Modifier.size((size * 0.62f).dp)) }
}

@Composable
// The mark, the flat one without a box: on either theme.
fun Logo(size: Int) = Image(painterResource(R.drawable.twindesk_logo), "TwinDesk", Modifier.size(size.dp))

@Composable
fun Dot(color: Color, size: Int = 8) = Box(Modifier.size(size.dp).clip(CircleShape).background(color))

// One sidebar entry (the Mac's `.nav-item`): tile, label, and a green dot when the feature is on.
@Composable
fun NavItem(icon: ImageVector, colors: List<Color>, label: String, selected: Boolean, on: Boolean, enabled: Boolean = true, isNew: Boolean = false, onClick: () -> Unit) {
    // Material 3 Expressive, as a navigation drawer has it: a pill, the selected one in the accent's
    // soft tint; the icons stay the coloured tiles (as More's list has them).
    if (Modern.on) return Row(
        Modifier.fillMaxWidth().height(52.dp).clip(RoundedCornerShape(50)).alpha(if (enabled) 1f else 0.4f)
            .background(if (selected) pal.accentSoft else Color.Transparent).clickable(enabled = enabled, onClick = onClick).padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Tile(icon, colors, 32)
        Text(label, color = pal.text, fontSize = 15.5.sp, fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(start = 14.dp).weight(1f))
        if (isNew) NewPill()
        if (on) Dot(pal.good, 7)
    }
    Row(
        Modifier.fillMaxWidth().height(40.dp).clip(RoundedCornerShape(8.dp)).alpha(if (enabled) 1f else 0.4f)
            .background(if (selected) pal.accent else Color.Transparent).clickable(enabled = enabled, onClick = onClick).padding(horizontal = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Tile(icon, colors)
        Text(label, color = if (selected) Color.White else pal.text, fontSize = 15.sp, maxLines = 1, overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(start = 10.dp).weight(1f))
        if (isNew) NewPill()
        if (on) Dot(if (selected) Color.White else pal.good, 7)
    }
}

// New (as the computers' shared/ui/ui-new.js): a small pill on what this version adds, until it's
// opened. Pages: gone once the page is shown; a feature: once it's used (NewMark.see).
object NewMark {
    private const val KEY = "new.seen"
    private val PAGES = setOf("Activity", "Camera", "Terminal") // this version's: Activity, Scan document, Terminal
    private val FEATURES = setOf("photo-backup")
    private fun seen(core: Core) = core.store.prefsString(KEY, "").split(',').filter { it.isNotEmpty() }.toSet()
    fun page(core: Core, name: String) = name in PAGES && name !in seen(core)
    fun feature(core: Core, id: String) = id in FEATURES && id !in seen(core)
    fun see(core: Core, id: String) {
        val s = seen(core)
        if (id in s || (id !in PAGES && id !in FEATURES)) return
        core.store.setPrefsString(KEY, (s + id).joinToString(","))
        core.changed()
    }
}

@Composable
fun NewPill() {
    Text(tr("New"), color = Color.White, fontSize = 10.sp, fontWeight = FontWeight.Bold, maxLines = 1,
        modifier = Modifier.padding(horizontal = 6.dp).clip(RoundedCornerShape(20.dp)).background(Color(0xFF0A84FF)).padding(horizontal = 6.dp, vertical = 1.dp))
}

// ---- page parts ----

// General › Appearance: Theme (System, Light, Dark) and the accent swatches, System first.
@Composable
fun AppearanceCard() {
    MacCard(tr("Appearance")) {
        MacRow(tr("Theme"), tr("System: follows Android"), first = true) {
            Choice(listOf("system" to tr("System"), "light" to tr("Light"), "dark" to tr("Dark")), Look.theme) { Look.pickTheme(it) }
        }
        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp)) {
            Text(tr("Accent colour"), color = pal.text, fontSize = 15.sp)
            Text(tr("System uses this phone’s wallpaper colours"), color = pal.muted, fontSize = 12.5.sp)
            val ctx = androidx.compose.ui.platform.LocalContext.current
            val sys = Look.system(ctx, isSystemInDarkTheme())
            Row(Modifier.padding(top = 10.dp).horizontalScroll(androidx.compose.foundation.rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                for (c in listOf(0L) + Look.ACCENTS) {
                    val color = if (c == 0L) sys else Color(c)
                    val on = Look.accent == c
                    Box(
                        Modifier.size(26.dp).clip(CircleShape)
                            .border(BorderStroke(2.dp, if (on) color else Color.Transparent), CircleShape).padding(4.dp).clip(CircleShape)
                            .background(if (c == 0L) Brush.sweepGradient(listOf(color, color, color.copy(alpha = 0.45f), color.copy(alpha = 0.45f))) else SolidColor(color))
                            .clickable { Look.pickAccent(c) },
                    )
                }
            }
        }
    }
}

// General › Language: the app's own language (I18n.kt); until one is picked, the phone's.
@Composable
fun LanguageCard(core: Core) {
    MacCard(tr("Language")) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp)) {
            Text(tr("Language"), color = pal.text, fontSize = 15.sp)
            Text(tr("The language TwinDesk uses on this phone"), color = pal.muted, fontSize = 12.5.sp)
            // A list, not segments: five names don't fit side by side on a phone.
            Column(Modifier.padding(top = 10.dp).fillMaxWidth().clip(RoundedCornerShape(8.dp)).background(pal.trackOff).padding(2.dp)) {
                for ((code, label) in I18n.LANGUAGES) {
                    val on = I18n.lang == code
                    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(6.dp)).background(if (on) pal.card else Color.Transparent)
                        .clickable { core.setLanguage(code) }.padding(horizontal = 12.dp, vertical = 9.dp), verticalAlignment = Alignment.CenterVertically) {
                        I18n.FLAGS[code]?.let { flag ->
                            Text(flag, fontSize = 18.sp, modifier = Modifier.padding(end = 10.dp))
                        }
                        Text(label, color = if (on) pal.text else pal.muted, fontSize = 14.sp, fontWeight = if (on) FontWeight.SemiBold else FontWeight.Normal, modifier = Modifier.weight(1f))
                        if (on) Text("✓", color = pal.accent, fontSize = 14.sp, fontWeight = FontWeight.Bold)
                    }
                }
            }
        }
    }
}

@Composable
fun PageHead(title: String, desc: String, master: Boolean? = null, onGear: (() -> Unit)? = null, onMaster: (Boolean) -> Unit = {}) {
    Row(verticalAlignment = Alignment.Top, modifier = Modifier.padding(bottom = 14.dp)) {
        Column(Modifier.weight(1f)) {
            Text(title, fontSize = 32.sp, lineHeight = 38.sp, fontWeight = FontWeight.SemiBold, letterSpacing = (-0.4).sp, color = pal.text)
            if (desc.isNotEmpty()) Text(desc, color = pal.muted, fontSize = 14.sp, modifier = Modifier.padding(top = 2.dp))
        }
        if (master != null) Box(Modifier.padding(top = 2.dp)) { MacSwitch(master, onMaster) }
        if (onGear != null) Box(Modifier.padding(start = 6.dp).size(44.dp).clip(CircleShape).clickable(onClick = onGear), contentAlignment = Alignment.Center) {
            Icon(Ico.general, tr("Settings"), tint = pal.text, modifier = Modifier.size(26.dp))
        }
    }
}

// The top of a page's settings (its gear): Back, and whose they are.
@Composable
fun BackHead(title: String, onBack: () -> Unit) =
    Row(Modifier.padding(bottom = 14.dp), verticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.clip(RoundedCornerShape(50)).clickable(onClick = onBack).padding(end = 12.dp, top = 6.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Ico.left, null, tint = pal.accent, modifier = Modifier.size(20.dp))
            Text(tr("Back"), color = pal.accent, fontSize = 15.sp)
        }
        Text(tr("{page} settings", "page" to title), color = pal.text, fontSize = 17.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(start = 6.dp))
    }

// ---- A feature's picture: the computers' own (shared/ui/feature-art.js), one still of it, for a dark and a light page ----

private val ART = mapOf(
    "audio" to (R.drawable.art_audio_dark to R.drawable.art_audio_light), "calls" to (R.drawable.art_calls_dark to R.drawable.art_calls_light),
    "camera" to (R.drawable.art_camera_dark to R.drawable.art_camera_light), "clipboard" to (R.drawable.art_clipboard_dark to R.drawable.art_clipboard_light),
 "cursor" to (R.drawable.art_cursor_dark to R.drawable.art_cursor_light),
    "drop" to (R.drawable.art_drop_dark to R.drawable.art_drop_light), "files" to (R.drawable.art_files_dark to R.drawable.art_files_light),
    "keyboard" to (R.drawable.art_keyboard_dark to R.drawable.art_keyboard_light), "media" to (R.drawable.art_media_dark to R.drawable.art_media_light),
    "messages" to (R.drawable.art_messages_dark to R.drawable.art_messages_light), "notifications" to (R.drawable.art_notifications_dark to R.drawable.art_notifications_light),
    "pfiles" to (R.drawable.art_pfiles_dark to R.drawable.art_pfiles_light), "remote" to (R.drawable.art_remote_dark to R.drawable.art_remote_light),
    "rezume" to (R.drawable.art_rezume_dark to R.drawable.art_rezume_light), "share" to (R.drawable.art_share_dark to R.drawable.art_share_light),
)

@Composable
fun Art(scene: String, height: Int, modifier: Modifier = Modifier) {
    val (dark, light) = ART[scene] ?: return
    Image(painterResource(if (pal.text.luminance() > 0.5f) dark else light), null, modifier.height(height.dp).aspectRatio(5f / 3f))
}

// What a feature does, in the computers' words. Only where they hold on a phone too.
@Composable
fun about(scene: String): String = when (scene) {
    "cursor" -> tr("Push the pointer past the edge of the screen and it carries on onto the other device. One mouse or trackpad for both.")
    "clipboard" -> tr("Copy something on one device and paste it on the other. It goes across by itself.")
    "notifications" -> tr("Notifications from the other device show up on this one, and the other way round.")
    "audio" -> tr("Play one device’s sound on the other’s speakers or headphones.")
    "share" -> tr("This screen becomes a second screen for the other device: move windows across onto it.")
    "files" -> tr("Drag files across the screen edge, take in files sent your way, or share a folder.")
    "rezume" -> tr("Like Handoff on Apple devices: go on here with the page, document or phone app you were using on the other device, and the other way round.")
    "drop" -> tr("One conversation with all your devices: send a message, link, picture or file and it shows up on every one. Turn it on with the switch at the top.")
    else -> ""
}

// A page that is off or has nobody to work with: its picture, where it stands, and what it does.
@Composable
fun FeatureCard(scene: String, state: String = "", text: String = about(scene), warn: Boolean = false, content: @Composable ColumnScope.() -> Unit = {}) =
    Column(
        Modifier.padding(bottom = 16.dp).fillMaxWidth().clip(RoundedCornerShape(28.dp)).background(pal.card).padding(horizontal = 24.dp, vertical = 24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Art(scene, 170)
        if (state.isNotEmpty()) Row(Modifier.padding(top = 18.dp), verticalAlignment = Alignment.CenterVertically) {
            Dot(if (warn) pal.warn else pal.faint, 8)
            Text(state, color = pal.text, fontSize = 17.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(start = 8.dp))
        }
        if (text.isNotEmpty()) Text(text, color = pal.muted, fontSize = 14.sp, lineHeight = 20.sp, textAlign = TextAlign.Center, modifier = Modifier.padding(top = if (state.isEmpty()) 18.dp else 6.dp).widthIn(max = 460.dp))
        content()
    }

// One step of how it works: its number, and what happens.
@Composable
fun Step(n: Int, text: String) = Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
    Box(Modifier.size(32.dp).clip(CircleShape).background(pal.accentSoft), contentAlignment = Alignment.Center) {
        Text("$n", color = pal.accent, fontSize = 15.sp, fontWeight = FontWeight.Bold)
    }
    Text(text, color = pal.text, fontSize = 14.5.sp, lineHeight = 20.sp, modifier = Modifier.padding(start = 14.dp).weight(1f))
}

// A list with nothing in it: what will show there, as icons, and in words.
@Composable
fun Empty(icons: List<ImageVector>, title: String, text: String) =
    Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 36.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            icons.forEachIndexed { i, ic -> Tile(ic, listOf(pal.accent, pal.accent), if (icons.size == 1 || i == icons.size / 2) 64 else 46) }
        }
        if (title.isNotEmpty()) Text(title, color = pal.text, fontSize = 18.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = 18.dp))
        Text(text, color = pal.muted, fontSize = 14.sp, lineHeight = 20.sp, textAlign = TextAlign.Center, modifier = Modifier.padding(top = if (title.isEmpty()) 16.dp else 4.dp).widthIn(max = 420.dp))
    }

// One of a few, each a card of its own: its icon, its name and what it means. The picked one in the accent.
class Option(val id: String, val icon: ImageVector, val name: String, val text: String)

@Composable
fun OptionCards(options: List<Option>, value: String, onPick: (String) -> Unit) =
    Column(Modifier.padding(bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (o in options) {
            val on = o.id == value
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(26.dp)).background(if (on) pal.accentSoft else pal.card)
                    .let { if (on) it.border(1.5.dp, pal.accent, RoundedCornerShape(26.dp)) else it }
                    .selectable(selected = on, role = androidx.compose.ui.semantics.Role.RadioButton) { onPick(o.id) }.padding(horizontal = 18.dp, vertical = 16.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Tile(o.icon, listOf(pal.accent, pal.accent), 46)
                Column(Modifier.weight(1f).padding(horizontal = 16.dp)) {
                    Text(o.name, color = pal.text, fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
                    Text(o.text, color = pal.muted, fontSize = 13.5.sp, lineHeight = 18.sp, modifier = Modifier.padding(top = 2.dp))
                }
                Box(Modifier.size(24.dp).clip(CircleShape).background(if (on) pal.accent else pal.chip), contentAlignment = Alignment.Center) {
                    if (on) Icon(tick, null, tint = pal.onAccent, modifier = Modifier.size(16.dp))
                }
            }
        }
    }

// One of a few: buttons joined into a row, the picked one a pill in the accent. fill: across the width given.
@Composable
fun <T> Choice(options: List<Pair<T, String>>, value: T?, modifier: Modifier = Modifier, fill: Boolean = false, onPick: (T) -> Unit) {
    Row(if (fill) modifier.fillMaxWidth() else modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(3.dp)) {
        options.forEachIndexed { i, (k, label) ->
            val on = k == value
            val s = if (on || i == 0) 21.dp else 8.dp
            val e = if (on || i == options.lastIndex) 21.dp else 8.dp
            Row(
                (if (fill) Modifier.weight(1f) else Modifier).height(42.dp).clip(RoundedCornerShape(topStart = s, bottomStart = s, topEnd = e, bottomEnd = e))
                    .background(if (on) pal.accent else pal.chip)
                    .selectable(selected = on, role = androidx.compose.ui.semantics.Role.RadioButton) { onPick(k) }.padding(horizontal = if (fill) 6.dp else 16.dp),
                horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(label, color = if (on) pal.onAccent else pal.text, fontSize = 13.5.sp, fontWeight = if (on) FontWeight.SemiBold else FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

// A thing the computer does, as a tile: its icon, its name and how it is now; on, the whole tile is in the accent.
@Composable
fun ActTile(icon: ImageVector, label: String, sub: String, on: Boolean, modifier: Modifier = Modifier, onClick: () -> Unit) {
    val fg = if (on) pal.onAccent else pal.text
    Row(
        modifier.heightIn(min = 72.dp).clip(RoundedCornerShape(if (on) 20.dp else 26.dp)).background(if (on) pal.accent else pal.card)
            .clickable(onClick = onClick).padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (on) Box(Modifier.size(34.dp), contentAlignment = Alignment.Center) { Icon(icon, null, tint = fg, modifier = Modifier.size(24.dp)) }
        else Tile(icon, listOf(pal.muted, pal.muted), 34)
        Column(Modifier.padding(start = 12.dp)) {
            Text(label, color = fg, fontSize = 14.5.sp, lineHeight = 18.sp, fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (sub.isNotEmpty()) Text(sub, color = if (on) fg.copy(alpha = 0.8f) else pal.muted, fontSize = 12.sp, lineHeight = 15.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

// A level as one thick bar with its icon in it (the volume). Set when let go, as MacSlider.
@OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)
@Composable
fun LevelBar(icon: ImageVector, label: String, value: Float, onDone: (Float) -> Unit) {
    var v by remember(value) { mutableFloatStateOf(value.coerceIn(0f, 1f)) }
    val full = pal.accent; val rest = pal.card
    Box(Modifier.fillMaxWidth().padding(bottom = 16.dp)) {
        Slider(v, { v = it }, onValueChangeFinished = { onDone(v) }, modifier = Modifier.fillMaxWidth().semantics { contentDescription = label },
            thumb = { Box(Modifier.size(width = 4.dp, height = 58.dp).clip(RoundedCornerShape(2.dp)).background(full)) },
            track = { s ->
                val ltr = androidx.compose.ui.platform.LocalLayoutDirection.current == LayoutDirection.Ltr
                androidx.compose.foundation.Canvas(Modifier.fillMaxWidth().height(48.dp)) {
                    val x = size.width * s.value; val gap = 6.dp.toPx(); val big = 16.dp.toPx(); val small = 5.dp.toPx()
                    fun part(from: Float, to: Float, start: Boolean, c: Color) {
                        if (to - from < 1f) return
                        val a = androidx.compose.ui.geometry.CornerRadius(minOf(if (start == ltr) big else small, (to - from) / 2)); val b = androidx.compose.ui.geometry.CornerRadius(minOf(if (start == ltr) small else big, (to - from) / 2))
                        val l = if (ltr) from else size.width - to; val r = if (ltr) to else size.width - from
                        drawPath(androidx.compose.ui.graphics.Path().apply { addRoundRect(androidx.compose.ui.geometry.RoundRect(l, 0f, r, size.height, a, b, b, a)) }, c)
                    }
                    part(0f, x - gap, true, full)
                    part(x + gap, size.width, false, rest)
                }
            })
        Icon(icon, null, tint = if (v > 0.14f) pal.onAccent else pal.muted, modifier = Modifier.align(Alignment.CenterStart).padding(start = if (v > 0.14f) 16.dp else 48.dp).size(22.dp))
        Text("${(v * 100).toInt()}%", color = if (v > 0.88f) pal.onAccent else pal.muted, fontSize = 13.sp, fontWeight = FontWeight.Medium, modifier = Modifier.align(Alignment.CenterEnd).padding(end = if (v > 0.88f) 32.dp else 18.dp))
    }
}

private val tick = lineIcon("tick", "M4.5 10.5l3.5 3.5 7.5-8")

@Composable
fun MacSwitch(on: Boolean, onChange: (Boolean) -> Unit, enabled: Boolean = true) = Switch(
    checked = on, onCheckedChange = onChange, enabled = enabled,
    thumbContent = if (on) { { Icon(tick, null, Modifier.size(16.dp)) } } else null,
    colors = SwitchDefaults.colors(
        checkedTrackColor = pal.accent, checkedThumbColor = pal.onAccent, checkedIconColor = pal.accent, checkedBorderColor = Color.Transparent,
        uncheckedTrackColor = pal.trackOff, uncheckedThumbColor = pal.muted, uncheckedBorderColor = Color.Transparent,
        disabledCheckedTrackColor = pal.accent.copy(alpha = 0.35f), disabledCheckedThumbColor = pal.onAccent.copy(alpha = 0.7f), disabledCheckedIconColor = pal.accent,
        disabledUncheckedTrackColor = pal.trackOff, disabledUncheckedThumbColor = pal.faint, disabledUncheckedBorderColor = Color.Transparent,
    ),
)

// A card with an optional title above it (the Mac's `.card-wrap`). plain: its parts are cards themselves, on the page.
@Composable
fun MacCard(title: String = "", modifier: Modifier = Modifier, plain: Boolean = false, action: (@Composable () -> Unit)? = null, content: @Composable ColumnScope.() -> Unit) {
    Column(modifier.padding(bottom = 16.dp)) {
        if (action != null) Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(title, fontWeight = FontWeight.SemiBold, fontSize = if (Modern.on) 15.sp else 14.sp, color = pal.text, modifier = Modifier.weight(1f).padding(start = if (Modern.on) 6.dp else 2.dp, bottom = 6.dp))
            Box(Modifier.padding(bottom = 6.dp)) { action() }
        } else if (title.isNotEmpty()) Text(title, fontWeight = FontWeight.SemiBold, fontSize = if (Modern.on) 15.sp else 14.sp, color = pal.text, modifier = Modifier.padding(start = if (Modern.on) 6.dp else 2.dp, bottom = if (Modern.on) 8.dp else 6.dp))
        Column(
            if (plain) Modifier.fillMaxWidth()
            else if (Modern.on) Modifier.fillMaxWidth().clip(RoundedCornerShape(26.dp)).background(pal.card)
            else Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(pal.card).border(BorderStroke(1.dp, pal.line), RoundedCornerShape(12.dp)),
            content = content,
        )
    }
}

// A row: label and hint on the left, controls on the right; a hairline between rows. Controls too
// wide to leave the label room (under ~half the row) go on their own line under it, at the right.
@Composable
fun MacRow(label: String, hint: String = "", first: Boolean = false, onClick: (() -> Unit)? = null, icon: ImageVector? = null, controls: @Composable RowScope.() -> Unit = {}) {
    Column {
        if (!first) Box(Modifier.padding(start = if (icon != null) 70.dp else if (Modern.on) 20.dp else 16.dp, end = if (Modern.on) 20.dp else 0.dp).fillMaxWidth().height(if (Modern.on) 0.5.dp else 1.dp).background(pal.line))
        Row(
            Modifier.fillMaxWidth().let { if (onClick != null) it.clickable(onClick = onClick) else it }.padding(horizontal = if (Modern.on) 20.dp else 16.dp, vertical = if (Modern.on) 14.dp else 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (icon != null) Box(Modifier.padding(end = 14.dp)) { Tile(icon, listOf(pal.accent, pal.accent), 36) }
            Layout(
            content = {
                Column {
                    Text(label, color = pal.text, fontSize = 15.sp)
                    if (hint.isNotEmpty()) Text(hint, color = pal.muted, fontSize = 12.5.sp, modifier = Modifier.padding(top = 1.dp))
                }
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp), content = controls)
            },
            modifier = Modifier.weight(1f),
        ) { ms, c ->
            val w = c.maxWidth
            val ctl = ms[1].measure(Constraints(maxWidth = w))
            val gap = if (ctl.width > 0) 12.dp.roundToPx() else 0
            if (w - ctl.width - gap >= w * 0.45f) {
                val lbl = ms[0].measure(Constraints(maxWidth = w - ctl.width - gap))
                val h = maxOf(lbl.height, ctl.height)
                layout(w, h) {
                    lbl.place(0, (h - lbl.height) / 2)
                    ctl.place(w - ctl.width, (h - ctl.height) / 2)
                }
            } else {
                val lbl = ms[0].measure(Constraints(maxWidth = w))
                val v = 10.dp.roundToPx()
                layout(w, lbl.height + v + ctl.height) {
                    lbl.place(0, 0)
                    ctl.place(w - ctl.width, lbl.height + v)
                }
            }
        }
        }
    }
}

@Composable
fun SwitchRow(label: String, hint: String, on: Boolean, first: Boolean = false, enabled: Boolean = true, icon: ImageVector? = null, onChange: (Boolean) -> Unit) =
    MacRow(label, hint, first, icon = icon) { MacSwitch(on, onChange, enabled) }

// Real displays the computer can mirror. Nothing when there is only one: Mirror already means that screen.
// onDark: the full-screen viewer’s bar. selectedId empty means none of them is the picture (Extend).
@Composable
fun MacDisplayPick(displays: List<MacDisplay>, selectedId: String, onDark: Boolean = false, onPick: (String) -> Unit) {
    if (displays.size < 2) return
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
        for (d in displays) {
            val label = d.label()
            if (d.id == selectedId) FilledTonalButton(onClick = {}) { Text(label, maxLines = 1, overflow = TextOverflow.Ellipsis) }
            else TextButton(onClick = { onPick(d.id) }) {
                if (onDark) Text(label, maxLines = 1, overflow = TextOverflow.Ellipsis, color = Color.White)
                else Text(label, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

// A note in a tinted box (the Mac's `.note`): info, warn or bad.
@Composable
fun Note(text: String, kind: String = "info") {
    if (text.isEmpty()) return
    val bg = when (kind) { "bad" -> pal.bad.copy(alpha = 0.12f); "warn" -> pal.warn.copy(alpha = 0.14f); else -> pal.accentSoft }
    Text(text, color = pal.text, fontSize = 13.5.sp, modifier = Modifier.fillMaxWidth().padding(bottom = 14.dp).clip(RoundedCornerShape(20.dp)).background(bg).padding(12.dp))
}

@Composable
fun Pill(text: String, kind: String = "") {
    val c = when (kind) { "good" -> pal.good; "bad" -> pal.bad; "muted" -> pal.muted; else -> pal.accent }
    Text(text, color = c, fontSize = 12.sp, fontWeight = FontWeight.Medium, modifier = Modifier.clip(RoundedCornerShape(20.dp)).background(c.copy(alpha = 0.14f)).padding(horizontal = 9.dp, vertical = 2.dp))
}

// A direction card's head: device glyph + name, an arrow line, the other device (the Mac's `.dir-head`).
@Composable
fun DirHead(from: String, fromPhone: Boolean, to: String, toPhone: Boolean) {
    Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 14.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(if (fromPhone) Ico.phone else Ico.display, null, tint = pal.accent, modifier = Modifier.size(18.dp))
        Text(from, fontWeight = FontWeight.SemiBold, color = pal.text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = 6.dp).weight(1f, false))
        Box(Modifier.weight(1f).padding(horizontal = 10.dp).height(2.dp).clip(RoundedCornerShape(1.dp)).background(Brush.horizontalGradient(listOf(pal.accent.copy(alpha = 0.3f), pal.accent))))
        Text("›", color = pal.accent, fontWeight = FontWeight.Bold, modifier = Modifier.padding(end = 8.dp))
        Icon(if (toPhone) Ico.phone else Ico.display, null, tint = pal.muted, modifier = Modifier.size(18.dp))
        Text(to, fontWeight = FontWeight.SemiBold, color = pal.text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = 6.dp).weight(1f, false))
    }
}

@Composable
fun MacSlider(value: Float, range: ClosedFloatingPointRange<Float>, steps: Int, format: (Float) -> String, onDone: (Float) -> Unit) {
    var v by remember(value) { mutableFloatStateOf(value) }
    Row(verticalAlignment = Alignment.CenterVertically) {
        Slider(v, { v = it }, valueRange = range, steps = steps, onValueChangeFinished = { onDone(v) }, modifier = Modifier.width(170.dp),
            colors = SliderDefaults.colors(thumbColor = pal.accent, activeTrackColor = pal.accent, inactiveTrackColor = pal.trackOff))
        Text(format(v), color = pal.muted, fontSize = 13.sp, modifier = Modifier.width(52.dp), textAlign = TextAlign.End)
    }
}

// The layout picker (the Mac's Cursor page): this device in the middle, a slot on each side for
// the computer; tap a side to move it there.
@Composable
fun LayoutPicker(me: String, other: String, side: String, onPick: (String) -> Unit) {
    @Composable
    fun Slot(s: String, modifier: Modifier) {
        val on = side == s
        Box(
            modifier.clip(RoundedCornerShape(8.dp))
                .background(if (on) pal.accentSoft else Color.Transparent)
                .border(BorderStroke(if (on) 2.dp else 1.dp, if (on) pal.accent else pal.faint.copy(alpha = 0.6f)), RoundedCornerShape(8.dp))
                .clickable { onPick(s) },
            contentAlignment = Alignment.Center,
        ) { if (on) Text(other, color = pal.accent, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, maxLines = 2, textAlign = TextAlign.Center, modifier = Modifier.padding(4.dp)) }
    }
    Column(Modifier.fillMaxWidth().padding(16.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Slot("top", Modifier.width(150.dp).height(44.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Slot("left", Modifier.width(90.dp).height(100.dp))
            Box(
                Modifier.width(150.dp).height(100.dp).clip(RoundedCornerShape(8.dp)).background(pal.accent),
                contentAlignment = Alignment.Center,
            ) { Text(me, color = pal.onAccent, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center, modifier = Modifier.padding(6.dp)) }
            Slot("right", Modifier.width(90.dp).height(100.dp))
        }
        Slot("bottom", Modifier.width(150.dp).height(44.dp))
        val where = mapOf("left" to tr("to the left of"), "right" to tr("to the right of"), "top" to tr("above"), "bottom" to tr("below"))[side]
        Text(tr("{other} is {where} {me}. Tap a side to move it.", "other" to other, "where" to where, "me" to me), color = pal.muted, fontSize = 13.sp, textAlign = TextAlign.Center)
    }
}

// A message box (Drop, a phone's Messages): the field as a filled pill, an optional + before it, and a round
// send button in the accent that lights up once there's something to send (as Messages apps have it).
private val sendUp = lineIcon("send.up", "M10 15.5V4.5 M5.5 9 10 4.5 14.5 9")

@Composable
fun MessageBox(text: String, onText: (String) -> Unit, placeholder: String, onSend: () -> Unit, onAttach: (() -> Unit)? = null) {
    val ready = text.isNotBlank()
    val tint by androidx.compose.animation.animateColorAsState(if (ready) pal.accent else pal.trackOff, label = "send")
    Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 8.dp), verticalAlignment = Alignment.Bottom) {
        if (onAttach != null) Box(Modifier.padding(bottom = 2.dp).size(36.dp).clip(CircleShape).background(pal.trackOff.copy(alpha = 0.5f)).clickable(onClick = onAttach), contentAlignment = Alignment.Center) {
            Icon(Ico.plus, tr("Attach files"), tint = pal.text, modifier = Modifier.size(18.dp))
        }
        androidx.compose.foundation.text.BasicTextField(
            text, onText,
            textStyle = androidx.compose.ui.text.TextStyle(color = pal.text, fontSize = 16.sp, lineHeight = 21.sp),
            cursorBrush = SolidColor(pal.accent), maxLines = 6,
            modifier = Modifier.weight(1f).padding(horizontal = 8.dp).heightIn(min = 40.dp).clip(RoundedCornerShape(20.dp))
                .background(pal.trackOff.copy(alpha = 0.5f)).border(0.5.dp, pal.line, RoundedCornerShape(20.dp)).padding(horizontal = 14.dp, vertical = 10.dp),
            decorationBox = { inner -> Box { if (text.isEmpty()) Text(placeholder, color = pal.faint, fontSize = 16.sp, maxLines = 1); inner() } },
        )
        Box(Modifier.padding(bottom = 2.dp).size(36.dp).clip(CircleShape).background(tint).clickable(enabled = ready, onClick = onSend), contentAlignment = Alignment.Center) {
            Icon(sendUp, tr("Send"), tint = Color.White, modifier = Modifier.size(20.dp))
        }
    }
}
