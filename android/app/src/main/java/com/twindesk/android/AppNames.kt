// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The names and icons of this phone's apps, for the computer's Manage apps (native/engine/appkeep.h): adb starts this
// class from the app's own file, as the shell, which sees every app. It says a line for each and ends:
//   app <package> <its name, base64> <its icon, a PNG in base64, or ->
package com.twindesk.android

import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Looper
import android.util.Base64
import java.io.ByteArrayOutputStream
import java.io.PrintStream

object AppNames {
    private const val SIDE = 72

    @JvmStatic fun main(args: Array<String>) {
        // What the system's classes print on the way goes elsewhere.
        val out = PrintStream(java.io.FileOutputStream(java.io.FileDescriptor.out).buffered(64 * 1024), false)
        System.setOut(System.err)
        runCatching {
            @Suppress("DEPRECATION") Looper.prepareMainLooper()
            val pm = ShellPhone().context.packageManager
            for (a in pm.getInstalledApplications(0)) {
                val name = runCatching { a.loadLabel(pm).toString().trim() }.getOrNull().orEmpty().ifEmpty { a.packageName }
                out.println("app ${a.packageName} ${text(name.take(100).toByteArray())} ${runCatching { text(icon(a.loadIcon(pm))) }.getOrDefault("-")}")
            }
        }.onFailure { System.err.println(it) }
        out.flush()
        Runtime.getRuntime().halt(0) // the system's threads aren't waited for
    }

    private fun text(b: ByteArray) = Base64.encodeToString(b, Base64.NO_WRAP)
    private fun icon(d: android.graphics.drawable.Drawable): ByteArray {
        val b = Bitmap.createBitmap(SIDE, SIDE, Bitmap.Config.ARGB_8888)
        d.setBounds(0, 0, SIDE, SIDE)
        d.draw(Canvas(b))
        return ByteArrayOutputStream().also { b.compress(Bitmap.CompressFormat.PNG, 100, it); b.recycle() }.toByteArray()
    }
}
