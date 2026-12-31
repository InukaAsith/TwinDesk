// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The app's own viewer on a device or an emulator, with the C++ engine sharing its screen on the computer
// (native/screen/test/android.js starts both and reads what this and the engine say): paired, the picture through
// TdStream, a tap on it, the gamepad over it, the app away and back.
package com.twindesk.android

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.os.SystemClock
import android.util.Log
import android.view.InputDevice
import android.view.MotionEvent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import kotlin.math.abs
import kotlin.math.min

@RunWith(AndroidJUnit4::class)
class TdPictureTest {
    private val test = InstrumentationRegistry.getInstrumentation()
    private val ctx = test.targetContext
    private val core = Core.get(ctx)
    private val colours = listOf(0xc02020, 0x20a040, 0x2040c0, 0xd0c020) // pixels.cpp paint

    private fun until(what: String, ms: Long = 40000, why: () -> String = { "" }, ok: () -> Boolean) {
        val end = SystemClock.elapsedRealtime() + ms
        while (!ok()) {
            if (SystemClock.elapsedRealtime() > end) throw AssertionError("never $what ${why()}")
            Thread.sleep(50)
        }
        Log.i("TdTest", what)
    }

    // A slow emulator may answer takeScreenshot with nothing: then as `adb exec-out screencap` does it.
    private fun taken(): Bitmap {
        for (k in 1..5) {
            test.uiAutomation.takeScreenshot()?.let { return it }
            android.os.ParcelFileDescriptor.AutoCloseInputStream(test.uiAutomation.executeShellCommand("screencap -p")).use { it.readBytes() }
                .let { android.graphics.BitmapFactory.decodeByteArray(it, 0, it.size) }?.let { return it }
            Log.i("TdTest", "no picture of the screen, try $k")
            Thread.sleep(1000)
        }
        throw AssertionError("no picture of the screen")
    }

    private fun shot(name: String): Bitmap {
        val b = taken().copy(Bitmap.Config.ARGB_8888, false)
        File(ctx.getExternalFilesDir(null), "$name.png").outputStream().use { b.compress(Bitmap.CompressFormat.PNG, 100, it) }
        return b
    }

    // Where a point of the computer's screen (0..1) is on this one.
    private fun at(b: Bitmap, x: Double, y: Double): Pair<Int, Int> {
        val (w, h) = core.screen.size!!
        val k = min(b.width / w.toDouble(), b.height / h.toDouble())
        return ((b.width - w * k) / 2 + w * k * x).toInt() to ((b.height - h * k) / 2 + h * k * y).toInt()
    }

    private fun wrong(b: Bitmap): String {
        val bad = colours.mapIndexedNotNull { i, c ->
            val (x, y) = at(b, if (i % 2 == 0) 0.3 else 0.7, if (i < 2) 0.35 else 0.65)
            val p = b.getPixel(x, y)
            val off = maxOf(abs(Color.red(p) - (c shr 16)), abs(Color.green(p) - (c shr 8 and 255)), abs(Color.blue(p) - (c and 255)))
            if (off < 40) null else "%d: %06x at %d,%d, not %06x".format(i, p and 0xffffff, x, y, c)
        }
        return bad.joinToString("; ")
    }

    private fun tap(x: Int, y: Int) {
        val t = SystemClock.uptimeMillis()
        for ((action, at) in listOf(MotionEvent.ACTION_DOWN to t, MotionEvent.ACTION_UP to t + 60)) {
            val e = MotionEvent.obtain(t, at, action, x.toFloat(), y.toFloat(), 0).apply { source = InputDevice.SOURCE_TOUCHSCREEN }
            test.uiAutomation.injectInputEvent(e, true)
            e.recycle()
            Thread.sleep(60)
        }
    }

    @Test fun aComputersScreen() {
        val port = InstrumentationRegistry.getArguments().getString("port")!!.toInt()
        assertTrue("the library isn’t in this build", TdNative.there)
        core.store.setFlag("screen.touchpad", false) // touches go where they land
        core.store.setFlag("screen.gamepad", false)
        core.link.startPairing("10.0.2.2", port, "Host") // the computer an emulator runs on
        until("a code", why = { "${core.link.pair}" }) { core.link.pair?.code?.isNotEmpty() == true }
        core.link.confirmCode()
        until("connected", why = { "${core.link.state} ${core.link.message}" }) { core.link.connected }

        val activity = test.startActivitySync(Intent(ctx, ViewerActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        until("a picture", why = { "${core.screen.state} ${core.screen.size}" }) { core.screen.videoPlaying && core.screen.size != null }
        core.screen.size!!.let { (w, h) -> assertEquals("$w x $h", 16 / 9.0, w / h.toDouble(), 0.02) }
        Thread.sleep(6000) // the bar goes by itself
        var b = shot("picture")
        until("the right colours", 10000, { wrong(b) }) { b = shot("picture"); wrong(b).isEmpty() }
        until("its numbers", 10000) { core.screen.lastDoctorSample?.let { (it.fps ?: 0) > 0 && (it.kbps ?: 0) > 0 } == true }
        Log.i("TdTest", "numbers: ${core.screen.doctorSummary}")

        // The computer plays a tone (android.js); this one's Sound is off, then on.
        assertEquals("heard with Sound off", 0L, core.screen.picture!!.loud)
        core.screen.setOpt("screen.sound", true)
        until("the sound", 15000, { "${core.screen.picture?.loud}" }) { (core.screen.picture?.loud ?: 0) in 200..400 }
        core.screen.setOpt("screen.sound", false)
        until("quiet", 5000) { core.screen.picture?.loud == 0L }

        val (x, y) = at(b, 0.25, 0.75)
        tap(x, y) // android.js hears it at 0.25, 0.75
        Thread.sleep(600)

        core.store.setFlag("screen.gamepad", true)
        core.changed()
        Thread.sleep(4000)
        b = shot("gamepad")
        assertTrue("no gamepad over the picture", core.screen.videoPlaying)
        core.store.setFlag("screen.gamepad", false)
        core.changed()
        Thread.sleep(1500)

        test.uiAutomation.performGlobalAction(android.accessibilityservice.AccessibilityService.GLOBAL_ACTION_HOME)
        until("away") { !core.screen.viewing }
        ctx.startActivity(Intent(ctx, ViewerActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT))
        until("back", why = { "looking ${core.screen.viewing}, playing ${core.screen.videoPlaying}, connected ${core.link.connected}, ${core.screen.state}" }) { core.screen.viewing && core.screen.videoPlaying }
        until("the right colours again", 15000, { wrong(b) }) { b = shot("back"); wrong(b).isEmpty() }
        test.runOnMainSync { activity.finish() }
        until("closed") { !core.screen.viewing }
        Thread.sleep(1000)
    }
}
