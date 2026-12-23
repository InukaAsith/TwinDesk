// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// SyncIndex.kt and SyncEngine.kt decide as the computers' shared/drive.js does: every case of
// shared/test/drive-vectors.json, which that engine made (shared/test/drive-vectors.js).
package com.twindesk.android

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class SyncVectorsTest {
    @get:Rule val tmp = TemporaryFolder()
    private val o = JSONObject(File("../../shared/test/drive-vectors.json").readText())
    private fun rows(k: String) = o.getJSONArray(k).let { a -> (0 until a.length()).map { a.getJSONArray(it) } }
    private fun orNull(v: Any?) = if (v == null || v == JSONObject.NULL) null else v
    private fun unstamp(n: String) = n.replace(Regex("\\d{4}-\\d\\d-\\d\\d \\d{4}"), "STAMP")
    private fun same(what: String, want: JSONObject?, got: SyncEntry?) {
        if (want == null) return assertEquals(what, null, got)
        fun plain(o: JSONObject) = o.keys().asSequence().associateWith { k -> o.get(k).toString().let { if (k == "v") SyncRules.cleanV(o.get(k)).toSortedMap().toString() else it } }.toSortedMap()
        assertEquals(what, plain(want), got?.let { plain(it.wire()) })
    }

    @Test fun rules() {
        for (r in rows("rels")) assertEquals(r.toString(), orNull(r.get(1)), SyncRules.cleanRel(r.getString(0)))
        for (r in rows("ignored")) assertEquals(r.toString(), r.getBoolean(1), SyncRules.ignored(r.getString(0)))
        for (r in rows("cmp")) assertEquals(r.toString(), r.getString(2), SyncRules.cmp(SyncRules.cleanV(r.get(0)), SyncRules.cleanV(r.get(1))).name.lowercase())
        for (r in rows("entries")) same(r.toString(), orNull(r.get(1)) as JSONObject?, SyncRules.entry(r.getJSONObject(0)))
        for (r in rows("names")) assertEquals(r.getString(2), unstamp(SyncRules.conflictName(r.getString(0), r.getString(1), o.getLong("now"))))
    }

    @Test fun everyWayTwoVersionsMeet() {
        val now = o.getLong("now")
        val cases: JSONArray = o.getJSONArray("cases")
        assertTrue(cases.length() > 50)
        for (i in 0 until cases.length()) {
            val c = cases.getJSONObject(i)
            val what = "case $i ${c.opt("mine")} <- ${c.get("theirs")}"
            val dir = tmp.newFolder()
            val folder = File(dir, "Drive")
            File(folder, ".twindesk").mkdirs()
            File(folder, ".twindesk/here").writeText("abc")
            val mine = orNull(c.opt("mine")) as JSONObject?
            orNull(c.opt("text"))?.let { File(folder, "f.txt").apply { writeText(it as String); setLastModified(mine!!.getLong("m")) } }
            val head = JSONObject().put("v", 1).put("folder", folder.path).put("here", "abc").put("mode", "both").put("ignore", "").put("n", if (mine == null) 0 else 1)
            File(dir, "i").writeText("$head\n${mine?.let { "$it\n" } ?: ""}")
            val e = SyncEngine("me", { "Phone" }, folder, File(dir, "i"), caseless = false, now = { now })
            assertTrue(e.start())
            e.scan()
            val r = e.merge(SyncRules.entries(JSONArray().put(c.getJSONObject("theirs"))), "PC")
            val pulls = c.getJSONArray("pulls")
            assertEquals(what, pulls.length(), r.pulls.size)
            for ((k, p) in r.pulls.withIndex()) {
                val w = pulls.getJSONObject(k)
                assertEquals(what, w.getString("h"), p.h)
                assertEquals(what, SyncRules.cleanV(w.get("v")), p.v)
            }
            assertEquals(what, c.getBoolean("deferred"), r.deferred)
            assertEquals(what, c.getJSONArray("files").let { a -> (0 until a.length()).map { a.getString(it) } }, folder.list()!!.filter { it != ".twindesk" }.map(::unstamp).sorted())
            assertEquals(what, c.getInt("trashed"), e.trashed().size)
            same(what, orNull(c.opt("after")) as JSONObject?, e.get("f.txt"))
        }
    }
}
