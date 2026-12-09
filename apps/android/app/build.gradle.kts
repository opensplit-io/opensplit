import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
}

/** The server the debug build talks to. The emulator reaches the Mac's dev server at 10.0.2.2. */
val debugApiBase: String = providers.gradleProperty("apiBase").getOrElse("http://10.0.2.2:5173")

/** Play needs a new version code for every upload: `./gradlew bundleRelease -PversionCode=2`. */
val playVersionCode: Int = providers.gradleProperty("versionCode").map { it.toInt() }.getOrElse(1)

/**
 * The Play upload key, kept out of git in apps/android/.signing/ (upload.jks and
 * upload.properties with storeFile, storePassword, keyAlias, keyPassword).
 * Without it, release builds are unsigned; debug builds are unaffected.
 */
val uploadKey = Properties().apply {
    val file = rootProject.file(".signing/upload.properties")
    if (file.exists()) file.inputStream().use { load(it) }
}

android {
    namespace = "io.opensplit.app"
    compileSdk {
        version = release(37) { minorApiLevel = 2 }
    }

    defaultConfig {
        applicationId = "io.opensplit.app"
        minSdk = 28
        targetSdk = 36
        versionCode = playVersionCode
        versionName = "1.0"
        // Google sign-in on Android: the ID token's audience is the web client
        // (Credential Manager), so the server accepts it next to the iOS client.
        buildConfigField("String", "GOOGLE_WEB_CLIENT_ID", "\"920728169040-la2geutib2t1049p9cdk4509bo0l527s.apps.googleusercontent.com\"")
        buildConfigField("String", "PLAY_PACK_PRODUCT", "\"receipts_100\"")
        buildConfigField("String", "REPOSITORY_URL", "\"https://github.com/opensplit-io/opensplit\"")
    }

    signingConfigs {
        if (uploadKey.isNotEmpty()) {
            create("upload") {
                storeFile = rootProject.file(".signing/" + uploadKey.getProperty("storeFile"))
                storePassword = uploadKey.getProperty("storePassword")
                keyAlias = uploadKey.getProperty("keyAlias")
                keyPassword = uploadKey.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        debug {
            buildConfigField("String", "API_BASE", "\"$debugApiBase\"")
        }
        release {
            if (uploadKey.isNotEmpty()) signingConfig = signingConfigs.getByName("upload")
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            buildConfigField("String", "API_BASE", "\"https://opensplit.io\"")
        }
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    testOptions {
        unitTests.all {
            // The shared money test vectors, the same files the web and iOS run.
            it.systemProperty("vectorsDir", rootProject.file("../../packages/test-vectors/vectors").absolutePath)
        }
    }
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2026.11.01")
    implementation(composeBom)
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    debugImplementation("androidx.compose.ui:ui-tooling")

    implementation("androidx.core:core-ktx:1.19.1")
    implementation("androidx.core:core-splashscreen:1.2.0")
    implementation("androidx.activity:activity-compose:1.13.0")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.11.1")
    implementation("androidx.navigation:navigation-compose:2.10.2")
    implementation("androidx.browser:browser:1.10.0")

    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.13.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.11.0")
    implementation("com.squareup.okhttp3:okhttp:5.5.1")

    // Sign in with Google and passkeys.
    implementation("androidx.credentials:credentials:1.6.0")
    implementation("androidx.credentials:credentials-play-services-auth:1.6.0")
    implementation("com.google.android.libraries.identity.googleid:googleid:1.2.1")

    // Receipt camera (edge detection and flattening), QR codes, receipt credits, the home screen widget.
    implementation("com.google.android.gms:play-services-mlkit-document-scanner:16.0.0")
    implementation("com.google.zxing:core:3.5.4")
    implementation("com.android.billingclient:billing-ktx:9.1.0")
    implementation("androidx.glance:glance-appwidget:1.2.0")
    implementation("androidx.glance:glance-material3:1.2.0")

    testImplementation("junit:junit:4.13.2")
}
