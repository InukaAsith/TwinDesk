// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One synced folder on this phone (docs/drive.md): the index, scanning, merging what a computer has and
// placing what comes, as the computers' shared/drive.js does it, with what a phone needs besides:
//   - Nothing here is ever taken for deleted unless the folder is there and was read: storage access
//     taken away, an SD card out, the folder gone (its .twindesk/here isn't the one the index knows) or
//     a part that couldn't be read stop the deletions, not the files.
//   - What a computer replaces or deletes moves to .twindesk/trash/ in the folder first, kept 30 days.
//     Without that move nothing is replaced. .twindesk/journal says which file is between the two moves,
//     so a phone that dies there finds it again.
//   - A folder can send only or receive only (SyncMode), with or without deletions, and leave names out
//     (SyncIgnore). Nothing is deleted anywhere because a pattern or a direction changed.
//   - The storage doesn't tell "a.txt" from "A.txt": the second is left out, and a folder whose name
//     changed only in case stays the same folder.
// No timers and no polling: SyncLink and PhoneDrive say when to scan. One thread at a time (SyncLink's).
// No Android here, so the tests run it against the real shared/drive.js.
package com.twindesk.android

import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.nio.file.DirectoryIteratorException
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.NoSuchFileException
import java.nio.file.Path
import java.nio.file.attribute.BasicFileAttributes
import java.nio.file.attribute.FileTime
import java.security.MessageDigest

class SyncEngine(
    private val me: String,
    private val meName: () -> String,
    val folder: File,
    private val indexFile: File,
    val mode: SyncMode = SyncMode.BOTH,
    private val removes: Boolean = true, // a one-way folder: deletions go across too
    private val patterns: String = "",
    private val caseless: Boolean = true,
    private val now: () -> Long = System::currentTimeMillis,
    // The next count of this phone's own changes to a file. The app adds the clock, so an index that was
    // lost or not saved in time never gives two different contents the same version.
    private val count: (Long) -> Long = { it + 1 },
    private val allowed: () -> Boolean = { true },
    private val placed: (File) -> Unit = {},
) {
    class Pull(val p: String, val h: String, val s: Long, val m: Long, val v: Map<String, Long>, val by: String, val from: Any? = null, val echo: Boolean = false)
    // What of a change came from that link just as it is now, so it needn't hear it again.
    class Echo(val from: Any?, val paths: Set<String>)
    class Merged(val pulls: List<Pull>, val deferred: Boolean)
    enum class Placed { OK, SKIPPED, RETRY }
    class Range(val e: String, val from: Long, val to: Long)
    data class Status(val files: Int, val bytes: Long, val skipped: Int, val conflicts: Int, val scanning: Boolean, val error: String)
    class Trashed(val file: File, val rel: String, val at: Long, val size: Long)

    companion object {
        const val SETTLE_MS = 2000L
        const val TRASH_MS = 30 * 86400_000L
        const val GONE = "gone" // the folder isn't the one the index knows: nothing runs until startOver()
        const val ACCESS = "access"
        const val FULL = "full"
        const val MANY = "many" // more than MAX_FILES
        private val NOFOLLOW = LinkOption.NOFOLLOW_LINKS
    }

    var echo: Echo? = null; private set // while onChanged runs
    var onChanged: (List<SyncEntry>, Range) -> Unit = { _, _ -> }
    var onSave: () -> Unit = {} // something to write to the index file: save() soon
    private val ignore = SyncIgnore(patterns)
    private val index = LinkedHashMap<String, SyncEntry>()
    private val lower = HashMap<String, String>() // caseless: a live path in lower case -> itself
    private val disk = HashMap<String, String>() // rel -> its path on disk, when that isn't rel
    private val skipped = HashSet<String>()
    private val pending = HashMap<String, Int>()
    private val theirM = HashMap<String, Long>() // SEND: the mtime of the computer's own version of a path
    private val seqOf = HashMap<String, Long>()
    private var epoch = newEpoch()
    private var seq = 0L
    private var mark = ""
    private var liveFiles = 0
    private var liveBytes = 0L
    private var copies = 0
    private var dirty = false
    private var complete = false // the folder was read once since start(): what isn't there is known
    @Volatile var started = false; private set
    @Volatile var stopping = false // a long scan ends early, and changes nothing after
    @Volatile var error = ""; private set
    @Volatile private var scanning = false
    @Volatile var status = Status(0, 0, 0, 0, false, ""); private set
    // The folders the last scan saw (SyncWatch).
    @Volatile var dirs: List<File> = emptyList(); private set
    // A name left out because another differed only in case went: the whole index is needed again.
    var wantAll = false

    private val own = File(folder, SyncRules.TMP_DIR)
    private val here = File(own, "here")
    private val journal = File(own, "journal")
    private val trash = File(own, "trash")

    private fun newEpoch() = Proto.randomHex(8)
    private fun publish() { status = Status(liveFiles, liveBytes, skipped.size, copies, scanning, error) }

    // ---- the index ----
    private fun put(e: SyncEntry) {
        drop(e.p)
        index[e.p] = e
        if (e.live) {
            liveFiles++; liveBytes += e.s
            if (SyncRules.isConflictCopy(e.p)) copies++
            if (caseless) lower[e.p.lowercase()] = e.p
        }
        dirty = true
    }

    private fun drop(p: String) {
        val o = index[p] ?: return
        if (o.live) {
            liveFiles--; liveBytes -= o.s
            if (SyncRules.isConflictCopy(p)) copies--
            if (caseless && lower[p.lowercase()] == p) lower.remove(p.lowercase())
        }
        index.remove(p)
        dirty = true
    }

    fun get(p: String) = index[p]

    // Opens the folder. False: error says why (GONE: the folder isn't there any more or is another one).
    fun start(): Boolean {
        if (started) return true
        stopping = false
        error = ""
        if (!allowed()) return fail(ACCESS)
        index.clear(); lower.clear(); disk.clear(); skipped.clear(); pending.clear(); theirM.clear(); seqOf.clear()
        liveFiles = 0; liveBytes = 0; copies = 0
        complete = false
        val was = load()
        if (was != null && index.values.any { it.live } && readHere() != mark) return fail(GONE)
        if (!own.isDirectory && !own.mkdirs()) return fail(ACCESS)
        if (mark.isEmpty() || readHere() != mark) {
            mark = Proto.randomHex(8)
            runCatching { write(here, mark) }.onFailure { return fail(ACCESS) }
        }
        recover()
        own.listFiles { f -> f.name.startsWith("dl-") }?.forEach { it.delete() }
        pruneTrash()
        if (was != null) changedRules(was)
        epoch = newEpoch()
        seq = 0
        started = true
        dirty = true
        publish()
        return true
    }

    private fun fail(why: String): Boolean { error = why; publish(); return false }

    // Closed: what is known is written.
    fun stop() {
        stopping = true
        if (started) save()
        started = false
        scanning = false
        publish()
    }

    // The folder was gone and the person goes on: a new start, as with a new folder (nothing is deleted
    // anywhere: what the computers have comes, what is here goes).
    fun startOver() { indexFile.delete(); error = ""; mark = ""; started = false }

    private fun readHere() = runCatching { here.readText().trim() }.getOrDefault("")
    private fun healthy(): Boolean {
        if (!allowed()) { error = ACCESS; return false }
        if (readHere() != mark) { error = GONE; return false }
        if (error == ACCESS || error == GONE) error = ""
        return true
    }

    private fun write(f: File, text: String) = FileOutputStream(f).use { it.write(text.toByteArray()); it.fd.sync() }

    private class Was(val mode: SyncMode, val patterns: String)
    private fun load(): Was? {
        mark = ""
        return try {
            indexFile.bufferedReader().use { r ->
                val o = JSONObject(r.readLine() ?: return null)
                if (o.optInt("v") != 1 || o.optString("folder") != folder.path) return null // another folder: start over
                var n = 0
                while (true) {
                    val l = r.readLine() ?: break
                    if (l.isEmpty()) continue
                    SyncEntry.stored(JSONObject(l))?.let { put(it); n++ }
                }
                if (n != o.optInt("n")) throw IOException("cut short")
                mark = o.optString("here")
                Was(SyncMode.of(o.optString("mode")), o.optString("ignore"))
            }
        } catch (e: Exception) {
            for (p in index.keys.toList()) drop(p)
            null
        }
    }

    // One line per entry; a new file, then renamed over the old one.
    fun save() {
        if (!dirty) return
        val tmp = File(indexFile.path + ".tmp")
        try {
            indexFile.parentFile?.mkdirs()
            FileOutputStream(tmp).use { out ->
                val w = out.bufferedWriter()
                w.write(JSONObject().put("v", 1).put("folder", folder.path).put("here", mark).put("mode", mode.id).put("ignore", patterns).put("n", index.size).toString())
                w.write("\n")
                for (e in index.values) { w.write(e.stored().toString()); w.write("\n") }
                w.flush()
                out.fd.sync()
            }
            Files.move(tmp.toPath(), indexFile.toPath(), java.nio.file.StandardCopyOption.REPLACE_EXISTING)
            dirty = false
        } catch (e: Exception) {
            error = e.message ?: "index"
        }
    }

    // The direction or the patterns changed since the index was written.
    private fun changedRules(was: Was) {
        val old = SyncIgnore(was.patterns)
        for (e in index.values.toList()) {
            // Left out until now: whatever happened to it meanwhile wasn't a deletion.
            if (was.patterns != patterns && !e.d && old.matches(e.p) && !left(e.p) && missing(e.p)) put(e.copy(x = true, u = false))
            if (was.mode == mode) continue
            val c = index[e.p] ?: continue
            if (mode == SyncMode.RECEIVE) { if (c.x) drop(c.p) } // comes back, as everything the computer has
            else if (c.u && !c.x) put(bumped(c)) // a change here nobody was told: now they are
        }
        if (mode == SyncMode.RECEIVE && was.patterns != patterns) for (e in index.values.toList()) if (e.x && old.matches(e.p)) drop(e.p)
    }

    private fun bump(v: Map<String, Long>) = LinkedHashMap(v).also { it[me] = count(v[me] ?: 0L) }
    private fun bumped(e: SyncEntry) = e.copy(v = bump(e.v), by = me, u = false, x = false)
    private fun left(rel: String) = SyncRules.phoneClutter(rel) || ignore.matches(rel)

    // ---- files ----
    fun file(rel: String) = File(folder, disk[rel] ?: rel)

    private fun stat(f: File): BasicFileAttributes? = try {
        Files.readAttributes(f.toPath(), BasicFileAttributes::class.java, NOFOLLOW)
    } catch (e: NoSuchFileException) { null }
    private fun mtime(a: BasicFileAttributes) = a.lastModifiedTime().toMillis()
    private fun same(a: BasicFileAttributes, e: SyncEntry) = a.size() == e.s && mtime(a) == e.m

    // Really not there (not: couldn't look).
    private fun missing(rel: String) = try { stat(file(rel)) == null } catch (e: Exception) { false }

    // Every part of rel is a folder or file of its own, not a link that leads somewhere else.
    private fun within(rel: String): Boolean {
        var at = folder
        for (part in (disk[rel] ?: rel).split('/')) {
            at = File(at, part)
            val a = try { stat(at) } catch (e: Exception) { return false } ?: return true
            if (a.isSymbolicLink) return false
        }
        return true
    }

    private fun hash(f: File): String {
        val md = MessageDigest.getInstance("SHA-256")
        val buf = ByteArray(256 * 1024)
        FileInputStream(f).use { i ->
            while (true) {
                if (stopping) throw IOException("stopped")
                val n = i.read(buf)
                if (n < 0) break
                md.update(buf, 0, n)
            }
        }
        return md.digest().hex()
    }

    private enum class Look { OK, BUSY, ODD }

    // What is at rel now, taken into the index. BUSY: still being written, look again later.
    private fun look(rel: String, f: File, a: BasicFileAttributes, changed: MutableList<SyncEntry>): Look {
        if (!a.isRegularFile) return Look.ODD
        val L = index[rel]
        val m = mtime(a)
        if (L != null && L.live && same(a, L)) return Look.OK
        if (Math.abs(now() - m) < SETTLE_MS) return Look.BUSY
        val h: String
        try {
            h = hash(f)
            val b = stat(f)
            if (b == null || b.size() != a.size() || mtime(b) != m) return Look.BUSY // written meanwhile
        } catch (e: Exception) { return Look.BUSY }
        if (L != null && !L.d && L.h == h) { put(L.copy(s = a.size(), m = m, x = false)); return Look.OK } // touched, or back as it was
        val e = SyncEntry(rel, a.size(), m, h, false, L?.v ?: emptyMap(), me, u = true)
        if (mode == SyncMode.RECEIVE) { put(e); return Look.OK } // stays here
        val t = theirM[rel] ?: 0L
        val out = bumped(e).copy(pm = if (mode == SyncMode.SEND && t >= m) t + 1 else 0L)
        put(out)
        changed.add(out)
        return Look.OK
    }

    // A file of the index that isn't there any more.
    private fun gone(L: SyncEntry, changed: MutableList<SyncEntry>) {
        if (mode == SyncMode.RECEIVE || (mode == SyncMode.SEND && !removes)) return put(L.copy(x = true, u = false))
        val e = SyncEntry(L.p, 0, now(), "", true, bump(L.v), me)
        put(e)
        changed.add(e)
        freed(L.p)
    }

    private fun freed(rel: String) {
        if (!caseless || skipped.isEmpty()) return
        val l = rel.lowercase()
        if (skipped.removeAll { it != rel && it.lowercase() == l }) wantAll = true
    }

    // The path the index knows a file on disk by.
    private fun relOf(relDisk: String): String {
        val rel = SyncRules.nfc(relDisk)
        if (!caseless || index[rel]?.live == true) return rel
        val other = lower[rel.lowercase()] ?: return rel
        // Only the folder's name changed its case: the same file. The file's own name: a rename.
        return if (other.substringAfterLast('/') == rel.substringAfterLast('/')) other else rel
    }

    // ---- scanning: what changed here ----
    // Size and time first; only a file that differs from the index is read. only: just these folders (an
    // event named them) and folders new in them; null: the whole folder (a computer connected, Sync now).
    // Whatever is left out of a part of it is never taken for deleted. True when something was still being
    // written (busyDirs): scan those again in a while.
    fun scan(only: Collection<File>? = null): Boolean {
        if (!started || !healthy()) { publish(); return false }
        val whole = only == null || !complete // the first time all of it
        val at = if (whole) listOf(folder to "") else only.mapNotNull { d ->
            if (d.path == folder.path) folder to ""
            else d.path.removePrefix(folder.path + File.separator).takeIf { it != d.path }?.replace(File.separatorChar, '/')?.let { d to it }
        }.distinctBy { it.second }.filter { (_, rel) ->
            rel.isEmpty() || (rel.split('/').none { SyncRules.ignored(it) || SyncRules.phoneClutter(it) } && !ignore.matches(rel, true) && within(rel))
        }
        if (at.isEmpty()) return false
        val known = if (whole) emptySet() else dirs.mapTo(HashSet()) { it.path }
        val walked = HashSet<String>() // the folders read, as the index may name them
        busyDirs = emptySet()
        scanning = true
        if (error != FULL) error = ""
        publish()
        val changed = ArrayList<SyncEntry>()
        val busy = HashSet<File>()
        try {
            val seen = HashSet<String>()
            val unread = ArrayList<String>()
            val seenDirs = ArrayList<File>()
            var partial = false
            var n = 0
            class Found(val rel: String, val relDisk: String, val f: File, val a: BasicFileAttributes)
            val files = ArrayList<Found>()
            val listed = HashSet<String>()
            fun walk(dir: File, relDir: String, depth: Int) {
                if (depth > SyncRules.MAX_DEPTH || partial || !walked.add(dirKey(SyncRules.nfc(relDir)))) return
                seenDirs.add(dir)
                val subs = ArrayList<Pair<File, String>>()
                try {
                    Files.newDirectoryStream(dir.toPath()).use { s ->
                        for (p: Path in s) {
                            if (stopping) { partial = true; return }
                            val name = p.fileName.toString()
                            if (SyncRules.ignored(name) || SyncRules.phoneClutter(name)) continue
                            val f = File(dir, name)
                            val relDisk = if (relDir.isEmpty()) name else "$relDir/$name"
                            val a = try { stat(f) } catch (e: Exception) { unread.add(SyncRules.nfc(relDisk)); null } ?: continue
                            if (a.isDirectory) { listed.add(dirKey(SyncRules.nfc(relDisk))); if (!ignore.matches(SyncRules.nfc(relDisk), true) && f.path !in known) subs.add(f to relDisk) }
                            else if (a.isRegularFile) {
                                if (++n > SyncRules.MAX_FILES) { partial = true; error = MANY; return }
                                files.add(Found(relOf(relDisk), relDisk, f, a))
                            }
                        }
                    }
                } catch (e: NoSuchFileException) {
                    if (relDir.isEmpty()) partial = true // (another: gone, its files with it)
                } catch (e: DirectoryIteratorException) {
                    unread.add(SyncRules.nfc(relDir))
                } catch (e: IOException) {
                    unread.add(SyncRules.nfc(relDir))
                } catch (e: SecurityException) {
                    unread.add(SyncRules.nfc(relDir))
                }
                for ((f, r) in subs) walk(f, r, depth + 1)
            }
            for ((d, rel) in at) walk(d, rel, if (rel.isEmpty()) 1 else rel.count { it == '/' } + 2)
            if ("" in unread) partial = true
            for (x in files) seen.add(x.rel)
            // Deletions first: the others then see a name whose case changed as gone, then new.
            if (!partial && healthy()) {
                for (L in index.values.toList()) {
                    if (!L.live || L.p in seen || L.p in pending || (!whole && !covered(L.p, walked, listed)) || left(L.p)) continue
                    if (unread.any { L.p == it || L.p.startsWith("$it/") }) continue
                    val there = caseless && lowerSeen(files.size, seen, L.p)
                    if (!there && !missing(L.p)) continue
                    gone(L, changed)
                }
            }
            for (x in files) {
                if (stopping) break
                if (SyncRules.cleanRel(x.rel) == null || left(x.rel) || x.rel in pending) continue
                if (x.rel != x.relDisk) disk[x.rel] = x.relDisk else disk.remove(x.rel)
                if (look(x.rel, x.f, x.a, changed) == Look.BUSY) busy.add(x.f.parentFile!!)
            }
            if (whole) dirs = seenDirs
            else if (seenDirs.any { it.path !in known }) dirs = (dirs + seenDirs).distinctBy { it.path }
            busyDirs = busy
            if (!stopping && (!partial || error == MANY)) complete = true
        } finally {
            seenLower = null
            scanning = false
            tell(changed)
        }
        return busy.isNotEmpty() && !stopping
    }
    var busyDirs: Set<File> = emptySet(); private set

    // f is as the index has it: an event about it (this engine's own work, mostly) means nothing to do.
    fun unchanged(f: File): Boolean {
        val rel = relOf(f.path.removePrefix(folder.path + File.separator).takeIf { it != f.path }?.replace(File.separatorChar, '/') ?: return false)
        val a = try { stat(f) } catch (e: Exception) { return false }
        val L = index[rel]
        return if (a == null) L?.live != true && dirs.none { it.path == f.path } else a.isRegularFile && L != null && L.live && same(a, L)
    }

    private fun dirKey(rel: String) = if (caseless) rel.lowercase() else rel

    // Whether a scan of these folders can tell that rel went: its own folder was read, or a folder above it
    // was and no longer has the next one on the way. (gone() still looks at the file itself first.)
    private fun covered(rel: String, walked: Set<String>, listed: Set<String>): Boolean {
        val k = dirKey(rel)
        var end = k.lastIndexOf('/')
        if ((if (end < 0) "" else k.substring(0, end)) in walked) return true
        while (end > 0) {
            val d = k.substring(0, end)
            end = d.lastIndexOf('/')
            if ((if (end < 0) "" else d.substring(0, end)) in walked) return d !in listed
        }
        return false
    }

    // Whether a file seen on disk has this path in another case (made once per scan, only when needed).
    private var seenLower: Set<String>? = null
    private fun lowerSeen(n: Int, seen: Set<String>, rel: String): Boolean {
        if (n == 0) return false
        val s = seenLower ?: seen.mapTo(HashSet(n * 2)) { it.lowercase() }.also { seenLower = it }
        return rel.lowercase() in s
    }

    private fun tell(changed: List<SyncEntry>, from: Echo? = null) {
        if (dirty) onSave()
        if (changed.isNotEmpty() && mode != SyncMode.RECEIVE) {
            val n = seq
            for (e in changed) seqOf[e.p] = ++seq
            echo = from
            onChanged(changed, Range(epoch, n, seq))
            echo = null
        }
        publish()
    }

    // ---- for a computer that connects ----
    fun cursor() = epoch to seq
    private fun shown(e: SyncEntry) = mode != SyncMode.RECEIVE && !e.u && !e.x && e.p !in skipped && !left(e.p)
    fun entries(since: Long = -1): List<SyncEntry> =
        index.values.filter { shown(it) && (since < 0 || (seqOf[it.p] ?: 0L) > since) }.sortedBy { !it.d }

    // ---- merging: what a computer has ----
    fun merge(remote: List<SyncEntry>, peerName: String = "", from: Any? = null): Merged {
        if (remote.isEmpty()) return Merged(emptyList(), !started || !complete)
        merging = from
        if (!started || !complete || !healthy()) { publish(); return Merged(emptyList(), true) }
        val pulls = ArrayList<Pull>()
        val changed = ArrayList<SyncEntry>()
        var deferred = false
        try {
            for (R in if (caseless) remote.sortedBy { !it.d } else remote) {
                if (stopping) { deferred = true; break }
                try { if (!one(R, pulls, changed)) deferred = true } catch (e: Exception) {
                    error = e.message ?: e.toString()
                    deferred = true
                }
            }
        } finally {
            val told = if (changed.isEmpty()) emptyMap() else remote.associate { it.p to it.v }
            merging = null
            tell(changed, Echo(from, changed.filter { it.v == told[it.p] }.mapTo(HashSet()) { it.p }))
        }
        return Merged(pulls, deferred)
    }

    // False: left for later.
    private fun one(R: SyncEntry, pulls: MutableList<Pull>, changed: MutableList<SyncEntry>): Boolean {
        val p = R.p
        if (left(p)) return true
        if (!SyncRules.holdable(p)) { if (!R.d) skipped.add(p); return true }
        var L = index[p]
        val c0 = L?.let { SyncRules.cmp(R.v, it.v) }
        if ((c0 == Ver.EQ || c0 == Ver.LT) && !(L!!.x && mode == SyncMode.BOTH)) return true
        // What is here first, so that a change made a moment ago counts.
        if (p !in pending) {
            val a = stat(file(p))
            if (a == null) { if (L != null && L.live) gone(L, changed) }
            else {
                if (L?.live != true && caseless) {
                    val o = lower[p.lowercase()]
                    if (o != null && o != p && !R.d) { skipped.add(p); return true } // the same name in another case is here
                }
                when (look(p, file(p), a, changed)) {
                    Look.BUSY -> return mode == SyncMode.SEND // nothing comes in anyway
                    Look.ODD -> { if (!R.d) skipped.add(p); return true }
                    Look.OK -> Unit
                }
            }
            L = index[p]
        }
        if (!R.d) theirM[p] = R.m
        return when (mode) {
            SyncMode.SEND -> { send(R, L, changed); true }
            SyncMode.RECEIVE -> { receive(R, L, pulls); true }
            SyncMode.BOTH -> { both(R, L, pulls, changed); true }
        }
    }

    // As shared/drive.js _merge.
    private fun both(R: SyncEntry, L: SyncEntry?, pulls: MutableList<Pull>, changed: MutableList<SyncEntry>) {
        fun set(e: SyncEntry) { put(e); changed.add(e) }
        if (L == null) { if (R.d) set(R) else pulls.add(pull(R, R.v)); return }
        val both = SyncRules.merge(L.v, R.v)
        if (L.x) { if (R.d) set(R.copy(v = both)) else pulls.add(pull(R, both)); return } // not here, nobody was told: it comes back
        val c = SyncRules.cmp(R.v, L.v)
        if (c == Ver.EQ || c == Ver.LT) return
        if (c == Ver.GT) {
            if (R.d) { if (!L.d) toTrash(R.p); set(R) }
            else if (!L.d && L.h == R.h) set(R.copy(s = L.s, m = L.m))
            else pulls.add(pull(R, R.v))
            return
        }
        // a conflict: both changed it
        when {
            R.d && L.d -> set(L.copy(v = both))
            R.d -> set(L.copy(v = bump(both), by = me)) // deleted there, edited here: the edit stays, and now it's newer
            L.d -> pulls.add(pull(R, both)) // deleted here, edited there: theirs comes back
            L.h == R.h -> set(L.copy(v = both))
            SyncRules.wins(R.m, R.by, L.told, L.by) -> { keepAsConflict(R.p, changed); pulls.add(pull(R, both)) }
            // ours wins: the other device keeps its copy as the conflict and takes ours
        }
    }

    // Phone to computer only: nothing of theirs changes a file here.
    private fun send(R: SyncEntry, L: SyncEntry?, changed: MutableList<SyncEntry>) {
        if (L == null || L.x) return
        val c = SyncRules.cmp(R.v, L.v)
        if (c == Ver.EQ || c == Ver.LT) return
        val both = SyncRules.merge(L.v, R.v)
        when {
            R.d && L.d -> put(L.copy(v = both))
            // Removed there: it stays here, and isn't sent back until it changes (or the folder goes both ways).
            R.d && c == Ver.GT -> put(L.copy(v = both, u = true))
            R.d -> bumped(L.copy(v = both)).let { put(it); changed.add(it) } // removed there, edited here: the edit goes
            L.d -> Unit // removed here, edited there: theirs stays there
            L.h == R.h -> put(L.copy(v = both, u = false, pm = 0))
            c == Ver.GT || L.u -> Unit // edited there: stays there
            // Both edited, and theirs would win: ours is told as the later one, so the computer keeps its
            // own as the conflict copy and takes ours.
            SyncRules.wins(R.m, R.by, L.told, L.by) -> L.copy(pm = R.m + 1).let { put(it); changed.add(it) }
        }
    }

    // Computer to phone only: nothing here is told, and what was changed here is kept beside theirs.
    private fun receive(R: SyncEntry, L: SyncEntry?, pulls: MutableList<Pull>) {
        if (L == null) { if (R.d) put(R) else pulls.add(pull(R, R.v)); return }
        val c = SyncRules.cmp(R.v, L.v)
        if (c == Ver.EQ || c == Ver.LT) return
        val both = SyncRules.merge(L.v, R.v)
        when {
            R.d && !L.live -> put(R.copy(v = both))
            R.d -> if (removes && !L.u && c == Ver.GT) { toTrash(R.p); put(R) } else put(L.copy(v = both, u = true)) // kept here
            !L.live -> pulls.add(pull(R, both))
            L.h == R.h -> put(L.copy(v = both, u = false))
            L.u || c == Ver.CC -> {
                if (!L.u && !SyncRules.wins(R.m, R.by, L.m, L.by)) return // two computers disagree: the winner is here
                keepAsConflict(R.p, null)
                pulls.add(pull(R, both))
            }
            else -> pulls.add(pull(R, both))
        }
    }

    private var merging: Any? = null // the link whose entries these are
    private fun pull(R: SyncEntry, v: Map<String, Long>): Pull {
        pending[R.p] = (pending[R.p] ?: 0) + 1
        return Pull(R.p, R.h, R.s, R.m, v, R.by, merging, v == R.v)
    }

    // A download that won't come: the file may be looked at again.
    fun release(x: Pull) {
        val n = (pending[x.p] ?: 0) - 1
        if (n > 0) pending[x.p] = n else pending.remove(x.p)
    }

    // ---- the trash ----
    private var trashN = 0
    private fun trashPlace(rel: String): File = File(File(trash, "${now()}-${++trashN}-${Proto.randomHex(2)}"), rel)

    private fun moveToTrash(rel: String, to: File = trashPlace(rel)): File {
        val parent = to.parentFile!!
        if (!parent.isDirectory && !parent.mkdirs()) throw IOException("no trash")
        Files.move(file(rel).toPath(), to.toPath())
        return to
    }

    private fun toTrash(rel: String) {
        if (!within(rel)) return
        val f = file(rel)
        if (stat(f) == null) return
        moveToTrash(rel)
        freed(rel)
        prune(f.parentFile)
    }

    // Folders a deletion emptied go too (never the synced folder itself).
    private fun prune(from: File?) {
        var d = from
        while (d != null && d.path.startsWith(folder.path + File.separator)) {
            val left = d.list() ?: return
            if (left.any { it != ".DS_Store" }) return
            File(d, ".DS_Store").delete()
            if (!d.delete()) return
            d = d.parentFile
        }
    }

    fun trashed(): List<Trashed> = (trash.listFiles() ?: emptyArray()).sortedByDescending { it.name.split('-').getOrNull(1)?.toIntOrNull() ?: 0 }.flatMap { box ->
        val at = box.name.substringBefore('-').toLongOrNull() ?: 0L
        box.walkTopDown().filter { it.isFile }.map { Trashed(it, it.relativeTo(box).invariantSeparatorsPath, at, it.length()) }.toList()
    }.sortedByDescending { it.at }

    // Back where it was; beside what is there now under another name.
    fun restore(t: Trashed): Boolean {
        if (!healthy() || !t.file.isFile) return false
        val base = t.rel.substringAfterLast('/')
        val dot = base.lastIndexOf('.').let { if (it > 0) it else base.length }
        var to = File(folder, t.rel)
        var i = 1
        while (to.exists()) to = File(File(folder, t.rel).parentFile, base.substring(0, dot) + " (restored${if (i > 1) " $i" else ""})" + base.substring(dot)).also { i++ }
        return runCatching {
            to.parentFile?.mkdirs()
            Files.move(t.file.toPath(), to.toPath())
            // Newer than what replaced it: a file taken back is a change made here now.
            runCatching { Files.setLastModifiedTime(to.toPath(), FileTime.fromMillis(now() - SETTLE_MS)) }
            boxOf(t.file)?.takeIf { b -> b.walkTopDown().none { it.isFile } }?.deleteRecursively()
            placed(to)
        }.isSuccess
    }

    private fun boxOf(f: File): File? { var d: File? = f.parentFile; while (d != null && d.parentFile != trash) d = d.parentFile; return d }

    fun emptyTrash() { trash.deleteRecursively() }
    private fun pruneTrash() {
        for (b in trash.listFiles() ?: return) if (now() - (b.name.substringBefore('-').toLongOrNull() ?: continue) > TRASH_MS) b.deleteRecursively()
    }

    private fun keepAsConflict(rel: String, changed: MutableList<SyncEntry>?) {
        if (!within(rel)) throw IOException("a link")
        var name = SyncRules.conflictName(rel, meName(), now())
        var i = 2
        while (File(folder, name).exists()) name = SyncRules.conflictName(rel, "${meName()} ${i++}", now())
        val L = index[rel]
        val to = File(folder, name)
        Files.move(file(rel).toPath(), to.toPath())
        placed(to)
        // A new file here: the others hear of it now (a folder that only receives keeps it to itself).
        val a = stat(to) ?: return
        if (L != null && L.live && same(a, L)) {
            val e = SyncEntry(SyncRules.nfc(name), a.size(), mtime(a), L.h, false, emptyMap(), me, u = true)
            if (changed == null) put(e) else bumped(e).let { put(it); changed.add(it) }
        }
    }

    // ---- downloads ----
    fun tempFile() = File(own, "dl-" + Proto.randomHex(8))

    // A download finished at tmp (its bytes on the disk): checked and put in place, or thrown away.
    fun adopt(x: Pull, tmp: File): Placed = try {
        place(x, tmp)
    } catch (e: Exception) {
        error = e.message ?: e.toString()
        Placed.RETRY
    } finally {
        release(x)
        runCatching { tmp.delete() } // moved away when it was placed
        publish()
    }

    private fun place(x: Pull, tmp: File): Placed {
        if (!started || stopping || !healthy()) return Placed.RETRY
        if (hash(tmp) != x.h) return Placed.RETRY
        val L = index[x.p]
        if (L != null) {
            val c = SyncRules.cmp(x.v, L.v)
            if (c == Ver.LT || (c == Ver.EQ && !L.x)) return Placed.OK // something as new came in meanwhile
            if (c == Ver.CC) return Placed.RETRY // changed here meanwhile: merged again
        }
        if (!within(x.p)) { skipped.add(x.p); return Placed.SKIPPED }
        val f = file(x.p)
        val st = stat(f)
        // A file there that isn't the one the index knows: written here and not looked at yet.
        if (st != null && !(L != null && L.live && !L.u && st.isRegularFile && same(st, L))) return Placed.RETRY
        if (clash(x.p, f)) { skipped.add(x.p); return Placed.SKIPPED }
        val dir = f.parentFile!!
        if (!dir.isDirectory && !dir.mkdirs()) return Placed.RETRY
        if (x.m > 0) runCatching { Files.setLastModifiedTime(tmp.toPath(), FileTime.fromMillis(x.m)) }
        var old: File? = null
        if (st != null) {
            old = trashPlace(x.p)
            write(journal, JSONObject().put("at", f.path).put("old", old.path).toString())
            moveToTrash(x.p, old)
        }
        try {
            Files.move(tmp.toPath(), f.toPath())
        } catch (e: Exception) {
            if (old != null && stat(f) == null) Files.move(old.toPath(), f.toPath()) // back as it was
            throw e
        } finally {
            if (st != null) journal.delete()
        }
        val a = stat(f) ?: return Placed.RETRY
        skipped.remove(x.p)
        val e = SyncEntry(x.p, a.size(), mtime(a), x.h, false, x.v, x.by)
        put(e)
        placed(f)
        tell(listOf(e), if (x.echo) Echo(x.from, setOf(e.p)) else null) // passed on: a computer that only this phone meets gets it from here
        return Placed.OK
    }

    // The phone stopped between moving the old file away and putting the new one there: the old one back.
    private fun recover() {
        val o = runCatching { JSONObject(journal.readText()) }.getOrNull()
        if (o != null) {
            val at = File(o.optString("at"))
            val old = File(o.optString("old"))
            if (at.path.startsWith(folder.path + File.separator) && old.isFile && !at.exists()) runCatching { at.parentFile?.mkdirs(); Files.move(old.toPath(), at.toPath()) }.onFailure { return }
        }
        journal.delete()
    }

    // The storage has this name in another case already.
    private fun clash(rel: String, f: File): Boolean {
        if (!caseless) return false
        val base = f.name
        return f.parentFile?.list()?.any { it != base && SyncRules.nfc(it) != rel.substringAfterLast('/') && SyncRules.nfc(it).equals(SyncRules.nfc(base), ignoreCase = true) } == true
    }

    // ---- serving a computer ----
    // The file at rel when it's still the version with hash h, else null.
    fun open(rel: String, h: String): File? {
        if (!started || !allowed()) return null
        val p = SyncRules.cleanRel(rel) ?: return null
        val L = index[p] ?: return null
        if (!shown(L) || L.d || L.h != h || !within(p)) return null
        val f = file(p)
        val a = try { stat(f) } catch (e: Exception) { null } ?: return null
        return if (same(a, L)) f else null
    }

    fun room(size: Long) = folder.usableSpace.let { it == 0L || it > size + 64L * 1024 * 1024 }.also { if (!it) error = FULL else if (error == FULL) error = ""; publish() }

    // Copies kept beside a file both sides changed, newest first.
    fun conflicts(): List<File> = index.values.filter { it.live && SyncRules.isConflictCopy(it.p) }.sortedByDescending { it.m }.map { file(it.p) }
}
