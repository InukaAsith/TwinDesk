// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What the shell user may do on a phone and an app may not (PhoneServer.kt): see and make displays, touch them, press keys. Most of it
// isn't in the SDK and differs from one Android to the next, so each is looked for by its name.
package com.twindesk.android

import android.annotation.SuppressLint
import android.content.AttributionSource
import android.content.ClipboardManager
import android.content.Context
import android.content.ContextWrapper
import android.graphics.Rect
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.Process
import android.os.SystemClock
import android.view.InputDevice
import android.view.InputEvent
import android.view.KeyCharacterMap
import android.view.KeyEvent
import android.view.Surface

@SuppressLint("PrivateApi", "DiscouragedPrivateApi", "BlockedPrivateApi", "SoonBlockedPrivateApi")
class ShellPhone {
    class Info(val w: Int, val h: Int, val dpi: Int, val turned: Int, val layers: Int)
    interface Mirror { fun close() }

    // The system's own context, under the shell's name: what it's asked for checks that the name is the user's.
    private class Shell(base: Context) : ContextWrapper(base) {
        override fun getPackageName() = NAME
        override fun getOpPackageName() = NAME
        override fun getAttributionTag(): String? = null
        override fun getAttributionSource(): AttributionSource = AttributionSource.Builder(Process.myUid()).setPackageName(NAME).build()
        override fun getApplicationContext(): Context = this
        override fun createPackageContext(name: String?, flags: Int): Context = this
        private companion object { const val NAME = "com.android.shell" }
    }

    private val system: Context = run {
        val c = Class.forName("android.app.ActivityThread")
        val t = runCatching {
            val x = c.getDeclaredConstructor().apply { isAccessible = true }.newInstance()
            c.getDeclaredField("sCurrentActivityThread").apply { isAccessible = true }.set(null, x)
            c.getDeclaredField("mSystemThread").apply { isAccessible = true }.setBoolean(x, true)
            x
        }.getOrElse { c.getMethod("systemMain").invoke(null)!! }
        c.getMethod("getSystemContext").invoke(t) as Context
    }
    val context: Context = Shell(system)

    private val global by lazy { Class.forName("android.hardware.display.DisplayManagerGlobal").getMethod("getInstance").invoke(null)!! }
    private val info by lazy { global.javaClass.getMethod("getDisplayInfo", Int::class.java) }
    fun info(id: Int): Info? {
        val i = info.invoke(global, id) ?: return null
        fun n(f: String) = i.javaClass.getField(f).getInt(i)
        return Info(n("logicalWidth"), n("logicalHeight"), n("logicalDensityDpi"), n("rotation"), n("layerStack"))
    }

    // ---- displays ----

    // What a display shows, drawn into a surface. Android 14 has a way of its own for it, older ones the compositor's.
    fun mirror(id: Int, into: Surface, w: Int, h: Int): Mirror {
        val first = runCatching {
            val d = DisplayManager::class.java.getMethod("createVirtualDisplay", String::class.java, Int::class.java, Int::class.java, Int::class.java, Surface::class.java)
                .invoke(null, "TwinDesk", w, h, id, into) as VirtualDisplay
            object : Mirror { override fun close() = d.release() }
        }
        return first.getOrNull() ?: runCatching { composed(id, into, w, h) }.getOrElse { throw IllegalStateException("The phone can’t share its screen (${cause(first.exceptionOrNull())}; ${cause(it)})") }
    }
    private fun composed(id: Int, into: Surface, w: Int, h: Int): Mirror {
        val i = info(id) ?: throw IllegalStateException("no display $id")
        val c = Class.forName("android.view.SurfaceControl")
        val open = c.getMethod("openTransaction"); val close = c.getMethod("closeTransaction")
        // A secure one may show what's secure; Android 12 takes that from the shell.
        val token = c.getMethod("createDisplay", String::class.java, Boolean::class.java).invoke(null, "TwinDesk", Build.VERSION.SDK_INT < 31) as IBinder
        open.invoke(null)
        try {
            c.getMethod("setDisplaySurface", IBinder::class.java, Surface::class.java).invoke(null, token, into)
            c.getMethod("setDisplayProjection", IBinder::class.java, Int::class.java, Rect::class.java, Rect::class.java).invoke(null, token, 0, Rect(0, 0, i.w, i.h), Rect(0, 0, w, h))
            c.getMethod("setDisplayLayerStack", IBinder::class.java, Int::class.java).invoke(null, token, i.layers)
        } finally { close.invoke(null) }
        return object : Mirror { override fun close() { c.getMethod("destroyDisplay", IBinder::class.java).invoke(null, token) } }
    }

    // A new one, for an app.
    fun display(w: Int, h: Int, dpi: Int, into: Surface, fps: Int): VirtualDisplay {
        val m = DisplayManager::class.java.getDeclaredConstructor(Context::class.java).apply { isAccessible = true }.newInstance(context)
        // public, for presentation, only its own content, takes touch, turns with its content, its apps end with it
        var flags = 1 or 2 or 8 or 64 or 128 or 256
        // trusted, a display group of its own, never locked, no feedback for touch
        if (Build.VERSION.SDK_INT >= 33) flags = flags or 1024 or 2048 or 4096 or 8192
        // a focus of its own, in the device's display group
        if (Build.VERSION.SDK_INT >= 34) flags = flags or 16384 or 32768
        // Its apps are told 60 Hz otherwise, and many draw no faster then.
        if (Build.VERSION.SDK_INT >= 34 && fps > 60) runCatching {
            m.createVirtualDisplay(android.hardware.display.VirtualDisplayConfig.Builder("TwinDesk", w, h, dpi).setFlags(flags).setSurface(into).setRequestedRefreshRate(fps.toFloat()).build())
        }.getOrNull()?.let { return it }
        return m.createVirtualDisplay("TwinDesk", w, h, dpi, into, flags) ?: throw IllegalStateException("no display of its own")
    }

    // The phone's own panel, dark or lit, while it goes on.
    fun panel(on: Boolean): Boolean {
        if (Build.VERSION.SDK_INT >= 35) runCatching { return global.javaClass.getMethod("requestDisplayPower", Int::class.java, Boolean::class.java).invoke(global, 0, on) as Boolean }
        val c = Class.forName("android.view.SurfaceControl")
        val tokens = ArrayList<IBinder>()
        runCatching {
            val from = if (Build.VERSION.SDK_INT >= 34) control() else c
            for (id in from.getMethod("getPhysicalDisplayIds").invoke(null) as LongArray)
                (from.getMethod("getPhysicalDisplayToken", Long::class.java).invoke(null, id) as IBinder?)?.let { tokens += it }
        }
        if (tokens.isEmpty()) runCatching { tokens += c.getMethod("getInternalDisplayToken").invoke(null) as IBinder }
        return tokens.isNotEmpty() && tokens.all { t -> runCatching { c.getMethod("setDisplayPowerMode", IBinder::class.java, Int::class.java).invoke(null, t, if (on) 2 else 0) }.isSuccess }
    }
    // Android 14 keeps it with the system's services, whose native half has to be loaded too.
    private fun control(): Class<*> {
        val l = Class.forName("com.android.internal.os.ClassLoaderFactory").getMethod("createClassLoader", String::class.java, String::class.java, String::class.java, ClassLoader::class.java, Int::class.java, Boolean::class.java, String::class.java)
            .invoke(null, "/system/framework/services.jar", null, null, ClassLoader.getSystemClassLoader(), 0, true, null) as ClassLoader
        val c = l.loadClass("com.android.server.display.DisplayControl")
        Runtime::class.java.getDeclaredMethod("loadLibrary0", Class::class.java, String::class.java).apply { isAccessible = true }.invoke(Runtime.getRuntime(), c, "android_servers")
        return c
    }

    // ---- input ----

    private val input by lazy {
        runCatching { Class.forName("android.hardware.input.InputManagerGlobal").getMethod("getInstance").invoke(null)!! }
            .getOrElse { Class.forName("android.hardware.input.InputManager").getMethod("getInstance").invoke(null)!! }
    }
    private val inject by lazy { input.javaClass.getMethod("injectInputEvent", InputEvent::class.java, Int::class.java) }
    private val at by lazy { InputEvent::class.java.getMethod("setDisplayId", Int::class.java) }

    fun inject(e: InputEvent, display: Int): Boolean {
        if (display != 0) at.invoke(e, display)
        return inject.invoke(input, e, 0) as Boolean // 0: doesn't wait for it
    }
    fun key(action: Int, code: Int, repeat: Int, meta: Int, display: Int): Boolean {
        val t = SystemClock.uptimeMillis()
        return inject(KeyEvent(t, t, action, code, repeat, meta, KeyCharacterMap.VIRTUAL_KEYBOARD, 0, 0, InputDevice.SOURCE_KEYBOARD), display)
    }
    fun key(code: Int, display: Int) { key(KeyEvent.ACTION_DOWN, code, 0, 0, display); key(KeyEvent.ACTION_UP, code, 0, 0, display) }

    // ---- the rest ----

    private val power by lazy { context.getSystemService(PowerManager::class.java) }
    fun interactive() = power.isInteractive
    fun active() { runCatching { PowerManager::class.java.getMethod("userActivity", Long::class.java, Boolean::class.java).invoke(power, SystemClock.uptimeMillis(), false) } }

    val clipboard: ClipboardManager by lazy {
        ClipboardManager::class.java.getDeclaredConstructor(Context::class.java, Handler::class.java).apply { isAccessible = true }.newInstance(context, Handler(Looper.getMainLooper()))
    }

    // A command of the phone's: each word as it is, no shell in between.
    fun run(vararg words: String): String = runCatching {
        val p = ProcessBuilder(*words).redirectErrorStream(true).start()
        p.outputStream.close()
        p.inputStream.bufferedReader().readText().also { p.waitFor() }
    }.getOrDefault("")

    private fun cause(e: Throwable?): String { var x = e; while (x?.cause != null) x = x.cause; return x?.message ?: x?.javaClass?.simpleName ?: "?" }
}
