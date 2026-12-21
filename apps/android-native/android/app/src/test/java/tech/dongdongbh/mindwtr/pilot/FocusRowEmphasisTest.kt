package tech.dongdongbh.mindwtr.pilot

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.unit.dp
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test


class FocusRowEmphasisTest {
    private fun reply(mode: String, preset: String, material: Boolean = false, scheme: String? = null) =
        ThemeChoice.Reply(mode, preset, material, scheme, emptyMap(), emptyMap(), emptyMap())

    private val themes = mapOf(
        "light" to mindwtrTheme(reply("light", "default", scheme = "light"), false),
        "dark" to mindwtrTheme(reply("dark", "default", scheme = "dark"), true),
        "system light" to mindwtrTheme(null, false),
        "system dark" to mindwtrTheme(null, true),
    )

    private fun contrast(a: Color, b: Color): Float {
        val (high, low) = listOf(a.luminance(), b.luminance()).sortedDescending()
        return (high + 0.05f) / (low + 0.05f)
    }

    @Test fun starredRowsGetTheAccentTintAndAOnePointAccentBorderWithReadableTextInEveryTheme() {
        for ((name, theme) in themes) {
            val c = theme.colors
            assertNotEquals(name, c.taskItemBg, theme.focusRowBg)
            assertEquals(name, 1.dp, theme.focusRowBorderWidth)
            assertTrue("$name text ${contrast(c.text, theme.focusRowBg)}", contrast(c.text, theme.focusRowBg) >= 4.5f)
            assertTrue("$name secondary ${contrast(c.secondaryText, theme.focusRowBg)}", contrast(c.secondaryText, theme.focusRowBg) >= 4.5f)
            assertTrue("$name border ${contrast(c.tint, c.taskItemBg)}", contrast(c.tint, c.taskItemBg) >= 3f)
        }
    }
}
