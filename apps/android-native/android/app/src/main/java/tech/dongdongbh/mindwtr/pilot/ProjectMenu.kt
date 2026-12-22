package tech.dongdongbh.mindwtr.pilot

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.text
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.flow.first
import org.json.JSONObject

@Composable
internal fun ProjectMenuSheet(model: InboxViewModel) = with(model.projectDetails) {
    val detail = model.project ?: return@with
    val metadata = detail.metadata ?: return@with
    val archived = detail.readOnly
    val ready = !model.busy && model.failedAction == null
    val edit = ready && !archived
    LaunchedEffect(detail.revision, model.busy) { if (!model.busy) { readColor(); readSort() } }
    val then = { action: () -> Unit -> { actionsOpen = false; action() } }
    val date = { suffix: String -> metadata.getString("${suffix}DateLabel").takeIf { metadata.getBoolean("has${suffix.replaceFirstChar(Char::uppercase)}Date") } }
    PickerCard(t("projects.actionsLabel"), { actionsOpen = false }, "project-actions-sheet") {
        Column(Modifier.verticalScroll(rememberScrollState())) {
            if (archived) MenuRow(SettingsIonicons.RefreshOutline, t("projects.reactivate"), "project-reactivate-button", ready, onClick = then { lifecycle("reactivate") })
            else MenuRow(Lucide.CheckCircle2, t("projects.complete"), "project-archive-button", ready, t("projects.archiveHelp"), onClick = then { complete() })
            MenuRow(Lucide.CalendarDays, t("things.when"), "project-start-date", edit, value = date("start"), onClick = then { openDate("startDate") })
            MenuRow(Lucide.Flag, t("things.deadline"), "project-due-date", edit, value = date("due"), onClick = then { openDate("dueDate") })
            MenuRow(Lucide.Tag, t("taskEdit.tagsLabel"), "project-tags", edit, value = metadata.menuText("tagsLabel"), onClick = then { openTags() })
            MenuRow(Lucide.FolderOpen, t("things.moveArea"), "project-area", edit, value = metadata.getString("areaLabel"), onClick = then { openAreas() })
            MenuRow(Lucide.ListPlus, t("things.newHeading"), "project-new-heading", edit, onClick = then { sectionDraft = SectionDraft(null, "") })
            MenuRow(Lucide.Repeat, t("recurrence.afterCompletion"), "project-repeat", edit && repeat()?.optBoolean("canEdit") == true,
                value = repeat()?.let(::savedRepeat)?.takeIf { it.first.isNotEmpty() }?.let { (count, unit) -> "$count ${t("recurrence.${unit}Unit")}" },
                onClick = then { picker = "repeat" })
            MenuDivider()
            MenuRow(Lucide.CircleDot, t("projects.statusLabel"), "project-status", edit, value = metadata.getString("statusLabel"), onClick = then { picker = "status" })
            MenuRow(Lucide.ListChecks, t("projects.projectTypeLabel"), "project-flow", edit, value = metadata.getString("typeLabel"), onClick = then { picker = "flow" })
            metadata.menuText("sequentialScopeLabel")?.let { scope ->
                MenuRow(Lucide.Layers, t("projects.sequentialScope"), "project-scope", edit, value = scope, onClick = then { picker = "scope" })
            }
            MenuRow(SettingsIonicons.ColorPaletteOutline, t("projects.color"), "project-color-picker", edit,
                value = projectColorValue(colorStored, detail.projectId, t("projects.useAreaColor")), onClick = then { openColors() })
            MenuRow(Lucide.Folder, t("projects.icon"), "project-icon-picker", edit, onClick = then { picker = "icon" })
            MenuRow(Lucide.Paperclip, t("attachments.title"), "project-attachments", ready, onClick = then { picker = "attachments" })
            MenuRow(Ionicons.CalendarOutline, t("projects.calendarTitle"), "project-calendar", ready, onClick = then { picker = "calendar" })
            MenuRow(Lucide.CalendarClock, t("projects.reviewAt"), "project-review-date", edit, value = date("review"), onClick = then { openDate("reviewAt") })
            MenuDivider()
            sort?.let { options ->
                MenuRow(Lucide.ArrowUpDown, options.getString("label"), "project-view-sort-option", edit, if (archived) t("projects.reactivate") else null,
                    value = options.menuObjects("choices").firstOrNull { it.getBoolean("selected") }?.getString("label"), onClick = then { sortOpen = true })
            }
            detail.listFilters?.getJSONObject("filters")?.let { filters ->
                MenuRow(Lucide.Filter, t("filters.label"), "project-view-filter-option", ready,
                    value = filters.optInt("activeCount").takeIf { it > 0 }?.toString(), onClick = then { openFilters() })
            }
            detail.controls?.takeIf { !archived }?.let { controls ->
                if (controls.getBoolean("hasReorderTargets")) MenuRow(Lucide.GripVertical, t("projects.reorderTasks"), "project-view-reorder-option", ready && !customSort,
                    if (customSort) t("projects.reorderNeedsDefaultSort") else null, onClick = then { toggleReorder() })
                val on = controls.getBoolean("showCompleted")
                MenuRow(if (on) SettingsIonicons.EyeOffOutline else SettingsIonicons.EyeOutline, t(if (on) "things.hideLogged" else "things.showLogged"),
                    "project-view-completed-option", ready, onClick = then { model.showProjectCompleted(!on) })
            }
            if (!archived || metadata.menuObjects("sections").isNotEmpty())
                MenuRow(Ionicons.ListOutline, t("projects.sectionsLabel"), "project-sections", ready, onClick = then { openSections() })
            MenuDivider()
            MenuRow(SettingsIonicons.CopyOutline, t("projects.duplicate"), "project-duplicate-button", ready, onClick = then { duplicate() })
            convertRow?.let { row ->
                MenuRow(Ionicons.FolderOpenOutline, row.getString("label"), "project-convert-to-section-button", ready && row.getBoolean("eligible"),
                    row.menuText("blocked"), onClick = then { startConvert() })
            }
            if (!archived) MenuRow(Ionicons.CloseCircleOutline, t("projects.cancel"), "project-cancel-button", ready, danger = true, onClick = then { actionConfirm = "cancel" })
            MenuRow(SettingsIonicons.TrashOutline, t("common.delete"), "project-delete-button", ready, danger = true, onClick = then { actionConfirm = "delete" })
        }
    }
}

@Composable
private fun MenuDivider() = Box(Modifier.fillMaxWidth().padding(vertical = 6.dp).height(1.dp).background(LocalTheme.current.colors.border))

@Composable
private fun MenuRow(icon: ImageVector, label: String, tag: String, enabled: Boolean, description: String? = null, danger: Boolean = false,
                    value: String? = null, onClick: () -> Unit) {
    val c = LocalTheme.current.colors
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).fade(if (enabled) 1f else 0.45f).clip(Corners.controlShape)
        .clickable(enabled = enabled, role = Role.Button, onClick = onClick).testTag(tag).padding(horizontal = 4.dp, vertical = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, null, tint = if (danger) c.danger else c.secondaryText, modifier = Modifier.size(20.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(label, style = rnText(15, 500), color = if (danger) c.danger else c.text)
            description?.let { Text(it, style = rnText(12, 400, 16), color = c.secondaryText) }
        }
        value?.let { Text(it, style = rnText(13, 500), color = c.secondaryText, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 160.dp)) }
    }
}

@Composable
private fun PickRow(label: String, chosen: Boolean, enabled: Boolean, tag: String, onClick: () -> Unit) {
    val c = LocalTheme.current.colors
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(Corners.controlShape).selectable(chosen, enabled = enabled, role = Role.RadioButton, onClick = onClick)
        .testTag(tag).padding(horizontal = 4.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(label, style = rnText(15, 500), color = c.text, modifier = Modifier.weight(1f))
        if (chosen) Icon(Lucide.Check, null, tint = c.tint, modifier = Modifier.size(18.dp))
    }
}

@Composable
private fun PickHelp(key: String) =
    Text(t(key), style = rnText(13, 400, 18), color = LocalTheme.current.colors.secondaryText, modifier = Modifier.padding(start = 4.dp, end = 4.dp, top = 8.dp))

@Composable
internal fun ProjectMenuPickers(model: InboxViewModel, projectId: String) = with(model.projectDetails) {
    val archived = model.project?.readOnly != false
    val edit = idle && !archived
    val close = { picker = null }
    when (picker) {
        "status" -> PickerCard(t("projects.statusLabel"), close, "project-status-sheet") {
            Column { for ((id, key) in PROJECT_STATUSES) PickRow(t(key), status() == id, edit, "project-status-$id") { setStatus(id) } }
        }
        "flow" -> PickerCard(t("projects.projectTypeLabel"), close, "project-flow-sheet") {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                for ((id, key) in PROJECT_FLOW_MODES) PickRow(t(key), flowMode() == id, edit, "project-flow-$id") { setFlowMode(id) }
                PickHelp("projects.projectTypeHelpText")
                PickHelp("projects.perSectionTooltip")
            }
        }
        "scope" -> PickerCard(t("projects.sequentialScope"), close, "project-scope-sheet") {
            Column {
                for ((id, key) in listOf("project" to "projects.sequentialAcrossSections", "section" to "projects.sequentialWithinSections"))
                    PickRow(t(key), flow()?.menuText("sequentialScope") == id, edit, "project-scope-$id") { setScope(id) }
                PickHelp("projects.sequentialScopeHelpText")
            }
        }
        "repeat" -> repeat()?.let { stored ->
            PickerCard(t("recurrence.afterCompletion"), close, "project-repeat-sheet") { RepeatEditor(this, stored, edit) }
        }
        "icon" -> IconPickerSheet(t("projects.iconPickerTitle"), model.projects?.row(projectId)?.first?.icon, close) { model.setItemIcon("project", projectId, it) }
        "calendar" -> PickerCard(t("projects.calendarTitle"), { closeCalendarReference(); picker = null }, "project-calendar-sheet") {
            Column(Modifier.verticalScroll(rememberScrollState())) { ProjectCalendarReference(model, projectId, archived) }
        }
        "attachments" -> if (with(model.attachments) { link == null && view == null }) PickerCard(t("attachments.title"), close, "project-attachments-sheet") {
            Column(Modifier.verticalScroll(rememberScrollState())) { ProjectAttachments(model, projectId) }
        }
    }
}

@Composable
private fun RepeatEditor(details: ProjectDetailsModel, stored: JSONObject, enabled: Boolean) = with(details) {
    val c = LocalTheme.current.colors
    val shape = Corners.controlShape
    val focus = LocalFocusManager.current
    val editable = enabled && stored.getBoolean("canEdit")
    val (count, unit) = shownRepeat(stored)
    val label = t("recurrence.afterCompletion")
    Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        BasicTextField(count, { typeRepeat(count = it) }, enabled = editable, singleLine = true,
            textStyle = rnText(16, 600).copy(color = c.text), cursorBrush = SolidColor(c.tint),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword, imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { focus.clearFocus() }),
            modifier = Modifier.width(96.dp).fade(if (editable) 1f else 0.5f).heightIn(min = 48.dp).clip(shape).background(c.inputBg)
                .rnBorder(1.dp, c.border, shape).semantics { contentDescription = label }.testTag("project-repeat-after-count")
                .padding(horizontal = 12.dp, vertical = 13.dp),
            decorationBox = { field -> Box { if (count.isEmpty()) Text(t("settings.off"), style = rnText(16, 600), color = c.secondaryText); field() } })
        for (value in stored.getJSONArray("units").let { list -> List(list.length()) { list.getString(it) } })
            PickRow(t("recurrence.${value}Unit"), value == unit, editable, "project-repeat-after-unit-$value") { typeRepeat(unit = value) }
        repeatError?.let { key ->
            Text(t(key), style = rnText(14, 400), color = c.danger, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag("project-repeat-error"))
        }
        if (repeatError != null || projectRepeatDirty(count, unit, savedRepeat(stored)))
            SaveButton(editable, "project-repeat-after-save", Modifier.align(Alignment.End)) { focus.clearFocus(); saveRepeat() }
    }
}

@Composable
private fun SaveButton(enabled: Boolean, tag: String, modifier: Modifier, onClick: () -> Unit) {
    val c = LocalTheme.current.colors
    Box(modifier.heightIn(min = 48.dp).fade(if (enabled) 1f else 0.5f).clip(Corners.controlShape).background(c.tint)
        .clickable(enabled = enabled, role = Role.Button, onClick = onClick).testTag(tag).padding(horizontal = 20.dp), contentAlignment = Alignment.Center) {
        Text(t("common.save"), style = rnText(15, 600), color = c.onTint)
    }
}

@Composable
internal fun ProjectHeadingSheet(model: InboxViewModel, sectionId: String, options: JSONObject) = with(model.projectDetails) {
    val section = options.menuObjects("sections").firstOrNull { it.getString("id") == sectionId } ?: return@with
    val title = section.getString("title")
    val then = { action: () -> Unit -> { headingMenu = null; action() } }
    PickerCard(title, { headingMenu = null }, "project-heading-sheet") {
        Column(Modifier.verticalScroll(rememberScrollState())) {
            MenuRow(Lucide.Plus, t("viewSections.addTask").replace("{section}", title), "project-section-add-$sectionId", idle,
                onClick = then { projectId?.let { model.openProjectCapture(it, sectionId) } })
            MenuRow(Lucide.Pencil, t("things.rename"), "project-section-edit-$sectionId", idle, onClick = then { sectionDraft = SectionDraft(sectionId, title) })
            if (!section.isNull("sequential")) {
                val sequential = section.getBoolean("sequential")
                MenuRow(Lucide.ListChecks, t("projects.sequenceMode"), "project-section-flow-$sectionId", idle,
                    value = t(if (sequential) "projects.sequential" else "projects.parallel"), onClick = then { setSectionFlow(sectionId, sequential) })
            }
            for ((direction, icon, key) in listOf(Triple("up", Lucide.ArrowUp, "Up"), Triple("down", Lucide.ArrowDown, "Down")))
                if (section.getBoolean("canMove$key")) MenuRow(icon, t("things.move$key"), "project-section-move-$direction-$sectionId", idle,
                    onClick = then { moveSection(sectionId, direction, options) })
            MenuDivider()
            MenuRow(Lucide.FolderOpen, t("projects.moveSectionToProject"), "project-section-move-project-$sectionId", idle, onClick = then { startSectionMove(sectionId) })
            MenuRow(Lucide.Folder, t("projects.convertSectionToProject"), "project-section-convert-project-$sectionId", idle, onClick = then { convertSectionToProject(sectionId) })
            MenuRow(Ionicons.ArchiveOutline, t("things.archiveHeading"), "project-section-archive-$sectionId", idle,
                onClick = then { sectionArchive = section to options.getString("revision") })
            MenuRow(SettingsIonicons.TrashOutline, t("things.deleteHeading"), "project-section-delete-$sectionId", idle, danger = true, onClick = then { sectionDelete = section })
        }
    }
}

@Composable
internal fun ProjectSectionEditor(model: InboxViewModel, draft: SectionDraft) = with(model.projectDetails) {
    val c = LocalTheme.current.colors
    val shape = Corners.controlShape
    val placeholder = t("projects.sectionPlaceholder")
    val requester = remember { FocusRequester() }
    PickerCard(t(if (draft.sectionId == null) "things.newHeading" else "things.rename"), { sectionDraft = null }, "project-section-editor") {
        LaunchedEffect(Unit) { withFrameNanos { }; requester.requestFocus() }
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            BasicTextField(draft.title, { sectionDraft = draft.copy(title = it) }, singleLine = true, textStyle = rnText(16, 400).copy(color = c.text),
                cursorBrush = SolidColor(c.tint), keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done), keyboardActions = KeyboardActions(onDone = { saveSection() }),
                modifier = Modifier.fillMaxWidth().focusRequester(requester).semantics { contentDescription = placeholder }.testTag("project-section-title-input"),
                decorationBox = { field ->
                    Box(Modifier.heightIn(min = 48.dp).clip(shape).background(c.inputBg).rnBorder(1.dp, c.border, shape).padding(horizontal = 12.dp, vertical = 13.dp)) {
                        if (draft.title.isEmpty()) Text(placeholder, style = rnText(16, 400), color = c.secondaryText)
                        field()
                    }
                })
            SaveButton(draft.title.isNotBlank() && idle, "project-section-save-button", Modifier.align(Alignment.End)) { saveSection() }
        }
    }
}
