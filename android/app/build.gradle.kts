plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
}

android {
    namespace = "ng.poscashout.terminal"
    compileSdk = 35

    defaultConfig {
        applicationId = "ng.poscashout.terminal"
        minSdk = 22 // Many Android POS terminals still ship Android 5.1-7.1
        targetSdk = 35
        versionCode = 1
        versionName = "0.1.0"
        // Default API URL baked into the build; can be changed on the setup screen.
        buildConfigField("String", "DEFAULT_API_URL", "\"https://api.example.com/api/v1/\"")
    }

    buildTypes {
        debug {
            // The free online test server (Vercel). Change it in "Server settings" if your Vercel address differs.
            buildConfigField("String", "DEFAULT_API_URL", "\"https://rick-david.vercel.app/api/v1/\"")
            buildConfigField("Boolean", "ALLOW_CLEARTEXT", "true")
        }
        release {
            isMinifyEnabled = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            buildConfigField("Boolean", "ALLOW_CLEARTEXT", "false")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures {
        compose = true
        buildConfig = true
    }
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2024.12.01")
    implementation(composeBom)
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.compose.ui:ui-tooling-preview")
    debugImplementation("androidx.compose.ui:ui-tooling")

    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.8.7")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.8.7")

    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.7.3")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")

    // Device secret and session token are stored encrypted with an Android Keystore key.
    implementation("androidx.security:security-crypto:1.1.0-alpha06")

    // QR scanning with the terminal's camera.
    implementation("androidx.camera:camera-camera2:1.4.1")
    implementation("androidx.camera:camera-lifecycle:1.4.1")
    implementation("androidx.camera:camera-view:1.4.1")
    implementation("com.google.mlkit:barcode-scanning:17.3.0")
    // Drawing QR codes on screen (works offline).
    implementation("com.google.zxing:core:3.5.3")

    testImplementation("junit:junit:4.13.2")
}
