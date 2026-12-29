// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The songs downloaded to this phone, as a small library of their own: the same questions and answers as the computers'
// (the plugin's lib/library.js: list, groups, rows, ids), so the page works the same without a connection. No Android in
// here: tested on the PC. LibraryDownloads.kt fills it.
package com.twindesk.android

import org.json.JSONArray
import org.json.JSONObject
import java.text.Normalizer
import kotlin.random.Random

class LibraryShelf {
    companion object {
        private val MARKS = Regex("\\p{M}+")
        private val OTHER = Regex("[^\\p{L}\\p{N}]+")
        fun norm(s: String) = Normalizer.normalize(s, Normalizer.Form.NFKD).replace(MARKS, "").lowercase().replace("ß", "ss").replace(OTHER, " ").trim()
    }

    private class Entry(val row: JSONObject) {
        val film = row.optInt("v") == 1
        val id: String = row.optString("i")
        val title = norm(row.optString("t")); val artist = norm(row.optString("a"))
        val who = norm(row.optString("A").ifEmpty { row.optString("a") }); val album = norm(row.optString("b")); val genre = norm(row.optString("g"))
        val key: String = row.optString("al"); val year = row.optInt("y"); val disc = row.optInt("d"); val track = row.optInt("n")
        val all = " $title $artist $who $album $genre ${norm(row.optString("sh"))} ${if (year > 0) year else ""} "
    }
    class Playlist(val id: String, val name: String, val ids: List<String>)

    private val songs = LinkedHashMap<String, Entry>()
    val lists = LinkedHashMap<String, Playlist>()
    val size: Int get() = songs.size
    val films: Int get() = songs.values.count { it.film }
    val ids: Set<String> get() = songs.keys
    operator fun contains(id: String) = songs.containsKey(id)
    fun row(id: String): JSONObject? = songs[id]?.row
    fun put(row: JSONObject) { val e = Entry(row); if (e.id.isNotEmpty()) songs[e.id] = e }
    fun remove(id: String) { songs.remove(id) }

    private fun find(o: JSONObject): List<Entry> {
        val by = o.optJSONObject("by") ?: JSONObject()
        if (by.has("in")) return emptyList()
        val what = if (by.has("video")) true else if (by.has("dl") || by.has("list")) null else false // songs, unless videos were asked for or it's a place with both
        val words = norm(o.optString("q")).split(' ').filter { it.isNotEmpty() }
        val from: Collection<Entry> = if (by.has("list")) lists[by.optString("list")]?.ids.orEmpty().mapNotNull { songs[it] } else songs.values
        val l = from.filter { x ->
            (what == null || x.film == what) && (!by.has("artist") || x.who == by.optString("artist") || x.artist == by.optString("artist")) && (!by.has("album") || x.key == by.optString("album")) &&
                (!by.has("genre") || x.genre == by.optString("genre")) && (!by.has("year") || x.year == by.optInt("year")) && words.all { it in x.all }
        }
        val inAlbum = compareBy<Entry>({ it.disc }, { it.track }, { it.title })
        return when {
            by.has("list") -> l
            what == true && words.isEmpty() -> l.sortedWith(compareBy({ norm(it.row.optString("sh")) }, { it.row.optInt("sn") }, { it.row.optInt("en") }, { it.title }))
            by.has("album") -> l.sortedWith(inAlbum)
            by.has("artist") -> l.sortedWith(compareBy<Entry> { it.album }.then(inAlbum))
            words.isNotEmpty() -> { // the best first: in the title or the artist's name, from their beginning
                val whole = words.joinToString(" ")
                l.sortedWith(compareBy({ x -> if (x.title == whole || x.artist == whole) 0 else if (x.title.startsWith(whole) || x.artist.startsWith(whole)) 1 else if (words.all { it in x.title || it in x.artist }) 2 else 3 }, { it.artist }, { it.title }))
            }
            else -> l.sortedWith(compareBy<Entry>({ it.artist.isEmpty() }, { it.artist }, { it.album }).then(inAlbum))
        }
    }
    private fun page(o: JSONObject, l: List<JSONObject>): JSONObject {
        val at = maxOf(0, o.optInt("at")); val n = o.optInt("n", 100).coerceIn(1, 500)
        return JSONObject().put("total", l.size).put("at", at).put("rows", JSONArray(l.drop(at).take(n)))
    }

    fun list(o: JSONObject): JSONObject { val l = find(o); return page(o, l.map { it.row }).put("length", l.sumOf { it.row.optDouble("l", 0.0) }) }
    fun rows(l: List<String>) = JSONArray(l.map { row(it) ?: JSONObject().put("i", it) })

    fun groups(o: JSONObject): JSONObject {
        val kind = o.optString("kind"); val words = norm(o.optString("q")).split(' ').filter { it.isNotEmpty() }
        val by = LinkedHashMap<Any, MutableList<Entry>>()
        for (x in find(JSONObject().put("by", o.optJSONObject("by") ?: JSONObject()))) {
            val k: Any = when (kind) { "album" -> x.key; "genre" -> x.genre; "year" -> x.year; "artist" -> x.who; else -> "" }
            if (k != "" && k != 0) by.getOrPut(k) { ArrayList() }.add(x)
        }
        val l = by.map { (k, s) ->
            val r = s[0].row
            val name = when (kind) { "album" -> r.optString("b"); "genre" -> r.optString("g"); "year" -> "$k"; else -> r.optString("A").ifEmpty { r.optString("a") } }
            val who = if (kind != "album") "" else if (s.all { it.who == s[0].who }) r.optString("A").ifEmpty { r.optString("a") } else "Various artists"
            JSONObject().put("k", k).put("name", name).put("who", who).put("y", r.optInt("y")).put("n", s.size).put("c", s.firstOrNull { it.row.optInt("c") == 1 }?.id ?: "")
        }.map { it to norm("${it.optString("name")} ${it.optString("who")}") }.filter { (_, q) -> words.all { it in q } }
        return page(o, (if (kind == "year") l.sortedByDescending { it.first.optInt("k") } else l.sortedBy { it.second }).map { it.first })
    }

    // To play: from, the one it starts with; mix: in any order, and what the order was.
    fun ids(o: JSONObject, by: Random = Random.Default): JSONObject {
        val l = find(o).map { it.id }.take(LibraryQueue.MAX); val from = o.optString("from")
        if (o.optBoolean("mix")) {
            var m = l.indices.shuffled(by)
            val first = l.indexOf(from); if (first >= 0) m = listOf(first) + (m - first)
            return JSONObject().put("ids", JSONArray(m.map { l[it] })).put("at", 0).put("total", l.size).put("order", JSONArray(m.indices.sortedBy { m[it] }))
        }
        val pos = o.optInt("pos", -1)
        return JSONObject().put("ids", JSONArray(l)).put("at", maxOf(0, if (l.getOrNull(pos) == from) pos else l.indexOf(from))).put("total", l.size)
    }
}
