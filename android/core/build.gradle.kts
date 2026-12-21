import java.util.Properties

plugins {
    alias(libs.plugins.android.library)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.ksp)
    alias(libs.plugins.hilt)
}

android {
    namespace = "com.union.core"
    compileSdk = 35

    // 默认服务器地址在打包时注入，不写进仓库：
    // -PunionServerUrl > 环境变量 UNION_SERVER_URL > 签名属性文件的 defaultServerUrl > 本机模拟器地址。
    val serverSigningFile = File(
        (project.findProperty("unionSigningProps") as String?)
            ?: System.getenv("UNION_SIGNING_PROPS")
            ?: "${System.getProperty("user.home")}/Android/union-signing.properties",
    )
    val serverProps = Properties().apply {
        if (serverSigningFile.isFile) serverSigningFile.inputStream().use { load(it) }
    }
    val defaultServerUrl: String = ((project.findProperty("unionServerUrl") as String?)
        ?: System.getenv("UNION_SERVER_URL")
        ?: serverProps.getProperty("defaultServerUrl"))
        ?.trim()?.takeIf { it.isNotEmpty() }
        ?: "http://10.0.2.2:3100/api/v1"

    defaultConfig {
        buildConfigField("String", "DEFAULT_BASE_URL", "\"${defaultServerUrl.replace("\\", "\\\\").replace("\"", "\\\"")}\"")
        minSdk = 26
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    api(libs.core.ktx)
    api(libs.lifecycle.runtime)
    api(libs.lifecycle.viewmodel.compose)
    api(libs.coroutines.android)

    api(platform(libs.compose.bom))
    api(libs.compose.ui)
    api(libs.compose.ui.graphics)
    api(libs.compose.ui.tooling.preview)
    api(libs.compose.material3)
    api(libs.compose.material.icons)
    debugApi(libs.compose.ui.tooling)

    api(libs.hilt.android)
    ksp(libs.hilt.compiler)

    api(libs.room.runtime)
    api(libs.room.ktx)
    ksp(libs.room.compiler)

    api(libs.retrofit)
    api(libs.okhttp)
    api(libs.okhttp.logging)
    api(libs.kotlinx.serialization.json)
    api(libs.retrofit.serialization)
    api(libs.datastore.preferences)
    api(libs.coil.compose)
    api(libs.coil.network)
    testImplementation("junit:junit:4.13.2")
}
