package com.twindesk.tv

import org.junit.Assert.assertEquals
import org.junit.Test
import java.util.Locale

class I18nTest {
    @Test
    fun resolveMatchesSystemLocales() {
        assertEquals("zh-CN", I18n.resolve("", Locale.SIMPLIFIED_CHINESE))
        assertEquals("zh-TW", I18n.resolve("", Locale.TRADITIONAL_CHINESE))
        assertEquals("zh-TW", I18n.resolve("", Locale.forLanguageTag("zh-HK")))
        assertEquals("zh-TW", I18n.resolve("", Locale.forLanguageTag("zh-Hant-US")))
        assertEquals("en", I18n.resolve("", Locale.US))
        assertEquals("he", I18n.resolve("", Locale("iw", "IL")))
        assertEquals("id", I18n.resolve("", Locale("in", "ID")))
        assertEquals("pt-BR", I18n.resolve("", Locale("pt", "PT")))
    }

    @Test
    fun explicitChoiceOverridesSystemLocale() {
        assertEquals("en", I18n.resolve("en", Locale.SIMPLIFIED_CHINESE))
        assertEquals("zh-CN", I18n.resolve("zh-CN", Locale.US))
    }

    @Test
    fun trReplacesPlaceholdersAndStripsContextPrefix() {
        assertEquals("Hello Alice", tr("Hello {name}", "name" to "Alice"))
        assertEquals("Back", tr("camera|Back"))
    }
}
