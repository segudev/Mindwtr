package tech.dongdongbh.mindwtr.pilot

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.testTag
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalView
import kotlin.math.abs
import androidx.compose.animation.core.animate
import androidx.compose.runtime.derivedStateOf
import kotlinx.coroutines.Job
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.platform.LocalContext
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.IntOffset
import kotlinx.coroutines.launch
import kotlin.math.roundToInt
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.geometry.lerp
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import org.json.JSONObject


enum class RowStatus { Hidden, Icon }


enum class RowStar { Hidden, Shown }


private val MENU_STATUSES = listOf("inbox", "next", "waiting", "someday", "done", "reference")


@OptIn(ExperimentalLayoutApi::class, ExperimentalFoundationApi::class)
@Composable
fun TaskRowItem(
    model: InboxViewModel, task: TaskRow, status: RowStatus = RowStatus.Hidden, star: RowStar = RowStar.Hidden,
    completable: Boolean = true, available: Boolean = false, focusHighlight: Boolean = false,
    starBlocked: String? = null, details: Boolean = false, actions: RowActions? = null, inboxRow: Boolean = false,
) = with(model) {
    val theme = LocalTheme.current
    val c = theme.colors
    val meta = task.meta

    val ticked = finished.ticked(task)
    val settling = ticked != null
    val cancelled = if (settling) null else meta.parts.firstOrNull { it.kind == "cancelled" }
    val done = ticked ?: (cancelled == null && task.status in setOf("done", "archived"))
    val canTick = writable && (failedAction == null || failedAction == completeAction(task.id, task.taskRevision))
    val canEdit = writable && !busy && failedAction == null
    val selecting = actions?.selecting == true
    val listed = actions?.status
    val tray = SwipeTrays.of(task.status, task.isFocusedToday)?.takeIf { completable && !selecting }
    val trayEnabled = { action: TrayAction ->
        when (action.id) {
            "done" -> canTick && !busy && !settling
            "restore", "next" -> if (listed != null) canEdit else writable && !busy && (failedAction == null || failedAction == statusAction(task, action.status.orEmpty()))
            else -> canEdit
        } && !settling
    }
    val view = LocalView.current
    val finish = { view.haptic(Haptic.Complete); complete(task.id, task.taskRevision, askNext = true, inboxFeedback = inboxRow) }
    val runTray = { action: TrayAction ->
        when (action.id) {
            "done" -> finish()
            "focus" -> swipeFocus(task)
            "organize" -> showStatusMenu(task)
            "dates" -> openDates(task)
            "delete" -> actions?.delete?.invoke() ?: editorMenu.deleteRow(task.id, task.taskRevision)
            else -> action.status?.let { target -> listed?.invoke(target) ?: changeStatus(task, target) }
        }
        Unit
    }
    val trayActions = tray?.let { it.swipeRight + it.swipeLeft }.orEmpty().filter(trayEnabled)
    val onLongDone = if (task.status != "done" && canTick && !busy) { { completedAt.open(task, "complete") } } else null

    val editCompleted = if (canEdit && !selecting && meta.parts.any { it.kind == "completed" }) { { completedAt.open(task, "edit") } } else null
    val onTap = { if (selecting) actions?.select?.invoke() else openEditor(task.id) }
    val longPress = (actions?.longPress ?: actions?.select).takeIf { !settling }
    val currentLongPress by rememberUpdatedState(longPress)
    val strip = theme.priority(meta.priority)
    val showStar = star != RowStar.Hidden && meta.canFocus
    val showStatus = status != RowStatus.Hidden && meta.statusControl != null
    val highlighted = listed == null && isHighlighted(task.id) && !selecting
    val picked = selecting && actions?.selected == true
    val fill = when {
        picked -> c.filterBg
        highlighted -> theme.tintWash
        selecting -> null
        focusHighlight && showStar && task.isFocusedToday -> theme.focusRowBg
        available -> theme.availableBg
        else -> null
    }
    val boxed = selecting || done || cancelled != null || (completable && task.status != "reference")
    val restore = trayActions.firstOrNull { it.id == "restore" }
    val tick: (() -> Unit)? = when {
        selecting || ticked == false -> null
        ticked == true -> { { uncomplete(task.id) } }
        done || cancelled != null -> restore?.let { { runTray(it) } }
        canTick -> finish
        else -> null
    }
    val lead = with(LocalDensity.current) { ((ROW_HEIGHT - taskTitleStyle.lineHeight.toDp()) / 2).coerceAtLeast(4.dp) }
    val faded = rememberProgress(done && !theme.isEink)
    SwipeTray(tray, enabled = trayActions.isNotEmpty(), isEnabled = trayEnabled, run = runTray, onLongDone = onLongDone) {
        Row(
            Modifier.fillMaxWidth().background(c.bg)
                .then(if (fill != null) Modifier.background(fill, Corners.controlShape) else Modifier)
                .then(if (theme.isEink && (picked || highlighted)) Modifier.rnBorder(1.dp, c.text, Corners.controlShape) else Modifier)
                .pointerInput(canEdit, selecting, longPress != null) {
                    detectTapGestures(onLongPress = longPress?.let { { _: Offset -> if (canEdit) { view.haptic(Haptic.Select); currentLongPress?.invoke() } } }) { if (canEdit) onTap() }
                }
                .then(if (strip == null) Modifier else Modifier.drawBehind {
                    val x = if (layoutDirection == LayoutDirection.Rtl) size.width - 9.dp.toPx() else 6.dp.toPx()
                    drawRoundRect(strip, Offset(x, 10.dp.toPx()), Size(3.dp.toPx(), size.height - 20.dp.toPx()), CornerRadius(2.dp.toPx()))
                })
                .heightIn(min = ROW_HEIGHT)
                .padding(start = if (boxed) 0.dp else 16.dp, end = if (showStatus || showStar) 0.dp else 12.dp),
        ) {
            if (boxed) RowCheckbox(task.title, on = if (selecting) picked else done, cancelled = cancelled?.text?.takeIf { !selecting }, selecting = selecting, tick = tick)
            Column(Modifier.weight(1f).padding(top = lead, bottom = 9.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    // Hugs its text so the repeat and notes glyphs trail the title on every row, not the star or the row edge.
                    Text(task.title, style = taskTitleStyle.copy(textDirection = if (meta.rtl) TextDirection.Rtl else TextDirection.Ltr),
                        color = c.text, maxLines = 2, overflow = TextOverflow.Ellipsis,
                        textAlign = if (meta.rtl) TextAlign.Right else TextAlign.Left,
                        modifier = Modifier.weight(1f, fill = false).testTag("task-row")
                            .combinedClickable(enabled = canEdit, onClickLabel = t(if (!selecting) "common.edit" else if (picked) "task.deselect" else "task.select"),
                                onLongClickLabel = actions?.longPressLabel, onLongClick = longPress) { onTap() }
                            .semantics {
                                contentDescription = meta.accessibilityLabel
                                if (selecting) selected = picked

                                val all = trayActions.map { action -> CustomAccessibilityAction(action.label) { runTray(action); true } } +
                                    listOfNotNull(editCompleted?.let { edit -> CustomAccessibilityAction(t("task.editCompletedAt")) { edit(); true } })
                                if (all.isNotEmpty()) customActions = all
                            }
                            .graphicsLayer { alpha = 1f - 0.4f * faded() })
                    if (!details && meta.parts.any { it.kind == "recurrence" }) TitleGlyph(Lucide.Repeat)
                    if (!details && meta.hasDescription) TitleGlyph(Lucide.AlignLeft)
                }
                if (details) meta.description?.let { json ->
                    val description = remember(json) { JSONObject(json) }
                    val context = LocalContext.current
                    Text(inline(description.menuObjects("inline"), description.getJSONObject("labels"), c.tint, c.secondaryText, c.cardBg) { target -> followMarkdownLink(context, target) },
                        style = rnText(12, 400), color = c.secondaryText, overflow = TextOverflow.Ellipsis,
                        maxLines = if (task.status == "reference") 3 else 1, modifier = Modifier.padding(top = 2.dp).clearAndSetSemantics { })
                }
                RowDetails(meta, details, editCompleted) { toggleRowChecklist(task.id) }
                task.revealLabel?.let { MetaText(it, c.secondaryText, 600, Modifier.padding(top = 4.dp)) }
                actions?.footer?.invoke()
                if (rowChecklistOpen[task.id] == true) {
                    LaunchedEffect(task.taskRevision) { readRowChecklist(task.id) }
                    RowChecklistItems(model, task.id, selecting)
                }
                meta.shownAge(details)?.let { age ->
                    Row(Modifier.padding(top = 4.dp).clearAndSetSemantics { contentDescription = age; testTag = "task-age" },
                        verticalAlignment = Alignment.CenterVertically) {
                        Icon(Lucide.Hourglass, null, tint = c.secondaryText, modifier = Modifier.size(11.dp))
                        Text(age, style = rnText(11, 400), color = c.secondaryText, modifier = Modifier.padding(start = 4.dp))
                    }
                }
            }
            if (showStar) StarButton(model, task, starBlocked?.takeIf { !task.isFocusedToday }, settling)
            if (showStatus) StatusControl(model, task, completable && !selecting && !settling)
        }
    }
}

private val ROW_HEIGHT = 48.dp

@Composable
private fun TitleGlyph(icon: ImageVector) =
    Icon(icon, null, tint = LocalTheme.current.colors.secondaryText, modifier = Modifier.padding(start = 6.dp).size(13.dp))


@Composable
private fun RowCheckbox(title: String, on: Boolean, cancelled: String?, selecting: Boolean, tick: (() -> Unit)?) {
    val theme = LocalTheme.current
    val c = theme.colors
    val progress = rememberProgress(on, Motion.SLOW)
    val line = if (theme.isEink) c.text else c.secondaryText.copy(alpha = 0.78f)
    val ink = theme.onActionSurface(c.tint)
    val label = t("review.markDone") + ", " + title
    val target = if (selecting) Modifier else Modifier.clip(CircleShape).clickable(enabled = tick != null, role = Role.Checkbox) { tick?.invoke() }
        .semantics {
            contentDescription = label
            if (cancelled != null) stateDescription = cancelled else toggleableState = ToggleableState(on)
        }
    Canvas(Modifier.size(ROW_HEIGHT).then(target)) {
        val shown = progress()
        val radius = 10.dp.toPx()
        val pen = 1.5.dp.toPx()
        if (shown < 1f) drawCircle(line, radius - pen / 2, style = Stroke(pen))
        if (cancelled != null) {
            val arm = 3.5.dp.toPx()
            drawLine(line, center - Offset(arm, arm), center + Offset(arm, arm), pen, StrokeCap.Round)
            drawLine(line, center + Offset(-arm, arm), center + Offset(arm, -arm), pen, StrokeCap.Round)
        }
        if (shown > 0f) {
            drawCircle(c.tint, radius, alpha = shown)
            val from = center + Offset(-4.2f.dp.toPx(), 0.3f.dp.toPx())
            val turn = center + Offset(-1.2f.dp.toPx(), 3.3f.dp.toPx())
            val to = center + Offset(4.4f.dp.toPx(), -3f.dp.toPx())
            val stroke = 2.dp.toPx()
            drawLine(ink, from, lerp(from, turn, (shown * 3).coerceAtMost(1f)), stroke, StrokeCap.Round)
            if (shown > 1f / 3) drawLine(ink, turn, lerp(turn, to, (shown * 3 - 1) / 2), stroke, StrokeCap.Round)
        }
    }
}


@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun RowDetails(meta: RowMeta, details: Boolean, editCompleted: (() -> Unit)?, toggleChecklist: () -> Unit) {
    val shown = meta.parts.filter { details || !it.detail || it.kind == "tag" }
    if (shown.isEmpty()) return
    val (due, parts) = shown.partition { it.kind == "due" }
    val part: @Composable (MetaPart) -> Unit = { part ->
        if (part.kind == "checklist") ChecklistBadge(part, toggleChecklist)
        else Box(Modifier.clearAndSetSemantics { }) { MetaPartView(part, if (part.kind == "completed") editCompleted else null) }
    }
    Row(Modifier.padding(top = 3.dp), horizontalArrangement = Arrangement.spacedBy(9.dp)) {
        FlowRow(Modifier.weight(1f, fill = !details), maxLines = if (details) Int.MAX_VALUE else 1,
            horizontalArrangement = Arrangement.spacedBy(9.dp), verticalArrangement = Arrangement.spacedBy(4.dp), itemVerticalAlignment = Alignment.CenterVertically) {
            for (one in parts) part(one)
            if (details) for (one in due) part(one)
        }
        if (!details) for (one in due) part(one)
    }
}


class RowActions(
    val status: ((String) -> Unit)? = null, val delete: (() -> Unit)? = null, val selecting: Boolean = false, val selected: Boolean = false,
    val select: (() -> Unit)? = null, val footer: (@Composable () -> Unit)? = null,
    val longPress: (() -> Unit)? = null, val longPressLabel: String? = null,
)


@Composable
private fun MetaPartView(part: MetaPart, onClick: (() -> Unit)? = null) {
    val theme = LocalTheme.current
    val c = theme.colors
    when (part.kind) {
        "projectDeadline", "dateIssue" -> MetaText(part.text, theme.metaAmber, 600, maxLines = 1)
        "context", "tag" -> Row(verticalAlignment = Alignment.CenterVertically) {
            MetaText(part.text, if (part.kind == "context") theme.context else theme.tag, 400, Modifier.weight(1f, fill = false), maxLines = 1)
            if (part.overflow > 0) MetaText("+${part.overflow}", c.secondaryText, 500, Modifier.padding(start = 4.dp))
        }
        "due" -> MetaIcon(Lucide.Flag, part.text, color = when (part.tone) { "overdue" -> c.danger; "dueSoon" -> c.warning; else -> c.secondaryText })
        "start" -> MetaIcon(if (part.reminder) Lucide.Bell else Lucide.ArrowRight, part.text, weight = 400)
        "assignedTo" -> MetaIcon(Lucide.UserRound, part.text, color = c.text, weight = 600)
        "recurrence" -> MetaIcon(Lucide.Repeat, part.text)
        "timeSpent" -> MetaIcon(Lucide.History, part.text)
        "attachments" -> MetaIcon(Lucide.Paperclip, part.text)
        "completed" -> MetaText(part.text, c.secondaryText, 500, if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick).testTag("row-completed-at") else Modifier, maxLines = 1)
        else -> MetaText(part.text, c.secondaryText, 400, maxLines = 1)
    }
}

@Composable
private fun ChecklistBadge(part: MetaPart, toggle: () -> Unit) {
    val label = t("checklist.progress")
    Box(Modifier.clearAndSetSemantics { contentDescription = label; role = Role.Button; testTag = "row-checklist-toggle"; onClick { toggle(); true } }
        .clickable(role = Role.Button, onClick = toggle)) {
        MetaIcon(Lucide.ListChecks, "${part.done}/${part.of}", 13)
    }
}


@Composable
private fun RowChecklistItems(model: InboxViewModel, taskId: String, selecting: Boolean) = with(model) {
    val c = LocalTheme.current.colors
    val read = rowChecklists[taskId] ?: return
    val items = shownRowChecklistItems(taskId)
    if (items.isEmpty()) return
    val tappable = rowChecklistTappable(read)
    val labels = read.optJSONObject("markdownLabels") ?: JSONObject()
    Column(Modifier.padding(top = 6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        for (item in items) {
            val text = buildAnnotatedString {
                append(if (item.completed) "\u2713 " else "\u25CB ")
                append(inline(item.inline, labels, c.tint, c.secondaryText, c.cardBg) { })
            }
            Text(text, style = rnText(11, 400).copy(textDecoration = if (item.completed) TextDecoration.LineThrough else null),
                color = c.secondaryText, maxLines = 1, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.fillMaxWidth().fade(if (item.completed) 0.6f else 1f)
                    .clearAndSetSemantics {
                        contentDescription = item.title; role = Role.Checkbox; toggleableState = ToggleableState(item.completed); testTag = "row-checklist-item"
                        if (tappable) onClick { tickRowChecklistItem(taskId, item); true } else disabled()
                    }
                    .clickable(enabled = tappable) { tickRowChecklistItem(taskId, item) }
                    .padding(vertical = 2.dp))
        }
        if (!selecting && tappable) {
            val draft = rowChecklistDrafts[taskId].orEmpty()
            val addLabel = read.getString("addLabel")
            BasicTextField(draft, { typeRowChecklistDraft(taskId, it) }, singleLine = true, textStyle = rnText(11, 400).copy(color = c.text),
                cursorBrush = SolidColor(c.tint), keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { if (!submitRowChecklistDraft(taskId)) defaultKeyboardAction(ImeAction.Done) }),
                modifier = Modifier.fillMaxWidth().heightIn(min = 28.dp).semantics { contentDescription = addLabel }.testTag("row-checklist-add").padding(vertical = 4.dp),
                decorationBox = { inner -> Box(contentAlignment = Alignment.CenterStart) { if (draft.isEmpty()) Text("+ $addLabel", style = rnText(11, 400), color = c.secondaryText); inner() } })
        }
    }
}


@Composable
private fun MetaIcon(icon: ImageVector, text: String, size: Int = 12, color: Color = LocalTheme.current.colors.secondaryText, weight: Int = 500) =
    Row(verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, null, tint = color, modifier = Modifier.size(size.dp))
        MetaText(text, color, weight, Modifier.padding(start = 4.dp), maxLines = 1)
    }

@Composable
fun MetaText(text: String, color: Color, weight: Int, modifier: Modifier = Modifier, maxLines: Int = 2) =
    Text(text, style = rnText(12, weight, 16), color = color, maxLines = maxLines, overflow = TextOverflow.Ellipsis, modifier = modifier)


@Composable
private fun StarButton(model: InboxViewModel, task: TaskRow, blocked: String?, settling: Boolean) = with(model) {
    val disabled = blocked != null
    val target = !task.isFocusedToday
    val enabled = !disabled && !settling && writable && !busy && (failedAction == null || failedAction == taskFocusAction(task.id, target, task.taskRevision))
    val label = blocked ?: t(if (task.isFocusedToday) "agenda.removeFromFocus" else "agenda.addToFocus")
    FocusStar(task.isFocusedToday, disabled, 20, Modifier.size(ROW_HEIGHT).clip(CircleShape)
        .clickable(enabled = enabled, role = Role.Button) { setTaskFocus(task.id, target, task.taskRevision) }
        .semantics { contentDescription = label; if (disabled) disabled() })
}


@Composable
fun FocusStar(focused: Boolean, disabled: Boolean, size: Int, modifier: Modifier) {
    val theme = LocalTheme.current
    Box(modifier, contentAlignment = Alignment.Center) {
        Icon(if (focused) Lucide.StarFilled else Lucide.Star, null, tint = if (focused) theme.star else theme.colors.secondaryText,
            modifier = Modifier.size(size.dp).fade(focusStarAlpha(focused, disabled)))
    }
}

internal fun focusStarAlpha(focused: Boolean, disabled: Boolean): Float = rnLucideStyleAlpha(if (focused) 1f else if (disabled) 0.3f else 0.6f)

internal fun rnLucideStyleAlpha(opacity: Float): Float = opacity * opacity * opacity


@Composable
private fun StatusControl(model: InboxViewModel, task: TaskRow, editable: Boolean) = with(model) {
    val theme = LocalTheme.current
    val colors = theme.status(task.status)
    val label = task.meta.statusControl ?: return
    val owed = failedAction
    val enabled = editable && writable && !busy && (owed == null || (owed.kind == "update" && owed.id == task.id && owed.base == mapOf("status" to task.status)))
    val spoken = t("task.aria.changeStatus").replace("{{status}}", label)
    val tap = Modifier.clickable(enabled = enabled, role = Role.Button, onClickLabel = t("task.aria.changeStatusHint")) { showStatusMenu(task) }
        .semantics { contentDescription = spoken }
    Box(Modifier.size(ROW_HEIGHT).then(tap), contentAlignment = Alignment.Center) {
        Icon(Lucide.CircleDot, null, tint = colors.text, modifier = Modifier.size(16.dp))
    }
}


@OptIn(ExperimentalLayoutApi::class)
@Composable
fun StatusMenu(model: InboxViewModel) = with(model) {
    DestinationPicker(model)
    ChecklistTargetPicker(model)
    DatesSheet(model)
    val task = statusMenu ?: return
    val view = LocalView.current
    val theme = LocalTheme.current
    val c = theme.colors
    BackHandler { showStatusMenu(null) }
    Box(Modifier.fillMaxSize().windowScrim(theme.menuScrim).pointerInput(Unit) { detectTapGestures { showStatusMenu(null) } }
        .padding(20.dp), contentAlignment = Alignment.Center) {
        Column(Modifier.widthIn(max = 340.dp).fillMaxWidth().shadow(5.dp, Corners.floatingShape).clip(Corners.floatingShape)
            .background(c.cardBg).pointerInput(Unit) { detectTapGestures { } }.padding(20.dp)) {
            Text(t("taskStatus.changeStatus"), style = rnText(18, 600), color = c.text, textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth().padding(bottom = 16.dp).semantics { heading() })
            FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterHorizontally),
                verticalArrangement = Arrangement.spacedBy(12.dp)) {
                for (status in MENU_STATUSES) {
                    val colors = theme.status(status)
                    val current = status == task.status
                    val enabled = writable && !busy && (failedAction == null
                        || failedAction == if (status == "done") completeAction(task.id, task.taskRevision) else statusAction(task, status))

                    val backdate = if (status == "done" && task.status != "done" && failedAction == null) { { showStatusMenu(null); completedAt.open(task, "complete") } } else null
                    Row(
                        Modifier.fade(if (enabled) 1f else 0.5f).fillMaxWidth(0.42f).clip(Corners.floatingShape).then(if (current) Modifier.background(colors.bg) else Modifier)
                            .rnBorder(1.dp, colors.text, Corners.floatingShape)
                            .combinedClickable(enabled = enabled, role = Role.Button, onLongClickLabel = backdate?.let { t("task.completeBackdateHintMobile") },
                                onLongClick = backdate) { if (backdate != null) view.haptic(Haptic.Complete); chooseStatus(task, status) }
                            .semantics { selected = current }
                            .padding(horizontal = 12.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Box(Modifier.size(8.dp).clip(CircleShape).background(colors.text))
                        Text(t("status.$status").replaceFirstChar { it.uppercase() }, style = rnText(14, 500), color = c.text,
                            maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = 8.dp))
                    }
                }
            }
            val idle = writable && !busy && failedAction == null

            Column(Modifier.fillMaxWidth().padding(top = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(t("task.destination"), style = rnText(13, 600), color = c.secondaryText, textAlign = TextAlign.Center,
                    modifier = Modifier.fillMaxWidth().semantics { heading() })
                StatusMenuAction(t("task.moveToProjectOrArea"), idle) { openDestination(task) }
                menu.moveLabel(task)?.let { moveLabel ->
                    StatusMenuAction(moveLabel, idle) { showStatusMenu(null); menu.openMove(listOf(task.id), JSONObject().put(task.id, task.taskRevision)) }
                }
                if (checklistMoveEligible == task.id) StatusMenuAction(t("task.addToChecklist"), idle) { openChecklistTargets(task) }
            }

            val context = LocalContext.current
            Column(Modifier.fillMaxWidth().padding(top = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                StatusMenuAction(t("task.copyTaskLink"), true) { showStatusMenu(null); copyTaskReference(context, task.id, link = true) }
                StatusMenuAction(t("task.copyTaskId"), true) { showStatusMenu(null); copyTaskReference(context, task.id, link = false) }
            }
        }
    }
}


@Composable
private fun ChecklistTargetPicker(model: InboxViewModel) = with(model) {
    checklistTargetsFor ?: return
    val picker = checklistTargets
    val c = LocalTheme.current.colors
    val title = picker?.getString("title") ?: t("task.addToChecklist")
    PickerDialog(title, { closeChecklistTargets() }, search = {
        ModalInput(checklistTargetQuery, picker?.getString("searchLabel") ?: t("common.search"), title, Modifier.testTag("checklist-target-search")) { searchChecklistTargets(it) }
    }) {
        picker ?: return@PickerDialog
        val enabled = writable && !busy && failedAction == null
        for (target in picker.menuObjects("rows")) {
            val progress = target.menuText("progress")
            Row(Modifier.fillMaxWidth().heightIn(min = 44.dp).clickable(enabled = enabled, role = Role.Button) { moveToChecklist(target.getString("id")) }
                .semantics { contentDescription = target.getString("title"); testTag = "checklist-target" }
                .padding(horizontal = 14.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(target.getString("title"), style = rnText(16, 400), color = c.text, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                progress?.let { Text(it, style = rnText(16, 400), color = c.secondaryText) }
            }
        }
        picker.menuText("noMatches")?.let { Text(it, style = rnText(16, 400), color = c.secondaryText,
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp).semantics { liveRegion = LiveRegionMode.Polite }) }
    }
}


@Composable
private fun DestinationPicker(model: InboxViewModel) = with(model) {
    destinationFor ?: return
    val picker = destinationPicker
    val c = LocalTheme.current.colors
    val none = picker?.getJSONObject("none")
    PickerDialog(picker?.getString("title") ?: t("task.destination"), { closeDestination() },
        clear = { if (none != null) moveToDestination(none.getJSONObject("destination")) },
        canClear = writable && !busy && failedAction == null && none?.getBoolean("selected") == false, search = {
        ModalInput(destinationQuery, t("common.search"), picker?.getString("title") ?: t("task.destination"), Modifier.testTag("destination-search")) { searchDestination(it) }
    }) {
        picker ?: return@PickerDialog
        val enabled = writable && !busy && failedAction == null
        val row: @Composable (JSONObject, String?) -> Unit = { choice, description ->
            PickerItem(choice.getString("title"), description = description, selected = choice.getBoolean("selected")) {
                if (enabled) moveToDestination(choice.getJSONObject("destination"))
            }
        }
        val areas = picker.getJSONObject("areas")
        PickerHeading(areas.getString("title"))
        for (area in areas.menuObjects("rows")) row(area, area.getString("accessibilityLabel"))
        for (group in picker.menuObjects("projectGroups")) {
            PickerHeading(group.getString("title"))
            for (project in group.menuObjects("rows")) row(project, project.getString("accessibilityLabel"))
        }
        picker.menuText("noMatches")?.let { Text(it, style = rnText(16, 400), color = c.secondaryText,
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp).semantics { liveRegion = LiveRegionMode.Polite }) }
    }
}


@Composable
private fun DatesSheet(model: InboxViewModel) = with(model) {
    val sheet = datesSheet ?: return
    val theme = LocalTheme.current
    val c = theme.colors
    BackHandler { closeDates() }
    Box(Modifier.fillMaxSize().windowScrim(theme.menuScrim).pointerInput(Unit) { detectTapGestures { closeDates() } }
        .padding(20.dp), contentAlignment = Alignment.Center) {
        Column(Modifier.widthIn(max = 340.dp).fillMaxWidth().shadow(5.dp, Corners.floatingShape).clip(Corners.floatingShape)
            .background(c.cardBg).pointerInput(Unit) { detectTapGestures { } }.padding(20.dp).testTag("dates-sheet")) {
            Text(sheet.getString("title"), style = rnText(18, 600), color = c.text, textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth().padding(bottom = 16.dp).semantics { heading() })
            Column(Modifier.heightIn(max = (LocalConfiguration.current.screenHeightDp * 0.6f).dp).verticalScroll(rememberScrollState())) {
                for (part in sheet.menuObjects("fields")) {
                    val field = part.getString("field")
                    val label = part.getString("label")
                    val value = part.getString("value")
                    Text(label.replaceFirstChar { it.uppercase() }, style = rnText(14, 500), color = c.secondaryText, modifier = Modifier.padding(top = 12.dp))
                    val pill = Corners.floatingShape
                    Box(Modifier.padding(top = 6.dp).fillMaxWidth().heightIn(min = 48.dp).clip(pill).rnBorder(1.dp, c.border, pill)
                        .clickable(role = Role.Button) { datesPicker = field }.semantics { contentDescription = "$label, $value" }
                        .testTag("dates-$field").padding(horizontal = 12.dp, vertical = 8.dp), contentAlignment = Alignment.Center) {
                        Text(value, style = rnText(14, 500), color = c.text, textAlign = TextAlign.Center)
                    }
                    val chips = part.menuObjects("quickDates").map { QuickDate(it.getString("label"), it.getBoolean("selected"), it.getString("value")) }
                    QuickDateChips(label, chips, enabled = true, minHeight = 48) { datesPicker = null; editDates(field, it) }
                    if (datesPicker == field) DayPickerDialog(part.getString("pickerStart"), { datesPicker = null }) { day -> pickDatesDay(field, day) }
                }
                sheet.menuText("issue")?.takeIf { it.isNotEmpty() }?.let { Text(it, style = rnText(14, 400), color = c.warning, modifier = Modifier.padding(top = 8.dp)) }
            }
            val canSave = writable && !busy && failedAction == null
            Row(Modifier.fillMaxWidth().padding(top = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                val pill = Corners.floatingShape
                Box(Modifier.weight(1f).heightIn(min = 48.dp).clip(pill).rnBorder(1.dp, c.border, pill).clickable(role = Role.Button) { closeDates() }
                    .padding(horizontal = 12.dp, vertical = 8.dp), contentAlignment = Alignment.Center) {
                    Text(sheet.getString("cancel"), style = rnText(14, 500), color = c.text)
                }
                Box(Modifier.weight(1f).fade(if (canSave) 1f else 0.5f).heightIn(min = 48.dp).clip(pill).background(c.tint).rnBorder(1.dp, c.tint, pill)
                    .clickable(enabled = canSave, role = Role.Button) { saveDates() }.testTag("dates-save")
                    .padding(horizontal = 12.dp, vertical = 8.dp), contentAlignment = Alignment.Center) {
                    Text(sheet.getString("save"), style = rnText(14, 500), color = c.onTint)
                }
            }
        }
    }
}

@Composable
private fun StatusMenuAction(label: String, enabled: Boolean, onClick: () -> Unit) {
    val c = LocalTheme.current.colors
    val shape = Corners.floatingShape
    Box(Modifier.fade(if (enabled) 1f else 0.5f).fillMaxWidth().heightIn(min = 44.dp).clip(shape).rnBorder(1.dp, c.border, shape)
        .clickable(enabled = enabled, role = Role.Button, onClick = onClick).semantics { contentDescription = label }
        .padding(horizontal = 12.dp, vertical = 8.dp), contentAlignment = Alignment.Center) {
        Text(label, style = rnText(14, 500), color = c.text, textAlign = TextAlign.Center)
    }
}


@Composable
internal fun toastBottomAboveNavigationBar(): Dp {
    val navigation = with(LocalDensity.current) { WindowInsets.navigationBars.getBottom(this).toDp() }
    return rnToastBottom(navigation) - navigation
}

internal fun rnToastBottom(navigation: Dp): Dp = maxOf(navigation, 16.dp) + 16.dp


data class Toast(val title: String?, val message: String, val tone: String, val action: String? = null, val onAction: () -> Unit = {})


@Composable
fun ToastCard(model: InboxViewModel, modifier: Modifier) {
    val (title, message, tone, action, onAction) = model.toast ?: return
    val theme = LocalTheme.current
    val c = theme.colors
    val shape = Corners.floatingShape
    Row(
        modifier.padding(start = 16.dp, end = 16.dp, bottom = bulkRoom(model)).widthIn(max = 520.dp).fillMaxWidth().heightIn(min = 56.dp)
            .shadow(10.dp, shape).clip(shape).background(c.cardBg).rnBorder(1.dp, c.border, shape)
            .clickable { model.dismissToast() }.semantics { liveRegion = LiveRegionMode.Polite }
            .padding(start = 16.dp, end = 14.dp, top = 14.dp, bottom = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {

        val accent = when (tone) { "warning" -> c.warning; "error" -> c.danger; "success" -> c.success; else -> c.tint }
        Box(Modifier.size(width = 4.dp, height = 36.dp).clip(CircleShape).background(accent))
        Spacer(Modifier.size(12.dp))
        Column(Modifier.weight(1f)) {
            title?.let { Text(it, style = rnText(15, 700), color = c.text, maxLines = 2, overflow = TextOverflow.Ellipsis) }
            Text(message, style = rnText(13, 400, 18), color = c.secondaryText, maxLines = if (action != null) 4 else 5, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(top = 3.dp))
        }
        action?.let { label ->
            Box(Modifier.padding(start = 12.dp).heightIn(min = 44.dp).widthIn(min = 44.dp)
                .clickable(role = Role.Button) { model.dismissToast(); onAction() }.padding(10.dp), contentAlignment = Alignment.Center) {
                Text(label, style = rnText(13, 700), color = accent)
            }
        }
    }
}


internal const val TRAY_FRICTION = 1.25f
internal const val TRAY_OPEN_THRESHOLD_DP = 72f
internal const val TRAY_DRAG_OFFSET_DP = 28f
private const val TRAY_BUTTON_DP = 76
private const val TRAY_GAP_DP = 6
private const val TRAY_MARGIN_DP = 8
internal const val TRAY_LABEL_MAX_FONT_SCALE = 1.2f
private const val TRAY_DRAG_TOSS = 0.05f

internal fun trayButtonColor(theme: MindwtrTheme, id: String): Color = when (id) {
    "done" -> theme.status("done").text
    "focus" -> theme.star
    "organize", "next" -> theme.status("next").text
    "dates" -> theme.status("someday").text
    "restore" -> theme.status("inbox").text
    else -> theme.einkSafe(theme.deleteAction)
}

internal fun trayWidthDp(buttons: Int): Int = if (buttons == 0) 0 else buttons * TRAY_BUTTON_DP + (buttons - 1) * TRAY_GAP_DP + TRAY_MARGIN_DP

internal fun trayDragOffset(start: Float, dragged: Float, dragOffset: Float, left: Float, right: Float): Float =
    if (abs(dragged) < dragOffset) start else (start + dragged / TRAY_FRICTION).coerceIn(-right, left)

internal fun settleTray(start: Float, offset: Float, velocity: Float, threshold: Float, left: Float, right: Float): Float {
    val moved = offset - start + TRAY_DRAG_TOSS * velocity / TRAY_FRICTION
    return when {
        start > 0f -> if (moved > -threshold) left else 0f
        start < 0f -> if (moved < threshold) -right else 0f
        moved > threshold && left > 0f -> left
        moved < -threshold && right > 0f -> -right
        else -> 0f
    }
}

internal fun releaseTray(start: Float, dragged: Float, velocity: Float, dragOffset: Float, threshold: Float, left: Float, right: Float): Float =
    if (abs(dragged) < dragOffset) start else settleTray(start, trayDragOffset(start, dragged, dragOffset, left, right), velocity, threshold, left, right)

private fun Tray?.buttonIds() = this?.let { listOf(it.swipeRight.map(TrayAction::id), it.swipeLeft.map(TrayAction::id)) }

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun SwipeTray(tray: Tray?, enabled: Boolean, isEnabled: (TrayAction) -> Boolean, run: (TrayAction) -> Unit,
                      onLongDone: (() -> Unit)?, content: @Composable () -> Unit) {
    val density = LocalDensity.current
    val left = with(density) { trayWidthDp(tray?.swipeRight?.size ?: 0).dp.toPx() }
    val right = with(density) { trayWidthDp(tray?.swipeLeft?.size ?: 0).dp.toPx() }
    val threshold = with(density) { TRAY_OPEN_THRESHOLD_DP.dp.toPx() }
    val dragOffset = with(density) { TRAY_DRAG_OFFSET_DP.dp.toPx() }
    val labels = density.fontScale <= TRAY_LABEL_MAX_FONT_SCALE
    var offset by remember { mutableFloatStateOf(0f) }
    var motion by remember { mutableStateOf<Job?>(null) }
    // Only recompose when the exposed side changes. Translation runs in layout.
    val side by remember { derivedStateOf { offset.compareTo(0f) } }
    val scope = rememberCoroutineScope()
    var start by remember { mutableFloatStateOf(0f) }
    var dragged by remember { mutableFloatStateOf(0f) }
    var aimed by remember { mutableFloatStateOf(0f) }
    var opened by remember { mutableStateOf(tray.buttonIds()) }
    val moves = motionOn()
    fun settle(to: Float) {
        motion?.cancel()
        if (moves) motion = scope.launch { animate(offset, to, animationSpec = Motion.spec(Motion.BASE)) { value, _ -> offset = value } }
        else offset = to
    }
    val view = LocalView.current
    val press = { action: TrayAction ->
        settle(0f)
        run(action)
    }
    if (side != 0 && (!enabled || opened != tray.buttonIds())) LaunchedEffect(Unit) { settle(0f) }
    Box(if (side != 0) Modifier.clipToBounds() else Modifier) {
        if (tray != null && side > 0) TrayButtons(tray.swipeRight, Alignment.Start, labels, isEnabled, press,
            onLongDone?.let { long -> { settle(0f); long() } })
        if (tray != null && side < 0) TrayButtons(tray.swipeLeft, Alignment.End, labels, isEnabled, press, null)
        Box(Modifier.offset { IntOffset(offset.roundToInt(), 0) }.draggable(
            state = rememberDraggableState { delta ->
                dragged += delta
                offset = trayDragOffset(start, dragged, dragOffset, left, right)
                val target = settleTray(start, offset, 0f, threshold, left, right)
                if (target != aimed) { aimed = target; view.haptic(Haptic.Threshold) }
            },
            orientation = Orientation.Horizontal, enabled = enabled,
            onDragStarted = { motion?.cancel(); start = offset; dragged = 0f; aimed = offset; opened = tray.buttonIds() },
            onDragStopped = { velocity -> settle(releaseTray(start, dragged, velocity, dragOffset, threshold, left, right)) },
        )) {
            content()
            if (side != 0) Box(Modifier.matchParentSize().pointerInput(Unit) { detectTapGestures(onLongPress = { }) { settle(0f) } })
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun BoxScope.TrayButtons(actions: List<TrayAction>, side: Alignment.Horizontal, labels: Boolean,
                                 isEnabled: (TrayAction) -> Boolean, press: (TrayAction) -> Unit, onLongDone: (() -> Unit)?) {
    val theme = LocalTheme.current
    Row(Modifier.matchParentSize().wrapContentWidth(side), horizontalArrangement = Arrangement.spacedBy(TRAY_GAP_DP.dp)) {
        for (action in actions) {
            val enabled = isEnabled(action)
            val long = onLongDone?.takeIf { action.id == "done" && enabled }
            val spoken = if (action.id == "delete") t("task.aria.delete") else t("task.aria.action").replace("{{action}}", action.label)
            val color = trayButtonColor(theme, action.id)
            Column(Modifier.fade(if (enabled) 1f else 0.5f).width(TRAY_BUTTON_DP.dp).fillMaxHeight().heightIn(min = 48.dp).background(color)
                .testTag("swipe-${action.id}")
                .combinedClickable(enabled = enabled, role = Role.Button, onLongClick = long,
                    onLongClickLabel = long?.let { t("task.completeBackdateHintMobile") }) { press(action) }
                .semantics { contentDescription = spoken }.padding(horizontal = 4.dp),
                horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterVertically)) {
                val icon = when (action.id) {
                    "done" -> Lucide.Circle
                    "focus" -> if (action.focused) Lucide.StarFilled else Lucide.Star
                    "organize" -> Lucide.FolderOpen
                    "dates" -> Lucide.CalendarDays
                    "restore" -> Lucide.RotateCcw
                    "next" -> Lucide.ArrowRight
                    else -> Lucide.Trash2
                }
                val onColor = theme.onActionSurface(color)
                Icon(icon, null, tint = onColor, modifier = Modifier.size(20.dp))
                if (labels) Text(action.label, style = rnText(12, 600), color = onColor, textAlign = TextAlign.Center, maxLines = 2,
                    overflow = TextOverflow.Ellipsis)
            }
        }
    }
}
