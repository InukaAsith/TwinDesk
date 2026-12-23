// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Changes in a synced folder (SyncEngine.kt), only while a computer is connected for it: Android says
// which file changed (FileObserver, one per folder, MAX_DIRS at most: the ones nearest the top), and
// MediaStore says when it has something new, which covers the folders over that and the apps that write
// through it (the camera); one query then finds which files in the folder those are. No timer, no polling:
// while nothing changes nothing runs.
package com.twindesk.android

import android.content.Context
import android.database.ContentObserver
import android.net.Uri
import android.os.FileObserver
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import androidx.annotation.RequiresApi
import java.io.File

@RequiresApi(30)
class SyncWatch(
    private val ctx: Context, private val root: File,
    private val changed: (File, isDir: Boolean) -> Unit, // this file, or this folder new or gone
    private val media: () -> Unit, // MediaStore has something new, somewhere: newMedia() soon
) {
    private companion object {
        const val MAX_DIRS = 300
        const val ISDIR = 0x40000000 // inotify's IN_ISDIR, passed on by FileObserver
        const val MASK = FileObserver.CREATE or FileObserver.CLOSE_WRITE or FileObserver.MOVED_TO or FileObserver.MOVED_FROM or FileObserver.DELETE
    }
    private val on = HashMap<String, FileObserver>()
    private var stopped = false
    private val volume = Regex("^/storage/([0-9A-Fa-f-]+)/").find(root.path)?.groupValues?.get(1)?.lowercase() ?: MediaStore.VOLUME_EXTERNAL_PRIMARY
    private var generation = runCatching { MediaStore.getGeneration(ctx, volume) }.getOrDefault(-1L)
    private val observer = object : ContentObserver(Handler(Looper.getMainLooper())) {
        override fun onChange(selfChange: Boolean) = media()
    }

    init { if (generation >= 0) runCatching { ctx.contentResolver.registerContentObserver(MediaStore.Files.getContentUri(volume), true, observer) } }

    // The folders there are now (SyncEngine.dirs). The ones that weren't watched before.
    @Synchronized fun watch(dirs: List<File>): List<File> {
        if (stopped) return emptyList()
        val want = (if (dirs.size <= MAX_DIRS) dirs else dirs.sortedBy { f -> f.path.count { it == '/' } }.take(MAX_DIRS)).associateBy { it.path }
        for (p in on.keys - want.keys) on.remove(p)?.stopWatching()
        val added = want.filter { it.key !in on }
        for ((p, f) in added) runCatching {
            on[p] = object : FileObserver(f, MASK) {
                override fun onEvent(event: Int, path: String?) {
                    if (path == null || SyncRules.ignored(path) || SyncRules.phoneClutter(path)) return
                    // A new file is told of when it's written (CLOSE_WRITE).
                    if (event and ISDIR == 0 && event and CREATE != 0) return
                    changed(File(f, path), event and ISDIR != 0)
                }
            }.also { it.startWatching() }
        }
        return added.values.toList()
    }

    // The files under root that MediaStore changed since the last call.
    fun newMedia(): List<File> {
        val now = runCatching { MediaStore.getGeneration(ctx, volume) }.getOrDefault(generation)
        if (generation < 0 || now == generation) return emptyList()
        val since = generation
        generation = now
        return runCatching {
            ctx.contentResolver.query(
                MediaStore.Files.getContentUri(volume), arrayOf(MediaStore.MediaColumns.DATA),
                "${MediaStore.MediaColumns.GENERATION_MODIFIED} > ? AND ${MediaStore.MediaColumns.DATA} >= ? AND ${MediaStore.MediaColumns.DATA} < ?",
                arrayOf("$since", root.path + "/", root.path + "0"), null, // '0' comes right after '/'
            )?.use { c -> ArrayList<File>().also { l -> while (c.moveToNext()) c.getString(0)?.let { l.add(File(it)) } } }
        }.getOrNull() ?: emptyList()
    }

    @Synchronized fun stop() {
        stopped = true
        runCatching { ctx.contentResolver.unregisterContentObserver(observer) }
        for (o in on.values) o.stopWatching()
        on.clear()
    }
}
