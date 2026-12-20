package tech.dongdongbh.mindwtr.pilot

import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.statusBars
import androidx.compose.ui.unit.max
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import tech.dongdongbh.mindwtr.pilot.core.debugProperty
import kotlinx.coroutines.withContext
import kotlinx.coroutines.launch
import kotlinx.coroutines.Dispatchers
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.toggleable
import androidx.compose.ui.draw.shadow
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.withFrameNanos
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.util.UUID


const val ADD_ANOTHER_KEY = "mindwtr:quickCapture:addAnother"


val CAPTURE_KINDS = setOf("capture", "captureLines", "capturePicker")


private val READ = JSONObject().put("read", true)


data class CaptureDraft(
    val session: String,
    val text: String,
    val options: JSONObject,
    val view: JSONObject,
    val picker: JSONObject? = null,
    val expanded: Boolean = false,
    val captureId: String = UUID.randomUUID().toString(),
    val pickerRequestId: String = UUID.randomUUID().toString(),
    val pending: FailedAction? = null,
    val confirm: JSONObject? = null,
    val lineIds: List<String> = emptyList(),
    val requests: List<JSONObject> = emptyList(),
    val queuedSave: String? = null,
    val snapshot: String? = null,
    val snapshotTaken: Boolean = false,
    val linesText: String? = null,
    val canvas: CaptureCanvas = CaptureCanvas(),
) {

    fun submissionOptions(): JSONObject = JSONObject(options.toString()).apply {
        val fields = canvas.fields()
        if (fields.length() > 0) put("canvas", fields)
    }

    fun reading(): CaptureDraft = if (requests.lastOrNull() === READ) this else copy(requests = requests + READ)

    fun state(): JSONObject = JSONObject().put("session", session).put("text", text).put("options", options).put("view", view)
        .put("picker", picker ?: JSONObject.NULL).put("expanded", expanded).put("captureId", captureId).put("pickerRequestId", pickerRequestId)
        .put("confirm", confirm ?: JSONObject.NULL).put("lineIds", lineIds.joinToString(","))
        .put("edits", JSONArray().apply { requests.forEach { request -> request.optJSONObject("edit")?.let(::put) } })
        .put("snapshot", snapshot ?: JSONObject.NULL).put("snapshotTaken", snapshotTaken)
        .put("canvas", canvas.state())
        .put("linesText", linesText ?: JSONObject.NULL)
        .put("pending", pending?.let { JSONObject().put("kind", it.kind).put("id", it.id).put("title", it.title).put("patch", JSONObject(it.patch)) } ?: JSONObject.NULL)

    companion object {
        fun opened(view: JSONObject) = CaptureDraft(UUID.randomUUID().toString(), "", view.getJSONObject("options"), view)

        fun restore(saved: JSONObject): CaptureDraft = CaptureDraft(
            saved.getString("session"), saved.getString("text"), saved.getJSONObject("options"), saved.getJSONObject("view"),
            saved.optJSONObject("picker"), saved.getBoolean("expanded"), saved.getString("captureId"), saved.getString("pickerRequestId"),
            saved.optJSONObject("pending")?.let { action ->
                val patch = action.getJSONObject("patch")
                FailedAction(action.getString("kind"), action.getString("id"), action.getString("title"),
                    patch = patch.keys().asSequence().associateWith<String, String?> { patch.getString(it) })
            },
            saved.optJSONObject("confirm"), saved.getString("lineIds").split(",").mapNotNull { it.ifEmpty { null } },

            requests = saved.optJSONArray("edits")?.let { edits -> List(edits.length()) { JSONObject().put("edit", edits.getJSONObject(it)) } }.orEmpty(),
            snapshot = if (saved.isNull("snapshot")) null else saved.optString("snapshot"), snapshotTaken = saved.optBoolean("snapshotTaken"),
            canvas = CaptureCanvas.restore(saved.optJSONObject("canvas")),
            linesText = if (saved.isNull("linesText")) null else saved.optString("linesText").ifEmpty { null },
        )
    }
}


class CaptureStore(private val dir: File) {
    private val file = File(dir, "capture")
    fun read(): CaptureDraft? = runCatching { CaptureDraft.restore(JSONObject(file.readText())) }.getOrNull()
    fun write(state: JSONObject) {
        dir.mkdirs()
        val partial = File(dir, "capture-partial")
        FileOutputStream(partial).use { out -> out.write(state.toString().toByteArray()); out.fd.sync() }
        check(partial.renameTo(file)) { "Cannot save the capture draft" }
    }
    fun delete() { file.delete() }
}

private fun JSONObject.text(name: String): String? = if (!has(name) || isNull(name)) null else getString(name)
private fun JSONObject.child(name: String): JSONObject? = if (!has(name) || isNull(name)) null else getJSONObject(name)
private fun JSONObject.items(name: String): List<JSONObject> = optJSONArray(name)?.let { list -> List(list.length()) { list.getJSONObject(it) } }.orEmpty()


@Composable
internal fun RnSwitch(on: Boolean, enabled: Boolean, label: String, props: RnSwitchProps, toggle: () -> Unit) {
    Box(Modifier.toggleable(on, enabled = enabled, role = Role.Switch) { toggle() }.semantics { contentDescription = label }) {
        RnSwitchGraphic(on, enabled, props)
    }
}


@Composable
internal fun RnSwitchGraphic(on: Boolean, enabled: Boolean, props: RnSwitchProps) {
    val theme = LocalTheme.current
    Box(Modifier.size(46.67.dp, 27.dp), contentAlignment = Alignment.Center) {
        Box(Modifier.size(24.dp, 14.dp).clip(CircleShape).background(if (on) props.trackOn else props.trackOff))
        val thumb = theme.switchThumbShade((if (on) props.thumbOn else props.thumbOff) ?: theme.switchThumb(on, enabled, isSystemInDarkTheme()))
        Box(Modifier.offset(x = if (on) 10.dp else (-10).dp).size(20.dp).shadow(2.dp, CircleShape).clip(CircleShape).background(thumb))
    }
}


private const val PREVIEW_CHIPS = 6


@OptIn(ExperimentalLayoutApi::class)
@Composable
fun CapturePopup(model: InboxViewModel, draft: CaptureDraft) = with(model) {
    val theme = LocalTheme.current
    val c = theme.colors
    val view = draft.view
    val copy = view.getJSONObject("text")
    val failed = failedAction != null

    val voiceBusy = voice.state.busy
    val locked = busy || failed || voiceBusy
    val canSave = view.getBoolean("canSave") && writable && !busy && !voiceBusy && (failedAction == null || failedAction == draft.pending && draft.pending?.kind == "capture")
    val keyboard = LocalSoftwareKeyboardController.current
    val titleFocus = remember { FocusRequester() }
    val lineFocus = remember { FocusRequester() }
    var badge by rememberSaveable(draft.captureId) { mutableStateOf<String?>(null) }
    var notes by rememberSaveable(draft.captureId) { mutableStateOf(false) }
    val noteFocus = remember { FocusRequester() }
    val scope = rememberCoroutineScope()
    val noteShown = notes || draft.options.optString("note").isNotBlank()
    // An untouched checklist gives its place to the note, so the sheet reads as one writing area.
    val checklistShown = !noteShown || draft.canvas.lines.isNotEmpty() || draft.canvas.input.isNotBlank()
    val bodyFocus = if (checklistShown) lineFocus else noteFocus
    var helpOpen by rememberSaveable(draft.captureId) { mutableStateOf(false) }
    val imeVisible = WindowInsets.isImeVisible

    DisposableEffect(Unit) { onDispose { keyboard?.hide() } }


    LaunchedEffect(draft.captureId, locked) {
        if (!locked && draft.picker == null && draft.confirm == null) titleFocus.requestFocus()
    }


    val clipboard = LocalClipboardManager.current
    LaunchedEffect(draft.session) {
        withContext(Dispatchers.IO) { debugProperty("clipboard") }.takeIf { it.isNotEmpty() }?.let { clipboard.setText(AnnotatedString(it.replace("\\n", "\n"))) }
    }

    LaunchedEffect(busy, failed) { if (!busy && !failed) pumpCapture() }
    val closable = !busy && !failed && !voiceBusy

    fun finish() {
        val current = model.capture
        if (current != null && closable) {
            when {
                current.text.isNotBlank() || voice.state.held -> saveCapture(openAfterSave = false)
                current.canvas != CaptureCanvas() || current.options.optString("note").isNotBlank() || current.requests.isNotEmpty() -> titleFocus.requestFocus()
                else -> closeCapture()
            }
        }
    }

    BackHandler(enabled = !failed) {
        if (busy || voiceBusy) return@BackHandler
        when {
            draft.confirm != null -> cancelCaptureLines()
            draft.picker != null -> closeCapturePicker()
            else -> finish()
        }
    }
    val statusTop = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    val navigation = windowNavigationBottom()
    BoxWithConstraints(Modifier.fillMaxSize().windowScrim(theme.scrim).testTag("quick-capture")) {
        // The keyboard eats into the height too, or the sheet's minimum pushes the title up under the status bar.
        val ime = WindowInsets.ime.asPaddingValues().calculateBottomPadding()
        val sheetMax = max(160.dp, maxHeight - ime - max(statusTop, 12.dp) - 24.dp)
        val sheetMin = minOf(560.dp, maxHeight * 0.68f, sheetMax)
        Box(Modifier.fillMaxSize().pointerInput(closable) { detectTapGestures { finish() } })
        Column(Modifier.align(Alignment.BottomCenter).windowImePadding().widthIn(max = 860.dp).fillMaxWidth().heightIn(min = sheetMin, max = sheetMax)
            .clip(RoundedCornerShape(topStart = 26.dp, topEnd = 26.dp)).background(c.cardBg).pointerInput(Unit) { detectTapGestures { } }
            .padding(horizontal = 20.dp).padding(top = 16.dp, bottom = if (imeVisible) 6.dp else navigation + 6.dp),
            verticalArrangement = Arrangement.SpaceBetween) {
            Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).testTag("capture-scroll")) {
                Row(verticalAlignment = Alignment.Top) {
                    TitleField(draft.text, copy.getString("inputLabel"), !locked, Modifier.weight(1f).focusRequester(titleFocus), bodyFocus) { typeCapture(it) }
                    val focus = view.getJSONObject("focus")
                    val starred = focus.getBoolean("selected")
                    Box(Modifier.size(48.dp).clip(CircleShape)
                        .toggleable(starred, enabled = !locked, role = Role.Checkbox) {
                            if (!starred && focus.getBoolean("enabled") && draft.canvas.status != null) {
                                updateCaptureCanvas { it.copy(status = "next") }
                            }
                            editCapture(focus.getJSONObject("edit"))
                        }
                        .semantics { contentDescription = focus.getString("accessibilityLabel") }.testTag("capture-focus"),
                        contentAlignment = Alignment.Center) {
                        FocusStar(starred, !focus.getBoolean("enabled"), 22, Modifier)
                    }
                    val close = t("common.cancel")
                    Box(Modifier.size(48.dp).clip(CircleShape).clickable(enabled = closable, role = Role.Button) { closeCapture() }
                        .semantics { contentDescription = close }, contentAlignment = Alignment.Center) {
                        Icon(Lucide.X, null, tint = c.secondaryText, modifier = Modifier.size(19.dp))
                    }
                }
                val destination = view.getJSONObject("destination")
                val kind = destination.getJSONObject("value").getString("kind")
                val project = if (kind == "project" || destination.has("pendingProjectTitle")) destination.getString("label") else ""
                val area = if (kind == "area") destination.getString("label") else view.optString("projectAreaLabel")
                val status = draft.displayStatus()
                TaskBadges(draft.dateLabel(true), draft.dateLabel(false), status, project, area,
                    draft.canvas.tags.trim(), locked, false, "capture") { id ->
                    if (id == "project" || id == "area") openCapturePicker(id) else badge = id
                }
                val preview = view.items("preview")
                if (preview.isNotEmpty()) PreviewStrip(preview, Modifier.padding(bottom = 8.dp))
                RecordingRows(voice.state)
                if (draft.expanded) {
                    view.child("recentDestination")?.let { recent ->
                        Row(Modifier.heightIn(min = 44.dp).clip(RoundedCornerShape(12.dp))
                            .background(c.filterBg).clickable(enabled = !locked, role = Role.Button) { editCapture(recent.getJSONObject("edit")) }
                            .padding(horizontal = 10.dp).testTag("capture-recent-destination"),
                            horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                            Icon(Lucide.Clock, null, tint = c.secondaryText, modifier = Modifier.size(15.dp))
                            Text(recent.getString("label"), style = rnText(13, 500), color = c.tint, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        }
                    }
                    ContextShortcuts(view, !locked, { openCapturePicker("context") }) { editCapture(it) }
                    FlowRow(Modifier.padding(top = 10.dp).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        view.child("priority")?.let { priority ->
                            OptionChip(Lucide.Flag, priority.getString("label"), priority.getString("accessibilityLabel"), !locked,
                                iconTint = theme.priority(priority.text("value")),
                                onLongClick = { editCapture(priority.getJSONObject("reset")) }) { openCapturePicker("priority") }
                        }
                    }
                    val help = copy.getString("syntaxHelp")
                    Row(Modifier.padding(top = 8.dp).clickable(role = Role.Button) { helpOpen = !helpOpen }.semantics { contentDescription = help }
                        .padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(if (helpOpen) Lucide.ChevronUp else Lucide.ChevronDown, null, tint = c.secondaryText, modifier = Modifier.size(14.dp))
                        Text(help, style = rnText(11, 600), color = c.secondaryText, modifier = Modifier.padding(start = 4.dp))
                    }
                    if (helpOpen) Text(copy.getString("syntaxHelpText"), style = rnText(11, 500, 15), color = c.secondaryText, modifier = Modifier.padding(top = 4.dp))
                }
                if (checklistShown) CaptureChecklist(model, draft.canvas, !locked, lineFocus)
                if (noteShown) {
                    NoteField(draft, copy.getString("notePlaceholder"), copy.getString("noteLabel"), !locked, noteFocus, !checklistShown) { note ->
                        editCapture(JSONObject().put("type", "setNote").put("value", note))
                    }
                }
                Box(Modifier.weight(1f).fillMaxWidth().heightIn(min = 60.dp).pointerInput(locked) {
                    detectTapGestures { if (!locked) { bodyFocus.requestFocus(); keyboard?.show() } }
                })
            }

            // Keep Add within reach while the keyboard is open.
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                MicButton(voice.state) { voice.toggle(draft.text, draft.submissionOptions()) }
                CaptureAction(Lucide.AlignLeft, copy.getString("noteLabel"), !locked, notes) {
                    notes = !notes
                    if (notes) scope.launch { withFrameNanos { }; noteFocus.requestFocus(); keyboard?.show() }
                }
                CaptureAction(Lucide.MoreHorizontal, copy.getString(if (draft.expanded) "hideOptions" else "more"), !locked, draft.expanded) {
                    setCaptureExpanded(!draft.expanded)
                }
                val another = view.getJSONObject("addAnother")
                val label = another.getString("label")
                Row(Modifier.weight(1f).heightIn(min = 48.dp)
                    .toggleable(another.getBoolean("value"), enabled = !locked, role = Role.Switch) { setCaptureAddAnother(another) },
                    verticalAlignment = Alignment.CenterVertically) {
                    RnSwitchGraphic(another.getBoolean("value"), !locked, theme.captureSwitch)
                    Text(label, modifier = Modifier.padding(start = 8.dp), style = rnText(13, 500), color = c.secondaryText, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
                Box(Modifier.fade(if (canSave) 1f else 0.5f).widthIn(min = 96.dp).heightIn(min = 48.dp)
                    .clip(RoundedCornerShape(24.dp)).background(theme.filledBg)
                    .clickable(enabled = canSave, role = Role.Button) { saveCapture(openAfterSave = false) }
                    .padding(horizontal = 14.dp, vertical = 8.dp), contentAlignment = Alignment.Center) {
                    Text(t("common.add"), style = rnText(14, 700), color = theme.filledText, maxLines = 1)
                }
            }
        }

        ToastCard(model, Modifier.align(Alignment.BottomCenter).imePadding().padding(bottom = 16.dp))
        draft.picker?.let { picker -> view.child("picker")?.takeIf { it.getString("kind") == picker.getString("kind") }?.let { CapturePicker(model, draft, it, locked) } }
        draft.confirm?.let { LinesConfirm(model, it, locked) }
    }

    voiceAlert?.let { (title, message) ->
        ThemedAlert(title, message, okTag = "voice-alert-ok", onDismiss = ::dismissVoiceAlert)
    }

    when (badge) {
        "schedule" -> CaptureSchedule(model, draft, !locked) { badge = null }
        "status" -> PickerDialog(t("taskEdit.statusLabel"), { badge = null },
            clear = { updateCaptureCanvas { it.copy(status = null) } }, canClear = !locked && draft.canvas.status != null) {
            val current = draft.displayStatus()
            for (status in listOf("inbox", "next", "waiting", "someday", "done", "reference")) {
                PickerItem(t("status.$status"), selected = current == status) {
                    if (status != "next" && draft.options.optBoolean("focus")) editCapture(view.getJSONObject("focus").getJSONObject("edit"))
                    updateCaptureCanvas { it.copy(status = status) }
                    badge = null
                }
            }
        }
        "tags" -> {
            var tags by rememberSaveable(draft.captureId) { mutableStateOf(draft.canvas.tags) }
            val applyTags = {
                updateCaptureCanvas { it.copy(tags = tags) }
                badge = null
            }
            PickerDialog(t("taskEdit.tagsLabel"), applyTags, clear = { tags = "" }, canClear = !locked && tags.isNotBlank()) {
                ModalInput(tags, t("taskEdit.tagsPlaceholder"), t("taskEdit.tagsLabel"), Modifier.testTag("capture-tags"),
                    enabled = !locked, onDone = applyTags) { tags = it }
            }
        }
    }
}


@Composable
private fun MicButton(state: VoiceUi, toggle: () -> Unit) {
    val c = LocalTheme.current.colors
    val shape = RoundedCornerShape(12.dp)
    val label = t(if (state.recording) "quickAdd.audioStop" else "quickAdd.audioRecord")
    Box(Modifier.fade(if (state.busy) 0.6f else 1f).size(40.dp).clip(shape).background(if (state.recording) c.danger else c.filterBg)
        .rnBorder(1.dp, c.border, shape).clickable(enabled = !state.busy, role = Role.Button) { toggle() }
        .semantics { contentDescription = label }.testTag("capture-mic"), contentAlignment = Alignment.Center) {
        Icon(if (state.recording) Lucide.Square else Lucide.Mic, null, tint = if (state.recording) c.onTint else c.text, modifier = Modifier.size(16.dp))
    }
}


@Composable
private fun RecordingRows(state: VoiceUi) {
    val c = LocalTheme.current.colors
    if (state.recording) Row(Modifier.padding(top = 8.dp).testTag("capture-recording"), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Box(Modifier.size(8.dp).clip(CircleShape).background(c.danger))
        Text(t("quickAdd.audioRecording"), style = rnText(12, 600), color = c.danger, maxLines = 1)
    }
    if (state.busy) Row(Modifier.padding(top = 8.dp).testTag("capture-processing").semantics { liveRegion = LiveRegionMode.Polite }) {
        Text(t("quickAdd.audioProcessing"), style = rnText(12, 600), color = c.secondaryText, maxLines = 2)
    }
}


@Composable
private fun CaptureAction(icon: ImageVector, label: String, enabled: Boolean, active: Boolean, action: () -> Unit) {
    val c = LocalTheme.current.colors
    Box(Modifier.size(48.dp).clip(CircleShape).clickable(enabled = enabled, role = Role.Button, onClick = action)
        .semantics { contentDescription = label; selected = active }, contentAlignment = Alignment.Center) {
        Icon(icon, null, tint = if (active) c.tint else c.secondaryText, modifier = Modifier.size(20.dp))
    }
}

@Composable
private fun InboxViewModel.TitleField(value: String, label: String, enabled: Boolean, modifier: Modifier, lineFocus: FocusRequester, onChange: (String) -> Unit) {
    val c = LocalTheme.current.colors
    var field by remember(capture?.session) { mutableStateOf(TextFieldValue(value, TextRange(value.length))) }
    var focused by remember { mutableStateOf(false) }
    if (field.text != value) field = TextFieldValue(value, TextRange(value.length))
    Column(modifier) {
        BasicTextField(field, { typed -> field = typed; if (typed.text != value) onChange(typed.text) }, enabled = enabled,
            maxLines = 3, textStyle = rnText(24, 600, 30, -0.4f).copy(color = if (enabled) c.text else c.secondaryText), cursorBrush = SolidColor(c.tint),

            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Next),
            keyboardActions = KeyboardActions(onNext = { lineFocus.requestFocus() }),


            modifier = Modifier.onFocusChanged { focused = it.isFocused }.onPreviewKeyEvent { event ->
                if (field.composition != null) return@onPreviewKeyEvent false
                val enter = event.key == Key.Enter || event.key == Key.NumPadEnter
                if (enter && event.type == KeyEventType.KeyDown) lineFocus.requestFocus()
                enter
            }.fillMaxWidth().heightIn(min = 48.dp)
                .testTag("capture-title").semantics { contentDescription = label },
            decorationBox = { inner ->
                Box(Modifier.padding(vertical = 9.dp), contentAlignment = Alignment.CenterStart) {
                    if (value.isEmpty()) Text(label, style = rnText(24, 600, 30, -0.4f), color = c.secondaryText)
                    inner()
                }
            })
        TitleSuggestions(field, enabled && focused, editing = false) { next ->
            field = next
            onChange(next.text)
        }
    }
}

@Composable
internal fun InboxViewModel.TitleSuggestions(field: TextFieldValue, active: Boolean, editing: Boolean, replace: (TextFieldValue) -> Unit) {
    if (!active || !field.selection.collapsed || field.text.none { it in "@#+" }) return
    var offered by remember(field.text, field.selection, editing) { mutableStateOf<JSONObject?>(null) }
    LaunchedEffect(field.text, field.selection, editing) {
        offered = captureAutocomplete(field.text, field.selection.start, editing)
    }
    val current = offered?.takeIf { it.optString("originalText") == field.text && it.optInt("caret") == field.selection.start } ?: return
    val items = current.items("items")
    if (items.isEmpty()) return
    Column(Modifier.fillMaxWidth().heightIn(max = 192.dp).verticalScroll(rememberScrollState())) {
        for (item in items) {
            val label = item.getString("label")
            PickerRow(label, label, enabled = true) {
                if (offered === current) {
                    offered = null
                    replace(TextFieldValue(item.getString("text"), TextRange(item.getInt("caret"))))
                    acceptTitleChoice(item, editing)
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun NoteField(draft: CaptureDraft, placeholder: String, label: String, enabled: Boolean, focus: FocusRequester, large: Boolean, send: (String) -> Unit) {
    val c = LocalTheme.current.colors
    val coreValue = draft.options.optString("note")
    val pending = draft.requests.isNotEmpty()
    var field by remember(draft.session) { mutableStateOf(TextFieldValue(coreValue, TextRange(coreValue.length))) }
    var typing by remember { mutableStateOf(false) }
    // While the field has focus it owns the text: a late core echo of an older keystroke would drop letters typed since.
    LaunchedEffect(draft.session, coreValue) { if (!typing && !pending && field.text != coreValue) field = TextFieldValue(coreValue, TextRange(coreValue.length)) }
    BasicTextField(field, { typed -> val changed = typed.text != field.text; field = typed; if (changed) send(typed.text) }, enabled = enabled,
        textStyle = rnText(16, 400, 24).copy(color = if (enabled) c.text else c.secondaryText), cursorBrush = SolidColor(c.tint),
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
        // Indented by the checkbox column so the note text lines up with the checklist text above it.
        modifier = Modifier.fillMaxWidth().padding(start = 44.dp).heightIn(min = if (large) 180.dp else 48.dp)
            .focusRequester(focus).onFocusChanged { typing = it.isFocused }.semantics { contentDescription = label }.testTag("capture-note"),
        decorationBox = { inner ->
            Box(Modifier.padding(top = 11.dp, bottom = 8.dp)) {
                if (field.text.isEmpty()) Text(placeholder, style = rnText(16, 400, 24), color = c.secondaryText)
                inner()
            }
        })
}


@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ContextShortcuts(view: JSONObject, enabled: Boolean, browse: () -> Unit, send: (JSONObject) -> Unit) {
    val c = LocalTheme.current.colors
    fun strings(array: JSONArray?) = if (array == null) emptyList() else List(array.length()) { array.getString(it) }
    val chosen = strings(view.getJSONObject("options").optJSONArray("contexts"))
    val shortcuts = (strings(view.optJSONArray("frequentContexts")) + chosen).distinctBy { it.lowercase() }
    FlowRow(Modifier.fillMaxWidth().rnBorderTop(c.border).padding(vertical = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp),
        itemVerticalAlignment = Alignment.CenterVertically) {
        for (token in shortcuts) {
            val selected = chosen.any { it.equals(token, ignoreCase = true) }
            Text(token, style = rnText(14, 500), color = if (selected) c.onTint else c.text,
                maxLines = 2, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.clip(RoundedCornerShape(12.dp)).background(if (selected) c.tint else c.filterBg)
                    .toggleable(selected, enabled = enabled, role = Role.Checkbox) {
                        send(JSONObject().put("type", "toggleContext").put("value", token))
                    }.padding(horizontal = 12.dp, vertical = 12.dp))
        }
        val label = t("taskEdit.contextsLabel")
        Row(Modifier.heightIn(min = 44.dp).widthIn(min = 44.dp).clip(CircleShape)
            .clickable(enabled = enabled, role = Role.Button, onClick = browse).semantics { contentDescription = label },
            horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally), verticalAlignment = Alignment.CenterVertically) {
            Icon(if (shortcuts.isEmpty()) Lucide.AtSign else Lucide.PlusMedium, null, tint = c.tint, modifier = Modifier.size(18.dp))
            if (shortcuts.isEmpty()) Text(label, style = rnText(14, 500), color = c.tint)
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun PreviewStrip(entries: List<JSONObject>, modifier: Modifier) {
    val theme = LocalTheme.current
    val c = theme.colors
    val pill = RoundedCornerShape(999.dp)
    FlowRow(modifier.fillMaxWidth().testTag("quick-add-preview"), horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp)) {
        for (entry in entries.take(PREVIEW_CHIPS)) {
            val warning = entry.getString("tone") == "warning"

            Row(Modifier.clip(pill).background(if (warning) theme.dangerWash else c.filterBg).rnBorder(1.dp, if (warning) c.danger else c.border, pill)
                .padding(horizontal = 9.dp, vertical = 3.dp), horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
                entry.text("label")?.let { Text(it, style = rnText(11, 400, 13), color = if (warning) c.danger else c.secondaryText, maxLines = 1) }
                Text(entry.getString("value"), style = rnText(11, 600, 13), color = if (warning) c.danger else c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        if (entries.size > PREVIEW_CHIPS) Box(Modifier.clip(pill).background(c.filterBg).rnBorder(1.dp, c.border, pill).padding(horizontal = 9.dp, vertical = 3.dp)) {
            Text("+${entries.size - PREVIEW_CHIPS}", style = rnText(11, 600, 13), color = c.secondaryText)
        }
    }
}


@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun RowScope.OptionChip(icon: ImageVector, label: String, description: String, enabled: Boolean,
                                iconTint: Color? = null,
                                onLongClick: () -> Unit, onClick: () -> Unit) {
    val c = LocalTheme.current.colors
    val pill = RoundedCornerShape(999.dp)
    Row(Modifier.weight(1f).widthIn(min = 120.dp)
        .heightIn(min = 48.dp).clip(pill).background(c.filterBg).rnBorder(1.dp, c.border, pill)
        .combinedClickable(enabled = enabled, role = Role.Button, onLongClick = onLongClick, onClick = onClick)
        .semantics { contentDescription = description }.padding(horizontal = 10.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally), verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, null, tint = iconTint ?: c.text, modifier = Modifier.size(16.dp))
        Text(label, style = rnText(12, 600), color = c.text, textAlign = TextAlign.Center,
            maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
}


@Composable
internal fun PickerCard(title: String, dismiss: () -> Unit, clear: (() -> Unit)? = null, canClear: Boolean = true, sheet: Boolean = true,
                        content: @Composable () -> Unit) {
    if (sheet) return PickerSheet(title, dismiss, clear, canClear) { content() }
    val theme = LocalTheme.current
    val c = theme.colors
    Box(Modifier.fillMaxSize().windowScrim(theme.scrim).windowImePadding().pointerInput(Unit) { detectTapGestures { dismiss() } }.padding(horizontal = 20.dp),
        contentAlignment = Alignment.Center) {
        val shape = RoundedCornerShape(16.dp)
        Column(Modifier.fillMaxWidth().clip(shape).background(c.cardBg).rnBorder(1.dp, c.border, shape).pointerInput(Unit) { detectTapGestures { } }
            .padding(16.dp)) {
            Text(title, style = rnText(14, 700), color = c.text, modifier = Modifier.padding(bottom = 8.dp).semantics { heading() })
            content()
        }
    }
}

@Composable
private fun PickerRow(label: String, description: String, selected: Boolean = false, color: Color? = null, leading: ImageVector? = null,
                      leadingTint: Color? = null, enabled: Boolean, onClick: () -> Unit) {
    val c = LocalTheme.current.colors
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(RoundedCornerShape(8.dp)).then(if (selected) Modifier.background(c.filterBg) else Modifier)
        .clickable(enabled = enabled, role = Role.Button, onClick = onClick).semantics { contentDescription = description; this.selected = selected }
        .padding(horizontal = 12.dp, vertical = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        leading?.let { Icon(it, null, tint = leadingTint ?: color ?: c.text, modifier = Modifier.size(16.dp)) }
        Text(label, style = rnText(14, 600), color = color ?: c.text, modifier = Modifier.weight(1f, fill = false))
        if (selected) Icon(Lucide.Check, null, tint = c.tint, modifier = Modifier.size(16.dp))
    }
}


@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun InboxViewModel.CapturePicker(model: InboxViewModel, draft: CaptureDraft, picker: JSONObject, locked: Boolean) {
    val theme = LocalTheme.current
    val c = theme.colors
    val kind = picker.getString("kind")
    val listShape = RoundedCornerShape(10.dp)
    val list = @Composable { rows: @Composable () -> Unit ->
        Column(Modifier.padding(top = 10.dp).fillMaxWidth().heightIn(max = 220.dp).clip(listShape).rnBorder(1.dp, c.border, listShape)
            .verticalScroll(rememberScrollState()).padding(vertical = 6.dp)) { rows() }
    }
    if (kind == "destination") return CaptureDestinationPicker(draft, picker, locked)
    val destination = draft.view.getJSONObject("destination").getJSONObject("value")
    val destinationKind = destination.getString("kind")
    val clear: (() -> Unit)? = if (kind == "area" || kind == "project") {
        { pickCapture(picker.getJSONObject("none").getJSONObject("edit"), close = true, clearQuery = true) }
    } else null
    PickerCard(picker.getString("title"), this::closeCapturePicker, clear, !locked && kind == destinationKind) {
        if (kind == "area" && draft.view.getJSONObject("destination").getJSONObject("value").getString("kind") == "project") {
            Text(t("taskEdit.areaReplacesProject"), color = c.secondaryText, style = rnText(14, 400))
        }
        if (kind != "priority") {
            val query = draft.picker?.optString("query").orEmpty()
            val submit = {
                when (kind) {
                    "context" -> picker.child("add")?.let { add -> pickCapture(add.getJSONObject("edit"), close = false, clearQuery = true) }
                    else -> if (query.isNotBlank()) submitCapturePicker()
                }
            }
            var field by remember(kind) { mutableStateOf(TextFieldValue(query, TextRange(query.length))) }
            if (field.text != query) field = TextFieldValue(query, TextRange(query.length))
            BasicTextField(field, { typed -> field = typed; if (typed.text != query) captureQuery(typed.text) }, enabled = !locked, singleLine = true,
                textStyle = rnText(14, 400).copy(color = c.text), cursorBrush = SolidColor(c.tint),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done), keyboardActions = KeyboardActions(onDone = { submit() }),
                modifier = Modifier.fillMaxWidth().clip(listShape).background(c.inputBg).rnBorder(1.dp, c.border, listShape)
                    .semantics { contentDescription = picker.getString("title") },
                decorationBox = { inner ->
                    Box(Modifier.padding(horizontal = 10.dp, vertical = 8.dp)) {
                        if (field.text.isEmpty()) Text(picker.getString("placeholder"), style = rnText(14, 400), color = c.secondaryText)
                        inner()
                    }
                })
            (picker.child("create") ?: picker.child("add"))?.let { row ->
                PickerRow(row.getString("label"), row.getString("accessibilityLabel"), color = c.tint, leading = Lucide.PlusMedium, enabled = !locked) { submit() }
            }
        }
        when (kind) {
            "context" -> {
                val chosen = picker.items("selected")
                if (chosen.isNotEmpty()) FlowRow(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    for (chip in chosen) {
                        val pill = RoundedCornerShape(999.dp)
                        Text(chip.getString("label"), style = rnText(12, 600), color = c.text, modifier = Modifier.clip(pill).background(c.filterBg)
                            .rnBorder(1.dp, c.border, pill).clickable(enabled = !locked, role = Role.Button) { pickCapture(chip.getJSONObject("edit"), close = false) }
                            .semantics { contentDescription = chip.getString("accessibilityLabel") }.padding(horizontal = 10.dp, vertical = 6.dp))
                    }
                }
                list {
                    val clear = picker.getJSONObject("clear")
                    PickerRow(clear.getString("label"), clear.getString("label"), enabled = !locked) { pickCapture(clear.getJSONObject("edit"), close = true, clearQuery = true) }
                    for (row in picker.items("items")) {
                        PickerRow(row.getString("label"), row.getString("accessibilityLabel"), selected = row.getBoolean("selected"), enabled = !locked) {
                            pickCapture(row.getJSONObject("edit"), close = false, clearQuery = true)
                        }
                    }
                }
            }
            "priority" -> {
                val none = picker.getJSONObject("none")
                PickerRow(none.getString("label"), none.getString("label"), leading = Lucide.Flag, enabled = !locked) { pickCapture(none.getJSONObject("edit"), close = true) }
                for (row in picker.items("items")) {
                    PickerRow(row.getString("label"), row.getString("label"), selected = row.getBoolean("selected"), leading = Lucide.Flag,
                        leadingTint = theme.priority(row.getString("value")), enabled = !locked) { pickCapture(row.getJSONObject("edit"), close = true) }
                }
            }
            else -> list {
                for (row in picker.items("items")) {
                    val selected = destinationKind == kind && destination.optString("id") == row.getString("id")
                    PickerRow(row.getString("label"), row.getString("label"), selected = selected, enabled = !locked) {
                        pickCapture(row.getJSONObject("edit"), close = true, clearQuery = true)
                    }
                }
            }
        }
    }
}


@Composable
private fun InboxViewModel.CaptureDestinationPicker(draft: CaptureDraft, picker: JSONObject, locked: Boolean) {
    val pick = { edit: JSONObject -> if (!locked) pickCapture(edit, close = true, clearQuery = true) }
    val none = picker.getJSONObject("none")
    PickerDialog(picker.getString("title"), this::closeCapturePicker,
        clear = { pick(none.getJSONObject("edit")) }, canClear = !locked && !none.getBoolean("selected"), search = {
        ModalInput(draft.picker?.optString("query").orEmpty(), picker.getString("placeholder"), picker.getString("title"),
            Modifier.testTag("capture-destination-search"), enabled = !locked) { captureQuery(it) }
    }) {
        val items = picker.items("items")
        val areaLabel = t("taskEdit.areaLabel")
        val projectsLabel = t("nav.projects")
        for ((group, heading) in listOf("area" to areaLabel, "project" to projectsLabel, "deferred" to t("projects.deferredSection"))) {
            val rows = items.filter { it.getString("group") == group }
            if (group != "deferred" || rows.isNotEmpty()) PickerHeading(heading)
            for (row in rows) {
                val label = row.getString("label")
                PickerItem(label, "capture-destination-$group", "${if (group == "area") areaLabel else projectsLabel}: $label", row.getBoolean("selected")) {
                    pick(row.getJSONObject("edit"))
                }
            }
        }
        if (items.isEmpty()) Text(t("common.noMatches"), style = rnText(16, 400), color = LocalTheme.current.colors.secondaryText,
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp).semantics { liveRegion = LiveRegionMode.Polite })
    }
}


@Composable
private fun InboxViewModel.LinesConfirm(model: InboxViewModel, confirm: JSONObject, locked: Boolean) {
    val c = LocalTheme.current.colors
    PickerCard(confirm.getString("title"), this::cancelCaptureLines, sheet = false) {
        Text(confirm.getString("message"), style = rnText(13, 400, 18), color = c.secondaryText, modifier = Modifier.padding(bottom = 12.dp))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {

            val canCreate = writable && !busy && (failedAction == null || failedAction == capture?.pending)
            DialogAction(confirm.getString("cancelLabel"), c.secondaryText, !locked, this@LinesConfirm::cancelCaptureLines)
            DialogAction(confirm.getString("confirmLabel"), c.tint, canCreate, this@LinesConfirm::createCaptureLines)
        }
    }
}

@Composable
internal fun DialogAction(label: String, color: Color, enabled: Boolean, onClick: () -> Unit) =
    Box(Modifier.heightIn(min = 44.dp).clickable(enabled = enabled, role = Role.Button, onClick = onClick).padding(horizontal = 12.dp, vertical = 10.dp),
        contentAlignment = Alignment.Center) {
        Text(label, style = rnText(14, 600), color = color, modifier = Modifier.fade(if (enabled) 1f else 0.5f))
    }
