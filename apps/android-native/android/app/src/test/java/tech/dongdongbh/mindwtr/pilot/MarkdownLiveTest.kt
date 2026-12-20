package tech.dongdongbh.mindwtr.pilot

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class MarkdownLiveTest {
    private val live = MarkdownLive(Color.Blue, Color.Gray, Color.LightGray)

    @Test fun keepsTheRawTextSoOffsetsNeverMove() {
        val raw = "# Plan\n- [x] **done** and *soon*\n> quote `code` [link](https://a.b)"
        assertEquals(raw, live.style(raw).text)
    }

    @Test fun stylesBoldItalicAndHeadings() {
        val styled = live.style("# Title\n**bold** *it*")
        val spans = styled.spanStyles
        assertTrue(spans.any { it.item.fontWeight == FontWeight.Bold && it.start == 0 && it.end == 7 })
        assertTrue(spans.any { it.item.fontWeight == FontWeight.Bold && styled.text.substring(it.start, it.end) == "**bold**" })
        assertTrue(spans.any { it.item.fontStyle == FontStyle.Italic && styled.text.substring(it.start, it.end) == "*it*" })
    }

    @Test fun boldIsNotReadAsItalic() {
        val styled = live.style("**bold**")
        assertTrue(styled.spanStyles.none { it.item.fontStyle == FontStyle.Italic })
    }
}
