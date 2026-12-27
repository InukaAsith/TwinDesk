// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// PhoneKey.kt's arithmetic against what shared/phonekey.js made (an unlock written out by it), the pattern's
// rules and the lock pad's digits.
package com.twindesk.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.spec.PKCS8EncodedKeySpec
import java.util.Base64

class PhoneKeyTest {
    private val priv = "MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQg9sxr9gjnt1z9aUvB7GuQubM3/ewccz+TqHN96DImt8ChRANCAARO/u4VHwVOjaUGrFJ3eTyb9A869S7uLtVR7pZWUfQBnXKi5QggzIxIwp7/q5WtgZLb8G3sM57Amo/TiMvRTCgF"
    private val phone = "BE7+7hUfBU6NpQasUnd5PJv0Dzr1Lu4u1VHullZR9AGdcqLlCCDMjEjCnv+rla2BktvwbewznsCaj9OIy9FMKAU="
    private val pc = "BAkkECO3Eq8bCenNW8D0mveGFpZSIjd5BH2jgrUc33jvKRbjv+dGrkNvcgk1P44EkAMHVyu7zEvPybvuu8RwgiY="
    private val box = "G3Z3KpEllDeHtdMSkWwuKr1G3tT1UfjlBUbaQE2QeJ7OvGA4f3mVEyaLWAE9c2MRdtLSPm4TiRHkU8pw"
    private val ec = "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEg9qbuswz2Vv6vg37/9KF8cg/G2ERWj95oiumUA0RN++1/1mjw70wvex19vYU40b9vdEydVe+rzOXTjJQQz/6KA=="
    private val ecSig = "MEYCIQCP8rAr9nSnbB90zf2+e/RKyENCnYnB4v6nk2NAFFU9uwIhAJzERTTRhutFm8Fn5fi14onUcYEwptCyghzFBxY2C8oZ"
    private val rsa = "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAvx5Gw138i0wNkYjbfYPtCCJt9ZMMLFtVYf6pqkE2P7lHNRJE6B9YViit98pzbfqBAj/OxUomZUbUTklQleRXDVuWeOENSgGpyDCyShLxIGYC4b4pc6RvF3YhZl3UtY2u8MVXLLOl6KnKxvjJw8/DYsKgdX4EIYwQsQVa5fvtYgz5SkUSsmJfa3MzsNE2lBRfcSNSvuo4t5QX6RQERO0gE8seQOEQg7jPWOrIpOtxASIVfY7hdZrxZ11u9j0yMrPSR9Tu6azckRax1Sj0i1AjpcSuTjyMjMcx5UuyROlmZeXD5ASDAPdFK0JaY49Wo+2FrXHXNNRRYkdN7AMy20MKWwIDAQAB"
    private val rsaSig = "s4bOv5Bl+mkhk7NsUSWIAVrKY/mtFePAbcB1unfVPnjiDRbbS7rJSt76LaCrnySxM8t3nViHd2Xvq1L5tD3wzs0xz70lFNvtK0ATMUz+vNsTTmbxZkSlo7UZ8zg2li++chWwusCspRUcbRR1Rzljbz7lic+D+KS11YtpXIbqK1V1Rz3kCYsLE0/7WnNbiMR+wcwA9uYyRpggrcxI7Eg1eyz6UsqV4oOa+8zZuKKS+kgphJSIO/v8JRHvHo/ercEDXTMO+RG96lSZyOTxaKarbiDHfjAymYEt49NYHNeuWTGVkqTVcUcQXIzITYmW0CylrG2wvcYY9Ky96sQdPR8L2w=="
    private val code = "A82F 5660"

    private fun d(s: String) = Base64.getDecoder().decode(s)
    private val bound = PhoneKeyWire.transcript("open", "ph", "pc", "k1", "n1", phone, pc)

    @Test fun opensWhatTheComputerSealed() {
        val ours = KeyFactory.getInstance("EC").generatePrivate(PKCS8EncodedKeySpec(d(priv)))
        val key = PhoneKeyWire.shared(ours, d(pc), bound)
        assertEquals("k".repeat(32), String(PhoneKeyWire.open(key, d(box), bound)))
        assertTrue(runCatching { PhoneKeyWire.open(key, d(box), PhoneKeyWire.transcript("open", "ph", "pc", "k1", "n2", phone, pc)) }.isFailure)
        assertTrue(runCatching { PhoneKeyWire.shared(ours, ByteArray(65).also { it[0] = 4 }, bound) }.isFailure) // not on the curve
    }

    @Test fun takesTouchIdAndHelloSignatures() {
        for ((k, s) in listOf(ec to ecSig, rsa to rsaSig)) {
            val p = PhoneKeyWire.peerKey(k)!!
            assertTrue(PhoneKeyWire.signed(p, bound, d(s)))
            assertFalse(PhoneKeyWire.signed(p, bound + 1, d(s)))
        }
        assertFalse(PhoneKeyWire.signed(PhoneKeyWire.peerKey(ec)!!, bound, d(rsaSig)))
        assertEquals(code, PhoneKeyWire.code(ec, rsa))
        val weak = KeyPairGenerator.getInstance("RSA").apply { initialize(1024) }.generateKeyPair().public.encoded
        assertNull(PhoneKeyWire.peerKey(Base64.getEncoder().encodeToString(weak)))
        assertNull(PhoneKeyWire.peerKey("AAAA"))
    }

    @Test fun aFieldHoldsNoLineBreak() {
        assertTrue(runCatching { PhoneKeyWire.transcript("open", "a\nb") }.isFailure)
        assertTrue(runCatching { PhoneKeyWire.transcript("open", "") }.isFailure)
    }

    @Test fun keepsALockWithoutItsLength() {
        val a = LockSecret(LockSecret.Kind.PIN, "1234").bytes()
        val b = LockSecret(LockSecret.Kind.PASSWORD, "pässwörd ".repeat(7)).bytes()
        assertEquals(a.size, b.size)
        assertEquals("pässwörd ".repeat(7), LockSecret.of(b)!!.text)
        assertEquals(LockSecret.Kind.PIN, LockSecret.of(a)!!.kind)
        assertFalse(LockSecret(LockSecret.Kind.PATTERN, "1231").valid)
        assertNotNull(LockSecret.of(LockSecret(LockSecret.Kind.PASSWORD, "漢".repeat(64)).bytes()))
    }

    @Test fun aDotJumpedOverCounts() {
        assertEquals("123", patternAdd("1", '3'))
        assertEquals("159", patternAdd("1", '9'))
        assertEquals("213", patternAdd("21", '3'))
        assertEquals("16", patternAdd("1", '6'))
        assertEquals("1", patternAdd("1", '1'))
    }

    @Test fun readsTheKeys() {
        assertEquals('2', LockPad.digit("2"))
        assertEquals('2', LockPad.digit(null, "2 ABC"))
        assertEquals('0', LockPad.digit("0 +"))
        assertNull(LockPad.digit("12", "Enter"))
    }
}
