plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}

// -Ppreview: TwinDesk 4's preview, an app of its own beside an installed TwinDesk (docs/native-shell.md).
val preview = providers.gradleProperty("preview").isPresent

android {
    namespace = "com.twindesk.android"
    compileSdk = 37
    defaultConfig {
        applicationId = "com.twindesk.android"
        minSdk = 29 // Android 10: wireless debugging needs 11, everything else works from 10
        targetSdk = 36
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        versionCode = 30606
        versionName = "3.6.6"
        providers.gradleProperty("appVersion").orNull?.let { v -> // -PappVersion=4.0.0
            versionName = v
            versionCode = v.split('.').let { it[0].toInt() * 10000 + it[1].toInt() * 100 + it[2].toInt() }
        }
        manifestPlaceholders["appLabel"] = if (preview) "TwinDesk 4 Preview" else "TwinDesk"
        if (preview) {
            applicationIdSuffix = ".preview"
            versionNameSuffix = "-preview"
        }
    }
    // Two builds of the same app (same id and signature, so one installs over the other):
    //   standard — what people download: no notification access, SMS or Accessibility service, which
    //              Play Protect blocks on apps installed from a browser, a messaging app or a file manager;
    //   full     — with them (notifications, Messages, the mouse and keyboard without ADB): the computer
    //              installs it over the standard one through wireless debugging, which Play Protect doesn't check.
    //   fdroid   — what F-Droid builds and signs: the full one without Google's code scanner (Scan QR
    //              code opens the Camera app) or the updater (F-Droid updates it).
    flavorDimensions += "dist"
    productFlavors {
        create("standard") {
            dimension = "dist"
            buildConfigField("boolean", "NOTIF_LISTENER", "false")
            buildConfigField("boolean", "ACCESSIBILITY", "false")
            buildConfigField("boolean", "UPDATER", "true")
        }
        create("full") {
            dimension = "dist"
            buildConfigField("boolean", "NOTIF_LISTENER", "true")
            buildConfigField("boolean", "ACCESSIBILITY", "true")
            buildConfigField("boolean", "UPDATER", (!preview).toString()) // the preview isn't replaced by a release
        }
        create("fdroid") {
            dimension = "dist"
            buildConfigField("boolean", "NOTIF_LISTENER", "true")
            buildConfigField("boolean", "ACCESSIBILITY", "true")
            buildConfigField("boolean", "UPDATER", "false")
        }
    }
    sourceSets {
        if (preview) getByName("full").res.srcDir("src/preview/res") // shortcuts.xml names the app
        // Google's code scanner (src/gms) in the GitHub builds; without it in F-Droid's (src/fdroid).
        getByName("standard").kotlin.srcDir("src/gms/java")
        getByName("full").kotlin.srcDir("src/gms/java")
        // Shizuku (Permissions › Without a computer, Elevate.kt) in the full build only.
        getByName("full").kotlin.srcDir("src/shizuku/java")
        getByName("standard").kotlin.srcDir("src/noshizuku/java")
        getByName("fdroid").kotlin.srcDir("src/noshizuku/java")
    }
    // The same key wherever it's built, so that one preview goes over the last. In the open on purpose: it signs nothing else.
    if (preview) signingConfigs.getByName("debug") {
        storeFile = rootProject.file("preview.keystore")
        storePassword = "android"
        keyAlias = "preview"
        keyPassword = "android"
    }
    buildTypes {
        release {
            isMinifyEnabled = false
            // Sideloaded from GitHub releases: signed with this machine's debug key until a release key exists.
            signingConfig = signingConfigs.getByName("debug")
        }
    }
    // TdStream's viewer (TdPicture.kt), for the processors native/screen/android/build-rust.sh was run for. None: WebRTC only.
    val rust = mapOf("arm64-v8a" to "aarch64-linux-android", "armeabi-v7a" to "armv7-linux-androideabi", "x86_64" to "x86_64-linux-android")
        .filterValues { rootProject.file("../native/tdstream/target/$it/release/libtdstream.a").exists() }.keys
    if (rust.isNotEmpty()) {
        externalNativeBuild { cmake { path = rootProject.file("../native/screen/android/CMakeLists.txt") } }
        defaultConfig {
            ndk { abiFilters += rust }
            externalNativeBuild { cmake { arguments += "-DANDROID_STL=c++_static" } }
        }
    }
    // The synced folders' tests (SyncJsTest) run OkHttp, whose log calls then do nothing.
    testOptions { unitTests.isReturnDefaultValues = true }
    lint {
        checkReleaseBuilds = false
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    androidTestImplementation("androidx.test:runner:1.6.2")
    androidTestImplementation("androidx.test.ext:junit:1.2.1")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303") // Android's own, for tests on the PC (SyncIndex.kt)
    implementation(platform("androidx.compose:compose-bom:2026.09.00"))
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.activity:activity-compose:1.13.0")
    implementation("androidx.window:window:1.5.0") // the hinge of a phone that folds (Fold.kt)
    implementation("com.squareup.okhttp3:okhttp:5.5.0")
    // Shizuku (General › Permissions › Without a computer), full build only: its small client API; the app itself is the person's own install.
    "fullImplementation"("dev.rikka.shizuku:api:13.1.5")
    "fullImplementation"("dev.rikka.shizuku:provider:13.1.5")
    // Scan QR code (pairing): Google's scanner, no camera permission. Not in the F-Droid build (proprietary).
    "standardImplementation"("com.google.android.gms:play-services-code-scanner:16.1.0")
    "fullImplementation"("com.google.android.gms:play-services-code-scanner:16.1.0")
    testImplementation("junit:junit:4.13.2")
}
