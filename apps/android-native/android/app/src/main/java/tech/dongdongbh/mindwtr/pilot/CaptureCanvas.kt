package tech.dongdongbh.mindwtr.pilot

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.key.*
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

data class CaptureLine(val title: String, val checked: Boolean = false, val id: String = UUID.randomUUID().toString()) {
    fun json() = JSONObject().put("id", id).put("title", title).put("isCompleted", checked)
}

data class CaptureCanvas(
    val lines: List<CaptureLine> = emptyList(),
    val input: String = "",
    val status: String? = null,
    val tags: String = "",
    val reminderPolicy: String? = null,
    val repeat: String? = null,
    val selections: List<String> = emptyList(),
) {
    fun labels() = (tags.split(Regex("[,\\s]+")).map { it.trimStart('#') }.filter { it.isNotBlank() }
        .map { "#$it" } + selections).distinctBy { it.lowercase() }

    fun append() = if (input.isBlank()) this else copy(lines = lines + CaptureLine(input.trim()), input = "")
    fun state() = JSONObject().put("lines", JSONArray(lines.map { it.json() })).put("input", input)
        .put("selections", JSONArray(selections)).put("status", status).put("tags", tags).put("reminderPolicy", reminderPolicy).put("repeat", repeat)

    fun fields() = JSONObject().apply {
        val items = append().lines.filter { it.title.isNotBlank() }
        if (items.isNotEmpty()) put("checklist", JSONArray(items.map { it.copy(title = it.title.trim()).json() }))
        val (contexts, tokens) = labels().partition { it.startsWith("@") }
        if (contexts.isNotEmpty()) put("contexts", JSONArray(contexts))
        if (tokens.isNotEmpty()) put("tags", JSONArray(tokens))
        put("status", status)
        put("repeat", repeat)
        put("reminderPolicy", reminderPolicy)
    }

    companion object {
        fun restore(saved: JSONObject?): CaptureCanvas = saved?.let {
            CaptureCanvas(it.menuObjects("lines").map { row ->
                CaptureLine(row.getString("title"), row.getBoolean("isCompleted"), row.getString("id"))
            }, it.optString("input"), it.menuText("status"), it.optString("tags"),
                it.menuText("reminderPolicy") ?: it.opt("reminder")?.let { on -> if (on == true) "send" else "skip" }, it.menuText("repeat"),
                it.optJSONArray("selections")?.let { a -> List(a.length()) { i -> a.getString(i) } }.orEmpty())
        } ?: CaptureCanvas()
    }
}

@Composable
internal fun CaptureChecklist(model: InboxViewModel, canvas: CaptureCanvas, enabled: Boolean, focus: FocusRequester) {
    val c = LocalTheme.current.colors
    var focusId by remember { mutableStateOf<String?>(null) }
    for (line in canvas.lines) key(line.id) {
        val requester = remember { FocusRequester() }
        LaunchedEffect(focusId) {
            if (focusId == line.id) { requester.requestFocus(); focusId = null }
        }
        fun change(update: (CaptureLine) -> CaptureLine) = model.updateCaptureCanvas { draft ->
            draft.copy(lines = draft.lines.map { if (it.id == line.id) update(it) else it })
        }
        fun next() {
            if (line == canvas.lines.last()) focus.requestFocus()
            else {
                val added = CaptureLine("")
                model.updateCaptureCanvas { draft ->
                    draft.copy(lines = draft.lines.toMutableList().apply { add(indexOfFirst { it.id == line.id } + 1, added) })
                }
                focusId = added.id
            }
        }
        Row(Modifier.fillMaxWidth().heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
            Checkbox(line.checked, { done -> change { it.copy(checked = done) } }, enabled = enabled,
                modifier = Modifier.size(44.dp).semantics { contentDescription = line.title })
            BasicTextField(line.title, { text -> change { it.copy(title = text) } }, singleLine = true, enabled = enabled,
                textStyle = rnText(16, 400).copy(color = if (line.checked) c.secondaryText else c.text,
                    textDecoration = if (line.checked) TextDecoration.LineThrough else null), cursorBrush = SolidColor(c.tint),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next), keyboardActions = KeyboardActions(onNext = { next() }),
                modifier = Modifier.weight(1f).focusRequester(requester).onPreviewKeyEvent {
                    if (it.key != Key.Enter && it.key != Key.NumPadEnter) return@onPreviewKeyEvent false
                    if (it.type == KeyEventType.KeyDown) next()
                    true
                })
            IconButton(enabled = enabled, onClick = {
                model.updateCaptureCanvas { draft -> draft.copy(lines = draft.lines.filterNot { it.id == line.id }) }
            }) { Icon(Lucide.X, t("common.delete") + ", " + line.title, tint = c.secondaryText, modifier = Modifier.size(16.dp)) }
        }
    }
    ChecklistComposer(canvas.input, enabled, focus,
        { text -> model.updateCaptureCanvas { it.copy(input = text) } },
        { model.updateCaptureCanvas { it.append() } })
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun CaptureSchedule(model: InboxViewModel, draft: CaptureDraft, enabled: Boolean, dismiss: () -> Unit) {
    val view = draft.view
    val canvas = draft.canvas
    fun day(field: String, kind: String) = if (draft.options.isNull(field)) ""
        else view.getJSONObject(kind).getJSONObject("custom").getString("startDay")
    val start = day("startTime", "start") + (view.menuText("startClock")?.let { "T$it" } ?: "")
    SchedulePicker(model, start, day("dueDate", "due"), view.optBoolean("evening"), draft.displayStatus() == "someday",
        enabled, dismiss, apply = { model.editCapture(JSONObject().put("type", "thingsWhen").put("schedule", it)) }) { whenTab ->
        if (whenTab) {
            val remind = when (canvas.reminderPolicy) {
                "send", "start", "due" -> true
                "skip" -> false
                else -> view.optBoolean("reminderDefault", true)
            }
            ScheduleToggle(t("taskEdit.remindMe"), remind, enabled) {
                model.updateCaptureCanvas { it.copy(reminderPolicy = if (remind) "skip" else "send") }
            }
            ScheduleToggle(t("taskEdit.repeat"), canvas.repeat != null, enabled) {
                model.updateCaptureCanvas { it.copy(repeat = if (it.repeat == null) "daily" else null) }
            }
            if (canvas.repeat != null) FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                for (rule in listOf("daily", "weekly", "monthly", "yearly")) {
                    FilterChip(selected = canvas.repeat == rule, onClick = { model.updateCaptureCanvas { it.copy(repeat = rule) } },
                        label = { Text(t("recurrence.$rule")) })
                }
            }
        }
    }
}

/** The Date chip's label: the picked date, else one typed in the title, worded like the task lists. */
internal fun CaptureDraft.dateLabel(start: Boolean): String? = view.menuText(if (start) "startChip" else "dueChip")

internal fun CaptureDraft.displayStatus(): String =
    canvas.status ?: options.menuText("status")
    ?: if (options.optBoolean("focus") || !options.isNull("startTime")) "next" else "inbox"
