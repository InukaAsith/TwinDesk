// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// SyncEngine.kt on its own: what must never delete or lose a file, and the ignore patterns.
package com.twindesk.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class SyncEngineTest {
    @get:Rule val tmp = TemporaryFolder()
    private var clock = System.currentTimeMillis() + 60000
    private val told = ArrayList<SyncEntry>()
    private val folder by lazy { File(tmp.root, "Drive") }
    private var allowed = true

    private fun engine(mode: SyncMode = SyncMode.BOTH, removes: Boolean = true, patterns: String = "", caseless: Boolean = true) =
        SyncEngine("me", { "Phone" }, folder, File(tmp.root, "i"), mode, removes, patterns, caseless, { clock }, allowed = { allowed }).also { it.onChanged = { l, _ -> told.addAll(l) } }
    private fun write(rel: String, text: String, ago: Long = 10000) = File(folder, rel).apply { parentFile!!.mkdirs(); writeText(text); setLastModified(clock - ago) }
    private fun read(rel: String) = File(folder, rel).takeIf { it.isFile }?.readText()
    private fun sha(t: String) = Proto.sha256(t.toByteArray()).hex()
    private fun theirs(p: String, text: String?, v: Map<String, Long>, m: Long = clock - 5000) = SyncEntry(p, (text ?: "").length.toLong(), m, text?.let(::sha) ?: "", text == null, v, "pc")
    private fun give(e: SyncEngine, r: SyncEntry, text: String?): SyncEngine.Placed? {
        val p = e.merge(listOf(r), "PC").pulls.firstOrNull() ?: return null
        return e.adopt(p, e.tempFile().apply { writeText(text!!) })
    }
    private fun names() = folder.walkTopDown().onEnter { it.name != ".twindesk" }.filter { it.isFile }.map { it.relativeTo(folder).invariantSeparatorsPath }.toList().sorted()

    @Test fun aFolderThatWentDeletesNothing() {
        val e = engine()
        assertTrue(e.start())
        write("a.txt", "a"); write("d/b.txt", "b")
        e.scan()
        assertEquals(2, told.size)
        told.clear()
        // The whole folder gone (an SD card out, removed in a file manager).
        folder.renameTo(File(tmp.root, "away"))
        e.scan()
        assertTrue(told.isEmpty()); assertEquals(SyncEngine.GONE, e.error)
        // Made again, empty: still not the one the index knows.
        folder.mkdirs(); File(folder, ".twindesk").mkdirs()
        e.scan()
        assertTrue(told.isEmpty()); assertEquals(SyncEngine.GONE, e.error)
        assertTrue(e.merge(listOf(theirs("a.txt", null, mapOf("me" to 1L, "pc" to 1L)))).deferred)
        e.stop()
        val e2 = engine()
        assertFalse(e2.start()); assertEquals(SyncEngine.GONE, e2.error)
        // Back: everything as it was.
        folder.deleteRecursively(); File(tmp.root, "away").renameTo(folder)
        val e3 = engine()
        assertTrue(e3.start()); e3.scan()
        assertTrue(told.isEmpty()); assertEquals("", e3.error); assertEquals(2, e3.status.files)
    }

    @Test fun startingOverDeletesNothing() {
        val e = engine(); e.start(); write("a.txt", "a"); e.scan(); e.stop(); told.clear()
        folder.deleteRecursively()
        val e2 = engine()
        assertFalse(e2.start())
        e2.startOver()
        assertTrue(e2.start()); e2.scan()
        assertTrue(told.isEmpty())
        assertEquals(1, e2.merge(listOf(theirs("a.txt", "a", mapOf("me" to 1L)))).pulls.size)
    }

    @Test fun storageAccessTakenAwayDeletesNothing() {
        val e = engine(); e.start(); write("a.txt", "a"); e.scan(); told.clear()
        allowed = false
        File(folder, "a.txt").delete() // what a phone without access sees
        e.scan()
        assertTrue(told.isEmpty()); assertEquals(SyncEngine.ACCESS, e.error)
        assertTrue(e.merge(listOf(theirs("a.txt", "new", mapOf("me" to 1L, "pc" to 1L)))).deferred)
        allowed = true
        write("a.txt", "a", 10000)
        e.scan()
        assertTrue(told.none { it.d })
    }

    @Test fun aDamagedIndexIsANewStart() {
        val e = engine(); e.start(); write("a.txt", "a"); write("b.txt", "b"); e.scan(); e.stop(); told.clear()
        val i = File(tmp.root, "i")
        i.writeText(i.readText().dropLast(40))
        File(folder, "a.txt").delete()
        val e2 = engine(); assertTrue(e2.start()); e2.scan()
        assertTrue("no deletion from an index cut short", told.none { it.d })
        assertEquals(listOf("b.txt"), names())
    }

    @Test fun replacedAndDeletedFilesGoToTheTrash() {
        val e = engine(); e.start(); write("d/a.txt", "one"); e.scan()
        assertEquals(SyncEngine.Placed.OK, give(e, theirs("d/a.txt", "two", mapOf("me" to 1L, "pc" to 1L)), "two"))
        assertEquals("two", read("d/a.txt"))
        assertEquals("one", e.trashed().single().file.readText())
        clock += 60000
        give(e, theirs("d/a.txt", null, mapOf("me" to 1L, "pc" to 2L)), null)
        assertNull(read("d/a.txt")); assertFalse(File(folder, "d").exists()); assertTrue(folder.isDirectory)
        assertEquals(listOf("two", "one"), e.trashed().map { it.file.readText() })
        assertTrue(e.restore(e.trashed()[0]))
        assertEquals("two", read("d/a.txt"))
        told.clear(); clock += 60000; e.scan()
        assertEquals(3L, told.single().v["pc"]!! + told.single().v["me"]!! - 1) // newer than the deletion: it goes back to the others
        assertEquals(Ver.GT, SyncRules.cmp(told.single().v, mapOf("me" to 1L, "pc" to 2L)))
    }

    @Test fun aChangeNotSeenYetIsNeverOverwritten() {
        val e = engine(); e.start(); write("a.txt", "one"); e.scan()
        val p = e.merge(listOf(theirs("a.txt", "theirs", mapOf("me" to 1L, "pc" to 1L)))).pulls.single()
        write("a.txt", "written meanwhile", 5000)
        assertEquals(SyncEngine.Placed.RETRY, e.adopt(p, e.tempFile().apply { writeText("theirs") }))
        assertEquals("written meanwhile", read("a.txt"))
        // Deleted here, theirs on its way, and a new file under that name meanwhile.
        File(folder, "a.txt").delete(); e.scan()
        val q = e.merge(listOf(theirs("a.txt", "theirs", mapOf("me" to 1L, "pc" to 1L)))).pulls.single()
        write("a.txt", "new here", 5000)
        assertEquals(SyncEngine.Placed.RETRY, e.adopt(q, e.tempFile().apply { writeText("theirs") }))
        assertEquals("new here", read("a.txt"))
        // Being written right now: a deletion waits.
        write("b.txt", "b"); e.scan(); write("b.txt", "bb", 100)
        assertTrue(e.merge(listOf(theirs("b.txt", null, mapOf("me" to 1L, "pc" to 1L)))).deferred)
        assertEquals("bb", read("b.txt"))
    }

    @Test fun aWrongDownloadIsThrownAway() {
        val e = engine(); e.start(); write("a.txt", "one"); e.scan()
        assertEquals(SyncEngine.Placed.RETRY, give(e, theirs("a.txt", "two", mapOf("me" to 1L, "pc" to 1L)), "tw"))
        assertEquals("one", read("a.txt")); assertTrue(e.trashed().isEmpty())
        assertTrue(File(folder, ".twindesk").list()!!.none { it.startsWith("dl-") })
        e.scan(); assertEquals(1, e.status.files)
    }

    @Test fun aPhoneThatDiedWhileReplacingFindsTheOldFile() {
        val e = engine(); e.start(); write("a.txt", "one"); e.scan(); e.stop(); told.clear()
        val old = File(folder, ".twindesk/trash/1-1-aa/a.txt").apply { parentFile!!.mkdirs() }
        File(folder, "a.txt").renameTo(old)
        File(folder, ".twindesk/journal").writeText(org.json.JSONObject().put("at", File(folder, "a.txt").path).put("old", old.path).toString())
        val e2 = engine(); e2.start(); e2.scan()
        assertEquals("one", read("a.txt")); assertTrue(told.isEmpty())
    }

    @Test fun nothingLeavesTheFolder() {
        val e = engine(); e.start(); e.scan()
        assertTrue(SyncRules.entries(org.json.JSONArray().put(theirs("../x", "x", mapOf("pc" to 1L)).wire())).isEmpty())
        assertNull(e.open("../i", "a".repeat(64)))
    }

    @Test fun clutterIsNotSynced() {
        val e = engine(); e.start()
        for (n in listOf(".pending-17-a.jpg", ".trashed-17-a.jpg", ".thumbnails/1.jpg", ".DS_Store", "a.part", "ok.jpg")) write(n, "x")
        e.scan()
        assertEquals(listOf("ok.jpg"), told.map { it.p })
    }

    @Test fun patterns() {
        val i = SyncIgnore("# comment\n*.tmp\n!keep.tmp\n/top.txt\nbuild/\ndocs/*.md\n**/cache/**\nimg[0-9]?.png\nweird\\#x\n[!a]z\n")
        for (p in listOf("a.tmp", "d/A.TMP", "top.txt", "build/x", "a/build/b/c", "docs/a.md", "cache/x", "a/cache/b/c", "img12.png", "weird#x", "bz")) assertTrue(p, i.matches(p))
        for (p in listOf("keep.tmp", "d/top.txt", "build", "docs/a/b.md", "x/docs/a.md", "img1.png", "imga1.png", "az", "atmp")) assertFalse(p, i.matches(p))
        assertTrue(i.matches("build", true))
        assertTrue(SyncIgnore("a\n!a/b").matches("a/b"))
        assertFalse(SyncIgnore("").matches("a")); assertFalse(SyncIgnore("\n#\n  \n[").matches("a"))
        assertTrue(SyncIgnore("*").matches("a/b")); assertTrue(SyncIgnore("a/**/b").matches("a/b")); assertTrue(SyncIgnore("a/**/b").matches("a/x/y/b"))
    }

    @Test fun aPatternNeverDeletes() {
        val e = engine(); e.start(); write("a.raw", "raw"); write("b.jpg", "b"); e.scan(); e.stop(); told.clear()
        val e2 = engine(patterns = "*.raw"); e2.start(); e2.scan()
        assertTrue(told.isEmpty()); assertEquals(listOf("b.jpg"), e2.entries().map { it.p })
        assertTrue(e2.merge(listOf(theirs("a.raw", null, mapOf("me" to 1L, "pc" to 1L)))).pulls.isEmpty())
        assertEquals("raw", read("a.raw")) // a deletion there doesn't reach it
        File(folder, "a.raw").delete(); e2.scan(); e2.stop()
        val e3 = engine(); e3.start(); e3.scan()
        assertTrue("deleted while left out: not told", told.isEmpty())
        assertEquals(1, e3.merge(listOf(theirs("a.raw", "raw", mapOf("me" to 1L)))).pulls.size)
    }

    @Test fun aDirectionNeverDeletes() {
        // Deleted here in a folder that only sends, without deletions: then both ways. It comes back.
        val e = engine(SyncMode.SEND, removes = false); e.start(); write("a.txt", "a"); write("b.txt", "b"); e.scan(); told.clear()
        File(folder, "a.txt").delete(); e.scan()
        assertTrue(told.isEmpty()); assertEquals(listOf("b.txt"), e.entries().map { it.p })
        // Deleted there: stays here, and then both ways it goes back there.
        e.merge(listOf(theirs("b.txt", null, mapOf("me" to 1L, "pc" to 1L))))
        assertEquals("b", read("b.txt")); assertTrue(e.entries().isEmpty())
        e.stop()
        val e2 = engine(); e2.start(); e2.scan()
        assertTrue(told.none { it.d })
        val b = e2.entries().single()
        assertEquals("b.txt", b.p); assertEquals(Ver.GT, SyncRules.cmp(b.v, mapOf("me" to 1L, "pc" to 1L)))
        assertEquals(1, e2.merge(listOf(theirs("a.txt", "a", mapOf("me" to 1L)))).pulls.size)
        assertEquals("b", read("b.txt"))
    }

    @Test fun aPhoneEditOverAKeptFileIsKeptWhenReceiving() {
        val e = engine(SyncMode.RECEIVE, removes = false); e.start(); e.scan()
        give(e, theirs("a.txt", "one", mapOf("pc" to 1L)), "one")
        write("mine.txt", "mine"); e.scan()
        assertTrue(told.isEmpty()); assertTrue(e.entries().isEmpty())
        clock += 60000; write("a.txt", "edited here"); e.scan()
        assertNull(give(e, theirs("a.txt", "one", mapOf("pc" to 1L)), "one"))
        assertEquals(SyncEngine.Placed.OK, give(e, theirs("a.txt", "two", mapOf("pc" to 2L), m = 5), "two")) // however old
        assertEquals("two", read("a.txt"))
        assertEquals("edited here", read(names().single { it.contains("conflict from Phone") }))
        // The next one there is an ordinary update, not another conflict.
        give(e, theirs("a.txt", "three", mapOf("pc" to 3L)), "three")
        assertEquals(3, names().size)
        // Deleted there: kept here.
        give(e, theirs("a.txt", null, mapOf("pc" to 4L)), null)
        assertEquals("three", read("a.txt")); assertTrue(told.isEmpty())
        e.stop()
        clock += 60000
        val e2 = engine(SyncMode.RECEIVE, removes = true); e2.start(); e2.scan()
        give(e2, theirs("b.txt", "b", mapOf("pc" to 1L)), "b"); give(e2, theirs("b.txt", null, mapOf("pc" to 2L)), null)
        assertNull(read("b.txt")); assertEquals("b", e2.trashed().first().file.readText())
        assertEquals("three", read("a.txt"))
        // Then both ways: what was only here is told, nothing is deleted.
        e2.stop()
        val e3 = engine(); e3.start(); e3.scan()
        assertTrue(e3.entries().any { it.p == "mine.txt" && !it.d }); assertTrue(e3.entries().any { it.p == "a.txt" && !it.d })
        assertTrue(e3.entries().none { it.d && it.p != "b.txt" })
    }

    @Test fun namesThatDifferInCase() {
        val e = engine(); e.start(); write("Docs/a.txt", "a"); e.scan(); told.clear()
        // Another "docs/A.txt" there: left out here, nothing replaced.
        assertNull(give(e, theirs("Docs/A.txt", "other", mapOf("pc" to 1L)), "other"))
        assertEquals("a", read("Docs/a.txt")); assertEquals(1, e.status.skipped)
        e.scan(); assertTrue(told.isEmpty())
        // The folder's name changed here: the same folder, nothing deleted there.
        File(folder, "Docs").renameTo(File(folder, "x")); File(folder, "x").renameTo(File(folder, "docs"))
        e.scan(); assertTrue(told.isEmpty()); assertNotNull(e.open("Docs/a.txt", sha("a")))
        // The file's name: gone, then new, in that order.
        File(folder, "docs/a.txt").renameTo(File(folder, "docs/y")); File(folder, "docs/y").renameTo(File(folder, "docs/A.TXT"))
        e.scan()
        assertEquals(listOf(true, false), told.map { it.d }); assertEquals("a", read("docs/A.TXT"))
    }

    @Test fun aScanOfPartOfTheFolderDeletesNothingElse() {
        val e = engine(); e.start()
        for (p in listOf("a/1", "a/b/2", "a/b/c/3", "d/4", "5")) write(p, p)
        e.scan(); told.clear()
        // Changes everywhere, but only one folder is looked at.
        for (p in listOf("a/1", "a/b/2", "a/b/c/3", "d/4", "5")) File(folder, p).delete()
        write("d/new", "n"); write("d/x/y/new", "n")
        e.scan(listOf(File(folder, "d")))
        assertEquals(listOf("d/4" to true, "d/new" to false, "d/x/y/new" to false), told.map { it.p to it.d }.sortedBy { it.first })
        told.clear(); e.scan(listOf(File(folder, "a/b")))
        assertEquals(listOf("a/b/2"), told.map { it.p }) // a/b/c is still there, and wasn't looked at
        told.clear(); File(folder, "a").deleteRecursively(); e.scan(listOf(folder))
        assertEquals(setOf("a/1", "a/b/c/3", "5"), told.map { it.p }.toSet())
        // Outside the folder, or its own: nothing.
        told.clear(); e.scan(listOf(tmp.root, File(folder, "../x"), File(folder, ".twindesk"), File(folder, ".twindesk/trash")))
        assertTrue(told.isEmpty())
        // The same folder gone and a part of the scan asked for: nothing is deleted.
        folder.renameTo(File(tmp.root, "away")); e.scan(listOf(folder, File(folder, "d")))
        assertTrue(told.isEmpty()); assertEquals(SyncEngine.GONE, e.error)
    }

    @Test fun whatFiveThousandFilesCost() {
        val e = engine(); e.start()
        for (i in 0 until 5000) write("DCIM/${i / 100}/IMG_20260101_$i.jpg", "photo $i")
        fun ms(f: () -> Unit) = System.nanoTime().let { f(); (System.nanoTime() - it) / 1000000 }
        val first = ms { e.scan() }
        val again = ms { e.scan() }
        val one = ms { e.scan(listOf(File(folder, "DCIM/3"))) }
        val saved = ms { e.save() }
        fun used(): Long { repeat(4) { System.gc(); Thread.sleep(50) }; return Runtime.getRuntime().let { it.totalMemory() - it.freeMemory() } }
        told.clear(); told.trimToSize()
        e.stop()
        val e2 = engine(); e2.onChanged = { _, _ -> }
        val before = used()
        val load = ms { e2.start() }; e2.scan()
        val kb = (used() - before) / 1024
        println("SYNC-COST first $first ms, again $again ms, one folder $one ms, save $saved ms (${File(tmp.root, "i").length() / 1024} KB), load $load ms, memory $kb KB")
        assertEquals(5000, e2.status.files)
        assertTrue("$kb KB", kb < 12000)
    }

    @Test fun aLostIndexNeverReusesAVersion() {
        val e = SyncEngine("me", { "Phone" }, folder, File(tmp.root, "i"), now = { clock }, count = { maxOf(it + 1, clock / 1000) }).also { it.onChanged = { l, _ -> told.addAll(l) } }
        e.start(); write("a.txt", "one"); e.scan()
        val first = told.last().v
        clock += 5000; write("a.txt", "two"); File(tmp.root, "i").delete()
        val e2 = SyncEngine("me", { "Phone" }, folder, File(tmp.root, "i"), now = { clock }, count = { maxOf(it + 1, clock / 1000) }).also { it.onChanged = { l, _ -> told.addAll(l) } }
        e2.start(); e2.scan()
        assertEquals(Ver.GT, SyncRules.cmp(told.last().v, first))
    }
}
