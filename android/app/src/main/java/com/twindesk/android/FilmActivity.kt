// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The library's video that plays on this phone (LibraryFilm.kt), on the whole screen: its controls come with a tap and go
// by themselves, two taps at a side jump 10 seconds. Left for another app while it plays, it goes on in a small window
// where Android has them; closed, it's paused, and goes on from there on any of the computers.
package com.twindesk.android

import android.app.PictureInPictureParams
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.os.Build
import android.os.Bundle
import android.util.Rational
import android.view.SurfaceView
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import kotlinx.coroutines.delay
import org.json.JSONObject

class FilmActivity : ComponentActivity() {
    companion object { fun open(ctx: Context) = runCatching { ctx.startActivity(Intent(ctx, FilmActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }; @Volatile var up = false; private set } // up: seen, in the small window too
    private val phone by lazy { Core.get(this).library.phone }
    private var small by mutableStateOf(false)
    private val smallCan get() = packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val core = Core.get(this)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        if (Build.VERSION.SDK_INT >= 30) window.attributes = window.attributes.apply { layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS }
        WindowInsetsControllerCompat(window, window.decorView).apply { hide(WindowInsetsCompat.Type.systemBars()); systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE }
        setContent {
            Theme {
                val v by core.version.collectAsState()
                @Suppress("UNUSED_EXPRESSION") v
                val film = phone.film
                if (film == null) { Box(Modifier.fillMaxSize().background(Color.Black)); LaunchedEffect(Unit) { delay(1500); if (phone.film == null) finish() } } // the next one may be on its way
                else key(film) { Film(core, phone, film, small) { finish() } }
                LaunchedEffect(film?.shape, phone.on) { if (smallCan) runCatching { setPictureInPictureParams(params()) } }
            }
        }
    }
    private fun params(): PictureInPictureParams {
        val b = PictureInPictureParams.Builder().setAspectRatio(Rational(((phone.film?.shape ?: 1.78f).coerceIn(0.42f, 2.39f) * 1000).toInt(), 1000))
        if (Build.VERSION.SDK_INT >= 31) b.setAutoEnterEnabled(phone.on)
        return b.build()
    }
    override fun onUserLeaveHint() { super.onUserLeaveHint(); if (Build.VERSION.SDK_INT < 31 && phone.on && smallCan) runCatching { enterPictureInPictureMode(params()) } }
    override fun onPictureInPictureModeChanged(on: Boolean, c: Configuration) { super.onPictureInPictureModeChanged(on, c); small = on }
    override fun onStart() { super.onStart(); up = true }
    override fun onStop() { super.onStop(); up = false; if (!isChangingConfigurations && phone.film != null && phone.on) phone.run(JSONObject().put("do", "pause")) }
}

@Composable
private fun Film(core: Core, phone: LibraryPlayer, film: LibraryFilm, small: Boolean, onClose: () -> Unit) {
    val p = phone.view
    var shown by remember { mutableStateOf(true) }
    var touched by remember { mutableIntStateOf(0) } // each touch keeps the controls a while
    var menu by remember { mutableStateOf(false) } // and an open list, as long as it's open
    var now by remember { mutableDoubleStateOf(film.pos) }
    var words by remember { mutableStateOf("") }
    var held by remember { mutableFloatStateOf(-1f) }
    fun ctl(what: String, to: Double? = null) { touched++; phone.run(JSONObject().put("do", what).apply { if (to != null) put("to", to) }) }
    LaunchedEffect(film) { while (true) { now = film.pos; words = film.words(); film.note(); delay(200) } }
    LaunchedEffect(shown, touched, p.playing, held >= 0, menu) { if (shown && p.playing && held < 0 && !menu) { delay(3500); shown = false } }
    Box(Modifier.fillMaxSize().background(Color.Black), contentAlignment = Alignment.Center) {
        AndroidView({ SurfaceView(it).also(film.exo::setVideoSurfaceView) }, Modifier.aspectRatio(film.shape, matchHeightConstraintsFirst = film.shape < 1f), onRelease = { film.exo.clearVideoSurfaceView(it) })
        if (small) return@Box
        Box(Modifier.fillMaxSize().pointerInput(film) {
            detectTapGestures(onTap = { shown = !shown; touched++ }, onDoubleTap = { ctl("seek", film.pos + if (it.x < size.width * 0.4f) -10 else if (it.x > size.width * 0.6f) 10 else 0); if (it.x in size.width * 0.4f..size.width * 0.6f) ctl("toggle") })
        })
        if (words.isNotEmpty()) Text(words, color = Color.White, fontSize = 20.sp, lineHeight = 26.sp, fontWeight = FontWeight.Medium, textAlign = TextAlign.Center,
            modifier = Modifier.align(Alignment.BottomCenter).padding(start = 40.dp, end = 40.dp, bottom = if (shown) 96.dp else 28.dp).clip(RoundedCornerShape(6.dp)).background(Color(0x99000000)).padding(horizontal = 10.dp, vertical = 4.dp))
        if (p.wait) CircularProgressIndicator(color = Color.White, modifier = Modifier.size(52.dp))
        if (!shown) return@Box
        Column(Modifier.fillMaxSize().background(Color(0x66000000)).safeDrawingPadding().padding(horizontal = 16.dp, vertical = 10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Key(Ico.close, tr("Close")) { onClose() }
                Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
                    Text(p.song?.title.orEmpty(), color = Color.White, fontSize = 17.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(listOf(p.note.ifEmpty { p.song?.who.orEmpty() }, if (film.converted) tr("Converted while you watch") else "").filter { it.isNotEmpty() }.joinToString(" · "), color = Color(0xCCFFFFFF), fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                if (film.audio.size > 1) Pick(tr("Language"), film.audio, "${film.audioAt}", { menu = it; touched++ }) { film.language(it.toInt()) }
                if (film.subs.isNotEmpty()) Pick(tr("Subtitles"), listOf(LibraryFilm.Track("", tr("None"), "")) + film.subs, film.sub, { menu = it; touched++ }) { film.subtitle(it) }
            }
            Row(Modifier.weight(1f).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(36.dp, Alignment.CenterHorizontally), verticalAlignment = Alignment.CenterVertically) {
                if (!p.wait) {
                    Key(Ico.prev, tr("Previous"), 28.dp) { ctl("prev") }
                    Key(if (p.playing) Ico.pause else Ico.play, if (p.playing) tr("Pause") else tr("Play"), 44.dp, 76.dp) { ctl("toggle") }
                    Key(Ico.next, tr("Next"), 28.dp) { ctl("next") }
                }
            }
            val len = if (film.length > 0) film.length else 1.0
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(Library.time(if (held >= 0) held * len else now), color = Color.White, fontSize = 13.sp)
                Slider(if (held >= 0) held else (now / len).toFloat().coerceIn(0f, 1f), { held = it }, enabled = film.length > 0, onValueChangeFinished = { val to = held * len; now = to; held = -1f; ctl("seek", to) },
                    colors = SliderDefaults.colors(thumbColor = pal.accent, activeTrackColor = pal.accent, inactiveTrackColor = Color(0x55FFFFFF)), modifier = Modifier.weight(1f).padding(horizontal = 12.dp))
                Text(Library.time(film.length), color = Color.White, fontSize = 13.sp)
            }
        }
    }
}

@Composable
private fun Key(icon: ImageVector, label: String, big: Dp = 22.dp, all: Dp = 52.dp, onClick: () -> Unit) =
    Box(Modifier.size(all).clip(CircleShape).background(Color(0x55000000)).clickable(onClickLabel = label, onClick = onClick), contentAlignment = Alignment.Center) { Icon(icon, label, tint = Color.White, modifier = Modifier.size(big)) }

@Composable
private fun Pick(label: String, all: List<LibraryFilm.Track>, now: String, onOpen: (Boolean) -> Unit, onPick: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box(Modifier.padding(start = 8.dp)) {
        Text(label, color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.Medium, modifier = Modifier.clip(RoundedCornerShape(50)).background(Color(0x55000000)).clickable { open = true; onOpen(true) }.padding(horizontal = 16.dp, vertical = 12.dp))
        DropdownMenu(open, { open = false; onOpen(false) }) { for (t in all) DropdownMenuItem({ Text(t.name, color = if (t.key == now) pal.accent else pal.text, modifier = Modifier.widthIn(max = 280.dp)) }, { open = false; onOpen(false); onPick(t.key) }) }
    }
}
