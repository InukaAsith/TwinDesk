// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Subtitles as the computer sends them, WebVTT or SubRip: who says what, when. And which pieces of a film are here.
// No Android in here: tested on the PC.
package com.twindesk.android

class LibraryCues(text: String) {
    class Cue(val from: Double, val to: Double, val text: String)
    companion object {
        private val TIMES = Regex("""^\s*(?:(\d+):)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})\s*-->\s*(?:(\d+):)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})""")
        private val TAG = Regex("""<[^>]*>|\{\\[^}]*\}""")
        private fun at(h: String, m: String, s: String, f: String) = (h.toIntOrNull() ?: 0) * 3600 + m.toInt() * 60 + s.toInt() + f.padEnd(3, '0').toInt() / 1000.0
    }
    val all: List<Cue> = buildList {
        for (part in text.removePrefix("\uFEFF").replace("\r\n", "\n").replace('\r', '\n').split(Regex("\n[ \t]*\n"))) {
            val lines = part.split('\n'); val i = lines.indexOfFirst { "-->" in it }
            val m = TIMES.find(lines.getOrNull(i) ?: continue)?.groupValues ?: continue
            val said = lines.drop(i + 1).joinToString("\n") { it.replace(TAG, "").trim() }.trim()
                .replace("&lt;", "<").replace("&gt;", ">").replace("&nbsp;", " ").replace("&amp;", "&").replace("\\N", "\n").replace("\\h", " ")
            val from = at(m[1], m[2], m[3], m[4]); val to = at(m[5], m[6], m[7], m[8])
            if (said.isNotEmpty() && to > from) add(Cue(from, to, said.take(1000)))
        }
    }.sortedBy { it.from }
    // What is said now: two may talk at once.
    fun at(t: Double): String {
        var a = 0; var b = all.size
        while (a < b) { val m = (a + b) / 2; if (all[m].from <= t) a = m + 1 else b = m }
        return all.subList(maxOf(0, a - 8), a).filter { t < it.to }.joinToString("\n") { it.text }
    }
}

// A film is far bigger than what is kept of it: numbered blocks, each in one of a few places on the disk. The next one
// to ask for is the first missing from where it's read, a way ahead; the place it gets is that of the one used the
// longest ago, but never of one that is about to be read.
class FilmBlocks(private val places: Int, private val ahead: Int, val block: Int) {
    private val where = LinkedHashMap<Int, Int>(16, 0.75f, true)
    private val asked = HashSet<Int>()
    var size = -1L; private set
    fun size(n: Long): Boolean { if (size < 0) size = n; return size == n }
    val count: Int get() = if (size < 0) 1 else ((size + block - 1) / block).toInt()
    fun length(b: Int): Int = minOf(block.toLong(), size - b.toLong() * block).toInt()
    fun place(b: Int): Int? = where[b]
    fun has(b: Int) = where.containsKey(b)
    fun next(from: Int): Int? {
        for (b in from until minOf(count, from + ahead)) if (b !in asked && !where.containsKey(b)) { asked.add(b); return b }
        return null
    }
    fun missed(b: Int) { asked.remove(b) }
    // Where to write it; have() once it's there.
    fun room(from: Int): Int {
        if (where.size < places) { val used = where.values.toHashSet(); return (0 until places).first { it !in used } }
        val old = where.keys.first { it < from || it >= from + ahead }
        return where.remove(old)!!
    }
    fun have(b: Int, place: Int) { asked.remove(b); where[b] = place }
}
