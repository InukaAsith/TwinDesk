// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A computer's Touch ID or Windows Hello unlocks this phone (shared/phonekey.js, docs/phone-unlock.md). Off until
// it's turned on (General › Unlock) and the screen lock is typed in there, once for each computer.
//   - What's typed is kept only here, and this phone alone can't open it: it's encrypted under a key K that only
//     that computer can unwrap, after its fingerprint, and around that under a key of the Android Keystore.
//   - Each unlock: this phone signs a one-time code and a one-time ECDH key; the computer signs them back with
//     the key made for this phone, and K comes with it, encrypted for that one exchange. A code works once, for a
//     minute, from the computer it was made for.
//   - The PIN, password or pattern is entered on Android's own lock screen (LockPad.kt); it's never sent anywhere.
//   - Two tries in a row that don't open the phone, and that computer's copy is thrown away: the lock was changed.
package com.twindesk.android

import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.PowerManager
import android.os.SystemClock
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.security.keystore.StrongBoxUnavailableException
import android.util.Base64
import org.json.JSONObject
import java.math.BigInteger
import java.net.InetAddress
import java.security.KeyFactory
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.MessageDigest
import java.security.PrivateKey
import java.security.PublicKey
import java.security.SecureRandom
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.interfaces.RSAPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.X509EncodedKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.KeyGenerator
import javax.crypto.Mac
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

// The arithmetic of the exchange, the same as shared/phonekey.js (PhoneKeyTest checks it against that).
internal object PhoneKeyWire {
    const val PREFIX = "twindesk-phone-unlock-v1"
    private val SPKI_P256 = byteArrayOf(0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86.toByte(), 0x48, 0xce.toByte(), 0x3d, 0x02, 0x01, 0x06, 0x08, 0x2a, 0x86.toByte(), 0x48, 0xce.toByte(), 0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00)

    fun transcript(vararg f: String): ByteArray {
        require(f.all { it.isNotEmpty() && '\n' !in it && '\r' !in it })
        return (listOf(PREFIX) + f).joinToString("\n").toByteArray(Charsets.UTF_8)
    }

    fun sha(s: String) = sha(s.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
    fun sha(b: ByteArray): ByteArray = MessageDigest.getInstance("SHA-256").digest(b)

    fun ephemeral(): KeyPair = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()

    fun point(k: PublicKey): ByteArray {
        fun n(v: BigInteger) = v.toByteArray().let { b -> if (b.size > 32) b.copyOfRange(b.size - 32, b.size) else ByteArray(32 - b.size) + b }
        val w = (k as ECPublicKey).w
        return byteArrayOf(4) + n(w.affineX) + n(w.affineY)
    }

    // The AES key both sides get, for this transcript only (HKDF-SHA256, one block).
    fun shared(ours: PrivateKey, theirs: ByteArray, bound: ByteArray): ByteArray {
        require(theirs.size == 65 && theirs[0] == 4.toByte())
        val pub = KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(SPKI_P256 + theirs))
        val secret = KeyAgreement.getInstance("ECDH").run { init(ours); doPhase(pub, true); generateSecret() }
        fun hmac(k: ByteArray, d: ByteArray) = Mac.getInstance("HmacSHA256").run { init(SecretKeySpec(k, "HmacSHA256")); doFinal(d) }
        val prk = hmac(sha(bound), secret)
        secret.fill(0)
        return hmac(prk, "$PREFIX key".toByteArray() + byteArrayOf(1))
    }

    fun seal(key: ByteArray, plain: ByteArray, bound: ByteArray): ByteArray {
        val iv = ByteArray(12).also { SecureRandom().nextBytes(it) }
        val c = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv)); updateAAD(bound) }
        return iv + c.doFinal(plain)
    }

    fun open(key: ByteArray, box: ByteArray, bound: ByteArray): ByteArray {
        require(box.size > 28)
        val c = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, box, 0, 12)); updateAAD(bound) }
        return c.doFinal(box, 12, box.size - 12)
    }

    // The computer's key: P-256 (Touch ID) or RSA of 2048 to 4096 bits (Windows Hello); null when it's neither.
    fun peerKey(b64: String): PublicKey? {
        val spec = runCatching { X509EncodedKeySpec(java.util.Base64.getDecoder().decode(b64)) }.getOrNull() ?: return null
        runCatching { KeyFactory.getInstance("EC").generatePublic(spec) as ECPublicKey }.getOrNull()?.let { return if (it.params.order.bitLength() == 256) it else null }
        return runCatching { KeyFactory.getInstance("RSA").generatePublic(spec) as RSAPublicKey }.getOrNull()?.takeIf { it.modulus.bitLength() in 2048..4096 }
    }

    fun signed(pub: PublicKey, data: ByteArray, sig: ByteArray): Boolean = runCatching {
        Signature.getInstance(if (pub is RSAPublicKey) "SHA256withRSA" else "SHA256withECDSA").run { initVerify(pub); update(data); verify(sig) }
    }.getOrDefault(false)

    fun code(ours: String, theirs: String) = sha("$ours\n$theirs").take(8).uppercase().chunked(4).joinToString(" ")
}

// A screen lock or an app lock as typed in: PIN, password, or the pattern's dots in order ("1" top left … "9" bottom right).
internal class LockSecret(val kind: Kind, val text: String) {
    enum class Kind { PIN, PASSWORD, PATTERN }

    val valid get() = when (kind) {
        Kind.PIN -> text.length in 4..17 && text.all { it in '0'..'9' }
        Kind.PASSWORD -> text.length in 4..64
        Kind.PATTERN -> text.length in 4..9 && text.all { it in '1'..'9' } && text.toSet().size == text.length
    }

    // Always the same size, so the stored form doesn't tell how long it is.
    fun bytes(): ByteArray {
        val t = text.toByteArray(Charsets.UTF_8)
        return ByteArray(260).also { it[0] = kind.ordinal.toByte(); it[1] = (t.size shr 8).toByte(); it[2] = t.size.toByte(); t.copyInto(it, 3); t.fill(0) }
    }

    companion object {
        fun of(b: ByteArray): LockSecret? {
            if (b.size != 260) return null
            val n = ((b[1].toInt() and 255) shl 8) or (b[2].toInt() and 255)
            val kind = Kind.entries.getOrNull(b[0].toInt()) ?: return null
            return if (n > 257) null else LockSecret(kind, String(b, 3, n, Charsets.UTF_8))
        }
    }
}

class PhoneKey(core: Core) : Feature(core) {
    private companion object {
        const val ONCE_MS = 60_000L
        const val BAD_MAX = 5
        const val BAD_MS = 15 * 60_000L
        val KEY_ID = Regex("^[A-Za-z0-9_-]{8,64}$")
    }

    private class Adding(val host: String, val rid: String, val nonce: String, val pub: String, val eph: KeyPair, val screen: LockSecret, val app: LockSecret?)
    private class Asked(val host: String, val key: String, val nonce: String, val eph: KeyPair, val app: String?, val at: Long)

    private val prefs = core.ctx.getSharedPreferences("phonekey", Context.MODE_PRIVATE)
    private val km get() = core.ctx.getSystemService(KeyguardManager::class.java)
    private val pm get() = core.ctx.getSystemService(PowerManager::class.java)
    private var adding: Adding? = null
    private var asked: Asked? = null
    @Volatile private var entering = false
    private val bad = ArrayList<Long>()
    @Volatile var note = ""; private set

    // What the connected computer said (punlock.hi).
    class There(val on: Boolean, val can: Boolean, val kind: String, val key: String)
    @Volatile var there: There? = null; private set
    val busy get() = adding != null

    val supported get() = core.input.supported
    val secure get() = runCatching { km.isDeviceSecure }.getOrDefault(false)
    var on: Boolean
        get() = supported && core.store.flag("phonekey", false)
        set(v) {
            core.store.setFlag("phonekey", v)
            adding = null; asked = null; note = ""
            if (!v) hosts().forEach { remove(it.first) } // off: nothing of it is kept
            tell(); core.changed()
        }

    // The computers whose fingerprint opens this phone: id, name.
    fun hosts(): List<Pair<String, String>> = prefs.all.keys.mapNotNull { id -> kept(id)?.let { id to it.optString("name") } }
    private fun kept(host: String): JSONObject? = (prefs.all[host] as? String)?.let { runCatching { JSONObject(it) }.getOrNull() }
    fun has(host: String) = prefs.contains(host)
    fun hasApp(host: String) = kept(host)?.has("app") == true
    fun code(host: String) = kept(host)?.optString("code") ?: ""

    override fun onWelcome(host: Host) { there = null; tell() }
    override fun onClosed() { there = null; adding = null; asked = null }
    fun accessChanged() = tell()

    private fun say(t: String, vararg p: Pair<String, Any>) = core.send(msg("punlock.$t", *p))
    private fun tell() {
        val h = core.host?.id ?: return
        val k = kept(h)
        say("state", "on" to on, "set" to (k != null), "ready" to (InputService.running != null), "key" to (k?.optString("key") ?: ""))
    }

    // This network, the cable or Bluetooth: never a tailnet, the relay or the internet.
    private fun near(): Boolean {
        if (core.link.ble) return true
        val (a, port) = core.link.endpoint() ?: return false
        if (Tailnet.isTailnet(a) || a == "127.0.0.1" && port in Relay.ports) return false
        if (!a.matches(Regex("^[0-9.]+$|^\\[?[0-9a-fA-F:]+(%.*)?]?$"))) return false
        val ip = runCatching { InetAddress.getByName(a) }.getOrNull() ?: return false
        return ip.isLoopbackAddress || ip.isSiteLocalAddress || ip.isLinkLocalAddress || ip.address.size == 16 && (ip.address[0].toInt() and 0xfe) == 0xfc
    }

    override fun onMessage(t: String, m: JSONObject): Boolean {
        if (!t.startsWith("punlock.")) return false
        val host = core.host ?: return true
        when (t.removePrefix("punlock.")) {
            "hi" -> {
                there = There(m.optBoolean("on"), m.optBoolean("can"), m.optString("kind"), m.optString("key"))
                tell(); core.changed()
            }
            "key" -> { val a = adding; if (a != null && a.host == host.id && a.rid == m.optString("rid")) { adding = null; core.bg.execute { add(a, host, m) } } }
            "no" -> {
                val a = adding
                if (a != null && a.rid == m.optString("rid")) { adding = null; note = why(m.optString("why"), host.name) }
                if (asked?.nonce == m.optString("nonce")) asked = null
                core.changed()
            }
            "want" -> if (on) core.bg.execute { runCatching { want(host.id, m.optString("key")) }.onFailure { done(false, "failed") } } else done(false, "off")
            "sign" -> { val a = asked; asked = null; core.bg.execute { runCatching { open(host.id, a, m) }.onFailure { done(false, "failed") } } }
            "forget" -> if (kept(host.id)?.optString("key") == m.optString("key") && m.optString("key").isNotEmpty()) { remove(host.id); note = why("gone", host.name); tell(); core.changed() }
        }
        return true
    }

    private fun done(ok: Boolean, why: String = "") { say("done", "ok" to ok, "why" to why) }
    private fun why(w: String, name: String) = when (w) {
        "off" -> tr("Turn on Unlock with a fingerprint on {name} first", "name" to name)
        "none" -> tr("{name} has no Touch ID or Windows Hello set up", "name" to name)
        "net" -> tr("Only on the same network, the USB cable or Bluetooth")
        "cancelled" -> tr("Not confirmed on {name}", "name" to name)
        "gone" -> tr("The fingerprints on {name} changed. Add it again", "name" to name)
        else -> tr("That didn’t work. Try again")
    }

    // ---- adding a computer ----

    internal fun start(screen: LockSecret, app: LockSecret?) {
        val h = core.host ?: return
        if (!on || !screen.valid || app?.valid == false) return
        note = ""
        core.bg.execute {
            runCatching {
                val pub = identity(h.id)
                val eph = PhoneKeyWire.ephemeral()
                val a = Adding(h.id, "r" + Proto.randomHex(12), once(), pub, eph, screen, app)
                adding = a
                val e = b64(PhoneKeyWire.point(eph.public))
                say("enroll", "rid" to a.rid, "nonce" to a.nonce, "pub" to pub, "eph" to e, "sig" to sign(h.id, PhoneKeyWire.transcript("enroll", core.store.deviceId, h.id, a.nonce, pub, e)))
                core.bg.schedule({ if (adding === a) { adding = null; note = why("", h.name); core.changed() } }, 90, java.util.concurrent.TimeUnit.SECONDS)
            }.onFailure { adding = null; note = why("", h.name) }
            core.changed()
        }
        core.changed()
    }

    private fun add(a: Adding, h: Host, m: JSONObject) {
        val key = m.optString("key"); val pub = m.optString("pub").take(1000); val eph = m.optString("eph").take(200); val wrapped = m.optString("wrapped").take(2000)
        val ok = runCatching {
            require(on && near() && KEY_ID.matches(key) && wrapped.isNotEmpty())
            val peer = requireNotNull(PhoneKeyWire.peerKey(pub))
            val bound = PhoneKeyWire.transcript("add", core.store.deviceId, h.id, key, a.nonce, a.pub, b64(PhoneKeyWire.point(a.eph.public)), pub, eph, PhoneKeyWire.sha(wrapped))
            require(PhoneKeyWire.signed(peer, bound, un64(m.optString("sig"))))
            val k = PhoneKeyWire.open(PhoneKeyWire.shared(a.eph.private, un64(eph), bound), un64(m.optString("box")), bound)
            require(k.size == 32)
            val o = JSONObject().put("name", h.name).put("key", key).put("pub", pub).put("wrapped", wrapped).put("code", PhoneKeyWire.code(a.pub, pub)).put("bad", 0)
            o.put("screen", keep(h.id, "screen", k, a.screen))
            a.app?.let { o.put("app", keep(h.id, "app", k, it)) }
            k.fill(0)
            check(prefs.edit().putString(h.id, o.toString()).commit())
        }.isSuccess
        say("saved", "rid" to a.rid, "key" to key, "ok" to ok)
        note = if (ok) tr("{name} can now unlock this phone. Both show the code {code}", "name" to h.name, "code" to code(h.id)) else why("", h.name)
        tell(); core.changed()
    }

    fun forget(host: String) {
        val key = kept(host)?.optString("key") ?: return
        if (core.host?.id == host) say("forget", "key" to key)
        remove(host); note = ""
        tell(); core.changed()
    }

    private fun remove(host: String) {
        prefs.edit().remove(host).commit()
        for (a in listOf("td_phonekey_id_", "td_phonekey_box_")) runCatching { ks().deleteEntry(a + host) }
    }

    // ---- unlocking ----

    private fun want(host: String, key: String) {
        val k = kept(host)
        if (k == null || k.optString("key") != key) { tell(); return done(false, "gone") }
        if (InputService.running == null) { tell(); return done(false, "access") }
        if (!near()) return done(false, "net")
        synchronized(bad) { bad.removeAll { it < SystemClock.elapsedRealtime() - BAD_MS }; if (bad.size >= BAD_MAX) return done(false, "wait") }
        if (entering) return done(false, "busy")
        var app: String? = null
        if (!pm.isInteractive || km.isKeyguardLocked) {
            wake()
            for (i in 0 until 10) { if (pm.isInteractive) break; Thread.sleep(50) }
            if (!km.isDeviceLocked) { // only a swipe, or Android already trusts it: nothing to type
                for (i in 0 until 20) { if (!km.isKeyguardLocked) break; Thread.sleep(100) }
                return done(!km.isKeyguardLocked, "open")
            }
        } else {
            app = if (k.has("app")) InputService.running?.let { LockPad(it).appLock(learned()) } else null
            if (app == null) return done(true, "open")
        }
        val a = Asked(host, key, once(), PhoneKeyWire.ephemeral(), app, SystemClock.elapsedRealtime())
        asked = a
        val e = b64(PhoneKeyWire.point(a.eph.public)); val wrapped = k.optString("wrapped")
        say("ask", "nonce" to a.nonce, "eph" to e, "wrapped" to wrapped, "sig" to sign(host, PhoneKeyWire.transcript("ask", core.store.deviceId, host, key, a.nonce, e, PhoneKeyWire.sha(wrapped))))
    }

    private fun open(host: String, a: Asked?, m: JSONObject) {
        if (a == null || a.host != host || a.nonce != m.optString("nonce") || SystemClock.elapsedRealtime() - a.at > ONCE_MS) return done(false, "late")
        val k = kept(host)
        if (!on || k == null || k.optString("key") != a.key || !near()) return done(false, "off")
        val eph = m.optString("eph").take(200)
        val slot = if (a.app != null) "app" else "screen"
        val secret = runCatching {
            val bound = PhoneKeyWire.transcript("open", core.store.deviceId, host, a.key, a.nonce, b64(PhoneKeyWire.point(a.eph.public)), eph)
            require(PhoneKeyWire.signed(PhoneKeyWire.peerKey(k.optString("pub"))!!, bound, un64(m.optString("sig"))))
            val key = PhoneKeyWire.open(PhoneKeyWire.shared(a.eph.private, un64(eph), bound), un64(m.optString("box")), bound)
            val c = Cipher.getInstance("AES/GCM/NoPadding"); val all = un64(k.getString(slot))
            c.init(Cipher.DECRYPT_MODE, ks().getKey("td_phonekey_box_$host", null) as SecretKey, GCMParameterSpec(128, all, 0, 12))
            val plain = PhoneKeyWire.open(key, c.doFinal(all, 12, all.size - 12), PhoneKeyWire.transcript("kept", slot, host))
            key.fill(0)
            LockSecret.of(plain).also { plain.fill(0) }!!
        }.getOrElse {
            synchronized(bad) { bad.add(SystemClock.elapsedRealtime()) }
            return done(false, "failed")
        }
        val s = InputService.running ?: return done(false, "access")
        entering = true
        val r = try { LockPad(s).enter(secret, a.app, ::wake) { km.isKeyguardLocked } } finally { entering = false }
        if (r == "") { save(host, k.put("bad", 0)); return done(true) }
        if (r == "wrong") {
            val n = k.optInt("bad") + 1
            if (n >= 2) { forget(host); note = tr("The screen lock saved here no longer opens this phone. Add the computer again"); core.changed() } else save(host, k.put("bad", n))
        }
        done(false, r)
    }

    private fun save(host: String, k: JSONObject) { if (prefs.contains(host)) prefs.edit().putString(host, k.toString()).apply() }

    // The screen on and Android's own unlock prompt up (Wake.kt): allowed from the background while the
    // Accessibility service runs.
    private fun wake() {
        runCatching { core.ctx.startActivity(Intent(core.ctx, WakeActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION)) }
    }

    // ---- an app lock this phone's maker made that isn't in the list (LockPad.LOCKERS): found by opening it once ----

    private var learnUntil = 0L
    val learning get() = SystemClock.elapsedRealtime() < learnUntil
    fun learned(): Set<String> = prefs.getStringSet("+lockers", emptySet()) ?: emptySet()
    fun learn() { learnUntil = SystemClock.elapsedRealtime() + 120_000; note = tr("Now open an app that’s locked"); core.changed() }
    fun window(pkg: String, s: InputService) { // a window came to the front (Input.kt)
        if (!learning || pkg == core.ctx.packageName || pkg == LockPad.SYSTEM_UI) return
        core.bg.schedule({
            if (learning && LockPad(s).isPad(pkg)) {
                learnUntil = 0
                prefs.edit().putStringSet("+lockers", learned() + pkg).apply()
                val label = runCatching { core.ctx.packageManager.run { getApplicationLabel(getApplicationInfo(pkg, 0)).toString() } }.getOrDefault(pkg)
                note = tr("App lock found: {app}", "app" to label)
                core.changed()
            }
        }, 700, java.util.concurrent.TimeUnit.MILLISECONDS)
    }

    // ---- keys ----

    private fun once(): String = Base64.encodeToString(ByteArray(32).also { SecureRandom().nextBytes(it) }, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
    private fun b64(b: ByteArray) = Base64.encodeToString(b, Base64.NO_WRAP)
    private fun un64(s: String): ByteArray = Base64.decode(s.take(4000), Base64.DEFAULT)
    private fun ks() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    private fun <T> strong(make: (Boolean) -> T): T =
        if (Build.VERSION.SDK_INT >= 28 && core.ctx.packageManager.hasSystemFeature(PackageManager.FEATURE_STRONGBOX_KEYSTORE)) try { make(true) } catch (_: StrongBoxUnavailableException) { make(false) } else make(false)

    // This phone's own key for that computer: what the computer checks each ask with. Usable while the phone is
    // locked, as that's when it's needed.
    private fun identity(host: String): String {
        val alias = "td_phonekey_id_$host"
        ks().getCertificate(alias)?.let { return b64(it.publicKey.encoded) }
        return strong { sb ->
            val g = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore")
            g.initialize(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN).setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1")).setDigests(KeyProperties.DIGEST_SHA256).setIsStrongBoxBacked(sb).build())
            b64(g.generateKeyPair().public.encoded)
        }
    }

    private fun sign(host: String, data: ByteArray): String = Signature.getInstance("SHA256withECDSA").run { initSign(ks().getKey("td_phonekey_id_$host", null) as PrivateKey); update(data); b64(sign()) }

    private fun keep(host: String, slot: String, k: ByteArray, s: LockSecret): String {
        val alias = "td_phonekey_box_$host"
        val key = ks().getKey(alias, null) as? SecretKey ?: strong { sb ->
            KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
                init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).setIsStrongBoxBacked(sb).build())
                generateKey()
            }
        }
        val plain = s.bytes()
        val inner = PhoneKeyWire.seal(k, plain, PhoneKeyWire.transcript("kept", slot, host))
        plain.fill(0)
        val c = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key) }
        val out = c.doFinal(inner)
        return b64(c.iv + out)
    }
}
