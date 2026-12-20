package tech.dongdongbh.mindwtr.pilot

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.OffsetMapping
import androidx.compose.ui.text.input.TransformedText
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.sp

// Live Markdown: styles the raw text in place (headings, bold, italic, strike, code, links, lists, tasks, quotes).
// Offsets never change, so the cursor, the reference list and the toolbar keep working on the raw text.
internal class MarkdownLive(private val accent: Color, private val dim: Color, private val codeBg: Color) : VisualTransformation {
    override fun filter(text: AnnotatedString): TransformedText = TransformedText(style(text.text), OffsetMapping.Identity)

    fun style(raw: String): AnnotatedString = buildAnnotatedString {
        append(raw)
        val marker = SpanStyle(color = dim)
        var start = 0
        for (line in raw.split('\n')) {
            val end = start + line.length
            HEADING.find(line)?.let { m ->
                val level = m.groupValues[1].length
                addStyle(SpanStyle(fontWeight = FontWeight.Bold, fontSize = HEADING_SIZES[level - 1].sp), start, end)
                addStyle(marker, start, start + m.groupValues[1].length)
            }
            TASK.find(line)?.let { m ->
                val box = m.groups[1]!!.range
                addStyle(SpanStyle(color = accent, fontWeight = FontWeight.Bold), start + box.first, start + box.last + 1)
                if (m.groupValues[2].isNotBlank()) addStyle(SpanStyle(color = dim, textDecoration = TextDecoration.LineThrough), start + m.range.last + 1, end)
            } ?: LIST.find(line)?.let { m ->
                val bullet = m.groups[1]!!.range
                addStyle(SpanStyle(color = accent, fontWeight = FontWeight.Bold), start + bullet.first, start + bullet.last + 1)
            }
            if (QUOTE.containsMatchIn(line)) {
                addStyle(SpanStyle(color = dim, fontStyle = FontStyle.Italic), start, end)
                addStyle(SpanStyle(color = accent), start, start + line.indexOf('>') + 1)
            }
            if (RULE.matches(line)) addStyle(marker, start, end)
            start = end + 1
        }
        inline(raw, BOLD, SpanStyle(fontWeight = FontWeight.Bold), 2, marker)
        inline(raw, ITALIC, SpanStyle(fontStyle = FontStyle.Italic), 1, marker)
        inline(raw, STRIKE, SpanStyle(textDecoration = TextDecoration.LineThrough), 2, marker)
        inline(raw, CODE, SpanStyle(fontFamily = FontFamily.Monospace, background = codeBg), 1, marker)
        for (m in LINK.findAll(raw)) {
            addStyle(marker, m.range.first, m.range.last + 1)
            val label = m.groups[1]!!.range
            addStyle(SpanStyle(color = accent, textDecoration = TextDecoration.Underline), label.first, label.last + 1)
        }
        for (m in WIKI.findAll(raw)) {
            addStyle(marker, m.range.first, m.range.last + 1)
            val label = m.groups[1]!!.range
            addStyle(SpanStyle(color = accent), label.first, label.last + 1)
        }
        for (m in URL.findAll(raw)) addStyle(SpanStyle(color = accent, textDecoration = TextDecoration.Underline), m.range.first, m.range.last + 1)
    }

    private fun AnnotatedString.Builder.inline(raw: String, pattern: Regex, style: SpanStyle, fence: Int, marker: SpanStyle) {
        for (m in pattern.findAll(raw)) {
            addStyle(style, m.range.first, m.range.last + 1)
            addStyle(marker, m.range.first, m.range.first + fence)
            addStyle(marker, m.range.last + 1 - fence, m.range.last + 1)
        }
    }

    override fun equals(other: Any?) = other is MarkdownLive && other.accent == accent && other.dim == dim && other.codeBg == codeBg
    override fun hashCode() = accent.hashCode() * 31 + dim.hashCode()

    private companion object {
        val HEADING_SIZES = intArrayOf(24, 21, 19, 17, 16, 16)
        val HEADING = Regex("^(#{1,6}) ")
        val TASK = Regex("^\\s*(?:[-*+] )(\\[([ xX])\\]) ")
        val LIST = Regex("^\\s*([-*+]|\\d+[.)]) ")
        val QUOTE = Regex("^\\s*> ?")
        val RULE = Regex("^\\s*([-*_])(\\s*\\1){2,}\\s*$")
        val BOLD = Regex("(\\*\\*|__)(?=\\S)(.+?)(?<=\\S)\\1")
        val ITALIC = Regex("(?<![*\\w])([*_])(?![*_\\s])(.+?)(?<![*_\\s])\\1(?![*\\w])")
        val STRIKE = Regex("~~(?=\\S)(.+?)(?<=\\S)~~")
        val CODE = Regex("`[^`\\n]+`")
        val LINK = Regex("\\[([^\\]\\n]+)\\]\\([^)\\s]+\\)")
        val WIKI = Regex("\\[\\[([^\\]\\n]+)\\]\\]")
        val URL = Regex("(?<![(\\[])\\bhttps?://[^\\s)]+")
    }
}

@Composable
internal fun rememberMarkdownLive(): MarkdownLive {
    val c = LocalTheme.current.colors
    return remember(c.tint, c.secondaryText, c.filterBg) { MarkdownLive(c.tint, c.secondaryText, c.filterBg) }
}
