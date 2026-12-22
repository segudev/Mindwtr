package tech.dongdongbh.mindwtr.pilot

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.text
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.flow.first

@Composable
internal fun ProjectTitle(model: InboxViewModel, projectId: String, detail: ProjectDetail?) = with(model.projectDetails) {
    val c = LocalTheme.current.colors
    val focus = LocalFocusManager.current
    val row = model.projects?.row(projectId)?.first
    val stored = model.projects?.title(projectId).orEmpty()
    val archived = detail?.readOnly != false
    LaunchedEffect(stored, titleDraft) { if (titleDraft == stored) titleDraft = null }
    LaunchedEffect(projectId) { sawTitle(stored) }
    var focused by remember { mutableStateOf(false) }
    val progress = row?.spokenState()
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Top) {
        val finish = t(if (detail?.readOnly == true) "projects.reactivate" else "projects.complete")
        Box(Modifier.size(48.dp).clip(CircleShape).clickable(enabled = detail != null && idle, role = Role.Button) { if (archived) lifecycle("reactivate") else complete() }
            .semantics { contentDescription = finish; progress?.let { stateDescription = it } }.testTag("project-complete-pie"), contentAlignment = Alignment.Center) {
            row?.let { ProjectPie(it, 24.dp) }
        }
        BasicTextField(titleDraft ?: stored, { typed -> if ('\n' in typed) focus.clearFocus() else titleDraft = typed },
            enabled = !archived && model.failedAction == null, textStyle = pageTitleStyle.copy(color = c.text), cursorBrush = SolidColor(c.tint),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done), keyboardActions = KeyboardActions(onDone = { focus.clearFocus() }),
            modifier = Modifier.weight(1f).padding(top = 5.dp, end = 8.dp).semantics { heading(); progress?.let { stateDescription = it } }
                .testTag("project-title-input").onFocusChanged { state ->
                    if (focused && !state.isFocused) commitTitle(stored)
                    focused = state.isFocused
                })
    }
}

@Composable
internal fun ProjectNotes(model: InboxViewModel, projectId: String, archived: Boolean) = with(model.projectDetails) {
    val c = LocalTheme.current.colors
    val context = LocalContext.current
    LaunchedEffect(projectId, model.project, notesDraft, raw, model.busy) { if (!model.busy) readNotes() }
    var editing by remember(projectId) { mutableStateOf(false) }
    val requester = remember { FocusRequester() }
    val text = notesDraft ?: storedNotes()
    if (raw == null || archived && text.isEmpty()) return@with
    if (!editing && text.isNotEmpty()) {
        val shown = notesView?.takeIf { it.getString("projectId") == projectId }
        Box(Modifier.fillMaxWidth().clip(Corners.controlShape).clickable(enabled = !archived && model.failedAction == null, onClickLabel = t("markdown.edit")) { editing = true }
            .testTag("project-notes-preview").heightIn(min = 48.dp).padding(start = 12.dp, end = 48.dp).padding(vertical = 10.dp)) {
            if (shown == null) Text(text, style = NOTES_STYLE, color = c.text)
            else MarkdownBlocks(shown.menuObjects("blocks"), shown.getJSONObject("markdownLabels"), NOTES_STYLE) { model.followMarkdownLink(context, it) }
        }
    } else {
        Row(Modifier.fillMaxWidth().padding(start = 12.dp), verticalAlignment = Alignment.Top) {
            Box(Modifier.weight(1f).focusRequester(requester).onFocusChanged { if (it.hasFocus) editing = true }) {
                EditorInput(text, { notesDraft = it }, t("projects.notesPlaceholder"), !archived && model.failedAction == null, description = t("project.notes"),
                    tag = "project-notes-input", commit = { commitNotes(); editing = false }, assist = rememberMarkdownAssist(model, pairs = true, null),
                    canvas = true, autofocus = false)
            }
            if (editing) {
                LaunchedEffect(Unit) { withFrameNanos { }; requester.requestFocus() }
                val expand = t("markdown.expand")
                IconButton(onClick = { notesFullscreen = true }, modifier = Modifier.size(48.dp).semantics { contentDescription = expand }.testTag("project-notes-expand")) {
                    Icon(Ionicons.ExpandOutline, null, tint = c.secondaryText, modifier = Modifier.size(18.dp))
                }
            }
        }
    }
    if (notesFullscreen && !archived) NotesFullscreen(model, model.projects?.title(projectId).orEmpty()) { model.followMarkdownLink(context, it) }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ProjectFacts(model: InboxViewModel, detail: ProjectDetail) = with(model.projectDetails) {
    val c = LocalTheme.current.colors
    val metadata = detail.metadata ?: return@with
    val editable = idle && !detail.readOnly
    val repeat = repeat()?.let(::savedRepeat)?.takeIf { it.first.isNotEmpty() }
    val tags = metadata.menuText("tagsLabel")
    val filter = detail.listFilters?.takeIf { it.getJSONObject("filters").optInt("activeCount") > 0 }?.getString("filterButtonLabel")
    val status = metadata.getString("statusLabel").takeIf { detail.readOnly || status().let { it != null && it != "active" } }
    val start = metadata.getString("startDateLabel").takeIf { metadata.getBoolean("hasStartDate") }
    val due = metadata.getString("dueDateLabel").takeIf { metadata.getBoolean("hasDueDate") }
    if (listOfNotNull(repeat, tags, filter, status, start, due).isEmpty()) return@with
    FlowRow(Modifier.fillMaxWidth().padding(start = 12.dp, end = 8.dp, bottom = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        status?.let { TaskBadge(Lucide.CircleDot, t("projects.statusLabel"), it, c.secondaryText, editable, "project-fact-status") { picker = "status" } }
        start?.let { TaskBadge(Lucide.CalendarDays, t("things.when"), it, c.secondaryText, editable, "project-fact-start") { openDate("startDate") } }
        due?.let { TaskBadge(Lucide.Flag, t("things.deadline"), it, c.secondaryText, editable, "project-fact-due") { openDate("dueDate") } }
        tags?.let { TaskBadge(Lucide.Tag, t("taskEdit.tagsLabel"), it, c.secondaryText, editable, "project-fact-tags") { openTags() } }
        repeat?.let { (count, unit) ->
            TaskBadge(Lucide.Repeat, t("recurrence.afterCompletion"), "$count ${t("recurrence.${unit}Unit")}", c.secondaryText, editable, "project-fact-repeat") { picker = "repeat" }
        }
        filter?.let { TaskBadge(Lucide.Filter, t("filters.label"), it, c.tint, idle, "project-task-filter-button") { openFilters() } }
    }
}
