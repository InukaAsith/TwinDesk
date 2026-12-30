// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Biometric unlock (shared/fullkvm/unlock-host.js, docs/full-kvm.md): this phone's fingerprint unlocks a
// computer running TwinDesk's Full KVM service. Off on a new install (General › Biometric unlock).
//   - For each computer a P-256 key in the Android Keystore (StrongBox when there is one), usable only
//     right after a strong biometric, per use, and gone when a new fingerprint is enrolled. The computer
//     keeps its public half and checks each signature itself.
//   - Windows also keeps the person's password under a key K that only this phone holds: an AES-GCM
//     Keystore key wraps it; it opens only within seconds of the same fingerprint.
//   - The prompt names the computer as this phone knows it (its pairing), never as a request says.
//   - Three no's or no answers in ten minutes: the computer's requests are refused for ten minutes.
//   - The computer locked: a notification (or, on screen, the Unlock button on Overview).
//   unlock.hi {key} → ; unlock.state ← ; unlock.want {key} → ; unlock.ask ← ; unlock.sign {nonce, key, sig, k?} → ;
//   unlock.no → ; unlock.done ← ; unlock.end ← ; unlock.enroll ← ; unlock.key → ; unlock.saved ← ; unlock.forget ←
package com.twindesk.android

import android.app.Activity
import android.app.KeyguardManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.pm.PackageManager
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.CancellationSignal
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.security.keystore.StrongBoxUnavailableException
import android.util.Base64
import org.json.JSONObject
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.Signature
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

class Unlock(core: Core) : Feature(core) {
    companion object {
        const val HI = "unlock.hi"; const val STATE = "unlock.state"; const val WANT = "unlock.want"; const val ASK = "unlock.ask"
        const val SIGN = "unlock.sign"; const val NO = "unlock.no"; const val DONE = "unlock.done"; const val END = "unlock.end"
        const val ENROLL = "unlock.enroll"; const val KEY = "unlock.key"; const val SAVED = "unlock.saved"; const val FORGET = "unlock.forget"
        private const val PREFIX = "twindesk-unlock-v1"
        private const val CH = "unlock"
        private const val NOTE_ID = 31
        private const val WRAP_SECONDS = 10
        private val KEY_ID = Regex("^[A-Za-z0-9_-]{8,64}$")
    }

    // What the connected computer says (unlock.state).
    class State(val on: Boolean, val set: Boolean, val locked: Boolean, val name: String, val key: String, val off: String)
    // A request waiting for this phone's owner: an unlock (nonce) or Add phone (rid), from host (the connected
    // computer, or another of its mesh through it).
    class Pending(val host: String, val id: String, val enroll: Boolean, val user: String, val nonce: String, val wrapped: String, val wrap: String, val why: String)

    private val prefs = core.ctx.getSharedPreferences("unlock", Context.MODE_PRIVATE)
    private val states = java.util.concurrent.ConcurrentHashMap<String, State>() // computer id → what it said
    private val said = java.util.Collections.synchronizedSet(HashSet<String>()) // the mesh's computers told our key this session
    @Volatile var pending: Pending? = null; private set
    @Volatile var note: String = ""; private set
    private var hostId = ""
    private var hostName = ""
    private val staged = java.util.concurrent.ConcurrentHashMap<String, String>() // computer id → key made for Add, until saved
    private val refusals = HashMap<String, ArrayList<Long>>()
    private val quietUntil = HashMap<String, Long>()
    private var cancel: CancellationSignal? = null

    // The connected computer's state (Overview); none from a computer without TwinDesk Professional.
    val state: State? get() = states[hostId]
    val connected: Boolean get() = hostId.isNotEmpty() && core.link.connected
    fun stateOf(id: String): State? = states[id]
    // This phone still holds the key the connected computer knows (gone with a new fingerprint). Looked up once per key and state.
    private var keySeen: Pair<State, Boolean>? = null
    fun keyHere(): Boolean {
        val s = state ?: return false
        keySeen?.let { if (it.first === s) return it.second }
        return hasKey(s.key).also { keySeen = s to it }
    }

    fun canUnlockHost(): Boolean = state?.let { it.locked && on && keyHere() } == true

    var on: Boolean
        get() = core.store.flag("unlock", false)
        set(v) { core.store.setFlag("unlock", v); if (!v) { pending = null; dismiss() }; said.clear(); hi(hostId); core.remote.pushUnlock(); core.changed() }

    // Whether this phone can do it at all: a strong biometric and a screen lock.
    fun supported(): Boolean = runCatching {
        val km = core.ctx.getSystemService(KeyguardManager::class.java)
        val bm = core.ctx.getSystemService(BiometricManager::class.java)
        km != null && km.isDeviceSecure && bm != null && bm.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG) == BiometricManager.BIOMETRIC_SUCCESS
    }.getOrDefault(false)

    private fun keyFor(host: String) = prefs.getString("host.$host", "") ?: ""

    override fun onWelcome(host: Host) {
        hostId = host.id
        hostName = host.name
        states.clear()
        said.clear()
        hi(hostId)
    }

    override fun onClosed() {
        states.clear()
        said.clear()
        pending = null
        dismiss()
    }

    // To the connected computer only: a phone unlocks no other computer of its mesh.
    private fun send(host: String, m: JSONObject) {
        if (host.isEmpty() || host != hostId) return
        core.send(m)
    }

    private fun hi(host: String) {
        if (host.isEmpty()) return
        send(host, JSONObject().put("t", HI).put("key", if (on) keyFor(host) else ""))
    }

    override fun onMessage(t: String, m: JSONObject): Boolean {
        if (!t.startsWith("unlock.")) return false
        return handle(t, m, hostId)
    }

    private fun handle(t: String, m: JSONObject, host: String): Boolean {
        when (t) {
            STATE -> {
                val was = states[host]
                val s = State(m.optBoolean("on"), m.optBoolean("set"), m.optBoolean("locked"), m.optString("name").take(64), m.optString("key"), m.optString("off").take(120))
                states[host] = s
                // The key the computer knows is gone here (a new fingerprint): say so once.
                if (s.set && !hasKey(s.key)) note = tr("Key lost. Add this phone again on {name}.", "name" to shown(host))
                if (host == hostId && on && s.on && s.set && s.locked && was?.locked != true && !MainActivity.shown) notifyLocked()
                if (host == hostId && !s.locked) dismiss()
                core.changed()
            }
            ASK -> {
                val nonce = m.optString("nonce").take(80)
                if (!on || keyFor(host).isEmpty()) return no(host, nonce, "off")
                if (System.currentTimeMillis() < (quietUntil[host] ?: 0L)) return no(host, nonce, "busy")
                if (pending != null) return no(host, nonce, "busy") // one prompt at a time
                pending = Pending(host, nonce, false, m.optString("user").take(64), nonce, m.optString("wrapped").take(1000), "", m.optString("why"))
                if (!MainActivity.shown && !core.remote.active && !core.screen.viewing) notifyAsk() // tapped, TwinDesk opens and the prompt with it
                core.remote.pushUnlock()
                core.changed()
            }
            ENROLL -> {
                val rid = m.optString("rid").take(40)
                if (!on) { send(host, JSONObject().put("t", NO).put("rid", rid).put("why", tr("Turn on Biometric unlock on this phone first"))); return true }
                if (!supported()) { send(host, JSONObject().put("t", NO).put("rid", rid).put("why", tr("This phone has no fingerprint set up"))); return true }
                if (pending != null) { send(host, JSONObject().put("t", NO).put("rid", rid).put("why", "Busy")); return true }
                pending = Pending(host, rid, true, m.optString("user").take(64), m.optString("nonce").take(80), "", m.optString("wrap").take(80), "")
                if (!MainActivity.shown) notifyAsk()
                core.changed()
            }
            SAVED -> {
                val key = m.optString("key")
                if (key.isNotEmpty() && key == staged[host]) {
                    if (m.optBoolean("ok")) {
                        keyFor(host).let { if (it.isNotEmpty() && it != key) delete(it) }
                        prefs.edit().putString("host.$host", key).apply()
                        note = tr("{name} can now be unlocked from this phone. Key {fp}", "name" to shown(host), "fp" to m.optString("fp"))
                    } else delete(key)
                    staged.remove(host)
                }
                core.changed()
            }
            DONE -> {
                note = if (m.optBoolean("ok")) tr("Unlocked {name}", "name" to shown(host)) else tr("{name} wasn’t unlocked: {why}", "name" to shown(host), "why" to tr(m.optString("why")))
                core.remote.pushUnlock()
                core.changed()
            }
            END -> {
                val p = pending
                if (p != null && p.host == host && p.nonce == m.optString("nonce") && !p.enroll) { pending = null; cancel?.cancel(); dismiss(); core.remote.pushUnlock(); core.changed() }
            }
            FORGET -> {
                val key = m.optString("key")
                if (key.isNotEmpty() && key == keyFor(host)) { delete(key); prefs.edit().remove("host.$host").apply(); core.remote.pushUnlock(); core.changed() }
            }
        }
        return true
    }

    // The name this phone knows the computer by: its pairing, or its mesh's view (never what a request says).
    private fun shown(host: String): String {
        if (host == hostId && hostName.isNotEmpty()) return hostName
        core.mesh.devices().firstOrNull { it.id == host }?.let { return it.name }
        return states[host]?.name?.ifEmpty { null } ?: tr("the computer")
    }

    private fun no(host: String, nonce: String, why: String): Boolean {
        send(host, JSONObject().put("t", NO).put("nonce", nonce).put("why", why))
        return true
    }

    // Unlock (Overview, or the mesh manager for another computer): the computer sends a nonce (unlock.ask), and the prompt follows.
    fun want(host: String = hostId) {
        val k = keyFor(host)
        if (!on || k.isEmpty()) return
        send(host, JSONObject().put("t", WANT).put("key", k))
    }

    fun decline() {
        val p = pending ?: return
        pending = null
        if (p.enroll) send(p.host, JSONObject().put("t", NO).put("rid", p.id).put("why", tr("Not confirmed on the phone")))
        else { refused(p.host); no(p.host, p.nonce, "declined") }
        core.changed()
    }

    private fun refused(host: String) {
        val now = System.currentTimeMillis()
        val list = refusals.getOrPut(host) { ArrayList() }
        list.removeAll { it < now - 10 * 60_000 }
        list.add(now)
        if (list.size >= 3) { quietUntil[host] = now + 10 * 60_000; list.clear() }
    }

    // ---- the prompt (MainActivity calls it for the pending request, on screen) ----

    fun prompt(act: Activity) {
        val p = pending ?: return
        dismiss()
        val sig: Signature
        val keyId: String
        val pub: String
        try {
            if (p.enroll) {
                keyId = "k" + Proto.randomHex(12)
                pub = makeKey(keyId)
                if (p.wrap.isNotEmpty()) makeWrapKey(keyId)
                staged[p.host] = keyId
            } else {
                keyId = keyFor(p.host)
                pub = ""
            }
            sig = Signature.getInstance("SHA256withECDSA").apply { initSign(privateKey(keyId) ?: throw IllegalStateException("no key")) }
        } catch (e: Exception) {
            if (p.enroll) { send(p.host, JSONObject().put("t", NO).put("rid", p.id).put("why", tr("This phone couldn’t make a key"))); staged.remove(p.host)?.let { delete(it) } }
            else { note = tr("Key lost. Add this phone again on {name}.", "name" to shown(p.host)); no(p.host, p.nonce, "gone") }
            pending = null
            core.changed()
            return
        }
        val title = if (p.enroll) tr("Let {name} be unlocked from this phone?", "name" to shown(p.host)) else tr("Unlock {name}", "name" to shown(p.host))
        val subtitle = if (p.user.isNotEmpty()) tr("As {user}", "user" to p.user) else ""
        val c = CancellationSignal()
        cancel = c
        val b = BiometricPrompt.Builder(act).setTitle(title).setNegativeButton(tr("Cancel"), act.mainExecutor) { _, _ -> decline() }
        if (subtitle.isNotEmpty()) b.setSubtitle(subtitle)
        if (Build.VERSION.SDK_INT >= 30) b.setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
        runCatching {
            b.build().authenticate(BiometricPrompt.CryptoObject(sig), c, act.mainExecutor, object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    val s = result.cryptoObject?.signature ?: return decline()
                    core.bg.execute { finish(p, keyId, pub, s) }
                }
                override fun onAuthenticationError(code: Int, msg: CharSequence) {
                    if (pending === p) decline()
                }
            })
        }.onFailure { decline() }
    }

    private fun finish(p: Pending, keyId: String, pub: String, s: Signature) {
        try {
            s.update("$PREFIX\n${p.user}\n${p.nonce}".toByteArray(Charsets.UTF_8))
            val sig = b64(s.sign())
            if (p.enroll) {
                val m = JSONObject().put("t", KEY).put("rid", p.id).put("key", keyId).put("pub", pub).put("sig", sig)
                    .put("kind", "fingerprint").put("name", core.store.deviceName)
                if (p.wrap.isNotEmpty()) m.put("wrapped", wrap(keyId, Base64.decode(p.wrap, Base64.DEFAULT)))
                send(p.host, m)
            } else {
                val m = JSONObject().put("t", SIGN).put("nonce", p.nonce).put("key", keyId).put("sig", sig)
                if (p.wrapped.isNotEmpty()) m.put("k", unwrap(keyId, p.wrapped))
                send(p.host, m)
            }
        } catch (e: Exception) {
            if (p.enroll) send(p.host, JSONObject().put("t", NO).put("rid", p.id).put("why", tr("This phone couldn’t keep the key")))
            else no(p.host, p.nonce, "failed")
        }
        if (pending === p) pending = null
        core.changed()
    }

    // ---- the Keystore ----

    private fun ks() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    private fun privateKey(id: String): PrivateKey? = runCatching { ks().getKey("td_unlock_$id", null) as? PrivateKey }.getOrNull()
    private fun hasKey(id: String) = id.isNotEmpty() && runCatching { ks().containsAlias("td_unlock_$id") }.getOrDefault(false)
    private fun strongBox() = Build.VERSION.SDK_INT >= 28 && core.ctx.packageManager.hasSystemFeature(PackageManager.FEATURE_STRONGBOX_KEYSTORE)

    private fun makeKey(id: String): String {
        fun spec(sb: Boolean) = KeyGenParameterSpec.Builder("td_unlock_$id", KeyProperties.PURPOSE_SIGN)
            .setAlgorithmParameterSpec(java.security.spec.ECGenParameterSpec("secp256r1"))
            .setDigests(KeyProperties.DIGEST_SHA256)
            .setUserAuthenticationRequired(true)
            .setInvalidatedByBiometricEnrollment(true)
            .apply { if (Build.VERSION.SDK_INT >= 30) setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG) }
            .apply { if (sb) setIsStrongBoxBacked(true) }
            .build()
        val g = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore")
        val pair = try { g.initialize(spec(strongBox())); g.generateKeyPair() } catch (_: StrongBoxUnavailableException) { g.initialize(spec(false)); g.generateKeyPair() }
        return b64(pair.public.encoded) // SPKI DER
    }

    // Windows: K under an AES-GCM key that opens within seconds of the same fingerprint.
    private fun makeWrapKey(id: String) {
        fun spec(sb: Boolean) = KeyGenParameterSpec.Builder("td_unlockw_$id", KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setUserAuthenticationRequired(true)
            .setInvalidatedByBiometricEnrollment(true)
            .apply {
                if (Build.VERSION.SDK_INT >= 30) setUserAuthenticationParameters(WRAP_SECONDS, KeyProperties.AUTH_BIOMETRIC_STRONG)
                else @Suppress("DEPRECATION") setUserAuthenticationValidityDurationSeconds(WRAP_SECONDS)
            }
            .apply { if (sb) setIsStrongBoxBacked(true) }
            .build()
        val g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        try { g.init(spec(strongBox())); g.generateKey() } catch (_: StrongBoxUnavailableException) { g.init(spec(false)); g.generateKey() }
    }

    private fun wrapKey(id: String) = ks().getKey("td_unlockw_$id", null) as SecretKey

    private fun wrap(id: String, k: ByteArray): String {
        val c = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, wrapKey(id)) }
        val ct = c.doFinal(k)
        k.fill(0)
        return b64(c.iv + ct)
    }

    private fun unwrap(id: String, wrapped: String): String {
        val all = Base64.decode(wrapped, Base64.DEFAULT)
        val c = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, wrapKey(id), GCMParameterSpec(128, all, 0, 12)) }
        val k = c.doFinal(all, 12, all.size - 12)
        val out = b64(k)
        k.fill(0)
        return out
    }

    private fun delete(id: String) {
        runCatching { ks().deleteEntry("td_unlock_$id") }
        runCatching { ks().deleteEntry("td_unlockw_$id") }
    }

    private fun b64(b: ByteArray) = Base64.encodeToString(b, Base64.NO_WRAP)

    // ---- notifications ----

    private fun channel(): NotificationManager {
        val nm = core.ctx.getSystemService(NotificationManager::class.java)
        runCatching { nm.createNotificationChannel(NotificationChannel(CH, tr("Biometric unlock"), NotificationManager.IMPORTANCE_HIGH)) }
        return nm
    }

    private fun notifyLocked() = runCatching {
        channel().notify(NOTE_ID, Notification.Builder(core.ctx, CH).setSmallIcon(R.drawable.ic_stat)
            .setContentTitle(tr("{name} is locked", "name" to shown(hostId)))
            .setContentText(tr("Tap to unlock it with your fingerprint"))
            .setContentIntent(Notify.openApp(core.ctx)).setAutoCancel(true).build())
        wantOnOpen = true
    }

    private fun notifyAsk() = runCatching {
        val p = pending ?: return@runCatching
        channel().notify(NOTE_ID, Notification.Builder(core.ctx, CH).setSmallIcon(R.drawable.ic_stat)
            .setContentTitle(if (p.enroll) tr("Add this phone to {name}?", "name" to shown(p.host)) else tr("Unlock {name}?", "name" to shown(p.host)))
            .setContentText(tr("Tap to confirm with your fingerprint"))
            .setContentIntent(Notify.openApp(core.ctx)).setAutoCancel(true).setTimeoutAfter(30_000).build())
    }

    private fun dismiss() { runCatching { core.ctx.getSystemService(NotificationManager::class.java).cancel(NOTE_ID) } }

    // TwinDesk opened from "is locked": the Unlock asks at once.
    @Volatile var wantOnOpen = false
    fun opened() {
        if (wantOnOpen && state?.locked == true && pending == null) want()
        wantOnOpen = false
    }

    fun clearNote() { note = ""; core.changed() }
}
