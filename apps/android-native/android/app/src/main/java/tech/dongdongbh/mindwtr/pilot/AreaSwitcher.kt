package tech.dongdongbh.mindwtr.pilot

import androidx.activity.compose.BackHandler
import androidx.compose.ui.unit.max
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.triStateToggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import org.json.JSONObject


data class AreaOption(val id: String, val label: String, val color: String?, val state: String, val next: String, val icon: String? = null)


data class AreaFilter(val label: String, val summary: String, val options: List<AreaOption>) {

    val isDefault get() = options.firstOrNull()?.state == "included"
    val areas get() = if (options.size > 2) options.subList(1, options.size - 1) else emptyList()

    val soleArea: String? get() = options.filter { it.state != "none" }.singleOrNull()?.takeIf { it.state == "included" && it in areas }?.id

    companion object {
        fun parse(json: JSONObject): AreaFilter {
            val items = json.getJSONArray("options")
            return AreaFilter(json.getString("label"), json.getString("summary"), List(items.length()) { index ->
                items.getJSONObject(index).let {
                    AreaOption(it.getString("id"), it.getString("label"), if (it.isNull("color")) null else it.getString("color"),
                        it.getString("state"), it.getJSONObject("next").toString(),
                        if (it.isNull("icon")) null else it.optString("icon").ifBlank { null })
                }
            })
        }
    }
}


@Composable
fun AreaTrigger(model: InboxViewModel, modifier: Modifier = Modifier, compact: Boolean = false) {
    val filter = model.areaFilter ?: return
    // Compact keeps the bare lens only while it filters nothing; a narrowed lens names what it shows.
    val named = !compact || !filter.isDefault
    val theme = LocalTheme.current
    val c = theme.colors
    val spoken = "${t("projects.areaFilter")}: ${filter.summary}"
    val sole = filter.soleArea?.let { id -> filter.options.firstOrNull { it.id == id } }
    val soleColor = sole?.let { theme.identityColorOrNull(it.color) }
    val shape = Corners.controlShape
    val fill = when {
        sole != null -> (soleColor ?: c.tint).copy(alpha = 0.14f)
        filter.isDefault -> c.filterBg
        else -> theme.tintWash
    }
    LongPressHint(spoken) { hint -> Row(
        modifier.widthIn(max = 180.dp).heightIn(min = 48.dp).combinedClickable(role = Role.Button, onLongClick = hint) { model.showAreaSheet(true) }
            .semantics { contentDescription = spoken },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(Modifier.height(if (compact) 40.dp else 34.dp).clip(shape).background(fill).padding(start = if (compact) 9.dp else 6.dp, end = 10.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Box(Modifier.size(22.dp).clip(shape).background(c.cardBg), contentAlignment = Alignment.Center) {
                if (sole != null) ItemIcon(sole.icon, soleColor ?: c.text, 15.dp) { AreaDots(listOf(soleColor ?: c.secondaryText)) }
                else AreaDots(filter.areas.filter { filter.isDefault || it.state == "included" }
                    .map { theme.identityColorOrNull(it.color) ?: c.secondaryText }.ifEmpty { listOf(c.secondaryText) })
            }
            if (named) Text(if (filter.isDefault) t("projects.allAreas") else filter.label, style = rnText(14, 600, 18),
                color = if (filter.isDefault) c.secondaryText else c.text, maxLines = 1, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f, fill = false))
            Icon(Lucide.ChevronDown, null, tint = c.secondaryText, modifier = Modifier.size(14.dp))
        }
    } }
}


/** Up to four area colors as a small 2x2 cluster: the signature of the area lens. */
@Composable
private fun AreaDots(colors: List<androidx.compose.ui.graphics.Color>) {
    val shown = colors.take(4)
    if (shown.size == 1) { Box(Modifier.size(9.dp).clip(CircleShape).background(shown[0])); return }
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        shown.chunked(2).forEach { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                row.forEach { Box(Modifier.size(6.dp).clip(CircleShape).background(it)) }
            }
        }
    }
}


@Composable
fun AreaSheet(model: InboxViewModel) = with(model) {
    val filter = areaFilter ?: return
    val theme = LocalTheme.current
    val c = theme.colors
    BackHandler { showAreaSheet(false) }
    Box(Modifier.fillMaxSize().windowScrim(theme.scrim)) {
        Box(Modifier.fillMaxSize().pointerInput(Unit) { detectTapGestures { showAreaSheet(false) } })
        val shape = Corners.sheetShape
        Column(
            Modifier.align(Alignment.BottomCenter).fillMaxWidth().heightIn(max = (LocalConfiguration.current.screenHeightDp * 0.7f).dp).clip(shape).background(c.cardBg)
                .rnBorder(1.dp, c.border, shape).padding(start = 16.dp, end = 16.dp, top = 16.dp, bottom = max(20.dp, windowNavigationBottom() + 12.dp)),
        ) {
            Text(t("projects.areaFilter"), style = rnText(16, 700), color = c.text,
                modifier = Modifier.padding(bottom = if (filter.isDefault) 12.dp else 4.dp).semantics { heading() })
            if (!filter.isDefault) Text(filter.summary, style = rnText(13, 400, 18), color = c.secondaryText, maxLines = 2,
                overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(bottom = 12.dp))
            Column(Modifier.verticalScroll(rememberScrollState())) {
                filter.options.forEachIndexed { index, option ->
                    val enabled = writable && !busy && (failedAction == null || failedAction == areaFilterAction(option))
                    val excluded = option.state == "excluded"
                    val included = option.state == "included"
                    val tone = if (excluded) c.danger else if (included) c.tint else null
                    val rowShape = Corners.controlShape
                    val control = if (index == 0) {
                        Modifier.selectable(selected = included, enabled = enabled, role = Role.Button) { setAreaFilter(option) }
                    } else {
                        Modifier.triStateToggleable(
                            state = if (excluded) ToggleableState.Indeterminate else if (included) ToggleableState.On else ToggleableState.Off,
                            enabled = enabled, role = Role.Checkbox,
                        ) { setAreaFilter(option) }
                    }
                    Row(
                        Modifier.padding(bottom = 10.dp).fillMaxWidth().heightIn(min = 48.dp).clip(rowShape)
                            .background(tone?.copy(alpha = 0x18 / 255f) ?: c.cardBg).rnBorder(1.dp, tone ?: c.border, rowShape)
                            .then(control).padding(horizontal = 14.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(option.label, style = rnText(15, 600).copy(textDecoration = if (excluded) TextDecoration.LineThrough else null),
                            color = tone ?: c.text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                        if (excluded) Icon(Lucide.X, null, tint = c.danger, modifier = Modifier.size(16.dp))
                        else if (included) Icon(Lucide.Check, null, tint = c.tint, modifier = Modifier.size(16.dp))
                    }
                }
            }
        }
    }
}
