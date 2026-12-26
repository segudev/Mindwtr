plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

val nativeVersion = rootProject.projectDir.resolve("../version.properties").readLines().filter { "=" in it }
    .associate { it.substringBefore("=").trim() to it.substringAfter("=").trim() }
val releaseVersionCode = nativeVersion.getValue("versionCode")
val releaseVersionName = nativeVersion.getValue("versionName")
val releaseAbis = providers.gradleProperty("mindwtr.abis").orNull?.split(",")?.map(String::trim)?.filter(String::isNotEmpty)
val quickjsVersion = rootProject.projectDir.resolve("third_party/quickjs-wrapper/quickjs/VERSION").readText().trim()
fun quoted(value: String) = "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"") + "\""

fun com.android.build.api.dsl.ApplicationBuildType.launcherIdentity(scheme: String, label: String) {
    buildConfigField("String", "URL_SCHEME", quoted(scheme))
    manifestPlaceholders["urlScheme"] = scheme
    manifestPlaceholders["appLabel"] = label
}

android {
    namespace = "tech.dongdongbh.mindwtr.pilot"
    compileSdk = 36

    defaultConfig {
        applicationId = "tech.dongdongbh.mindwtr.nativeclient.dev"
        minSdk = 24
        targetSdk = 36
        versionCode = 1
        versionName = "native-dev"


        buildConfigField("String", "QUICKJS_ENGINE", quoted("quickjs-$quickjsVersion"))
        buildConfigField("String", "RN_NAME", quoted("Mindwtr"))
        buildConfigField("String", "RN_VERSION", quoted(releaseVersionName))

        externalNativeBuild { cmake { cppFlags += "-std=c++17 -Wall -Wextra -Werror" } }
        releaseAbis?.let { ndk { abiFilters += it } }
    }

    dependenciesInfo { includeInApk = false }

    signingConfigs {
        System.getenv("MINDWTR_RELEASE_KEYSTORE")?.let { keystore ->
            create("release") {
                storeFile = file(keystore)
                storePassword = System.getenv("MINDWTR_RELEASE_STORE_PASSWORD")
                keyAlias = System.getenv("MINDWTR_RELEASE_KEY_ALIAS")
                keyPassword = System.getenv("MINDWTR_RELEASE_KEY_PASSWORD")
            }
        }
    }

    ndkVersion = "27.1.12297006"
    externalNativeBuild { cmake { path = file("src/main/cpp/CMakeLists.txt") } }

    buildTypes {
        getByName("debug") { launcherIdentity("mindwtr-native-dev", "Exploration") }

        getByName("release") {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
            signingConfig = signingConfigs.findByName("release")
            launcherIdentity("mindwtr", "Mindwtr")
        }

        // The "Exploration" app as it should run on the phone: same application ID and key as debug, so it
        // installs over it and keeps its data, but optimized like a release.
        create("phone") {
            initWith(getByName("release"))
            matchingFallbacks += "release"
            signingConfig = signingConfigs.getByName("debug")
            launcherIdentity("mindwtr-native-dev", "Exploration")
        }
    }

    sourceSets { getByName("phone").res.srcDir("src/debug/res") }

    // Uncompressed, Android reads the code from the APK page by page. Compressed, it unpacks a copy and loads it whole.
    packaging { dex { useLegacyPackaging = false } }
    // Uncompressed, the engine reads a function from the APK at its first call (see PATCHES.md of quickjs-wrapper),
    // and a font is mapped from the APK instead of being unpacked into the app's heap.
    androidResources { noCompress += listOf("qjsc", "ttf") }

    buildFeatures { compose = true; buildConfig = true }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions { jvmTarget = "17" }

}

androidComponents {
    onVariants(selector().withBuildType("release")) { variant ->
        variant.applicationId.set("tech.dongdongbh.mindwtr")
        variant.outputs.forEach { it.versionCode.set(releaseVersionCode.toInt()); it.versionName.set(releaseVersionName) }
    }
    // -Pmindwtr.idSuffix=.test installs a build next to the real app, with its own data, for measurements.
    providers.gradleProperty("mindwtr.idSuffix").orNull?.let { suffix ->
        onVariants { variant -> variant.applicationId.set("tech.dongdongbh.mindwtr$suffix.${variant.buildType}") }
    }
}

val sqliteVersion = "2.7.1"

dependencies {
    implementation(project(":quickjs-wrapper"))

    implementation("androidx.sqlite:sqlite-bundled:$sqliteVersion")

    implementation("com.squareup.okhttp3:okhttp:4.12.0")

    implementation("androidx.activity:activity-compose:1.10.1")

    implementation("androidx.browser:browser:1.6.0")

    implementation("androidx.core:core-splashscreen:1.2.0-alpha02")
    implementation(platform("androidx.compose:compose-bom:2025.08.01"))
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.material3:material3")

    implementation("androidx.window:window:1.5.1")

    implementation("androidx.work:work-runtime:2.9.1")

    implementation("androidx.appsearch:appsearch:1.2.0-alpha01")
    implementation("androidx.appsearch:appsearch-platform-storage:1.2.0-alpha01")
    implementation("com.google.guava:guava:33.3.1-android")

    implementation(project(":widget"))

    implementation("org.bouncycastle:bcprov-jdk18on:1.86")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")

    testImplementation("androidx.sqlite:sqlite-bundled-jvm:$sqliteVersion")
}

val buildCoreBundle by tasks.registering(Exec::class) {
    workingDir = rootProject.projectDir.resolve("../../..")
    commandLine("node", "apps/android-native/scripts/build-bundle.mjs")
    inputs.files(
        fileTree(workingDir.resolve("packages/core/src")),
        fileTree(workingDir.resolve("apps/android-native/bundle")),
        workingDir.resolve("apps/android-native/scripts/build-bundle.mjs"),
        workingDir.resolve("apps/android-native/scripts/lazy-chrono.mjs"),
        workingDir.resolve("bun.lock"),
        workingDir.resolve("package.json"),
        workingDir.resolve("packages/core/package.json"),
    )
    outputs.file("src/main/assets/core-host.js")
}

val quickjsSource = rootProject.projectDir.resolve("third_party/quickjs-wrapper/quickjs")
val bytecodeCompiler = layout.buildDirectory.file("bytecode-compiler/compile-bytecode")
val buildBytecodeCompiler by tasks.registering(Exec::class) {
    val program = rootProject.projectDir.resolve("../scripts/compile-bytecode.c")
    val engineSources = listOf("quickjs.c", "cutils.c", "dtoa.c", "libregexp.c", "libunicode.c").map { quickjsSource.resolve(it).path }
    val out = bytecodeCompiler.get().asFile
    doFirst { out.parentFile.mkdirs() }
    commandLine(listOf("cc", "-O2", "-w", "-D_GNU_SOURCE", "-DCONFIG_VERSION=\"$quickjsVersion\"", "-DJS_DEFAULT_STACK_SIZE=262144", "-DNDEBUG",
        "-I${quickjsSource.path}", program.path) + engineSources + listOf("-lm", "-lpthread", "-o", out.path))
    inputs.files(fileTree(quickjsSource), program)
    outputs.file(out)
}

val buildShippedBytecode by tasks.registering(Exec::class) {
    dependsOn(buildCoreBundle, buildBytecodeCompiler)
    workingDir = rootProject.projectDir.resolve("../../..")
    val assets = "apps/android-native/android/app/src/main/assets"
    commandLine("node", "apps/android-native/scripts/build-bytecode.mjs", bytecodeCompiler.get().asFile.path,
        "$assets/core-host.js", "$assets/core-host.qjsc", "quickjs-$quickjsVersion")
    inputs.files(buildCoreBundle.map { it.outputs.files }, bytecodeCompiler, workingDir.resolve("apps/android-native/scripts/build-bytecode.mjs"))
    outputs.file("src/main/assets/core-host.qjsc")
}

val verifyBundle = rootProject.projectDir.resolve("../scripts/verify-bundle.mjs").path
tasks.withType<com.android.build.gradle.tasks.MergeSourceSetFolders>().configureEach {
    if (name.startsWith("merge") && name.endsWith("Assets") && !name.contains("Test")) {
        val execs = providers
        doLast {
            execs.exec { commandLine("node", verifyBundle, outputDir.get().asFile.resolve("core-host.js").path) }.result.get().assertNormalExitValue()
        }
    }
}

tasks.named("preBuild") { dependsOn(buildShippedBytecode) }
