// The downloaded songs as a library (LibraryShelf.kt): found, grouped and played as the computers' own.
package com.twindesk.android

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.random.Random

class LibraryShelfTest {
    private fun s(i: Int, t: String, a: String, b: String, n: Int, y: Int = 0, g: String = "", who: String = "") = JSONObject().put("i", i.toString(16).padStart(20, '0')).put("t", t).put("a", a).put("A", who).put("b", b).put("n", n).put("y", y).put("g", g).put("l", 100).put("c", if (n == 2) 1 else 0).put("al", if (b.isEmpty()) "" else "${LibraryShelf.norm(b)}|x")
    private val shelf = LibraryShelf().apply {
        for (r in listOf(s(1, "Uno", "Caifanes", "El Silencio", 2, 1992, "Rock"), s(2, "Dos", "Caifanes", "El Silencio", 1, 1992, "Rock"), s(3, "Canción", "Ágora", "Otro", 1, 2001), s(4, "Uno más", "Beto", "Mezcla", 1, who = "Varios"), s(5, "Sin nada", "", "", 0))) put(r)
        lists["p"] = LibraryShelf.Playlist("p", "Mía", listOf(id(4), id(9), id(1)))
    }
    private fun id(i: Int) = i.toString(16).padStart(20, '0')
    private fun o(q: String = "", vararg by: Pair<String, Any>) = JSONObject().put("q", q).put("by", JSONObject().apply { for ((k, v) in by) put(k, v) })
    private fun JSONObject.said(k: String = "t") = optJSONArray("rows").let { a: JSONArray? -> List(a!!.length()) { a.getJSONObject(it).optString(k) } }
    private fun JSONObject.ids() = getJSONArray("ids").let { a -> List(a.length()) { a.getString(it) } }

    @Test fun found() {
        assertEquals(listOf("Canción", "Uno más", "Dos", "Uno", "Sin nada"), shelf.list(o()).said())
        assertEquals("without accents, the best first", listOf("Uno", "Uno más"), shelf.list(o("UNO")).said())
        assertEquals(listOf("Canción"), shelf.list(o("agora cancion")).said()); assertEquals(0, shelf.list(o("zzz")).getInt("total"))
        assertEquals(listOf("Dos", "Uno"), shelf.list(o("", "album" to "el silencio|x")).said()); assertEquals(listOf("Uno más"), shelf.list(o("", "artist" to "varios")).said()); assertEquals(1, shelf.list(o("", "artist" to "beto")).getInt("total"))
        assertEquals("a playlist's own order, only what is here", listOf("Uno más", "Uno"), shelf.list(o("", "list" to "p")).said())
        assertEquals(0, shelf.list(o("", "video" to 1)).getInt("total")); assertEquals(0, shelf.list(o("", "list" to "x")).getInt("total"))
        val p = shelf.list(o().put("at", 3).put("n", 1)); assertEquals(5, p.getInt("total")); assertEquals(500.0, p.getDouble("length"), 0.0); assertEquals(listOf("Uno"), p.said())
    }
    @Test fun grouped() {
        val a = shelf.groups(o().put("kind", "artist")); assertEquals(listOf("Ágora", "Caifanes", "Varios"), a.said("name")); assertEquals(2, a.getJSONArray("rows").getJSONObject(1).getInt("n"))
        for (k in listOf("artist", "album", "genre", "year")) for (r in shelf.groups(o().put("kind", k)).getJSONArray("rows").let { l -> List(l.length()) { l.getJSONObject(it) } }) assertEquals("$k opens on its songs", r.getInt("n"), shelf.list(o("", k to r.get("k"))).getInt("total"))
        assertEquals(listOf("2001", "1992"), shelf.groups(o().put("kind", "year")).said("name")); assertEquals(listOf("El Silencio"), shelf.groups(o("silen").put("kind", "album")).said("name")); assertEquals(id(1), shelf.groups(o("silen").put("kind", "album")).getJSONArray("rows").getJSONObject(0).getString("c"))
        assertEquals(0, shelf.groups(o().put("kind", "toString")).getInt("total"))
    }
    @Test fun videos() {
        shelf.put(s(8, "Capítulo", "", "", 0).put("v", 1).put("sh", "Mi Serie").put("sn", 1).put("en", 2)); shelf.put(s(7, "Avatar", "", "", 0, 2025).put("v", 1)); assertEquals(2, shelf.films)
        assertEquals("songs are songs", 5, shelf.list(o()).getInt("total")); assertEquals(listOf("Avatar", "Capítulo"), shelf.list(o("", "video" to 1)).said()); assertEquals("both", 7, shelf.list(o("", "dl" to 1)).getInt("total"))
        assertEquals(listOf("Capítulo"), shelf.list(o("serie", "video" to 1)).said()); assertEquals(2, shelf.ids(o("", "video" to 1)).ids().size); assertEquals(2, shelf.groups(o().put("kind", "year")).getInt("total"))
    }
    @Test fun played() {
        val l = shelf.ids(o().put("from", id(1)).put("pos", 3)); assertEquals(3, l.getInt("at")); assertEquals(5, l.ids().size)
        assertEquals("a wrong place: found by its name", 3, shelf.ids(o().put("from", id(1)).put("pos", 0)).getInt("at"))
        val m = shelf.ids(o().put("from", id(1)).put("mix", true), Random(4)); assertEquals(id(1), m.ids()[0]); val q = m.getJSONArray("order"); assertEquals(l.ids(), List(5) { m.ids()[q.getInt(it)] })
        shelf.remove(id(1)); assertFalse(id(1) in shelf); assertTrue(id(2) in shelf); assertEquals(listOf("Uno más"), shelf.list(o("", "list" to "p")).said())
    }
}
