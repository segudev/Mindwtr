package tech.dongdongbh.mindwtr.pilot

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

// Lucide names the desktop picker offers; projectIcon() draws each one.
internal val ICON_NAMES = listOf(
    "folder", "briefcase", "target", "rocket", "flag", "star", "lightbulb", "sparkles", "clipboard-list", "file-text",
    "calendar-days", "mail", "megaphone", "handshake", "users", "building-2", "laptop", "code-2", "line-chart", "shield-check",
    "home", "hammer", "wrench", "package", "shopping-cart", "utensils", "coffee", "baby", "dog", "gift", "heart", "stethoscope",
    "dumbbell", "bike", "brain", "sun", "leaf", "sprout", "wallet", "piggy-bank", "receipt", "landmark", "graduation-cap",
    "book-open", "pen-tool", "palette", "camera", "music", "film", "gamepad-2", "puzzle", "trophy", "plane", "car", "map-pin",
    "globe-2", "mountain", "tent", "flame", "zap",
)
private val ICON_SET = ICON_NAMES.toSet()

internal val EMOJIS = listOf(
    "📁", "💼", "🎯", "🚀", "🏁", "⭐", "💡", "✨", "📋", "📝", "📅", "✉️", "📣", "🤝", "👥", "🏢",
    "💻", "🧑‍💻", "📈", "🛡️", "🏠", "🔨", "🔧", "📦", "🛒", "🍽️", "☕", "👶", "🐶", "🐱", "🎁", "❤️",
    "🩺", "💪", "🚴", "🧠", "☀️", "🌙", "🍃", "🌱", "🌳", "💰", "🐷", "🧾", "🏛️", "🎓", "📚", "✏️",
    "🎨", "📷", "🎵", "🎬", "🎮", "🧩", "🏆", "✈️", "🚗", "📍", "🌍", "⛰️", "🏕️", "🔥", "⚡", "🧘",
    "🏃", "🍎", "🥗", "💊", "🧹", "🧺", "🌸", "🙏", "👨‍👩‍👧", "💬", "🔬", "⚙️", "🗂️", "📌", "🧭", "🎉",
)

internal fun isLucideIcon(icon: String?) = icon != null && icon in ICON_SET

/** Draws a stored icon: a known Lucide name as a vector, anything else as emoji text, nothing as [fallback]. */
@Composable
internal fun ItemIcon(icon: String?, tint: Color, size: Dp, modifier: Modifier = Modifier, fallback: (@Composable () -> Unit)? = null) {
    val value = icon?.trim()?.takeIf { it.isNotEmpty() }
    when {
        value == null -> fallback?.invoke()
        isLucideIcon(value) -> Icon(remember(value) { projectIcon(value) }, null, tint = tint, modifier = modifier.size(size))
        else -> Box(modifier.size(size), contentAlignment = Alignment.Center) {
            Text(value, style = rnText((size.value * 0.82f).toInt().coerceAtLeast(10), 400, size.value.toInt()), maxLines = 1)
        }
    }
}

@Composable
internal fun IconPickerSheet(title: String, current: String?, dismiss: () -> Unit, pick: (String?) -> Unit) {
    val c = LocalTheme.current.colors
    var tab by rememberSaveable { mutableStateOf(if (current != null && !isLucideIcon(current)) 1 else 0) }
    var typed by rememberSaveable { mutableStateOf("") }
    val choose = { icon: String? -> pick(icon); dismiss() }
    PickerSheet(title, dismiss, clear = { pick(null) }, canClear = current != null, modifier = Modifier.testTag("icon-picker")) {
        Row(Modifier.fillMaxWidth().padding(bottom = 12.dp).clip(RoundedCornerShape(10.dp)).background(c.filterBg).padding(3.dp)) {
            listOf(t("iconPicker.icons"), t("iconPicker.emoji")).forEachIndexed { index, label ->
                val on = tab == index
                Box(Modifier.weight(1f).heightIn(min = 36.dp).clip(RoundedCornerShape(8.dp)).background(if (on) c.cardBg else Color.Transparent)
                    .clickable(role = Role.Tab) { tab = index }.semantics { selected = on }.testTag("icon-picker-tab-$index"),
                    contentAlignment = Alignment.Center) {
                    Text(label, style = rnText(14, if (on) 700 else 500), color = if (on) c.text else c.secondaryText)
                }
            }
        }
        if (tab == 1) Row(Modifier.fillMaxWidth().padding(bottom = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            val shape = RoundedCornerShape(10.dp)
            Box(Modifier.weight(1f).heightIn(min = 44.dp).clip(shape).background(c.inputBg).rnBorder(1.dp, c.border, shape).padding(horizontal = 12.dp),
                contentAlignment = Alignment.CenterStart) {
                if (typed.isEmpty()) Text(t("iconPicker.typeEmoji"), style = rnText(15, 400), color = c.secondaryText)
                BasicTextField(typed, { typed = it.take(16) }, singleLine = true, textStyle = rnText(18, 400).copy(color = c.text),
                    cursorBrush = SolidColor(c.tint), modifier = Modifier.fillMaxWidth().testTag("icon-picker-input"))
            }
            val ok = typed.isNotBlank()
            Box(Modifier.padding(start = 8.dp).size(44.dp).clip(shape).background(if (ok) c.tint else c.filterBg)
                .clickable(enabled = ok, role = Role.Button) { choose(typed.trim()) }.semantics { contentDescription = t("common.done") },
                contentAlignment = Alignment.Center) { Icon(Lucide.Check, null, tint = if (ok) Color.White else c.secondaryText, modifier = Modifier.size(20.dp)) }
        }
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            val gap = 6.dp
            val cols = ((maxWidth + gap) / (52.dp + gap)).toInt().coerceAtLeast(4)
            val cell = (maxWidth - gap * (cols - 1)) / cols
            val cells = if (tab == 0) ICON_NAMES else EMOJIS
            Column(Modifier.heightIn(max = 380.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(gap)) {
                for (line in cells.chunked(cols)) Row(horizontalArrangement = Arrangement.spacedBy(gap)) {
                    for (icon in line) {
                        val on = icon == current
                        val shape = RoundedCornerShape(10.dp)
                        Box(Modifier.size(cell).clip(shape).background(if (on) c.tint.copy(alpha = .16f) else c.inputBg)
                            .then(if (on) Modifier.rnBorder(1.5.dp, c.tint, shape) else Modifier)
                            .clickable(role = Role.Button) { choose(icon) }
                            .semantics { contentDescription = icon; selected = on }.testTag("icon-picker-$icon"),
                            contentAlignment = Alignment.Center) {
                            ItemIcon(icon, if (on) c.tint else c.text, if (tab == 0) 22.dp else 26.dp)
                        }
                    }
                }
            }
        }
    }
}
