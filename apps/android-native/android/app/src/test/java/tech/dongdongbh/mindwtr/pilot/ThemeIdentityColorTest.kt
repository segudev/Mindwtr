package tech.dongdongbh.mindwtr.pilot

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import org.junit.Assert.assertTrue
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test


class ThemeIdentityColorTest {
    private fun reply(mode: String, preset: String, scheme: String? = null) = ThemeChoice.Reply(mode, preset, false, scheme, emptyMap(), emptyMap(), emptyMap())

    @Test fun everyThemeKeepsTheStoredProjectColor() {
        for (theme in listOf(mindwtrTheme(reply("light", "default"), false), mindwtrTheme(reply("dark", "default"), true), mindwtrTheme(null, false))) {
            assertEquals(Color(0xFF3B82F6), theme.identityColorOrNull("#3B82F6"))
            assertNull(theme.identityColorOrNull("not a color"))
        }
    }

    @Test fun defaultTaskTextAndMetadataStayReadableOnListSurfaces() {
        for (dark in listOf(false, true)) {
            val theme = mindwtrTheme(null, dark)
            val c = theme.colors
            for (surface in listOf(c.bg, c.taskItemBg, c.cardBg)) {
                for (ink in listOf(c.text, c.secondaryText, theme.context, theme.tag, c.danger, c.warning)) {
                    val fg = ink.luminance()
                    val bg = surface.luminance()
                    val contrast = (maxOf(fg, bg) + 0.05f) / (minOf(fg, bg) + 0.05f)
                    assertTrue("$ink on $surface has contrast $contrast", contrast >= 4.5f)
                }
            }
        }
    }

    @Test fun inkUsesTheMutedWarningForTheStarAndTheMutedRedForDelete() {
        for (dark in listOf(false, true)) {
            val theme = mindwtrTheme(null, dark)
            assertEquals(theme.colors.warning, theme.star)
            assertEquals(theme.colors.warning, trayButtonColor(theme, "focus"))
            assertEquals(theme.colors.danger, trayButtonColor(theme, "delete"))
        }
    }

    @Test fun storedPresetsFallBackToInkInTheirScheme() {
        assertEquals(mindwtrTheme(null, true).colors, mindwtrTheme(reply("catppuccin-macchiato", "catppuccin-macchiato", "dark"), false).colors)
        assertEquals(mindwtrTheme(null, false).colors, mindwtrTheme(reply("eink", "eink", "light"), true).colors)
    }
}
