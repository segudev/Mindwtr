package tech.dongdongbh.mindwtr.pilot

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import org.json.JSONObject

@Composable
internal fun AreaPage(model: InboxViewModel, modifier: Modifier) {
    val page = model.menu.page
    val projects = remember(page) { page?.view?.optJSONObject("area")?.menuObjects("projects").orEmpty().map { it.projectRow() } }
    LaunchedEffect(page) { if (page != null && page.view.isNull("area")) model.menu.whenIdle { model.menu.closeScreen() } }
    ThingsList(model, modifier, Lucide.CheckCircle2Thin, projects) { group ->
        ThingsHeading(model, group) {
            val later = group.getString("kind") == "later"
            Text(group.getString("title"), style = if (later) rnText(15, 600) else rnText(18, 650, 24),
                color = LocalTheme.current.colors.let { if (later) it.secondaryText else it.text }, modifier = Modifier.weight(1f).semantics { heading() })
        }
    }
}

@Composable
internal fun AreaDialogs(model: InboxViewModel) = with(model.menu) {
    val area = page?.view?.optJSONObject("area") ?: return
    val actions = area.getJSONObject("actions")
    var picking by rememberSaveable { mutableStateOf(false) }
    if (picking) IconPickerSheet(t("areas.iconPickerTitle"), area.menuText("icon"), { picking = false }) { model.setItemIcon("area", area.getString("id"), it) }
    val open = dialog ?: return
    when (open.optString("kind")) {
        "areaActions" -> OverflowSheet(model, area.getString("name"), listOf(
            OverflowAction(t("areas.edit"), Lucide.Pencil) { settings.openEditor(actions.getJSONObject("edit")) },
            OverflowAction(t("areas.iconPickerTitle"), SettingsIonicons.ColorPaletteOutline) { picking = true },
            OverflowAction(t("things.deleteArea"), Lucide.Trash2) {
                confirm(actions.getJSONObject("deleteConfirm"), JSONObject().put("target", actions.getJSONObject("delete")), "manageDelete")
            },
        ))
        "manageEditor" -> ManageEditor(model, actions, open)
    }
}
