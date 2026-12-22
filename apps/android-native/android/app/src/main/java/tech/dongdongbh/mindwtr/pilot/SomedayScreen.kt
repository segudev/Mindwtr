package tech.dongdongbh.mindwtr.pilot

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.remember
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import org.json.JSONObject


@Composable
fun SomedayList(model: InboxViewModel) = with(model.menu) {
    val shown = page ?: return
    val rows = lingering(model, shown)
    val draggable = remember(rows) { rows.map { DragEntry(it.key, it, it.dragRow("someday"), it.row) } }
    val view = shown.view
    val theme = LocalTheme.current
    val details = view.getBoolean("showDetails")
    DragList(model, shown, draggable, Modifier.fillMaxSize().cardList(model), padding = PaddingValues(bottom = 16.dp + bulkRoom(model)), before = {
        item(key = "stats") {
            StatBar(view.getJSONArray("stats"), theme.somedayStat) {
                view.optJSONObject("filterChip")?.let { chip -> SummaryChip(chip, idle) { filterEdit(view.getJSONObject("filters").getJSONObject("clearEdit")) } }
                Spacer(Modifier.weight(1f))
                OverflowTrigger(enabled = idle) { openDialog("overflow") }
            }
        }
        item(key = "deferred") { Box(Modifier.padding(start = 16.dp, end = 16.dp, top = 16.dp)) { DeferredProjects(model, shown) } }
        val empty = view.optJSONObject("empty")
        if (rows.isEmpty() && empty != null) item(key = "empty") {
            if (empty.getBoolean("clear")) {
                Box(Modifier.padding(16.dp)) {
                    EmptyState(empty.getString("title"), empty.getString("hint").ifEmpty { null }, t("filters.clear")) {
                        filterEdit(view.getJSONObject("filters").getJSONObject("clearEdit"))
                    }
                }
            } else {
                IconEmptyState(Lucide.LightbulbThin, empty.getString("title"), empty.getString("hint"))
            }
        }
    }, after = {
        if (shown != null && shown.items.size < shown.total) item(key = "more") { MoreRow(model) }
    }) { item ->
        Box(Modifier.padding(horizontal = 16.dp)) {
            val row = item.row
            when {
                row != null -> TaskCardSlot(model, item.key, row, bulkRow(row)) { task, open ->
                    TaskRowItem(model, task, status = RowStatus.Icon, details = details, actions = bulkRow(row), open = open)
                }

                item.type == "project" -> Box(Modifier.padding(bottom = 8.dp)) {
                    ParkedProject(model, item.json.getJSONObject("project"), item.json.getString("activateLabel"), view.getJSONObject("text").getString("moveToSection"))
                }
                else -> Heading(model, item.json)
            }
        }
    }
}


@Composable
private fun Heading(model: InboxViewModel, heading: JSONObject) = with(model.menu) {
    val c = LocalTheme.current.colors
    val muted = heading.optBoolean("muted")
    Row(Modifier.fillMaxWidth().padding(top = 18.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(heading.getString("title"), style = rnText(13, 700, letterSpacing = 0.4f), color = if (muted) c.secondaryText else c.text,
            modifier = Modifier.weight(1f).semantics { heading() })
        heading.optJSONObject("addTask")?.let { addTask ->
            val label = addTask.getString("accessibilityLabel")
            Box(Modifier.heightIn(min = 44.dp).clickable(enabled = idle, role = Role.Button) { openAddTask(heading) }
                .semantics { contentDescription = label }.padding(horizontal = 8.dp), contentAlignment = Alignment.Center) {
                Text(addTask.getString("label"), style = rnText(14, 400), color = c.tint)
            }
        }
    }
}


@Composable
private fun SummaryChip(chip: JSONObject, enabled: Boolean, onClear: () -> Unit) {
    val c = LocalTheme.current.colors
    val shape = Corners.floatingShape
    Row(Modifier.heightIn(min = 44.dp).clip(shape).background(c.tint).rnBorder(1.dp, c.tint, shape).padding(start = 10.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(chip.getString("label"), style = rnText(12, 600), color = c.onTint)
        val remove = chip.getString("removeLabel")
        Box(Modifier.size(28.dp).clickable(enabled = enabled, role = Role.Button, onClick = onClear).semantics { contentDescription = remove },
            contentAlignment = Alignment.Center) { Icon(Lucide.X, null, tint = c.onTint, modifier = Modifier.size(16.dp)) }
    }
}
