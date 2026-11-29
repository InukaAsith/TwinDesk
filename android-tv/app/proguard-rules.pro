# The pages call these through window.TD (WebView's addJavascriptInterface).
-keepclassmembers class com.twindesk.tv.** {
    @android.webkit.JavascriptInterface <methods>;
}
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**
