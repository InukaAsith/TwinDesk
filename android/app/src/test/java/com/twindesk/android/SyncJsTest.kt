// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The phone's engine and link (SyncEngine.kt, SyncLink.kt, SyncHttp.kt) against the computers' real ones:
// src/test/js/drive-peer.js runs shared/drive.js and shared/drive-link.js in Node as the session's host, with
// real HTTPS on 127.0.0.1. Skipped where there is no node.
package com.twindesk.android

import okhttp3.OkHttpClient
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLContext
import javax.net.ssl.X509TrustManager

class SyncJsTest {
    @get:Rule val tmp = TemporaryFolder()

    // The computer.
    inner class Pc(id: String = "pc", private val f: String = "") {
        val base = tmp.newFolder("pc-$id")
        private val p: Process
        private val waiting = ConcurrentHashMap<Int, CompletableFuture<JSONObject>>()
        private var n = 0
        val ready = CompletableFuture<JSONObject>()
        @Volatile var toPhone: (JSONObject) -> Unit = {}
        init {
            val key = File(base, "k.p12")
            val keytool = File(System.getProperty("java.home"), "bin/keytool").path
            val k = ProcessBuilder(keytool, "-genkeypair", "-keyalg", "RSA", "-keysize", "2048", "-alias", "td", "-dname", "CN=td", "-storetype", "PKCS12", "-keystore", key.path, "-storepass", "secret1").redirectErrorStream(true).start()
            k.inputStream.readBytes(); check(k.waitFor() == 0)
            p = ProcessBuilder("node", File("src/test/js/drive-peer.js").path, base.path, key.path, "secret1", id, f).redirectError(File(base, "err.txt")).start()
            Thread {
                p.inputStream.bufferedReader().forEachLine { l ->
                    val o = JSONObject(l)
                    when {
                        o.has("ready") -> ready.complete(o.getJSONObject("ready"))
                        o.has("m") -> toPhone(o.getJSONObject("m"))
                        else -> waiting.remove(o.getInt("r"))?.complete(o)
                    }
                }
            }.apply { isDaemon = true }.start()
        }
        @Synchronized fun line(o: JSONObject) = try {
            p.outputStream.write((o.toString() + "\n").toByteArray()); p.outputStream.flush()
        } catch (e: java.io.IOException) { throw AssertionError("node ended: " + File(base, "err.txt").readText().take(3000), e) }
        fun ask(c: String, vararg a: Pair<String, Any>): JSONObject {
            val id = ++n
            val w = CompletableFuture<JSONObject>()
            waiting[id] = w
            line(JSONObject().put("c", c).put("id", id).also { o -> for ((k, v) in a) o.put(k, v) })
            return w.get(400, TimeUnit.SECONDS) /* 5,000 files read for the first time, past a virus scanner */.also { check(it.getString("error").isEmpty()) { it.getString("error") } }
        }
        fun state() = ask("state")
        fun files() = map(state().getJSONObject("files"))
        fun count(dir: String) = File(base, "Drive/$dir").walkTopDown().onEnter { it.name != ".twindesk" }.count { it.isFile }
        fun trash() = map(state().getJSONObject("trash")).values
        fun write(rel: String, text: String, ago: Long = 10000) = ask("write", "rel" to rel, "text" to text, "ago" to ago)
        fun kill() { p.destroy() }
        private fun map(o: JSONObject) = o.keys().asSequence().associateWith { o.getString(it) }.toSortedMap()
    }

    // The phone.
    inner class Phone(var pc: Pc, val mode: SyncMode = SyncMode.BOTH, val removes: Boolean = true, val patterns: String = "", val f: String = "", name: String = "phone") {
        val dir = File(tmp.root, name).apply { mkdirs() }
        val folder = File(dir, "Drive")
        val exec = java.util.concurrent.ScheduledThreadPoolExecutor(1).apply { removeOnCancelPolicy = true } // as PhoneDrive.kt
        val pool = Executors.newFixedThreadPool(4)!!
        val now = { System.currentTimeMillis() + 60000 }
        val engine = SyncEngine("fone", { "Pixel" }, folder, File(dir, "i"), mode, removes, patterns, caseless = true, now = now)
        val memory = SyncLink.Memory()
        var link: SyncLink? = null
        @Volatile var cut = Int.MAX_VALUE // messages from the computer until the session "drops"
        @Volatile var entriesIn = 0
        var wrongFp = false
        val said = java.util.concurrent.atomic.AtomicInteger() // messages to the computer

        init { phones.add(this); on { check(engine.start()); engine.scan() } }
        fun <T> on(b: () -> T): T = exec.submit(java.util.concurrent.Callable { b() }).get(400, TimeUnit.SECONDS)

        fun up() {
            val r = pc.ready.get(30, TimeUnit.SECONDS)
            val fp = if (wrongFp) "ab".repeat(32) else r.getString("fp")
            val trust = object : X509TrustManager {
                override fun checkClientTrusted(c: Array<out X509Certificate>?, a: String?) {}
                override fun checkServerTrusted(c: Array<out X509Certificate>, a: String?) { if (Proto.sha256(c[0].encoded).hex() != fp) throw CertificateException("identity changed") }
                override fun getAcceptedIssuers(): Array<X509Certificate> = arrayOf()
            }
            val ssl = SSLContext.getInstance("TLS").apply { init(null, arrayOf(trust), null) }
            val http = OkHttpClient.Builder().sslSocketFactory(ssl.socketFactory, trust).hostnameVerifier { _, _ -> true }.build()
            val t = SyncHttp("https://127.0.0.1:${r.getInt("port")}", r.getString("token"), http)
            on { engine.scan() }
            val l = SyncLink(engine, f, { m -> said.incrementAndGet(); pc.line(JSONObject().put("c", "m").put("m", JSONObject(m.toString()))); true }, t, exec, pool, memory, { "pc" }, partGapMs = 20, stableMs = 50, retryMs = 300, heldMs = 200)
            link = l
            pc.toPhone = { m ->
                if (m.optString("t") == "drive.index") entriesIn += m.getJSONArray("entries").length()
                if (cut-- > 0) l.onMessage(m)
            }
            pc.ask("up")
            l.start()
        }
        fun down() { link?.stop(); link = null; pc.toPhone = {}; pc.ask("down"); on { } }
        fun write(rel: String, text: String, ago: Long = 10000) = File(folder, rel).apply { parentFile!!.mkdirs(); writeText(text); setLastModified(now() - ago) }
        fun rm(rel: String) = check(File(folder, rel).delete())
        fun scan() = on { engine.scan() }
        // How many, without reading any (a virus scanner reads along).
        fun count() = folder.walkTopDown().onEnter { it.name != ".twindesk" }.count { it.isFile }
        fun files(): Map<String, String> {
            while (true) try { return read() } catch (e: java.io.IOException) { Thread.sleep(5) } // one was being replaced just then
        }
        private fun read() = folder.walkTopDown().onEnter { it.name != ".twindesk" }.filter { it.isFile }
            .associate { it.relativeTo(folder).invariantSeparatorsPath to (if (it.length() > 200) Proto.sha256(it.readBytes()).hex() else it.readText()) }.toSortedMap()
        fun trash() = on { engine.trashed() }.map { it.file.readText() }
    }

    private val phones = ArrayList<Phone>()
    private val pcs = ArrayList<Pc>()
    private fun pc(id: String = "pc", f: String = "") = Pc(id, f).also { pcs.add(it) }
    private fun until(what: String, ms: Long = 60000, ok: () -> Boolean) {
        val end = System.currentTimeMillis() + ms
        while (System.currentTimeMillis() < end) { if (ok()) return; Thread.sleep(60) }
        throw AssertionError("not in time: $what; ${phones.map { it.files().entries.take(12) }} ${pcs.map { it.files().entries.take(12) }} ${phones.map { it.engine.status }}")
    }
    private fun same(phone: Phone, pc: Pc) = until("the same on both") { phone.scan(); phone.files() == pc.files() }

    @Before fun node() = assumeTrue(runCatching { ProcessBuilder("node", "--version").start().waitFor() == 0 }.getOrDefault(false))
    @After fun end() { for (p in phones) { p.link?.stop(); p.exec.shutdownNow(); p.pool.shutdownNow() }; for (p in pcs) p.kill() }

    @Test fun bothWays() {
        val pc = pc(); val ph = Phone(pc)
        pc.write("from-pc.txt", "pc"); ph.write("docs/Résumé & co #1+.txt", "phone")
        val big = "x".repeat(3_000_000)
        ph.write("big.bin", big); pc.write("big2.bin", big + "y")
        ph.up()
        same(ph, pc)
        assertEquals(4, ph.files().size)
        // Edits while connected; the old version is in the trash.
        pc.write("from-pc.txt", "pc 2", 5000); pc.ask("scan")
        until("the edit there") { ph.files()["from-pc.txt"] == "pc 2" }
        assertEquals(listOf("pc"), ph.trash())
        ph.write("docs/Résumé & co #1+.txt", "phone 2", 5000); ph.scan()
        until("the edit here") { pc.files().values.contains("phone 2") }
        assertTrue(pc.trash().contains("phone"))
        // Deletions both ways, to the trash.
        pc.ask("rm", "rel" to "from-pc.txt"); pc.ask("scan")
        until("the deletion there") { "from-pc.txt" !in ph.files() }
        assertTrue(ph.trash().contains("pc 2"))
        ph.rm("big.bin"); ph.scan()
        until("the deletion here") { "big.bin" !in pc.files() }
        same(ph, pc)
        // A rename.
        ph.write("old.txt", "renamed"); ph.scan(); same(ph, pc)
        File(ph.folder, "old.txt").renameTo(File(ph.folder, "new.txt")); ph.scan()
        until("the rename") { pc.files().let { it["new.txt"] == "renamed" && "old.txt" !in it } }
        pc.ask("mv", "rel" to "new.txt", "to" to "newer.txt"); pc.ask("scan")
        until("the rename back") { ph.files().let { it["newer.txt"] == "renamed" && "new.txt" !in it } }
    }

    @Test fun bothEditedNothingIsLost() {
        for ((name, phoneAgo, pcAgo) in listOf(Triple("a", 9000L, 5000L), Triple("b", 5000L, 9000L))) {
            val pc = pc(name); val ph = Phone(pc, name = "phone$name")
            ph.write("n.txt", "first", 20000); ph.up(); same(ph, pc); ph.down()
            ph.write("n.txt", "phone edit", phoneAgo); pc.write("n.txt", "pc edit", pcAgo)
            ph.up(); same(ph, pc)
            val f = ph.files()
            assertEquals(f.toString(), setOf("phone edit", "pc edit"), f.values.toSet())
            assertEquals(if (phoneAgo < pcAgo) "phone edit" else "pc edit", f["n.txt"])
            assertTrue(f.keys.single { it != "n.txt" }.startsWith(if (phoneAgo < pcAgo) "n (conflict from $name " else "n (conflict from Pixel "))
        }
    }

    @Test fun aDeletionNeverWinsAgainstAnEdit() {
        val pc = pc(); val ph = Phone(pc)
        ph.write("a.txt", "a", 20000); ph.write("b.txt", "b", 20000); ph.write("c.txt", "c", 20000); ph.up(); same(ph, pc); ph.down()
        ph.rm("a.txt"); pc.write("a.txt", "a edited", 5000)
        pc.ask("rm", "rel" to "b.txt"); ph.write("b.txt", "b edited", 5000)
        ph.rm("c.txt"); pc.ask("rm", "rel" to "c.txt")
        ph.up(); same(ph, pc)
        assertEquals(sortedMapOf("a.txt" to "a edited", "b.txt" to "b edited"), ph.files())
    }

    @Test fun namesThatChangeOnlyInCase() {
        val pc = pc(); val ph = Phone(pc)
        pc.write("Report.txt", "r"); pc.write("Docs/x.txt", "x"); ph.up(); same(ph, pc)
        pc.ask("mv", "rel" to "Report.txt", "to" to "report.txt"); pc.ask("scan")
        until("the new case here") { ph.files()["report.txt"] == "r" }
        assertEquals(2, ph.files().size)
        File(ph.folder, "report.txt").renameTo(File(ph.folder, "t")); File(ph.folder, "t").renameTo(File(ph.folder, "REPORT.txt")); ph.scan()
        until("the new case there") { pc.files()["REPORT.txt"] == "r" }
        assertEquals(2, pc.files().size)
        pc.ask("mv", "rel" to "Docs", "to" to "docs"); pc.ask("scan")
        until("the folder") { ph.scan(); ph.files().values.toSet() == setOf("r", "x") && pc.files().values.toSet() == setOf("r", "x") }
    }

    @Test fun fiveThousandFilesAndASessionThatDropsMidIndex() {
        val pc = pc(); val ph = Phone(pc)
        pc.ask("many", "n" to 5000, "dir" to "pc"); pc.ask("scan")
        for (i in 0 until 300) ph.write("ph/$i.txt", "ph $i")
        ph.cut = 3 // hello and the first parts, then nothing more
        ph.up()
        until("a part of it", 200000) { ph.count() > 400 }
        ph.down()
        assertNull("not everything: the next session asks again", ph.memory.have)
        ph.scan()
        assertEquals("nothing taken for deleted", 5000, pc.count("pc"))
        // Dropped again, in the middle of the files this time.
        ph.cut = Int.MAX_VALUE
        ph.up()
        until("more of it", 200000) { ph.count() > 2000 }
        ph.down()
        assertEquals(5000, pc.count("pc"))
        ph.up()
        until("all of it", 400000) { ph.count() == 5300 }
        until("all of it there", 200000) { pc.count("") == 5300 }
        until("settled", 200000) { ph.memory.have != null && ph.link!!.moving == 0 }
        ph.down()
        // And when it comes back with nothing new, nothing is sent.
        ph.entriesIn = 0
        pc.write("one.txt", "1"); pc.ask("scan")
        ph.up()
        until("the one") { ph.files()["one.txt"] == "1" }
        assertEquals(1, ph.entriesIn)
        assertEquals(ph.files(), pc.files())
        assertTrue(ph.trash().isEmpty()); assertTrue(pc.trash().isEmpty())
    }

    @Test fun downloadsThatFailComeAgain() {
        val pc = pc(); val ph = Phone(pc)
        for (i in 0 until 20) pc.write("$i.txt", "f$i")
        pc.ask("scan"); pc.ask("limit", "n" to 5)
        ph.up()
        until("some") { ph.files().size in 1..5 }
        Thread.sleep(500); ph.scan()
        assertEquals(20, pc.files().size)
        pc.ask("limit", "n" to 100000)
        same(ph, pc)
    }

    @Test fun phoneToComputerOnly() {
        val pc = pc(); val ph = Phone(pc, SyncMode.SEND, removes = false)
        ph.write("DCIM/1.jpg", "one"); ph.write("DCIM/2.jpg", "two"); pc.write("theirs.txt", "stays there")
        ph.up()
        until("the photos") { pc.files().size == 3 }
        assertEquals(2, ph.files().size)
        // Deleted here to make room: they stay there.
        ph.rm("DCIM/1.jpg"); ph.scan(); Thread.sleep(400)
        assertEquals("one", pc.files()["DCIM/1.jpg"])
        // Edited there: not brought here. Then edited here too: both are kept there.
        pc.write("DCIM/2.jpg", "two edited there", 3000); pc.ask("scan"); Thread.sleep(400)
        assertEquals("two", ph.files()["DCIM/2.jpg"])
        ph.write("DCIM/2.jpg", "two edited here", 8000); ph.scan() // earlier than theirs
        until("both there") { pc.files().values.containsAll(listOf("two edited there", "two edited here")) }
        assertEquals("two edited here", pc.files()["DCIM/2.jpg"])
        assertEquals(sortedMapOf("DCIM/2.jpg" to "two edited here"), ph.files())
        // Removed there: stays here, doesn't go back.
        ph.write("3.jpg", "three"); ph.scan(); until("three") { pc.files()["3.jpg"] == "three" }
        pc.ask("rm", "rel" to "3.jpg"); pc.ask("scan"); Thread.sleep(400)
        assertEquals("three", ph.files()["3.jpg"]); assertNull(pc.files()["3.jpg"])
        ph.down(); ph.up(); Thread.sleep(600)
        assertEquals("three", ph.files()["3.jpg"]); assertNull(pc.files()["3.jpg"])
        // Both changed it while apart, theirs later: again both there.
        ph.down(); ph.write("DCIM/2.jpg", "h2", 9000); pc.write("DCIM/2.jpg", "t2", 1000); ph.up()
        until("both again") { pc.files().values.containsAll(listOf("h2", "t2")) && pc.files()["DCIM/2.jpg"] == "h2" }
        assertTrue(ph.trash().isEmpty())
    }

    @Test fun phoneToComputerWithDeletions() {
        val pc = pc(); val ph = Phone(pc, SyncMode.SEND, removes = true)
        ph.write("a.txt", "a"); ph.write("b.txt", "b"); ph.up(); same(ph, pc)
        ph.rm("a.txt"); ph.scan()
        until("the deletion") { "a.txt" !in pc.files() }
        assertTrue(pc.trash().contains("a"))
        ph.down(); ph.rm("b.txt"); pc.write("b.txt", "edited", 5000); ph.up(); Thread.sleep(600)
        assertEquals("edited", pc.files()["b.txt"]); assertTrue(ph.files().isEmpty())
    }

    @Test fun computerToPhoneOnly() {
        val pc = pc(); val ph = Phone(pc, SyncMode.RECEIVE, removes = false)
        pc.write("a.txt", "a", 20000); pc.write("b.txt", "b", 20000); ph.write("mine.txt", "mine")
        ph.up()
        until("theirs") { ph.files().size == 3 }
        ph.write("a.txt", "edited here", 5000); ph.scan(); ph.rm("b.txt"); ph.scan(); Thread.sleep(400)
        assertEquals(sortedMapOf("a.txt" to "a", "b.txt" to "b"), pc.files())
        pc.write("a.txt", "a2", 8000); pc.ask("scan")
        until("theirs, ours beside it") { ph.files()["a.txt"] == "a2" && ph.files().values.contains("edited here") }
        assertNull(ph.files()["b.txt"])
        pc.ask("rm", "rel" to "a.txt"); pc.ask("scan"); Thread.sleep(400)
        assertEquals("a2", ph.files()["a.txt"])
        assertEquals(sortedMapOf("b.txt" to "b"), pc.files())
    }

    @Test fun nothingRunsWhileNothingChanges() {
        val pc = pc(); val ph = Phone(pc)
        ph.write("a.txt", "a"); for (i in 0 until 50) pc.write("$i.txt", "f$i")
        ph.up(); same(ph, pc)
        until("settled") { ph.memory.have != null && ph.link!!.moving == 0 }
        Thread.sleep(1000)
        val queue = ph.exec.queue
        assertTrue("no timer left: $queue", queue.isEmpty())
        assertTrue("fifty files came, ${ph.said.get()} messages went", ph.said.get() <= 6)
        val before = ph.said.get(); val into = ph.entriesIn
        Thread.sleep(3000)
        assertEquals(before, ph.said.get()); assertEquals(into, ph.entriesIn); assertTrue(queue.isEmpty())
    }

    @Test fun aSharedFolderWithPatterns() {
        val f = "0123456789abcdef"
        val pc = pc(f = f); val ph = Phone(pc, patterns = "*.raw\n/private/\n", f = f)
        ph.write("a.jpg", "a"); ph.write("a.raw", "raw"); ph.write("private/x.txt", "secret")
        pc.write("b.raw", "their raw"); pc.write("b.jpg", "b")
        ph.up()
        until("the rest") { pc.files()["a.jpg"] == "a" && ph.files()["b.jpg"] == "b" }
        Thread.sleep(300)
        assertEquals(setOf("a.jpg", "b.jpg", "b.raw"), pc.files().keys); assertEquals(setOf("a.jpg", "a.raw", "b.jpg", "private/x.txt"), ph.files().keys)
    }

    @Test fun onlyThePairedComputerGetsAnything() {
        val pc = pc(); val ph = Phone(pc)
        ph.write("secret.txt", "s"); pc.write("p.txt", "p"); ph.wrongFp = true
        ph.up(); Thread.sleep(1200)
        assertEquals(setOf("p.txt"), pc.files().keys); assertEquals(setOf("secret.txt"), ph.files().keys)
        ph.down(); ph.wrongFp = false; ph.up(); same(ph, pc)
    }

    @Test fun aChangeGoesOnToTheNextComputer() {
        val a = pc("one"); val b = pc("two")
        val ph = Phone(a)
        a.write("a.txt", "from one"); ph.up(); same(ph, a); ph.down()
        // The same phone with the other computer, which never meets the first.
        ph.pc = b; ph.memory.have = null
        b.write("b.txt", "from two")
        ph.up(); until("on the second") { b.files()["a.txt"] == "from one" }; same(ph, b); ph.down()
        ph.pc = a; ph.up(); same(ph, a)
        assertEquals("from two", a.files()["b.txt"])
    }
}
