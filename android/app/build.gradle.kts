import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.ksp)
    alias(libs.plugins.hilt)
}

android {
    namespace = "com.union.android"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.union.android"
        minSdk = 26
        targetSdk = 35
        // 版本号：-PunionVersionCode=… 指定；没有就用 yyMMddHH 时间戳（单调递增，App 内更新靠它比新旧）。
        val stamp = (project.findProperty("unionVersionCode") as String?)?.toIntOrNull()
            ?: LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyMMddHH")).toInt()
        versionCode = stamp
        versionName = (project.findProperty("unionVersionName") as String?) ?: "0.1.$stamp"
    }

    // 正式签名参数放在仓库之外：gradle 属性 unionSigningProps 或环境变量 UNION_SIGNING_PROPS 指定路径，
    // 默认 ~/Android/union-signing.properties（含 storeFile/storePassword/keyAlias/keyPassword）。
    // 文件不存在时 release 不签名，构建不报错。
    val signingPropsFile = File(
        (project.findProperty("unionSigningProps") as String?)
            ?: System.getenv("UNION_SIGNING_PROPS")
            ?: "${System.getProperty("user.home")}/Android/union-signing.properties",
    )
    val signingProps = Properties().apply {
        if (signingPropsFile.isFile) signingPropsFile.inputStream().use { load(it) }
    }
    val hasReleaseSigning = listOf("storeFile", "storePassword", "keyAlias", "keyPassword")
        .all { !signingProps.getProperty(it).isNullOrBlank() }

    signingConfigs {
        if (hasReleaseSigning) {
            create("release") {
                storeFile = File(signingProps.getProperty("storeFile"))
                storePassword = signingProps.getProperty("storePassword")
                keyAlias = signingProps.getProperty("keyAlias")
                keyPassword = signingProps.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        debug { isDebuggable = true }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            if (hasReleaseSigning) signingConfig = signingConfigs.getByName("release")
        }
    }

    buildFeatures { compose = true }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions { jvmTarget = "17" }

    packaging {
        resources.excludes += "/META-INF/{AL2.0,LGPL2.1}"
    }
}

dependencies {
    implementation(project(":core"))
    implementation(project(":feature:auth"))
    implementation(project(":feature:timeline"))
    implementation(project(":feature:social"))
    implementation(project(":feature:me"))
    implementation(project(":feature:play"))
    implementation(project(":feature:rituals"))

    implementation(libs.core.ktx)
    implementation("androidx.core:core-splashscreen:1.0.1")
    implementation(libs.lifecycle.runtime)
    implementation(libs.lifecycle.process)
    implementation(libs.activity.compose)
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.material3)
    implementation(libs.navigation.compose)
    implementation(libs.hilt.navigation.compose)
    implementation(libs.hilt.android)
    implementation(libs.glance.appwidget)
    implementation(libs.glance.material3)
    implementation(libs.kotlinx.serialization.json)
    ksp(libs.hilt.compiler)
    debugImplementation(libs.compose.ui.tooling)
    testImplementation("junit:junit:4.13.2")
}
