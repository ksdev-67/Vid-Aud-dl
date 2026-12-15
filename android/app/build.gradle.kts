plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("com.chaquo.python")
}

// -PvidaudVersion=1.2.0 -PvidaudCode=3   (the build workflow passes these)
val appVersion = providers.gradleProperty("vidaudVersion").orElse("1.2.0").get()
val appCode = providers.gradleProperty("vidaudCode").orElse("3").get().toInt()

android {
    namespace = "app.ksdev.vidaud"
    compileSdk = 34

    defaultConfig {
        applicationId = "app.ksdev.vidaud"
        minSdk = 29          // Android 10: saving into Movies / Music needs no storage permission
        targetSdk = 34
        versionCode = appCode
        versionName = appVersion
    }

    // One APK per processor type: phones use arm64, the test emulator uses x64 (x86_64).
    // Chaquopy needs the ABI list on a flavor, so this is done with flavors instead of APK splits.
    flavorDimensions += "abi"
    productFlavors {
        create("arm64") {
            dimension = "abi"
            ndk { abiFilters += "arm64-v8a" }
        }
        create("x64") {
            dimension = "abi"
            ndk { abiFilters += "x86_64" }
        }
    }

    // A key that stays the same from build to build, so a new APK installs over the old one.
    // Set the VIDAUD_KEYSTORE* variables (GitHub secrets) to sign with your own private key instead.
    signingConfigs {
        create("vidaud") {
            storeFile = file(System.getenv("VIDAUD_KEYSTORE") ?: "${rootDir}/vidaud-dev.keystore")
            storePassword = System.getenv("VIDAUD_KEYSTORE_PASSWORD") ?: "vidaud-dev"
            keyAlias = System.getenv("VIDAUD_KEY_ALIAS") ?: "vidaud"
            keyPassword = System.getenv("VIDAUD_KEY_PASSWORD") ?: "vidaud-dev"
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("vidaud")
        }
        debug {
            signingConfig = signingConfigs.getByName("vidaud")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures { buildConfig = true }

    // ffmpeg and the JavaScript runtime are programs shipped as .so files; Android must unpack them to run them.
    packaging { jniLibs { useLegacyPackaging = true } }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.activity:activity-ktx:1.9.2")
}

chaquopy {
    defaultConfig {
        version = "3.12"
        pip {
            install("starlette>=0.37,<1.0")
            install("uvicorn>=0.30,<1.0")
            install("requests>=2.31")
            install("certifi")
            install("yt-dlp")
            install("yt-dlp-ejs")
        }
    }
}
