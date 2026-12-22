package tech.dongdongbh.mindwtr.pilot

import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

class LabelKeysTest {
    /** A key that core knows but [LABEL_KEYS] does not ask for shows as its raw name on screen. */
    @Test fun everyLabelUsedInTheAppIsRequestedFromCore() {
        val root = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "packages/core/src/i18n/locales/en.ts").exists() }
        val known = Regex("""(?m)^\s*'([\w.\-]+)':""").findAll(File(root, "packages/core/src/i18n/locales/en.ts").readText()).map { it.groupValues[1] }.toSet()
        val sources = File(root, "apps/android-native/android/app/src/main/java").walk().filter { it.extension == "kt" }
        val used = sources.flatMap { file -> Regex(""""([A-Za-z]+(?:\.[\w-]+)+)"""").findAll(file.readText()).map { it.groupValues[1] } }.toSet()
        assertEquals(emptySet<String>(), used.intersect(known) - LABEL_KEYS.toSet())
    }
}
