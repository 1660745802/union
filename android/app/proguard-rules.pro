-keepattributes *Annotation*, InnerClasses
-dontwarn kotlinx.serialization.**
-keepclassmembers class com.union.** { *** Companion; }
-keepclasseswithmembers class com.union.** { kotlinx.serialization.KSerializer serializer(...); }
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
