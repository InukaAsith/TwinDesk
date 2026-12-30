// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The TV app's language, mirroring android/.../I18n.kt without Compose:
// English text in the code is the key; assets/i18n/<lang>.json (copied from the phone app)
// supplies shared translations and assets/i18n-tv/<lang>.json overlays TV-specific strings.
// Missing entries fall back to English.
package com.twindesk.tv

import android.content.Context
import org.json.JSONObject
import java.util.Locale

object I18n {
    val LANGUAGES = listOf(
        "en" to "English", "zh-CN" to "简体中文", "zh-TW" to "繁體中文", "ru" to "Русский",
        "tr" to "Türkçe", "pt-BR" to "Português (Brasil)", "de" to "Deutsch", "es" to "Español",
        "he" to "עברית", "pl" to "Polski", "pa" to "ਪੰਜਾਬੀ", "it" to "Italiano",
        "uk" to "Українська", "si" to "සිංහල", "id" to "Bahasa Indonesia", "fr" to "Français",
        "ar" to "العربية", "fa" to "فارسی", "ko" to "한국어",
    )

    @Volatile var lang: String = "en"; private set
    val isRtl: Boolean get() = lang == "he" || lang == "ar" || lang == "fa"
    @Volatile private var messages: Map<String, String> = emptyMap()
    private var app: Context? = null

    // The saved choice; "" follows the TV's system language.
    @Volatile var choice: String = ""; private set

    fun init(ctx: Context, store: Store) {
        app = ctx.applicationContext
        choice = store.language.takeIf { known(it) }.orEmpty()
        use(resolve(choice))
    }

    fun choose(code: String, store: Store) {
        val next = code.takeIf { known(it) }.orEmpty()
        choice = next
        store.language = next
        use(resolve(next))
    }

    private fun known(code: String) = LANGUAGES.any { it.first == code }

    fun resolve(pref: String, system: Locale = Locale.getDefault()): String = when {
        known(pref) -> pref
        system.language == "zh" && (system.script == "Hant" || system.script != "Hans" && system.country in setOf("TW", "HK", "MO")) -> "zh-TW"
        system.language == "zh" -> "zh-CN"
        system.language == "ru" -> "ru"
        system.language == "tr" -> "tr"
        system.language == "pt" -> "pt-BR"
        system.language == "de" -> "de"
        system.language == "es" -> "es"
        system.language == "he" || system.language == "iw" -> "he"
        system.language == "pl" -> "pl"
        system.language == "it" -> "it"
        system.language == "uk" -> "uk"
        system.language == "si" -> "si"
        system.language == "id" || system.language == "in" -> "id"
        system.language == "fr" -> "fr"
        system.language == "ar" -> "ar"
        system.language == "fa" -> "fa"
        system.language == "ko" -> "ko"
        system.language == "pa" && (system.script == "Guru" || system.script.isEmpty() && system.country != "PK") -> "pa"
        else -> "en"
    }

    private fun use(code: String) {
        messages = if (code == "en") emptyMap() else load(code)
        lang = code
    }

    private fun load(code: String): Map<String, String> {
        val out = HashMap<String, String>()
        loadFile("i18n/$code.json", out)
        loadFile("i18n-tv/$code.json", out)
        return out
    }

    private fun loadFile(assetPath: String, into: MutableMap<String, String>) {
        val ctx = app ?: return
        runCatching {
            val text = ctx.assets.open(assetPath).bufferedReader().use { it.readText() }
            val o = JSONObject(text)
            for (k in o.keys()) o.optString(k).takeIf { it.isNotEmpty() }?.let { into[k] = it }
        }
    }

    // "camera|Back": one English word with another meaning there; English shows what follows the |.
    fun text(key: String): String = (if (lang == "en") null else messages[key]) ?: key.substringAfter('|')
}

private val VAR = Regex("\\{(\\w+)\\}")

fun tr(text: String, vararg vars: Pair<String, Any?>): String {
    val s = I18n.text(text)
    if (vars.isEmpty()) return s
    return VAR.replace(s) { m -> vars.firstOrNull { it.first == m.groupValues[1] }?.second?.toString() ?: m.value }
}
