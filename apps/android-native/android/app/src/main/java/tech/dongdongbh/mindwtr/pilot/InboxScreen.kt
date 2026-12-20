package tech.dongdongbh.mindwtr.pilot

import androidx.activity.compose.BackHandler
import androidx.activity.compose.ReportDrawnWhen
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import org.json.JSONObject


@Composable
fun InboxList(model: InboxViewModel, modifier: Modifier) = with(model.menu) {
    val owner = LocalLifecycleOwner.current
    LaunchedEffect(owner) { owner.repeatOnLifecycle(Lifecycle.State.RESUMED) { resumeInbox() } }

    ReadAgainAt(page?.let { shown -> clockReadAt(shown.items.map { it.row }, shown.view) }) { refresh() }

    ReportDrawnWhen { page != null }

    BackHandler(enabled = model.failedAction == null && (dialog != null || page?.bulk != null)) { if (dialog != null) backInDialog() else endBulk("inbox") }
    val shown = page
    Column(modifier) {
        BulkBar(model)

        PullToSync(model, Modifier.weight(1f).fillMaxWidth()) {
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 12.dp)) {
                val view = shown?.view ?: return@LazyColumn
                item(key = "toolbar") { InboxToolbar(model, view) }
                item(key = "chips") { ActiveChips(model, view.menuObjects("chips")) { filterEdit(view.getJSONObject("filters").getJSONObject("clearEdit")) } }
                if (shown.items.isEmpty()) item(key = "empty") {
                    val empty = view.getJSONObject("empty")
                    Box(Modifier.padding(horizontal = 12.dp)) {

                        EmptyState(empty.getString("message"), empty.getString("hint").ifEmpty { null }, empty.menuText("actionLabel")) {
                            val action = empty.getJSONObject("action")

                            if (action.has("inboxAreaId")) selectInboxArea("")
                            else action.optJSONObject("filterEdit")?.let(::filterEdit)
                                ?: model.openCapture(if (action.optJSONObject("capture")?.optBoolean("autoRecord") == true) AutoRecord.ON else AutoRecord.OFF)
                        }
                    }
                }
                items(shown.items, key = { it.key }) { item ->
                    Box(Modifier.animateItem().padding(horizontal = 12.dp)) {
                        val row = item.row
                        if (row == null) GroupHeading(model, item.json)
                        else {
                            val readOnly = item.json.getJSONObject("row").optBoolean("readOnly")
                            TaskRowItem(model, row, inboxRow = true, status = RowStatus.Icon, completable = !readOnly, actions = bulkRow(row, readOnly))
                        }
                    }
                }
                if (shown.items.size < shown.total) item(key = "more") { MoreRow(model) }
            }
        }
    }
}


@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun InboxToolbar(model: InboxViewModel, view: JSONObject) = with(model.menu) {
    val c = LocalTheme.current.colors
    val choices = view.getJSONObject("quickControls")
    val areas = choices.menuObjects("areas")
    val selectedArea = page?.params?.optString("inboxAreaId").orEmpty()
    LaunchedEffect(selectedArea, areas.map { it.getString("id") }, idle) {
        if (idle && selectedArea.isNotEmpty() && areas.none { it.getString("id") == selectedArea }) selectInboxArea("")
    }
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
        FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), itemVerticalAlignment = Alignment.CenterVertically) {
            Text(view.getString("title"), style = rnText(30, 700, 38, -0.7f), color = c.text, modifier = Modifier.weight(1f).semantics { heading() })
            view.optJSONObject("process")?.let { process ->
                val scope = if (selectedArea.isEmpty()) "" else " · " + view.getString("scopeLabel")
                Text(process.getString("label") + scope, style = rnText(14, 600), color = c.tint,
                    modifier = Modifier.clip(CircleShape)
                        .clickable(enabled = idle, role = Role.Button) { model.openProcessing() }
                        .semantics { contentDescription = process.getString("accessibilityLabel") + scope }.padding(horizontal = 4.dp, vertical = 14.dp))
            }
            DirectControl(Lucide.Brain, view.getJSONObject("mindSweep").getString("accessibilityLabel"), null, null, idle) { openMindSweep() }
            DirectControl(Lucide.Search, t("search.title"), null, null, model.failedAction == null) { model.openSearch() }
        }
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Row(Modifier.weight(1f).horizontalScroll(rememberScrollState())) {
                for (area in areas) {
                    val id = area.getString("id")
                    InboxChoice(area.getString("label"), id == selectedArea, idle) { selectInboxArea(id) }
                }
            }
            val sort = view.getJSONObject("toolbar").getJSONObject("sort")
            Row(Modifier.widthIn(max = 144.dp).clip(CircleShape)
                .clickable(enabled = idle, role = Role.Button) { openDialog("sort") }
                .semantics { contentDescription = sort.getString("accessibilityLabel") }
                .heightIn(min = 48.dp).padding(horizontal = 8.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                Icon(Lucide.ArrowUpDown, null, tint = c.secondaryText, modifier = Modifier.size(15.dp))
                Text(sort.getString("label"), style = rnText(13, 500), color = c.secondaryText,
                    maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
            }
            OverflowTrigger(plain = true, enabled = idle) { openDialog("overflow") }
        }
    }
}

@Composable
private fun InboxChoice(label: String, on: Boolean, enabled: Boolean, choose: () -> Unit) {
    val c = LocalTheme.current.colors
    Box(Modifier.heightIn(min = 48.dp).selectable(selected = on, enabled = enabled, role = Role.RadioButton, onClick = choose),
        contentAlignment = Alignment.Center) {
        Text(label, style = rnText(14, if (on) 600 else 400), color = if (on) c.tint else c.secondaryText,
            modifier = Modifier.clip(RoundedCornerShape(12.dp)).then(if (on) Modifier.background(c.filterBg) else Modifier)
                .padding(horizontal = 10.dp, vertical = 5.dp))
    }
}

@Composable
internal fun DirectControl(icon: ImageVector, label: String, selected: Boolean?, count: String?, enabled: Boolean, action: () -> Unit) {
    val c = LocalTheme.current.colors
    val on = selected == true
    Box(Modifier.heightIn(min = 44.dp).widthIn(min = 44.dp)
        .clearAndSetSemantics {
            contentDescription = label; role = Role.Button
            selected?.let { this.selected = it }
            if (enabled) onClick { action(); true } else disabled()
        }
        .clickable(enabled = enabled, onClick = action).padding(horizontal = if (count != null) 6.dp else 0.dp), contentAlignment = Alignment.Center) {
        Row(Modifier.heightIn(min = 32.dp).widthIn(min = 32.dp).clip(CircleShape).background(c.filterBg).rnBorder(1.dp, if (on) c.tint else c.border, CircleShape)
            .padding(horizontal = if (count != null) 9.dp else 0.dp), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp, Alignment.CenterHorizontally)) {
            Icon(icon, null, tint = if (on) c.tint else c.secondaryText, modifier = Modifier.size(16.dp))
            count?.let { Text(it, style = rnText(13, 700), color = c.tint) }
        }
    }
}
