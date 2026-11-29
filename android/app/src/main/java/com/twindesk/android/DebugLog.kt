// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This app's own log, for the computers' Debug (docs/debug.md, shared/phone-debug.js there): what this
// process writes to logcat (every tag, its crashes too) kept in files of its own from when it starts,
// rotated (logcat -f -r -n), so any computer of the mesh can read it later through the computer this
// phone is connected to, whichever that is. An app reads only its own logcat: nothing of other apps.
//   phone.dbg {req, op: "files"}                    → phone.dbg.res {req, files: [{name, size}]}
//   phone.dbg {req, op: "read", name, from, len}    → phone.dbg.res {req, data (base64), size}
//   (else)                                          → phone.dbg.res {req, error}
package com.twindesk.android

import android.util.Base64
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.RandomAccessFile

class DebugLog(core: Core) : Feature(core) {
    private val dir = File(core.ctx.filesDir, "logs")

    init {
        core.bg.execute { start() }
    }

    // logcat of this process into TwinDesk.log (TwinDesk.log.1 the one before). An earlier process's
    // logcat (the app was killed, its child wasn't) goes first: it writes nothing more, but holds the file.
    private fun start() {
        runCatching {
            dir.mkdirs()
            val pidFile = File(dir, "logcat.pid")
            pidFile.takeIf { it.exists() }?.readText()?.trim()?.toIntOrNull()?.let { runCatching { android.os.Process.killProcess(it) } }
            val p = ProcessBuilder(
                "logcat", "-v", "threadtime", "--pid=${android.os.Process.myPid()}",
                "-f", File(dir, NAME).path, "-r", "$FILE_KB", "-n", "$COUNT",
            ).redirectErrorStream(true).start()
            runCatching { p.javaClass.getDeclaredField("pid").apply { isAccessible = true }.getInt(p) }.getOrNull()
                ?.let { pidFile.writeText(it.toString()) }
            Log.i("TwinDesk", "debug: this app's log in ${dir.path}")
        }.onFailure { Log.w("TwinDesk", "debug: no log file", it) }
    }

    override fun onMessage(t: String, m: JSONObject): Boolean {
        if (t != "phone.dbg") return false
        val req = m.optString("req").take(64)
        if (req.isEmpty()) return true
        core.bg.execute {
            val res = runCatching { answer(m) }.getOrElse { JSONObject().put("error", (it.message ?: "failed").take(200)) }
            core.send(res.put("t", "phone.dbg.res").put("req", req))
        }
        return true
    }

    private fun answer(m: JSONObject): JSONObject = when (m.optString("op")) {
        "files" -> JSONObject().put("files", JSONArray().apply {
            for (f in logs()) put(JSONObject().put("name", f.name).put("size", f.length()))
        })
        "read" -> {
            val f = logs().firstOrNull { it.name == m.optString("name") } ?: throw IllegalArgumentException("no such log")
            val size = f.length()
            val from = m.optLong("from", 0).coerceIn(0, size)
            val len = m.optLong("len", PIECE.toLong()).coerceIn(0, minOf(PIECE.toLong(), size - from)).toInt()
            val buf = ByteArray(len)
            var n = 0
            RandomAccessFile(f, "r").use { r ->
                r.seek(from)
                while (n < len) { val k = r.read(buf, n, len - n); if (k < 0) break; n += k }
            }
            JSONObject().put("size", size).put("data", Base64.encodeToString(buf, 0, n, Base64.NO_WRAP))
        }
        else -> throw IllegalArgumentException("unknown op")
    }

    // TwinDesk.log, then the older ones (TwinDesk.log.1 …), as logcat rotates them.
    private fun logs(): List<File> = (dir.listFiles() ?: emptyArray())
        .filter { it.isFile && (it.name == NAME || Regex("^${Regex.escape(NAME)}\\.\\d$").matches(it.name)) }
        .sortedBy { it.name }

    companion object {
        const val NAME = "TwinDesk.log"
        const val FILE_KB = 2048 // each file, before logcat rotates it
        const val COUNT = 2 // the older files kept
        const val PIECE = 256 * 1024 // bytes of a read, at most
    }
}
