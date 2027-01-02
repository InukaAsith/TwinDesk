// TwinDesk TV: pair (the TV shows the code), the computer's screen and sound, files both ways, and the
// computer's cursor and keyboard (an Accessibility service, as on phones). Plain Views, the system
// WebView for the picture and sound, OkHttp for the session (as the phone app): no Compose, no
// notifications, SMS, calls, Bluetooth, Deck or modules. Target: an APK under 3 MB.
plugins {
    id("com.android.application")
}

// The phone app's files this one is built from, copied in at build time (never edited here).
val phone = rootProject.file("../android/app/src/main")
val shared = layout.buildDirectory.dir("generated/phone").get().asFile
val sharePhone = tasks.register<Sync>("sharePhone") {
    into(shared)
    // Proto.kt: the wire protocol; PeerServer.kt: the phone's host for another phone, which a phone's
    // trackpad connects to here (Phones.kt).
    from(phone.resolve("java/com/twindesk/android")) { include("Proto.kt", "PeerServer.kt"); into("kotlin/com/twindesk/android") }
    from(phone.resolve("assets/web")) {
        include("viewer.html", "viewer.js", "viewer.css", "audio.html", "audio.js")
        into("assets/web")
    }
    from(phone.resolve("assets/i18n")) {
        include("*.json")
        into("assets/i18n")
    }
    // Of the phone's 1,850 texts, only those the TV's code and pages have: a tenth of the size, in the APK and in memory.
    val code = files(projectDir.resolve("src/main/java"), projectDir.resolve("src/main/assets/web"), phone.resolve("assets/web").listFiles { f -> f.name.matches(Regex("(viewer|audio)\\.(html|js)")) })
    inputs.files(code)
    doLast {
        val text = code.asFileTree.files.joinToString("\n") { it.readText() }
        for (f in shared.resolve("assets/i18n").listFiles().orEmpty()) {
            val all = groovy.json.JsonSlurper().parse(f, "UTF-8") as Map<*, *>
            f.writeText(groovy.json.JsonOutput.toJson(all.filterKeys { k -> text.contains(k.toString().replace("\"", "\\\"")) }))
        }
    }
}

android {
    namespace = "com.twindesk.tv"
    compileSdk = 37
    defaultConfig {
        applicationId = "com.twindesk.tv"
        minSdk = 24 // Android TV 7.0 (older TVs: received files go straight into Downloads, Files.kt)
        targetSdk = 36
        versionCode = 40000
        versionName = "4.0.0"
    }
    sourceSets {
        getByName("main") {
            kotlin.srcDir(shared.resolve("kotlin"))
            assets.srcDir(shared.resolve("assets"))
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            // Sideloaded from GitHub releases, as the phone app: this machine's debug key until a release key exists.
            signingConfig = signingConfigs.getByName("debug")
        }
    }
    lint {
        checkReleaseBuilds = false
    }
    buildFeatures {
        buildConfig = true
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    androidResources {
        ignoreAssetsPattern = "!PublicSuffixDatabase.list:!.*:!*~" // OkHttp's list for cookies, never read here (a tenth of the APK)
    }
    packaging {
        resources.excludes += listOf("META-INF/**", "kotlin/**", "okhttp3/**", "DebugProbesKt.bin")
    }
}

tasks.named("preBuild") { dependsOn(sharePhone) }
tasks.configureEach { if (name.startsWith("compile") || name.startsWith("merge") && name.endsWith("Assets")) dependsOn(sharePhone) }

dependencies {
    implementation("com.squareup.okhttp3:okhttp:5.5.0")
    testImplementation("junit:junit:4.13.2")
}
