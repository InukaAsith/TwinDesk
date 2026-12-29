// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Where files sent to this phone are kept (Flick › Settings): Download/TwinDesk, or a folder chosen there. One inside Download goes
// through MediaStore as ever; any other needs access to all files, and while it can't be used they go to Download/TwinDesk.
package com.twindesk.android

import android.content.Context
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Environment
import java.io.File

object SaveTo {
    private const val KEY = "files.saveTo"
    const val DEFAULT = "Download/TwinDesk"

    @Suppress("DEPRECATION")
    private fun root(): File = Environment.getExternalStorageDirectory()

    // The path from the storage's top, when it's inside Download.
    internal fun under(path: String, root: String): String? = path.removePrefix("$root/").takeIf { path.startsWith("$root/Download/") && it.length > "Download/".length }

    fun chosen(store: Store): String = store.prefsString(KEY, "")
    fun set(store: Store, f: File?) = store.setPrefsString(KEY, f?.path ?: "")

    // For MediaStore: the folder under Download.
    fun downloads(store: Store): String = chosen(store).let { p -> if (p.isEmpty()) DEFAULT else if (p == "${root().path}/Download") "Download" else under(p, root().path) ?: DEFAULT }

    // A chosen folder that isn't under Download, while it is there and may be written to.
    fun dir(store: Store): File? {
        val p = chosen(store)
        if (p.isEmpty() || p == "${root().path}/Download" || under(p, root().path) != null || !FsBrowse.allowed()) return null
        return File(p).takeIf { (it.isDirectory || it.mkdirs()) && it.canWrite() }
    }

    // Chosen, but this app may not write there yet.
    fun needsAccess(store: Store): Boolean = chosen(store).let { it.isNotEmpty() && it != "${root().path}/Download" && under(it, root().path) == null && !FsBrowse.allowed() }

    fun name(store: Store): String = dir(store)?.path?.removePrefix(root().path)?.trim('/')?.ifEmpty { tr("Storage") } ?: downloads(store)
    fun line(store: Store): String = if (dir(store) == null && downloads(store) == DEFAULT) tr("In Downloads › TwinDesk. Tap to open.") else tr("In {where}", "where" to name(store))

    // Nothing is overwritten: a name that is there gets " 2".
    fun free(f: File): File {
        f.parentFile?.mkdirs()
        var to = f
        var i = 2
        val dot = f.name.lastIndexOf('.')
        val (base, ext) = if (dot > 0) f.name.substring(0, dot) to f.name.substring(dot) else f.name to ""
        while (to.exists()) to = File(f.parentFile, "$base ${i++}$ext")
        return to
    }

    // Told to the phone's gallery and other apps. done: its address, to open it with.
    fun seen(ctx: Context, f: File, done: (Uri?) -> Unit) = MediaScannerConnection.scanFile(ctx, arrayOf(f.path), null) { _, u -> done(u) }
}
