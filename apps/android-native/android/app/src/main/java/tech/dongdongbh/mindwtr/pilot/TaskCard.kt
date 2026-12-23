package tech.dongdongbh.mindwtr.pilot

import android.content.Context
import android.view.View
import android.view.accessibility.AccessibilityManager
import android.view.accessibility.AccessibilityNodeInfo
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.BringIntoViewSpec
import androidx.compose.foundation.gestures.LocalBringIntoViewSpec
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.node.RootForTest
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.getAllSemanticsNodes
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.util.lerp


@Composable
internal fun TaskCardSlot(model: InboxViewModel, key: String, task: TaskRow, actions: RowActions?, inboxRow: Boolean = false,
                          completable: Boolean = true, row: @Composable (TaskRow, (() -> Unit)?) -> Unit) {
    if (!completable) return row(task, null)
    val cards = model.taskCard
    val held by remember(key, task.id) { derivedStateOf { cards.open?.let { it.key == key && it.id == task.id } == true } }
    val showing by remember(key, task.id) { derivedStateOf { held && !cards.closing } }
    val renamed by remember(task) { derivedStateOf { cards.renamed?.takeIf { it.id == task.id && it.revision == task.taskRevision }?.title } }
    val progress = rememberProgress(showing, Motion.SLOW)
    val visible by remember(progress) { derivedStateOf { progress() > 0f } }
    if (held && actions?.selecting == true) LaunchedEffect(Unit) { cards.close() }

    val bounds = remember { arrayOfNulls<LayoutCoordinates>(1) }
    val view = LocalView.current
    val opened = remember { booleanArrayOf(false) }
    if (showing) opened[0] = true
    if (opened[0]) LaunchedEffect(showing) {
        if (showing || !view.touchExploration()) return@LaunchedEffect
        repeat(2) { withFrameNanos { } }
        bounds[0]?.takeIf { it.isAttached }?.let { view.focusRowIn(it.boundsInRoot()) }
    }

    var rowHeight by remember { mutableIntStateOf(0) }
    Layout({
        Box(if (showing) Modifier.focusProperties { canFocus = false }.clearAndSetSemantics { } else Modifier) {
            row(renamed?.let { task.copy(title = it) } ?: task) { cards.open(key, task.id) }
        }
        if (showing || visible) OpenTaskCard(model, task, inboxRow, showing, progress) { rowHeight }
    }, Modifier.onGloballyPositioned { bounds[0] = it }) { measurables, constraints ->
        val placedRow = measurables[0].measure(constraints)
        val card = measurables.getOrNull(1)?.measure(constraints.copy(minHeight = 0))
        rowHeight = placedRow.height
        layout(constraints.maxWidth, if (showing && card != null) card.height else placedRow.height) {
            placedRow.place(0, 0)
            card?.place(0, 0)
        }
    }
}


@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun OpenTaskCard(model: InboxViewModel, task: TaskRow, inboxRow: Boolean, showing: Boolean, progress: () -> Float, rowHeight: () -> Int) = with(model) {
    val c = LocalTheme.current.colors
    val read = remember { arrayOfNulls<TaskEditor>(1) }
    val live = editor?.takeIf { it.id == task.id && showing }
    if (live != null) read[0] = live
    val editor = live ?: read[0].takeIf { !showing }
    val reveal = remember { BringIntoViewRequester() }
    val title = remember { FocusRequester() }
    val view = LocalView.current
    if (live != null) LaunchedEffect(Unit) {
        if (!taskCard.firstShown()) return@LaunchedEffect
        withFrameNanos { }
        if (view.touchExploration()) title.requestFocus()
        reveal.bringIntoView()
    }
    Box(Modifier.fillMaxWidth().padding(bottom = 8.dp).bringIntoViewRequester(reveal)
        .onGloballyPositioned { if (showing) taskCard.bounds = it }
        .pointerInput(Unit) { }
        .drawWithContent {
            val shown = progress()
            val height = lerp(rowHeight().toFloat(), size.height, shown)
            val corner = CornerRadius(12.dp.toPx())
            val line = 1.dp.toPx()
            drawRoundRect(c.cardBg, size = Size(size.width, height), cornerRadius = corner, alpha = shown)
            drawRoundRect(c.border, Offset(line / 2, line / 2), Size(size.width - line, height - line), corner, Stroke(line), alpha = shown)
            clipRect(bottom = height) { this@drawWithContent.drawContent() }
        }
        .testTag("task-card")) {
        OwnFieldScroll { TaskCardContent(model, task, editor, inboxRow, showing, title, Modifier.graphicsLayer { alpha = progress() }) }
    }
}


@Composable
private fun TaskCardContent(model: InboxViewModel, task: TaskRow, editor: TaskEditor?, inboxRow: Boolean, showing: Boolean,
                            title: FocusRequester, fading: Modifier) = with(model) {
    val c = LocalTheme.current.colors
    val focus = LocalFocusManager.current
    LaunchedEffect(showing) { if (!showing) focus.clearFocus() }
    val view = LocalView.current
    val locked = editor == null || !showing || failedAction != null || editor.readOnly
    val cancelled = task.meta.parts.firstOrNull { it.kind == "cancelled" }?.text
    val done = finished.ticked(task) ?: (cancelled == null && task.status in setOf("done", "archived"))
    val boxed = task.status != "reference" || done || cancelled != null
    val inset = if (boxed) ROW_HEIGHT else 16.dp
    val lead = with(LocalDensity.current) { ((ROW_HEIGHT - taskTitleStyle.lineHeight.toDp()) / 2).coerceAtLeast(4.dp) }
    val titleStyle = taskTitleStyle.copy(textDirection = if (task.meta.rtl) TextDirection.Rtl else TextDirection.Ltr)
    val titleSpace = PaddingValues(top = lead, bottom = 9.dp)
    val open = { picker: String -> focus.clearFocus(); taskCard.picker = if (taskCard.picker == picker) null else picker }
    val composer = remember(task.id) { FocusRequester() }
    var listing by remember(task.id) { mutableStateOf(false) }

    Column(Modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth().padding(end = if (task.meta.statusControl != null) ROW_HEIGHT else 12.dp)) {
            if (boxed) RowCheckbox(task.title, on = done, cancelled = cancelled, selecting = false,
                tick = if (!showing || done || cancelled != null || !writable || failedAction != null) null
                    else RowTick(t("review.markDone")) { view.haptic(Haptic.Complete); taskCard.complete(task, inboxRow) })
            Box(Modifier.weight(1f).padding(start = if (boxed) 0.dp else 16.dp)) {
                if (editor == null) Text(task.title, style = titleStyle, color = c.text, modifier = Modifier.padding(titleSpace))
                else Column(Modifier.focusRequester(title)) {
                    EditorInput(editor.text("title"), { editText("title", it) }, t("taskEdit.titleLabel"), !locked,
                        description = t("taskEdit.titleLabel"), tag = "task-card-title", titleModel = model,
                        titleStyle = titleStyle, padding = titleSpace) { taskCard.close() }
                }
            }
        }
        Column(fading.heightIn(min = 96.dp)) {
            if (editor != null) {
                Column(Modifier.padding(start = inset, end = 12.dp)) {
                    EditorInput(editor.text("description"), { editText("description", it) }, t("taskEdit.descriptionPlaceholder"), !locked,
                        minHeight = 48, description = t("taskEdit.descriptionLabel"), tag = "task-card-notes",
                        assist = rememberMarkdownAssist(model, pairs = true, editor.id), canvas = true, autofocus = false)
                }
                val listed = editor.view.checklistField?.menuObjects("items")?.isNotEmpty() == true || editor.checklistAdd.isNotBlank()
                if (listed || listing) {
                    if (listing) LaunchedEffect(Unit) { withFrameNanos { }; composer.requestFocus() }
                    Box(Modifier.padding(start = 4.dp, end = 8.dp)) { ChecklistField(model, editor, locked, composerFocus = composer, handles = true) }
                }
                TaskCardValues(model, editor, locked, Modifier.padding(start = inset, end = 12.dp), open)
                TaskPickerPanel(model, editor, taskCard.picker, locked, Modifier.padding(start = inset, end = 12.dp)) { taskCard.picker = it }
                TaskCardTools(editor, cardDestination(editor, taskCard.place) == null, listed || listing, locked, open, { focus.clearFocus(); listing = true }) { focus.clearFocus(); taskCard.expand() }
            }
        }
    }
}


@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TaskCardValues(model: InboxViewModel, editor: TaskEditor, locked: Boolean, modifier: Modifier, open: (String) -> Unit) {
    val c = LocalTheme.current.colors
    val fields = editor.view.fields
    val start = fields.dates.getValue("startTime").takeIf { it.value.isNotBlank() }
    val due = fields.dates.getValue("dueDate").takeIf { it.value.isNotBlank() }
    val someday = editor.text("status") == "someday"
    val tags = cardTags(editor)
    val destination = cardDestination(editor, model.taskCard.place)
    val panel = panelOf(model.taskCard.picker)
    FlowRow(modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (start != null || someday) TaskBadge(if (start?.evening == true) Lucide.Moon else Lucide.CalendarDays, t("things.when"),
            if (someday) t("things.someday") else start?.summary.orEmpty(), if (fields.dateIssue.isNotEmpty()) c.danger else c.tint, !locked, "task-card-when") { open("schedule") }
        if (tags.isNotEmpty()) TaskBadge(Lucide.Tag, t("taskEdit.tagsLabel"), tags, c.tint, !locked, "task-card-tags", panel == "tags") { open("sheet:tags") }
        if (due != null) TaskBadge(Lucide.AlarmClock, t("things.deadline"), due.summary, if (fields.dateIssue.isNotEmpty()) c.danger else c.tint, !locked, "task-card-deadline") { open("sheet:dueDate") }
        if (destination != null) TaskBadge(Lucide.Folder, t("task.destination"), destination, c.tint, !locked, "task-card-destination", panel == "destination") { open("destination") }
    }
}

/** The task's place, unless the list it is in already says so. */
private fun cardDestination(editor: TaskEditor, place: String?): String? {
    val projectId = editor.text("projectId")
    val areaId = editor.text("areaId")
    return when {
        projectId.isNotEmpty() -> editor.view.projects.find { it.id == projectId }?.title?.takeIf { place != "project:$projectId" }
        areaId.isNotEmpty() -> editor.view.areas.find { it.id == areaId }?.title?.takeIf { place != "area:$areaId" }
        else -> null
    }
}

private fun cardTags(editor: TaskEditor) = listOf(editor.input("contexts"), editor.input("tags")).filter { it.isNotBlank() }.joinToString(", ")


@Composable
private fun TaskCardTools(editor: TaskEditor, unplaced: Boolean, listed: Boolean, locked: Boolean, open: (String) -> Unit, addList: () -> Unit, more: () -> Unit) {
    val dates = editor.view.fields.dates
    Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp), horizontalArrangement = Arrangement.End) {
        if (dates.getValue("startTime").value.isBlank() && editor.text("status") != "someday") CardTool(Lucide.CalendarDays, t("things.when"), !locked) { open("schedule") }
        if (cardTags(editor).isEmpty()) CardTool(Lucide.Tag, t("taskEdit.tagsLabel"), !locked) { open("sheet:tags") }
        if (unplaced) CardTool(Lucide.Folder, t("task.destination"), !locked) { open("destination") }
        if (!listed) CardTool(Lucide.ListChecks, t("taskEdit.checklist"), !locked, addList)
        if (dates.getValue("dueDate").value.isBlank()) CardTool(Lucide.AlarmClock, t("things.deadline"), !locked) { open("sheet:dueDate") }
        CardTool(Lucide.MoreHorizontal, t("taskEdit.moreOptions"), !locked, more)
    }
}


@Composable
private fun CardTool(icon: ImageVector, label: String, enabled: Boolean, press: () -> Unit) {
    Box(Modifier.size(48.dp).clip(Corners.controlShape).clickable(enabled = enabled, role = Role.Button, onClick = press)
        .semantics { contentDescription = label }, contentAlignment = Alignment.Center) {
        Icon(icon, null, tint = LocalTheme.current.colors.secondaryText, modifier = Modifier.size(20.dp))
    }
}


@Composable
internal fun TaskCardHost(model: InboxViewModel): Unit = with(model) {
    val card = taskCard.open ?: return
    val place = taskCard.place
    val ready = firstContentReady()
    val failed = failedAction != null
    BackHandler { if (taskCard.picker in INLINE_PICKERS) taskCard.picker = null else taskCard.close() }
    LaunchedEffect(card, place, ready) { if (ready) taskCard.seen(place) }
    val owed = editor != null && (failed || conflict)
    LaunchedEffect(owed) { if (owed) taskCard.expand() }

    val current = editor?.takeIf { it.id == card.id } ?: return
    val picker = taskCard.picker
    var pickDate by rememberSaveable(card.id) { mutableStateOf<String?>(null) }
    val covered = (picker != null && picker !in INLINE_PICKERS) || pickDate != null
    DisposableEffect(covered) { editorPickerOpen = covered; onDispose { editorPickerOpen = false } }
    LaunchedEffect(busy, failed) { if (!busy && !failed) pumpEdits() }
    LaunchedEffect(card.id, busy, failed, picker) {
        if (!busy && !failed) TYPED_FIELDS.filter { current.unresolved(it) || (panelOf(picker) == "tags" && it != "assignedTo") }.forEach { suggest(it, current.input(it)) }
    }
    val locked = failed || taskCard.closing || current.readOnly
    when (picker) {
        null, in INLINE_PICKERS -> {}
        MONTHLY_CUSTOM -> MonthlyCustomDialog(model, current, locked) { taskCard.picker = "schedule" }
        else -> TaskPicker(model, current, picker, locked, { pickDate = it }, { taskCard.picker = it }) { taskCard.picker = behind(taskCard.picker) }
    }
    pickDate?.let { target -> TaskDayPicker(model, current, target) { pickDate = null } }
}


@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun TaskCardInsets(content: @Composable () -> Unit) {
    val density = LocalDensity.current
    val dock = with(density) { LocalDockInset.current.toPx() }
    val ime = WindowInsets.ime
    val spec = remember(dock, density, ime) {
        object : BringIntoViewSpec {
            override fun calculateScrollDistance(offset: Float, size: Float, containerSize: Float): Float {
                val covered = (dock - ime.getBottom(density)).coerceAtLeast(0f)
                return super.calculateScrollDistance(offset, size, containerSize - covered)
            }
        }
    }
    CompositionLocalProvider(LocalBringIntoViewSpec provides spec, content = content)
}

// A text field scrolls its own text by the same spec as the list. Only the list sits under the dock, so a field
// that also took the dock off its height would ask the list to scroll a cursor that is already on screen.
@OptIn(ExperimentalFoundationApi::class)
private val fieldScroll = object : BringIntoViewSpec {}

@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun OwnFieldScroll(content: @Composable () -> Unit) =
    CompositionLocalProvider(LocalBringIntoViewSpec provides fieldScroll, content = content)


internal fun Modifier.cardList(model: InboxViewModel): Modifier = composed {
    val cards = model.taskCard
    if (cards.open == null) return@composed Modifier
    val list = remember { arrayOfNulls<LayoutCoordinates>(1) }
    Modifier.imePadding().onGloballyPositioned { list[0] = it }.pointerInput(cards) {
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
            val card = cards.bounds?.takeIf { it.isAttached }
            val area = list[0]?.takeIf { it.isAttached }?.let { shown -> card?.let { shown.localBoundingBoxOf(it, clipBounds = true) } } ?: Rect.Zero
            if (cards.closing || cards.open == null || area.isEmpty || area.contains(down.position)) return@awaitEachGesture
            down.consume()
            val up = waitForUpOrCancellation(PointerEventPass.Initial) ?: return@awaitEachGesture
            up.consume()
            cards.close()
        }
    }
}


private fun View.touchExploration() =
    (context.getSystemService(Context.ACCESSIBILITY_SERVICE) as AccessibilityManager).isTouchExplorationEnabled

private fun View.focusRowIn(slot: Rect) {
    val row = (this as? RootForTest)?.semanticsOwner?.getAllSemanticsNodes(mergingEnabled = true)
        ?.firstOrNull { it.config.getOrNull(SemanticsProperties.TestTag) == "task-row" && slot.contains(it.boundsInRoot.center) } ?: return
    accessibilityNodeProvider?.performAction(row.id, AccessibilityNodeInfo.ACTION_ACCESSIBILITY_FOCUS, null)
}
