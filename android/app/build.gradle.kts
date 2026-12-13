plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
}

android {
    namespace = "in.drishtivani.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "in.drishtivani.app"
        minSdk = 29
        targetSdk = 35
        versionCode = 1
        versionName = "0.1.0"
        // Drishti proxy (server/) for cloud questions, e.g. https://drishti.example.in.
        // Set with -PdrishtiProxyUrl=... or in gradle.properties; empty = cloud answers off.
        buildConfigField(
            "String",
            "PROXY_URL",
            "\"" + (project.findProperty("drishtiProxyUrl") as String? ?: "") + "\"",
        )
    }

    buildFeatures {
        buildConfig = true
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    testOptions {
        // The pure trigger/speech/SOS logic is tested on the JVM; nothing there touches android.*.
        unitTests.isReturnDefaultValues = true
    }
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.appcompat)
    implementation(libs.androidx.activity.ktx)
    implementation(libs.material)
    implementation(libs.androidx.media)
    implementation(libs.androidx.lifecycle.service)
    implementation(libs.androidx.camera.core)
    implementation(libs.androidx.camera.camera2)
    implementation(libs.androidx.camera.lifecycle)
    // LiteRT (TensorFlow Lite) for the on-device YOLO hazard detector, with the GPU delegate.
    implementation("com.google.ai.edge.litert:litert:1.4.2")
    implementation("com.google.ai.edge.litert:litert-gpu:1.4.2")

    testImplementation(libs.junit)
}
