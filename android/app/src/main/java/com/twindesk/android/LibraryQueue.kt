// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What this phone's own player (LibraryPlayer.kt) keeps in order: its queue, as the plugin's lib/player.js keeps a
// computer's, and which bytes of a song have come. No Android in here: tested on the PC.
package com.twindesk.android

import java.util.TreeMap
import kotlin.random.Random

class LibraryQueue {
    companion object {
        const val MAX = 5000
        private val ID = Regex("[0-9a-f]{20}")
        fun clean(l: List<String>) = l.filter { ID.matches(it) }.take(MAX)
    }

    var ids: List<String> = emptyList(); private set
    var at = 0; private set
    var mix = false; private set
    var repeat = "off"; private set
    var was: List<String>? = null; private set // the queue before it was mixed
    var version = 0; private set // another one for each change of the list
    val id: String get() = ids.getOrElse(at) { "" }

    // order: which of the ids comes first, second… when they aren't mixed.
    fun set(list: List<String>, from: Int, mixed: Boolean? = null, order: List<Int>? = null) {
        ids = clean(list); at = from.coerceIn(0, maxOf(0, ids.size - 1)); version++
        if (mixed != null) mix = mixed
        was = if (mix && order != null && order.size == ids.size && order.toSet().size == ids.size && order.all { it in ids.indices }) order.map { ids[it] } else null
    }
    fun restore(list: List<String>, from: Int, mixed: Boolean, rep: String, before: List<String>?) { set(list, from, mixed); repeat(rep); was = before?.let(::clean)?.takeIf { mix && it.size == ids.size } }
    fun order(): List<Int>? {
        val w = was ?: return null
        val where = HashMap<String, ArrayDeque<Int>>()
        ids.forEachIndexed { i, x -> where.getOrPut(x) { ArrayDeque() }.add(i) }
        return w.map { where[it]?.removeFirstOrNull() ?: return null }
    }

    fun mix(on: Boolean, by: Random = Random.Default) {
        if (on) {
            if (was == null) was = ids
            mix = true
            if (ids.isNotEmpty()) ids = ids.take(at + 1) + ids.drop(at + 1).shuffled(by)
        } else {
            val w = was; val now = id
            if (w != null && w.size == ids.size && now in w) { ids = w; at = w.indexOf(now) }
            mix = false; was = null
        }
        version++
    }
    fun repeat(how: String) { if (how in listOf("off", "all", "one")) repeat = how }

    // The next one; false: that was the last. byItself: the song ended, nobody asked.
    fun next(byItself: Boolean): Boolean {
        if (byItself && repeat == "one") return id.isNotEmpty()
        if (at + 1 < ids.size) { at++; return true }
        if (repeat == "all" && ids.isNotEmpty()) { at = 0; return true }
        return false
    }
    fun prev(): Boolean = if (at > 0) { at--; true } else false
    fun go(to: Int): Boolean = if (to in ids.indices) { at = to; true } else false

    // False: it holds no more.
    fun add(l: List<String>, next: Boolean): Boolean {
        val more = clean(l)
        if (ids.size + more.size > MAX) return false
        was = was?.let { w -> val i = if (next) w.indexOf(id) + 1 else w.size; w.take(i) + more + w.drop(i) }
        val i = if (next && ids.isNotEmpty()) at + 1 else ids.size
        ids = ids.take(i) + more + ids.drop(i); version++
        return true
    }
    fun take(i: Int, what: String): Boolean {
        if (i == at || ids.getOrNull(i) != what) return false
        ids = ids.filterIndexed { k, _ -> k != i }; if (i < at) at--
        was = was?.toMutableList()?.also { it.remove(what) }; version++
        return true
    }
    fun clear(keep: Boolean) { ids = if (keep && id.isNotEmpty()) listOf(id) else emptyList(); at = 0; was = null; version++ }

    // What comes after this one, to have it here in time.
    fun after(n: Int): List<String> {
        if (repeat == "one") return emptyList()
        val l = ids.drop(at + 1).take(n)
        return if (repeat == "all" && l.size < n) l + ids.take(minOf(at, n - l.size)) else l
    }
}

// The parts of a file that are there: [from, to).
class Parts {
    private val l = TreeMap<Long, Long>()
    fun add(from: Long, to: Long) {
        if (to <= from) return
        var a = from; var b = to
        l.floorEntry(a)?.let { if (it.value >= a) { a = it.key; b = maxOf(b, it.value) } }
        while (true) { val n = l.ceilingEntry(a) ?: break; if (n.key > b) break; b = maxOf(b, n.value); l.remove(n.key) }
        l[a] = b
    }
    // How far it goes on from here; `at` itself: nothing there.
    fun until(at: Long): Long = l.floorEntry(at)?.value?.takeIf { it > at } ?: at
    fun whole(size: Long) = size > 0 && until(0) >= size
    // The first byte missing from `at` on, then from the beginning; -1: none.
    fun missing(at: Long, size: Long): Long { val a = until(at.coerceIn(0, size)); if (a < size) return a; val b = until(0); return if (b < size) b else -1 }
    // Where the hole that begins at `at` ends.
    fun hole(at: Long, size: Long): Long = l.higherKey(at) ?: size
}
