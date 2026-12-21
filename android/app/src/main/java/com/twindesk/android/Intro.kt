// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The intro (as the computers' shared/ui-intro.js): TwinDesk's icon, then a phone, a laptop, a monitor, a
// tablet and a TV around it, linked to it one by one, and "All your devices. TwinDesk" with Get started and
// Skip. About 3 seconds; on a first start, and once after an update (then What's new).
// Light on purpose: one Canvas of flat shapes and the icon; one clock drives it, and it's gone when it ends.
package com.twindesk.android

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch

object Intro {
    private const val SEEN = "intro.v" // the version the intro last played for
    private const val NEWS = "news.v" // the version What's new last showed for
    val news = mutableStateOf(false) // What's new open (from the intro, or About)
    val play = mutableStateOf(false) // the intro again (About)

    private fun minor(v: String) = v.split('.').take(2).joinToString(".")

    // A first start, or the first start of a new version (major.minor): once.
    fun due(core: Core): Boolean = core.store.prefsString(SEEN, "") != minor(BuildConfig.VERSION_NAME)

    // Played (or skipped): marked. Someone who had TwinDesk before (anything paired): What's new after it.
    fun done(core: Core) {
        val updated = core.hosts().isNotEmpty() || core.peer.paired().isNotEmpty()
        core.store.setPrefsString(SEEN, minor(BuildConfig.VERSION_NAME))
        if (updated && core.store.prefsString(NEWS, "") != BuildConfig.VERSION_NAME && newsFor(BuildConfig.VERSION_NAME) != null) news.value = true
        core.store.setPrefsString(NEWS, BuildConfig.VERSION_NAME)
    }

    // What came in each version (major.minor): [title, line].
    class News(val v: String, val items: List<Pair<String, String>>, val changes: List<Pair<String, String>> = emptyList())
    private val NEWS_LIST get() = listOf(
        News("3.4", listOf(
            tr("Home") to tr("The first page. Cards for nearby devices, pairing and Explore; while connected, the device’s own."),
            tr("Customize Home") to tr("Hold a card. Drag to move, drag the right edge to resize, Add card for any page’s settings."),
            tr("Last connected") to tr("While away, the last device leads Home: last seen, Connect, what’s queued for it."),
            tr("Explore") to tr("What a computer, a phone, an iPhone or a TV does with this phone."),
            tr("Send queue") to tr("Files sent while offline go once the device is back."),
        ), listOf(
            tr("Text") to tr("Shorter labels and hints across every page."),
            tr("Open TwinDesk to") to tr("Home or Connection, in General › Startup."),
        )),
    )
    fun newsFor(version: String): News? = NEWS_LIST.firstOrNull { version.startsWith(it.v + ".") || version == it.v }
    fun latest(): News = newsFor(BuildConfig.VERSION_NAME) ?: NEWS_LIST.first()
}

// ---- The scene: 760 × 400, the icon at its centre (380, 200) ----

private val C = listOf(Color(0xFFFFD166), Color(0xFF06D6A0), Color(0xFF4CC9F0), Color(0xFFF472B6), Color(0xFFA78BFA), Color(0xFFFB923C))
private val DARK = Color(0xFF1C1F27)
private val STAND = Color(0xFF2B2E35)

private fun DrawScope.r(x: Float, y: Float, w: Float, h: Float, rad: Float, c: Color) =
    drawRoundRect(c, Offset(x, y), Size(w, h), CornerRadius(rad, rad))

private fun DrawScope.device(k: String) = when (k) {
    "tv" -> translate(250f, 0f) {
        r(0f, 0f, 260f, 148f, 5f, Color(0xFF111318)); r(5f, 5f, 250f, 138f, 3f, Color(0xFF151B2E))
        r(18f, 20f, 224f, 66f, 6f, Color(0xFF6D3FD1)); r(30f, 56f, 80f, 9f, 2f, Color.White)
        for (i in 0..4) r(18f + i * 46, 96f, 40f, 32f, 4f, C[i])
        r(120f, 148f, 20f, 12f, 0f, STAND); r(85f, 158f, 90f, 7f, 3.5f, STAND)
    }
    "monitor" -> translate(0f, 140f) {
        r(0f, 0f, 210f, 134f, 6f, DARK); r(6f, 6f, 198f, 122f, 3f, Color(0xFF1E5FD0))
        r(36f, 22f, 110f, 74f, 4f, Color(0xFFF2F3F7)); r(6f, 117f, 198f, 11f, 0f, Color(0xFF14203C))
        for (i in 0..3) r(88f + i * 9, 119f, 6f, 7f, 1.5f, Color(0xAAFFFFFF))
        r(95f, 134f, 20f, 26f, 0f, STAND); r(66f, 158f, 78f, 8f, 4f, STAND)
    }
    "laptop" -> translate(548f, 178f) {
        r(0f, 0f, 180f, 114f, 8f, DARK); r(6f, 6f, 168f, 102f, 4f, Color(0xFF4A5BD6)); r(6f, 6f, 168f, 7f, 0f, Color(0x40FFFFFF))
        r(40f, 24f, 96f, 62f, 5f, Color(0xFFF2F3F7))
        drawCircle(Color(0xFFFF5F57), 2f, Offset(47f, 30f)); drawCircle(Color(0xFFFEBC2E), 2f, Offset(53f, 30f)); drawCircle(Color(0xFF28C840), 2f, Offset(59f, 30f))
        r(52f, 94f, 76f, 9f, 4f, Color(0x55FFFFFF))
        drawPath(Path().apply { moveTo(-14f, 114f); lineTo(194f, 114f); lineTo(182f, 126f); lineTo(-2f, 126f); close() }, Color(0xFFB8BCC6))
    }
    "tablet" -> translate(196f, 246f) {
        r(0f, 0f, 104f, 136f, 11f, DARK); r(6f, 6f, 92f, 124f, 7f, Color(0xFF7A49B8))
        for (i in 0 until 12) r(16f + (i % 4) * 19, 18f + (i / 4) * 22, 12f, 12f, 3f, C[i % 6])
        r(18f, 108f, 68f, 14f, 5f, Color(0x44FFFFFF))
    }
    else -> translate(345f, 246f) { // phone
        r(0f, 0f, 70f, 140f, 13f, DARK); r(4f, 4f, 62f, 132f, 10f, Color(0xFF2F4866))
        r(20f, 22f, 30f, 12f, 3f, Color(0xDDFFFFFF)) // the clock
        for (i in 0..3) drawCircle(C[i], 4.5f, Offset(15f + i * 13.5f, 90f))
        r(12f, 118f, 46f, 6f, 3f, Color(0xCCFFFFFF))
    }
}

// In the order they come: each one's line, from the icon to it.
private val ORDER = listOf("phone" to Offset(380f, 250f), "laptop" to Offset(600f, 232f), "monitor" to Offset(160f, 202f), "tablet" to Offset(260f, 266f), "tv" to Offset(380f, 136f))
private val PAINT = listOf("tv", "monitor", "laptop", "tablet", "phone") // back to front
private val EASE = CubicBezierEasing(0.2f, 0.8f, 0.2f, 1f)
private fun phase(t: Float, at: Float, len: Float) = EASE.transform(((t - at) / len).coerceIn(0f, 1f))

@Composable
fun IntroScreen(core: Core, onDone: (String) -> Unit) {
    val clock = remember { Animatable(0f) }
    val scope = rememberCoroutineScope()
    var leaving by remember { mutableStateOf(false) }
    val fade = remember { Animatable(1f) }
    LaunchedEffect(Unit) { clock.animateTo(3000f, tween(3000, easing = LinearEasing)) }
    val end = { choice: String ->
        if (!leaving) {
            leaving = true
            scope.launch { fade.animateTo(0f, tween(250)); Intro.done(core); onDone(choice) }
        }
    }
    // Light status bar icons over the dark scene while it shows.
    val view = androidx.compose.ui.platform.LocalView.current
    androidx.compose.runtime.DisposableEffect(Unit) {
        val win = (view.context as? android.app.Activity)?.window
        val ctl = win?.let { androidx.core.view.WindowCompat.getInsetsController(it, view) }
        val was = ctl?.isAppearanceLightStatusBars
        ctl?.isAppearanceLightStatusBars = false
        ctl?.isAppearanceLightNavigationBars = false
        onDispose { if (was != null) { ctl.isAppearanceLightStatusBars = was; ctl.isAppearanceLightNavigationBars = was } }
    }
    val t = clock.value
    Box(Modifier.fillMaxSize().alpha(fade.value).background(Color(0xFF07090F)).clickable(enabled = false) {}) {
        BoxWithConstraints(Modifier.fillMaxSize().safeDrawingPadding().padding(horizontal = 20.dp), contentAlignment = Alignment.Center) {
            val sceneW = minOf(maxWidth, 720.dp)
            val sceneMaxH = maxHeight * 0.56f
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Box(Modifier.widthIn(max = sceneW).fillMaxWidth().aspectRatio(760f / 400f).heightIn(max = sceneMaxH), contentAlignment = Alignment.Center) {
                    Canvas(Modifier.fillMaxSize()) {
                        val k = size.width / 760f
                        scale(k, k, Offset.Zero) {
                        for ((name, to) in ORDER) {
                            val at = 900f + ORDER.indexOfFirst { it.first == name } * 280f
                            val p = phase(t, at, 380f)
                            if (p > 0f) drawLine(Color(0xCC3D8BFF), Offset(380f, 200f), Offset(380f + (to.x - 380f) * p, 200f + (to.y - 200f) * p), 2f, StrokeCap.Round)
                        }
                        for (name in PAINT) {
                            val at = 900f + ORDER.indexOfFirst { it.first == name } * 280f + 160f
                            val p = phase(t, at, 380f)
                            if (p <= 0f) continue
                            val layer = drawContext.canvas
                            layer.saveLayer(androidx.compose.ui.geometry.Rect(0f, 0f, 760f, 400f), androidx.compose.ui.graphics.Paint().apply { alpha = p })
                            translate(0f, 12f * (1f - p)) { device(name) }
                            layer.restore()
                        }
                        }
                    }
                    // The icon: big in the middle, then smaller at the scene's centre, where the lines start.
                    val inP = phase(t, 0f, 630f)
                    val sh = phase(t, 630f, 520f)
                    Image(painterResource(R.drawable.twindesk_logo_light), "TwinDesk", Modifier.size(104.dp).graphicsLayer {
                        alpha = inP
                        val s = (0.7f + 0.3f * inP) * (1f - 0.4f * sh)
                        scaleX = s; scaleY = s
                    })
                }
                // "All your devices. TwinDesk", and the choices.
                val tp = phase(t, 2400f, 450f)
                Column(Modifier.padding(top = 6.dp).graphicsLayer { alpha = tp; translationY = (1f - tp) * 10.dp.toPx() }, horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(tr("All your devices."), color = Color(0xFFA9B2C8), fontSize = 19.sp)
                    Text("TwinDesk", color = Color(0xFFF5F5F7), fontSize = 44.sp, fontWeight = FontWeight.Bold, letterSpacing = (-0.9).sp, modifier = Modifier.padding(top = 2.dp, bottom = 18.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        IntroButton(tr("Get started"), true, tp > 0.5f) { end("start") }
                        IntroButton(tr("Skip"), false, tp > 0.5f) { end("skip") }
                    }
                }
            }
        }
        // Skip intro: to its end at once.
        if (t < 2400f) Text(tr("Skip intro"), color = Color(0xFFC9CDD8), fontSize = 13.sp,
            modifier = Modifier.align(Alignment.TopEnd).safeDrawingPadding().padding(16.dp).clip(RoundedCornerShape(50))
                .border(1.dp, Color(0x29FFFFFF), RoundedCornerShape(50)).clickable { scope.launch { clock.snapTo(3000f) } }.padding(horizontal = 14.dp, vertical = 6.dp))
    }
    androidx.activity.compose.BackHandler { if (clock.value < 3000f) scope.launch { clock.snapTo(3000f) } else end("skip") }
}

@Composable
private fun IntroButton(label: String, primary: Boolean, enabled: Boolean, onClick: () -> Unit) =
    Text(label, color = Color.White, fontSize = 15.sp, fontWeight = if (primary) FontWeight.SemiBold else null,
        modifier = Modifier.clip(RoundedCornerShape(10.dp))
            .background(if (primary) Color(0xFF0A84FF) else Color(0x12FFFFFF))
            .border(1.dp, if (primary) Color(0xFF0A84FF) else Color(0x29FFFFFF), RoundedCornerShape(10.dp))
            .clickable(enabled = enabled, onClick = onClick).padding(horizontal = 22.dp, vertical = 10.dp))

// ---- What's new ----

@Composable
fun WhatsNewDialog(onClose: () -> Unit) {
    val n = Intro.latest()
    AlertDialog(
        onDismissRequest = onClose,
        containerColor = pal.card,
        title = {
            Column {
                Text(tr("TwinDesk {version}", "version" to BuildConfig.VERSION_NAME), color = pal.muted, fontSize = 13.sp)
                Text(tr("What’s new"), color = pal.text, fontWeight = FontWeight.Bold)
            }
        },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                for ((title, line) in n.items) NewsRow(title, line)
                if (n.changes.isNotEmpty()) {
                    Text(tr("Changes and fixes"), color = pal.muted, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = 14.dp, bottom = 4.dp))
                    for ((title, line) in n.changes) NewsRow(title, line)
                }
            }
        },
        confirmButton = { TextButton(onClick = onClose) { Text(tr("Continue"), color = pal.accent, fontWeight = FontWeight.SemiBold) } },
    )
}

@Composable
private fun NewsRow(title: String, line: String) {
    Row(Modifier.fillMaxWidth().padding(vertical = 6.dp)) {
        Box(Modifier.padding(top = 7.dp, end = 10.dp).size(6.dp).clip(RoundedCornerShape(50)).background(pal.accent))
        Column {
            Text(title, color = pal.text, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
            Text(line, color = pal.muted, fontSize = 13.sp, lineHeight = 18.sp)
        }
    }
}
