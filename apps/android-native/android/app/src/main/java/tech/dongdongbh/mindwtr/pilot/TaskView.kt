package tech.dongdongbh.mindwtr.pilot

import androidx.compose.foundation.background
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import kotlinx.coroutines.delay
import android.util.Log
import tech.dongdongbh.mindwtr.pilot.core.CoreHost
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.onLongClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.toSize
import androidx.compose.ui.zIndex
import org.json.JSONObject


@OptIn(ExperimentalLayoutApi::class, ExperimentalFoundationApi::class)
@Composable
fun TaskViewTab(model: InboxViewModel, editor: TaskEditor, locked: Boolean, pickStatus: () -> Unit, follow: (JSONObject) -> Unit, modifier: Modifier) = with(model) {
    val c = LocalTheme.current.colors
    val draftKey = draftJson(editor.fullDraft()) + editor.checklistNow + editor.attachments.orEmpty()
    LaunchedEffect(editor.id, draftKey, busy, failedAction) { if (!busy && failedAction == null) readTaskView() }
    val view = taskView?.takeIf { it.getString("id") == editor.id }
    Column(modifier.imePadding().verticalScroll(rememberScrollState()).padding(20.dp).testTag("task-view")) {
        if (view == null) return@Column
        view.menuText("readOnlyHint")?.let { Text(it, style = rnText(14, 400), color = c.secondaryText, modifier = Modifier.padding(bottom = 16.dp)) }
        val labels = view.getJSONObject("markdownLabels")
        for (row in view.menuObjects("rows")) when (row.getString("type")) {
            "title" -> Text(row.getString("value"), style = editorTitleStyle, color = c.text,
                modifier = Modifier.padding(bottom = 16.dp).semantics { heading() })
            "status" -> ViewCard {
                val editable = row.getBoolean("editable") && !locked
                val status = row.menuText("status")

                FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp),
                    itemVerticalAlignment = Alignment.CenterVertically) {
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        ViewLabel(row.getString("label"))
                        if (row.getBoolean("editable") && status != null) StatusPill(status, row.getString("value"), editable, pickStatus,
                            if (status == "done") { { completedAt.openEditor() } } else null)
                        else Text(row.getString("value"), style = rnText(14, 600, 20), color = c.text)
                    }
                    row.menuText("completeLabel")?.let { label ->
                        val enabled = !locked && writable && editor.previewCompletionSeq == null && !editor.checklistStructurePending
                        val shape = Corners.controlShape
                        Box(Modifier.widthIn(min = 48.dp).heightIn(min = 48.dp).clip(shape).rnBorder(1.dp, c.tint, shape)
                            .testTag("task-preview-mark-done").combinedClickable(enabled = enabled, role = Role.Button,
                                onLongClickLabel = t("task.completeBackdateHintMobile"), onLongClick = { completedAt.openEditor(saveOnPick = true) }) { completeEditor() }
                            .padding(horizontal = 14.dp, vertical = 10.dp), contentAlignment = Alignment.Center) {
                            Text(label, style = rnText(14, 600), color = c.tint, modifier = Modifier.fade(if (enabled) 1f else 0.5f))
                        }
                    }
                }
            }
            "field" -> {
                val project = row.optJSONObject("project")
                val value = row.getString("value")
                val spoken = project?.getString("accessibilityLabel") ?: "${row.getString("label")}: $value"
                ViewCard(row.getString("label"), spoken, onClick = project?.let { p -> { follow(JSONObject().put("kind", "project").put("id", p.getString("id"))) } }) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        if (row.menuText("field") == "startTime" && value == t("things.evening")) {
                            Icon(Lucide.Moon, null, tint = c.text, modifier = Modifier.size(16.dp))
                        }
                        Text(value, style = rnText(14, 600, 20), color = c.text)
                    }
                }
            }
            "tokens" -> Column(Modifier.padding(bottom = 16.dp)) {
                ViewLabel(row.getString("label"))
                FlowRow(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    for (item in row.menuObjects("items")) {
                        val value = item.getString("value")
                        val spoken = item.getString("accessibilityLabel")
                        val shape = Corners.controlShape
                        val open = { follow(JSONObject().put("kind", "token").put("value", value)) }
                        Text(value, style = rnText(12, 600), color = c.text, modifier = Modifier.clip(shape).background(c.inputBg).rnBorder(1.dp, c.border, shape)
                            .clearAndSetSemantics { contentDescription = spoken; role = Role.Button; onClick { open(); true } }
                            .clickable { open() }.padding(horizontal = 10.dp, vertical = 6.dp))
                    }
                }
            }
            "description" -> Column(Modifier.padding(bottom = 16.dp)) {
                ViewLabel(row.getString("label"))
                val shape = Corners.controlShape
                Box(Modifier.padding(top = 8.dp).fillMaxWidth().clip(shape).background(c.inputBg).rnBorder(1.dp, c.border, shape).padding(12.dp)) {
                    MarkdownBlocks(row.menuObjects("blocks"), labels, follow = follow)
                }
            }
            "checklist" -> ViewChecklist(model, row, labels, locked, follow)
            "attachments" -> Column(Modifier.padding(bottom = 16.dp)) {
                ViewLabel(row.getString("label"))

                FlowRow(Modifier.padding(top = 8.dp).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp), maxItemsInEachRow = 2) {
                    for (item in row.menuObjects("items")) {
                        val shape = Corners.controlShape
                        val enabled = !item.getBoolean("disabled")
                        val owner = AttachmentOwner("task", editor.id)
                        Column(Modifier.weight(1f).heightIn(min = 90.dp).clip(shape).background(c.cardBg).rnBorder(1.dp, c.border, shape)
                            .clickable(enabled = enabled, role = Role.Button) { attachments.open(owner, item.getString("id")) }.padding(10.dp),
                            horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                            if (item.getBoolean("image")) AttachmentThumbnail(item.getString("uri"), item.getString("title"))
                            else Text(item.getString("title"), style = rnText(12, 600), color = c.text, textAlign = TextAlign.Center, maxLines = 2)
                            item.menuText("note")?.let { Text(it, style = rnText(11, 400), color = c.secondaryText, textAlign = TextAlign.Center, modifier = Modifier.padding(top = 6.dp)) }
                        }
                    }
                }
            }
        }
        CapturedLine(editor.view.captured)
        Spacer(Modifier.heightIn(min = 100.dp))
    }
}


internal data class CapturedText(val text: String, val spoken: String)


internal fun capturedText(captured: JSONObject?): CapturedText? = captured?.let {
    val label = it.getString("label")
    CapturedText(label, "$label, ${it.getString("exactLabel")}")
}


@Composable
internal fun CapturedLine(captured: JSONObject?) {
    val line = capturedText(captured) ?: return
    Text(line.text, style = rnText(12, 400), color = LocalTheme.current.colors.secondaryText,
        modifier = Modifier.clearAndSetSemantics { contentDescription = line.spoken; testTag = "task-captured" })
}


@Composable
private fun ViewLabel(label: String) =
    Text(label, style = rnText(13, 500), color = LocalTheme.current.colors.secondaryText)


@Composable
private fun ViewCard(label: String? = null, spoken: String? = null, onClick: (() -> Unit)? = null, content: @Composable () -> Unit) {
    val c = LocalTheme.current.colors
    val shape = Corners.controlShape
    Column(Modifier.padding(bottom = 12.dp).fillMaxWidth().flatCard()
        .then(if (onClick != null) Modifier.clearAndSetSemantics { contentDescription = spoken ?: label.orEmpty(); role = Role.Button; onClick { onClick(); true } }
            .clickable(onClick = onClick) else Modifier)
        .padding(horizontal = 12.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (label != null) ViewLabel(label)
        content()
    }
}


@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun StatusPill(status: String, label: String, enabled: Boolean, open: () -> Unit, backdate: (() -> Unit)? = null) {
    val colors = LocalTheme.current.status(status)
    val shape = Corners.controlShape
    val spoken = t("task.aria.changeStatus").replace("{{status}}", label)
    Row(Modifier.fade(if (enabled) 1f else 0.6f).heightIn(min = 32.dp).clip(shape).background(colors.bg).rnBorder(1.dp, colors.border, shape)
        .clearAndSetSemantics {
            contentDescription = spoken; role = Role.Button
            if (enabled) onClick { open(); true } else disabled()
            if (enabled && backdate != null) onLongClick(t("task.completeBackdateHintMobile")) { backdate(); true }
        }
        .combinedClickable(enabled = enabled, onLongClick = backdate, onClick = open).padding(horizontal = 12.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically) {
        Text(label, style = rnText(12, 600), color = colors.text)
        Icon(Lucide.ChevronDown, null, tint = colors.text, modifier = Modifier.padding(start = 4.dp).size(12.dp))
    }
}


@Composable
private fun ViewChecklist(model: InboxViewModel, row: JSONObject, labels: JSONObject, locked: Boolean, follow: (JSONObject) -> Unit) = with(model) {
    val c = LocalTheme.current.colors
    val tappable = row.getBoolean("tappable") && !locked
    val items = row.menuObjects("items")
    Column(Modifier.padding(bottom = 16.dp)) {
        ViewLabel(row.getString("label"))
        Column(Modifier.padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            for (item in items) {
                val done = item.getBoolean("completed")
                val spoken = item.menuText("accessibilityLabel")
                Row(Modifier.fillMaxWidth().heightIn(min = 32.dp)
                    .then(if (row.getBoolean("tappable")) Modifier.clearAndSetSemantics {
                        contentDescription = spoken ?: item.getString("title"); role = Role.Checkbox
                        toggleableState = ToggleableState(done)
                        if (tappable) onClick { editChecklist(JSONObject().put("kind", "toggle").put("itemId", item.getString("id"))); true } else disabled()
                    }.clickable(enabled = tappable) { editChecklist(JSONObject().put("kind", "toggle").put("itemId", item.getString("id"))) }
                    else if (spoken != null) Modifier.clearAndSetSemantics { contentDescription = spoken } else Modifier)
                    .padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Icon(if (done) SettingsLucide.CheckSquare else SettingsLucide.Square, null, tint = if (done) c.tint else c.secondaryText, modifier = Modifier.size(18.dp))
                    Text(inline(item.menuObjects("inline"), labels, c.tint, c.secondaryText, c.cardBg, follow), style = rnText(14, 400), color = c.text,
                        modifier = Modifier.weight(1f).padding(start = 8.dp))
                }
            }
            if (items.size < row.getInt("total")) Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                PillButton(t("common.more"), onClick = { readTaskView(more = true) }, enabled = !busy)
            }
            row.optJSONObject("add")?.let { add -> ChecklistAddInput(model, add, !locked) }
        }
    }
}


private fun checklistPaste(input: TextFieldValue, next: TextFieldValue, index: Int?): JSONObject? {
    if ('\n' !in next.text && '\r' !in next.text) return null
    val start = input.selection.min
    val end = input.selection.max
    val limit = next.text.length - (input.text.length - end)
    if (limit < start || !next.text.startsWith(input.text.take(start)) || !next.text.endsWith(input.text.drop(end))) return null
    return JSONObject().put("kind", "paste").put("index", index ?: JSONObject.NULL)
        .put("title", input.text).put("start", start).put("end", end).put("text", next.text.substring(start, limit))
}

@Composable
private fun checklistInput(text: String, change: (String) -> Unit, paste: ((JSONObject) -> Unit)?): Pair<TextFieldValue, (TextFieldValue) -> Unit> {
    var input by remember { mutableStateOf(TextFieldValue(text, TextRange(text.length))) }
    val shown = if (text == input.text) input else TextFieldValue(text, TextRange(text.length))
    return shown to { next ->
        val edit = if (paste != null) checklistPaste(shown, next, null) else null
        if (edit != null && paste != null) {
            input = TextFieldValue()
            paste(edit)
        } else {
            input = next
            if (next.text != text) change(next.text)
        }
    }
}

@Composable
private fun ChecklistAddInput(model: InboxViewModel, add: JSONObject, enabled: Boolean) {
    val c = LocalTheme.current.colors
    val text = model.editor?.checklistAdd.orEmpty()
    val placeholder = add.getString("placeholder")
    val label = add.getString("label")
    val (input, change) = checklistInput(text, model::typeChecklistAdd, model::pasteChecklist)
    BasicTextField(input, change, enabled = enabled && model.editor?.checklistStructurePending != true, singleLine = true, textStyle = rnText(14, 400).copy(color = c.text), cursorBrush = SolidColor(c.tint),
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
        keyboardActions = KeyboardActions(onDone = { model.submitChecklistAdd() }),
        modifier = Modifier.fillMaxWidth().semantics { contentDescription = label }.testTag("view-checklist-add").padding(start = 26.dp, top = 6.dp, bottom = 6.dp),
        decorationBox = { inner -> Box { if (text.isEmpty()) Text(placeholder, style = rnText(14, 400), color = c.secondaryText); inner() } })
}


@Composable
internal fun MarkdownBlocks(blocks: List<JSONObject>, labels: JSONObject, body: TextStyle = rnText(13, 400, 18), follow: (JSONObject) -> Unit) {
    val c = LocalTheme.current.colors
    val clipboard = LocalClipboardManager.current
    val runs = { block: JSONObject -> inline(block.menuObjects("inline"), labels, c.tint, c.secondaryText, c.cardBg, follow) }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        for (block in blocks) when (block.getString("type")) {
            "blank" -> Spacer(Modifier.height(12.dp).clearAndSetSemantics { })
            "heading" -> {
                val level = block.getInt("level")
                Text(runs(block), style = rnText(body.fontSize.value.toInt() + if (level == 1) 3 else if (level == 2) 2 else 1, 700, body.lineHeight.value.toInt() + 2), color = c.text)
            }
            "rule" -> Box(Modifier.padding(vertical = 4.dp).fillMaxWidth().height(1.dp).background(c.border))
            "code" -> Box(Modifier.fillMaxWidth().clip(Corners.controlShape).background(c.filterBg).rnBorder(1.dp, c.border, Corners.controlShape)) {
                Text(block.getString("text"), style = rnText(12, 400, 18).copy(fontFamily = GeistMono), color = c.text,
                    modifier = Modifier.padding(start = 10.dp, top = 8.dp, bottom = 8.dp, end = 38.dp))
                val copy = labels.getString("copyCode")
                Box(Modifier.align(Alignment.TopEnd).padding(6.dp).size(28.dp).clip(Corners.controlShape).background(c.filterBg)
                    .rnBorder(1.dp, c.border, Corners.controlShape)
                    .clearAndSetSemantics { contentDescription = copy; role = Role.Button; onClick { clipboard.setText(AnnotatedString(block.getString("text"))); true } }
                    .clickable { clipboard.setText(AnnotatedString(block.getString("text"))) },
                    contentAlignment = Alignment.Center) {
                    Icon(SettingsIonicons.CopyOutline, null, tint = c.secondaryText, modifier = Modifier.size(15.dp))
                }
            }
            "taskList", "bulletList", "orderedList" -> Column(Modifier.padding(start = 6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                val kind = block.getString("type")
                for (item in block.menuObjects("items")) Row(Modifier.padding(start = (item.getInt("depth") * 14).dp)) {
                    val marker = if (kind == "taskList") (if (item.getBoolean("checked")) "☑" else "☐") else item.getString("marker")
                    Text(marker, style = body, color = c.secondaryText,
                        modifier = if (kind == "orderedList") Modifier.widthIn(min = 22.dp) else Modifier.widthIn(min = 14.dp))
                    Text(runs(item), style = body, color = c.text, modifier = Modifier.padding(start = 6.dp).weight(1f))
                }
            }
            else -> Text(runs(block), style = body, color = c.text)
        }
    }
}


internal fun inline(runs: List<JSONObject>, labels: JSONObject, tint: androidx.compose.ui.graphics.Color, muted: androidx.compose.ui.graphics.Color,
                   codeBg: androidx.compose.ui.graphics.Color, follow: (JSONObject) -> Unit) = buildAnnotatedString {
    for (run in runs) {
        val text = run.getString("text")
        when (run.getString("type")) {
            "bold" -> withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(text) }
            "italic" -> withStyle(SpanStyle(fontStyle = FontStyle.Italic)) { append(text) }
            "strike" -> withStyle(SpanStyle(textDecoration = TextDecoration.LineThrough)) { append(text) }
            "code" -> withStyle(SpanStyle(fontFamily = GeistMono, background = codeBg)) { append(if (text.isEmpty()) text else " $text ") }
            "link" -> {
                val target = run.getJSONObject("target")
                withLink(LinkAnnotation.Clickable(target.toString(), TextLinkStyles(SpanStyle(color = tint, textDecoration = TextDecoration.Underline))) { follow(target) }) { append(text) }
            }
            "deletedReference" -> withStyle(SpanStyle(color = muted)) {
                withStyle(SpanStyle(textDecoration = TextDecoration.LineThrough)) { append(text) }
                append(" (${labels.getString(if (run.getString("entityType") == "project") "deletedProject" else "deletedTask")})")
            }
            else -> append(text)
        }
    }
}


@Composable
fun ChecklistField(model: InboxViewModel, editor: TaskEditor, locked: Boolean, details: Boolean = false, composerFocus: FocusRequester = remember { FocusRequester() },
                   handles: Boolean = details) = with(model) {
    val field = editor.view.checklistField ?: return
    val theme = LocalTheme.current
    val c = theme.colors
    val labels = field.getJSONObject("labels")
    var ordering by rememberSaveable(editor.id) { mutableStateOf(false) }
    val reorder = details && field.getBoolean("canReorder")
    val session = remember(editor.session) { ChecklistRowSession(editor.session) }
    if (!editsPending) session.settle(field.menuObjects("items"), error == null)
    val rows = session.sync(field.menuObjects("items"))
    val frames = remember(editor.session) { mutableStateMapOf<String, Rect>() }
    val scroll = LocalChecklistFormScroll.current
    val latestScroll by rememberUpdatedState(scroll)
    val focusManager = LocalFocusManager.current
    val keyboard = LocalSoftwareKeyboardController.current
    val edge = with(LocalDensity.current) { 72.dp.toPx() }
    var dragRow by remember(editor.session) { mutableStateOf<String?>(null) }
    var dragTarget by remember(editor.session) { mutableStateOf<String?>(null) }
    val hapticView = LocalView.current
    var dragPointer by remember(editor.session) { mutableFloatStateOf(0f) }
    var dragStart by remember(editor.session) { mutableFloatStateOf(0f) }
    var dragOrigin by remember(editor.session) { mutableFloatStateOf(0f) }
    var actionRow by remember(editor.session) { mutableStateOf<String?>(null) }
    var droppedOrder by remember(editor.session) { mutableStateOf<List<String>?>(null) }
    val previewRow = dragRow.takeIf { checklistDropPreviewHeld(droppedOrder, rows.map { it.identity }, editsPending) }
    LaunchedEffect(previewRow, droppedOrder) {
        if (droppedOrder != null && previewRow == null) { dragRow = null; dragTarget = null; droppedOrder = null }
    }
    val structuralEnabled = !locked && !editsPending && dragRow == null
    fun dropIndex(): Int? {
        if (rows.any { frames[it.identity] == null }) return null
        return checklistDropIndex(rows.map { frames.getValue(it.identity).center.y }, dragPointer)
    }
    fun finishDrag(commit: Boolean) {
        val from = rows.indexOfFirst { it.identity == dragRow }
        val to = dropIndex()
        scroll?.dragging?.invoke(false)
        if (commit && !locked && !editsPending && from >= 0 && to != null && from != to) {
            droppedOrder = rows.map { it.identity }
            session.expectMove(from, to)
            editChecklist(JSONObject().put("kind", "move").put("from", from).put("to", to))
            Log.i(CoreHost.TAG, "Checklist handle drag submitted releaseCheck=v1.3.8/checklist-handle-drag")
        } else {
            dragRow = null
            dragTarget = null
        }
    }
    LaunchedEffect(dragRow) {
        if (dragRow == null) return@LaunchedEffect
        while (dragRow != null && droppedOrder == null) {
            latestScroll?.let { adapter ->
                adapter.state.scrollBy(checklistEdgeScroll(dragPointer, adapter.viewport.top, adapter.viewport.bottom, edge))
            }
            dragTarget = dropIndex()?.let { rows[it].identity }
            delay(16)
        }
    }
    DisposableEffect(editor.session) { onDispose { scroll?.dragging?.invoke(false) } }
    Column(Modifier.fillMaxWidth().padding(bottom = 16.dp)) {
        if (reorder) Row(Modifier.fillMaxWidth().padding(bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Lucide.ListChecks, null, tint = c.secondaryText, modifier = Modifier.size(16.dp))
            Text(field.getString("label").uppercase(), style = rnText(14, 400), color = c.secondaryText, modifier = Modifier.padding(start = 6.dp).weight(1f))
            if (reorder) {
                val label = labels.getString(if (ordering) "done" else "reorder")
                val shape = Corners.controlShape
                Box(Modifier.heightIn(min = 36.dp).clip(shape).background(c.filterBg).rnBorder(1.dp, c.border, shape)
                    .clearAndSetSemantics { contentDescription = label; role = Role.Button; if (structuralEnabled) onClick { ordering = !ordering; true } else disabled() }
                    .clickable(enabled = structuralEnabled) { ordering = !ordering }.padding(horizontal = 12.dp),
                    contentAlignment = Alignment.Center) { Text(label, style = rnText(12, 700), color = c.tint) }
            }
        }
        if (details && editor.view.canPreserveChecklistOnRepeat && field.menuObjects("items").isNotEmpty()) {
            SwitchRow(t("taskEdit.resetChecklistOnRepeat"), t("taskEdit.resetChecklistOnRepeatHint"), !editor.flag("preserveChecklistOnRepeat"), !locked) {
                editFields(mapOf("preserveChecklistOnRepeat" to !editor.flag("preserveChecklistOnRepeat")))
            }
        }
        val dragFrom = rows.indexOfFirst { it.identity == previewRow }
        val dragTo = rows.indexOfFirst { it.identity == dragTarget }
        Column(Modifier.fillMaxWidth()) {
            for ((position, row) in rows.withIndex()) key(row.identity) {
                val item = row.item
                val index = item.getInt("index")
                val dragged = row.identity == previewRow
                Column(Modifier.fillMaxWidth().onGloballyPositioned { frames[row.identity] = Rect(it.positionInWindow(), it.size.toSize()) }
                    .zIndex(if (dragged) 1f else 0f)
                    .graphicsLayer {
                        val draggedFrame = previewRow?.let { frames[it] }
                        translationY = when {
                            draggedFrame == null -> 0f
                            dragged -> dragPointer - dragStart - (draggedFrame.top - dragOrigin)
                            else -> checklistPreviewShift(position, dragFrom, dragTo, draggedFrame.height)
                        }
                    }
                    .then(if (dragged) Modifier.background(c.cardBg) else Modifier)) {
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        if (handles) Box {
                            var handleTop by remember(row.identity) { mutableFloatStateOf(0f) }
                            Box(Modifier.size(44.dp).onGloballyPositioned { handleTop = it.positionInWindow().y }
                                .semantics { contentDescription = labels.getString("drag"); role = Role.Button }
                                .testTag("checklist-drag-$index")
                                .pointerInput(row.identity, !locked && !editsPending) {
                                    if (!locked && !editsPending && rows.size > 1) detectDragGestures(
                                        orientationLock = null,
                                        onDragStart = { down, slopTriggerChange, overSlop ->
                                            focusManager.clearFocus(); keyboard?.hide(); actionRow = null
                                            dragPointer = handleTop + slopTriggerChange.position.y - overSlop.y; dragStart = handleTop + down.position.y
                                            dragOrigin = frames[row.identity]?.top ?: 0f; dragRow = row.identity
                                            scroll?.dragging?.invoke(true)
                                            hapticView.haptic(Haptic.Lift)
                                        },
                                        onDragEnd = { _ -> hapticView.haptic(Haptic.Drop); finishDrag(true) }, onDragCancel = { finishDrag(false) },
                                        onDrag = { change, amount -> change.consume(); dragPointer += amount.y })
                                }
                                .clickable(enabled = structuralEnabled) { actionRow = row.identity }, contentAlignment = Alignment.Center) {
                                Icon(SettingsIonicons.ReorderTwo, null, tint = c.secondaryText, modifier = Modifier.size(22.dp))
                            }
                            DropdownMenu(expanded = actionRow == row.identity, onDismissRequest = { actionRow = null }) {
                                fun move(to: Int) {
                                    actionRow = null; focusManager.clearFocus(); session.expectMove(index, to)
                                    editChecklist(JSONObject().put("kind", "move").put("from", index).put("to", to))
                                }
                                DropdownMenuItem(text = { Text(t("projects.moveUp")) }, enabled = structuralEnabled && index > 0, onClick = { move(index - 1) })
                                DropdownMenuItem(text = { Text(t("projects.moveDown")) }, enabled = structuralEnabled && index < rows.lastIndex, onClick = { move(index + 1) })
                                DropdownMenuItem(text = { Text(labels.getString("moveTop")) }, enabled = structuralEnabled && index > 0, onClick = { move(0) })
                                DropdownMenuItem(text = { Text(labels.getString("moveBottom")) }, enabled = structuralEnabled && index < rows.lastIndex, onClick = { move(rows.lastIndex) })
                                DropdownMenuItem(text = { Text(labels.getString("addBelow")) }, enabled = structuralEnabled && item.getString("title").isNotBlank(), onClick = {
                                    actionRow = null; focusManager.clearFocus()
                                    editChecklist(JSONObject().put("kind", "insertAfter").put("index", index))
                                })
                            }
                        }
                        Box(Modifier.weight(1f)) {
                            if (ordering && reorder) Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).rnBorderBottom(c.border), verticalAlignment = Alignment.CenterVertically) {
                                Text(item.getString("orderTitle"), style = rnText(16, 500), color = c.text, maxLines = 1, modifier = Modifier.weight(1f))
                                for ((up, icon) in listOf(true to SettingsIonicons.ChevronUp, false to SettingsIonicons.ChevronDown)) {
                                    val to = index + if (up) -1 else 1
                                    val can = structuralEnabled && to in rows.indices
                                    val moveLabel = if (up) item.getString("moveUpLabel") else item.getString("moveDownLabel")
                                    Box(Modifier.size(44.dp).semantics { contentDescription = moveLabel }
                                        .clickable(enabled = can) {
                                            session.expectMove(index, to)
                                            editChecklist(JSONObject().put("kind", "move").put("from", index).put("to", to))
                                        }, contentAlignment = Alignment.Center) { Icon(icon, null, tint = if (can) c.tint else c.secondaryText, modifier = Modifier.size(18.dp)) }
                                }
                            } else ChecklistItemRow(model, editor, field, item, locked || dragRow != null, row.identity) { session.expectRemove(index) }
                        }
                    }
                }
            }
            if (!ordering || !reorder) {
                // Keep one stable input mounted while core appends each submitted line.
                key(editor.session, CHECKLIST_ADD) {
                    ChecklistComposer(editor.checklistAdd, !locked && !editor.checklistStructurePending, composerFocus, model::typeChecklistAdd, model::submitChecklistAdd, model::pasteChecklist)
                }
                if (details && field.getBoolean("canReset")) Row(Modifier.padding(start = 4.dp, end = 4.dp, top = 6.dp)) {
                    val reset = labels.getString("reset")
                    val box = Corners.controlShape
                    val canReset = !locked && writable && failedAction == null
                    Box(Modifier.fade(if (canReset) 1f else 0.5f).heightIn(min = 44.dp).clip(box).background(c.cardBg).rnBorder(1.dp, c.border, box)
                        .clearAndSetSemantics { contentDescription = reset; role = Role.Button; testTag = "checklist-reset"; if (canReset) onClick { resetChecklist(); true } else disabled() }
                        .clickable(enabled = canReset) { resetChecklist() }
                        .padding(horizontal = 12.dp), contentAlignment = Alignment.Center) {
                        Text(reset, style = rnText(12, 500), color = c.secondaryText)
                    }
                }
            }
        }
    }
}


@Composable
private fun ChecklistItemRow(model: InboxViewModel, editor: TaskEditor, field: JSONObject, item: JSONObject, locked: Boolean, identity: String, beforeRemove: () -> Unit) = with(model) {
    val c = LocalTheme.current.colors
    val id = item.getString("id")
    val title = item.getString("title")
    val index = item.getInt("index")
    val typed = "checklist:$identity"
    val structuralLocked = locked || editsPending
    val pending = editor.pendingFor(typed)


    var input by remember(identity) { mutableStateOf(TextFieldValue(title, TextRange(title.length))) }
    var sent by remember(identity) { mutableStateOf(title) }
    var suffix by remember(identity) { mutableStateOf<Int?>(null) }
    LaunchedEffect(title, pending, editor.checklistStructurePending) {
        if (!pending && !editor.checklistStructurePending && (title != sent || suffix != null)) {
            input = TextFieldValue(title, TextRange((title.length - (suffix ?: 0)).coerceAtLeast(0)))
            sent = title
            suffix = null
        }
    }
    val text = input.text
    val focus = remember { FocusRequester() }
    LaunchedEffect(checklistFocus) { if (checklistFocus == id) { runCatching { focus.requestFocus() }; checklistFocused() } }
    fun insertNext() {
        if (input.text.isNotBlank() && model.editor?.checklistStructurePending != true) {
            editChecklist(JSONObject().put("kind", "insertAfter").put("index", index).put("text", input.text), typed)
        }
    }
    val struck = item.getBoolean("struck")
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
        val done = item.getBoolean("completed")
        val label = item.getString("checkboxLabel")
        Box(Modifier.size(44.dp).clearAndSetSemantics {
            contentDescription = label; role = Role.Checkbox; toggleableState = ToggleableState(done)
            if (!structuralLocked) onClick { editChecklist(JSONObject().put("kind", "toggle").put("index", index)); true } else disabled()
        }.clickable(enabled = !structuralLocked) { editChecklist(JSONObject().put("kind", "toggle").put("index", index)) }, contentAlignment = Alignment.Center) {
            val box = Corners.controlShape
            Box(Modifier.size(20.dp).clip(box).rnBorder(1.5.dp, if (done) c.tint else c.secondaryText, box).background(if (done) c.tint else c.bg), contentAlignment = Alignment.Center) {
                if (done) Icon(Lucide.CheckBold, null, tint = c.onTint, modifier = Modifier.size(12.dp))
            }
        }
        val inputLabel = item.getString("inputLabel")
        val placeholder = field.getJSONObject("labels").getString("placeholder")
        BasicTextField(input, { next ->
            if (model.editor?.checklistStructurePending != true) {
                val paste = checklistPaste(input, next, index)
                if (paste != null) {
                    suffix = input.text.length - input.selection.max
                    pasteChecklist(paste)
                    return@BasicTextField
                }
                val changed = next.text != input.text
                input = next
                if (changed) { sent = next.text; editChecklist(JSONObject().put("kind", "rename").put("index", index).put("text", next.text), typed) }
            }
        }, enabled = !locked && !editor.checklistStructurePending, singleLine = true, cursorBrush = SolidColor(c.tint),
            textStyle = rnText(16, 400).copy(color = if (struck) c.secondaryText else c.text, textDecoration = if (struck) TextDecoration.LineThrough else null),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next),
            keyboardActions = KeyboardActions(onNext = { insertNext() }),
            modifier = Modifier.weight(1f).focusRequester(focus).onPreviewKeyEvent { event ->
                if (input.composition != null || (event.key != Key.Enter && event.key != Key.NumPadEnter)) return@onPreviewKeyEvent false
                if (event.type == KeyEventType.KeyDown) insertNext()
                true
            }.semantics { contentDescription = inputLabel }.testTag("checklist-item-input"),
            decorationBox = { inner -> Box { if (text.isEmpty()) Text(placeholder, style = rnText(16, 400), color = c.secondaryText); inner() } })
        val remove = "${t("common.delete")}: ${item.getString("orderTitle")}"
        val drop = { beforeRemove(); editChecklist(JSONObject().put("kind", "remove").put("index", index)) }
        Box(Modifier.size(44.dp).clearAndSetSemantics { contentDescription = remove; role = Role.Button; if (!structuralLocked) onClick { drop(); true } else disabled() }
            .clickable(enabled = !structuralLocked) { drop() }, contentAlignment = Alignment.Center) {
            Text("×", style = rnText(20, 300), color = c.secondaryText)
        }
    }
}

@Composable
internal fun ChecklistComposer(text: String, enabled: Boolean, focus: FocusRequester, change: (String) -> Unit, submit: () -> Unit, paste: ((JSONObject) -> Unit)? = null) {
    val c = LocalTheme.current.colors
    val label = t("taskEdit.addItem")
    // Centred, not top-padded, so the box stays on the text line at every font scale.
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(44.dp).clickable(enabled = enabled) { focus.requestFocus() },
            contentAlignment = Alignment.Center) {
            Box(Modifier.size(20.dp).rnBorder(1.5.dp, c.secondaryText, Corners.controlShape))
        }
        val (input, onInput) = checklistInput(text, change, paste)
        BasicTextField(input, onInput, enabled = enabled, singleLine = true,
            textStyle = rnText(16, 400, 22).copy(color = c.text), cursorBrush = SolidColor(c.tint),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next),
            keyboardActions = KeyboardActions(onNext = { submit() }),
            modifier = Modifier.weight(1f).focusRequester(focus).testTag("checklist-add-item")
                .semantics { contentDescription = label }
                .onPreviewKeyEvent { event ->
                    if (event.key != Key.Enter && event.key != Key.NumPadEnter) return@onPreviewKeyEvent false
                    if (event.type == KeyEventType.KeyDown) submit()
                    true
                },
            decorationBox = { inner ->
                Box(Modifier.fillMaxWidth().heightIn(min = 48.dp), contentAlignment = Alignment.CenterStart) {
                    if (text.isEmpty()) Text(label, style = rnText(16, 400, 22), color = c.secondaryText)
                    inner()
                }
            })
    }
}
