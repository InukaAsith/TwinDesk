// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import org.junit.Assert.assertEquals
import org.junit.Test
import java.nio.charset.Charset

class MessagesTest {
    @Test fun decodesUtf8MmsSnippetStoredAsLatin1() {
        val korean = "안녕하세요, 트윈데스크입니다!"
        val raw = String(korean.toByteArray(Charsets.UTF_8), Charsets.ISO_8859_1)
        assertEquals(korean, Messages.decodeSnippet(raw, 106))
    }

    @Test fun decodesEucKrMmsSnippetStoredAsLatin1() {
        val korean = "한글 테스트"
        val raw = String(korean.toByteArray(Charset.forName("EUC-KR")), Charsets.ISO_8859_1)
        assertEquals(korean, Messages.decodeSnippet(raw, 38))
    }

    @Test fun leavesAlreadyDecodedUnicodeUntouched() {
        val korean = "이미 디코딩된 한글"
        assertEquals(korean, Messages.decodeSnippet(korean, 106))
    }

    @Test fun leavesZeroOrUnknownCharsetUntouched() {
        val ascii = "Hello world"
        assertEquals(ascii, Messages.decodeSnippet(ascii, 0))
        assertEquals(ascii, Messages.decodeSnippet(ascii, 4))
        assertEquals(ascii, Messages.decodeSnippet(ascii, 99999))
        assertEquals("", Messages.decodeSnippet("", 106))
    }
}
