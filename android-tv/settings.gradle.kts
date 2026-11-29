// TwinDesk TV for Android TV / Google TV. Its own project beside ../android (the phone app), whose
// wire protocol (Proto.kt) and screen and sound pages (viewer.*, audio.*) it builds from as they are.
// Builds from the command line: ./gradlew assembleRelease
pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}
rootProject.name = "TwinDeskTV"
include(":app")
