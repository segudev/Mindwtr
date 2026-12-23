package tech.dongdongbh.mindwtr.pilot

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.animate
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.awaitHorizontalTouchSlopOrCancellation
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.horizontalDrag
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.absoluteOffset
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.AbsoluteAlignment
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
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.expand
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.onLongClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlin.math.sign
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import org.json.JSONObject


enum class RowStatus { Hidden, Icon }

internal class RowStatusMenu(val task: TaskRow, val commands: State<RowCommands>)
internal data class RowCommands(val select: (() -> Unit)?, val steps: List<CustomAccessibilityAction>, val selecting: Boolean)

internal fun rowCommands(actions: RowActions?, steps: List<CustomAccessibilityAction>, editable: Boolean, picked: Boolean): RowCommands {
    val selecting = actions?.selecting == true
    return RowCommands(
        actions?.select.takeIf { editable && !selecting },
        if (editable && (!selecting || picked)) steps else emptyList(),
        selecting,
    )
}


enum class RowStar { Hidden, Shown }


private val MENU_STATUSES = listOf("inbox", "next", "waiting", "someday", "done", "reference")


@OptIn(ExperimentalLayoutApi::class, ExperimentalFoundationApi::class)
@Composable
fun TaskRowItem(
    model: InboxViewModel, task: TaskRow, status: RowStatus = RowStatus.Hidden, star: RowStar = RowStar.Hidden,
    completable: Boolean = true, available: Boolean = false, focusHighlight: Boolean = false,
    starBlocked: String? = null, details: Boolean = false, actions: RowActions? = null, inboxRow: Boolean = false,
    open: (() -> Unit)? = null, blocked: Boolean = false,
) = with(model) {
    val theme = LocalTheme.current
    val c = theme.colors
    val meta = task.meta

    val ticked = finished.ticked(task)
    val settling = ticked != null
    val cancelled = if (settling) null else meta.parts.firstOrNull { it.kind == "cancelled" }
    val done = ticked ?: (cancelled == null && task.status in setOf("done", "archived"))
    val canTick = writable && (failedAction == null || failedAction == completeAction(task.id, task.taskRevision))
    val canEdit = !blocked && writable && !busy && failedAction == null
    val selecting = actions?.selecting == true
    val listed = actions?.status
    val swipes = RowSwipes.of(task.status, task.isFocusedToday)?.takeIf { completable && !selecting }
    val canSwipe = { action: SwipeAction ->
        when (action.id) {
            "done" -> canTick && !busy && !settling
            "restore", "next" -> if (listed != null) canEdit else writable && !busy && (failedAction == null || failedAction == statusAction(task, action.status.orEmpty()))
            else -> canEdit
        } && !settling
    }
    val view = LocalView.current
    val finish = { view.haptic(Haptic.Complete); complete(task.id, task.taskRevision, askNext = true, inboxFeedback = inboxRow) }
    val drag = LocalDragActions.current
    val picked = selecting && (drag?.picked ?: (actions?.selected == true))
    val editable = completable && !settling && !blocked
    val commands = rowCommands(actions, drag?.steps.orEmpty(), editable, picked)
    val currentCommands = rememberUpdatedState(commands)
    DisposableEffect(task.id, task.taskRevision) {
        onDispose { if (statusMenu?.commands === currentCommands) showStatusMenu(null) }
    }
    val showMenu = { showStatusMenu(RowStatusMenu(task, currentCommands)) }
    val runSwipe = { action: SwipeAction ->
        when (action.id) {
            "done" -> finish()
            "focus" -> swipeFocus(task)
            "dates" -> openDates(task)
            "delete" -> actions?.delete?.invoke() ?: editorMenu.deleteRow(task.id, task.taskRevision)
            else -> action.status?.let { target -> listed?.invoke(target) ?: changeStatus(task, target) }
        }
        Unit
    }
    val swipeRight = swipes?.right?.takeIf(canSwipe)
    val swipeLeft = swipes?.left?.takeIf(canSwipe)
    val onLongDone = if (task.status != "done" && canTick && !busy) { { completedAt.open(task, "complete") } } else null

    val editCompleted = if (canEdit && !selecting && meta.parts.any { it.kind == "completed" }) { { completedAt.open(task, "edit") } } else null
    val onTap = { if (selecting) actions?.select?.invoke() else open?.invoke() ?: openEditor(task.id) }
    val selectLong = (actions?.longPress ?: actions?.select).takeIf { !settling }
    val longPress = selectLong.takeIf { drag == null }
    val currentLongPress by rememberUpdatedState(longPress)
    val strip = theme.priority(meta.priority)
    val showStar = star != RowStar.Hidden && meta.canFocus
    val showStatus = status != RowStatus.Hidden && meta.statusControl != null
    val highlighted = listed == null && isHighlighted(task.id) && !selecting
    val fill = when {
        picked -> c.filterBg
        highlighted -> theme.tintWash
        selecting -> null
        focusHighlight && showStar && task.isFocusedToday -> theme.focusRowBg
        available -> theme.availableBg
        else -> null
    }
    val boxed = selecting || done || cancelled != null || (completable && task.status != "reference")
    val restore = swipeRight?.takeIf { it.id == "restore" }
    val tick = rowTick(selecting, ticked, done || cancelled != null,
        complete = if (canTick) RowTick(t("review.markDone"), finish) else null,
        undo = RowTick(t("common.undo")) { uncomplete(task.id) },
        restore = restore?.let { RowTick(it.label) { runSwipe(it) } })
    val lead = with(LocalDensity.current) { ((ROW_HEIGHT - taskTitleStyle.lineHeight.toDp()) / 2).coerceAtLeast(4.dp) }
    val faded = rememberProgress(done && !theme.isEink)
    SwipeRow(swipeRight, swipeLeft, runSwipe) {
        Row(
            Modifier.fillMaxWidth().then(if (LocalLifted.current) Modifier else Modifier.background(c.bg))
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
                                if (open != null && canEdit && !selecting) expand { open(); true }
                                if (drag != null && selectLong != null) onLongClick(t(if (picked) "task.deselect" else "task.select")) { selectLong(); true }
                                val all = drag?.moves.orEmpty() + listOfNotNull(swipeRight, swipeLeft).map { action -> CustomAccessibilityAction(action.label) { runSwipe(action); true } } +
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
                    RowChecklistItems(model, task.id, selecting, blocked)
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
            if (showStatus) StatusControl(model, task, editable && (!selecting || commands.steps.isNotEmpty()), selecting, showMenu)
        }
    }
}

internal val ROW_HEIGHT = 48.dp

@Composable
private fun TitleGlyph(icon: ImageVector) =
    Icon(icon, null, tint = LocalTheme.current.colors.secondaryText, modifier = Modifier.padding(start = 6.dp).size(13.dp))


internal class RowTick(val label: String, val onClick: () -> Unit)

internal fun rowTick(selecting: Boolean, ticked: Boolean?, closed: Boolean, complete: RowTick?, undo: RowTick, restore: RowTick?): RowTick? = when {
    selecting || ticked == false -> null
    ticked == true -> undo
    closed -> restore
    else -> complete
}

@Composable
internal fun RowCheckbox(title: String, on: Boolean, cancelled: String?, selecting: Boolean, tick: RowTick?) {
    val theme = LocalTheme.current
    val c = theme.colors
    val progress = rememberProgress(on, Motion.SLOW)
    val line = if (theme.isEink) c.text else c.secondaryText.copy(alpha = 0.78f)
    val ink = theme.onActionSurface(c.tint)
    val label = if (tick == null) title else "${tick.label}, $title"
    val target = if (selecting) Modifier else Modifier.clip(CircleShape).clickable(enabled = tick != null, role = Role.Checkbox) { tick?.onClick?.invoke() }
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
        "due" -> MetaIcon(Lucide.AlarmClock, part.text, color = when (part.tone) { "overdue" -> c.danger; "dueSoon" -> c.warning; else -> c.secondaryText })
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
private fun RowChecklistItems(model: InboxViewModel, taskId: String, selecting: Boolean, blocked: Boolean) = with(model) {
    val c = LocalTheme.current.colors
    val read = rowChecklists[taskId] ?: return
    val items = shownRowChecklistItems(taskId)
    if (items.isEmpty()) return
    val tappable = !blocked && rowChecklistTappable(read)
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
private fun StatusControl(model: InboxViewModel, task: TaskRow, editable: Boolean, selecting: Boolean, showMenu: () -> Unit) = with(model) {
    val theme = LocalTheme.current
    val colors = theme.status(task.status)
    val label = task.meta.statusControl ?: return
    val owed = failedAction
    val enabled = editable && writable && !busy && (owed == null || (owed.kind == "update" && owed.id == task.id && owed.base == mapOf("status" to task.status)))
    val spoken = if (selecting) t("things.move") else t("task.aria.changeStatus").replace("{{status}}", label)
    val tap = Modifier.clickable(enabled = enabled, role = Role.Button, onClickLabel = if (selecting) null else t("task.aria.changeStatusHint"), onClick = showMenu)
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
    val target = statusMenu ?: return
    val task = target.task
    val commands = target.commands.value
    val view = LocalView.current
    val theme = LocalTheme.current
    val c = theme.colors
    BackHandler { showStatusMenu(null) }
    Box(Modifier.fillMaxSize().windowScrim(theme.menuScrim).pointerInput(Unit) { detectTapGestures { showStatusMenu(null) } }
        .padding(20.dp), contentAlignment = Alignment.Center) {
        Column(Modifier.widthIn(max = 340.dp).fillMaxWidth().shadow(5.dp, Corners.floatingShape).clip(Corners.floatingShape)
            .background(c.cardBg).pointerInput(Unit) { detectTapGestures { } }.verticalScroll(rememberScrollState()).padding(20.dp)) {
            val idle = menu.idle
            Text(t(if (commands.selecting) "things.move" else "taskStatus.changeStatus"), style = rnText(18, 600), color = c.text, textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth().semantics { heading() })
            if (commands.selecting) {
                RowCommandButtons(commands, idle) { showStatusMenu(null) }
                return@Column
            }
            val share = if (LocalDensity.current.fontScale > 1.3f) 1f else 0.42f
            FlowRow(Modifier.fillMaxWidth().padding(top = 16.dp), horizontalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterHorizontally),
                verticalArrangement = Arrangement.spacedBy(12.dp)) {
                for (status in MENU_STATUSES) {
                    val colors = theme.status(status)
                    val current = status == task.status
                    val enabled = writable && !busy && (failedAction == null
                        || failedAction == if (status == "done") completeAction(task.id, task.taskRevision) else statusAction(task, status))

                    val backdate = if (status == "done" && task.status != "done" && failedAction == null) { { showStatusMenu(null); completedAt.open(task, "complete") } } else null
                    Row(
                        Modifier.fade(if (enabled) 1f else 0.5f).fillMaxWidth(share).clip(Corners.floatingShape).then(if (current) Modifier.background(colors.bg) else Modifier)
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
            RowCommandButtons(commands, idle) { showStatusMenu(null) }

            Column(Modifier.fillMaxWidth().padding(top = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(t("task.destination"), style = rnText(13, 600), color = c.secondaryText, textAlign = TextAlign.Center,
                    modifier = Modifier.fillMaxWidth().semantics { heading() })
                StatusMenuAction(t("things.when"), idle) { showStatusMenu(null); openDates(task) }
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
private fun RowCommandButtons(commands: RowCommands, idle: Boolean, close: () -> Unit) {
    if (commands.select == null && commands.steps.isEmpty()) return
    Column(Modifier.fillMaxWidth().padding(top = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        commands.select?.let { select -> StatusMenuAction(t("task.select"), idle) { close(); select() } }
        for (step in commands.steps) StatusMenuAction(step.label, idle) { close(); step.action() }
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
    SchedulePicker(model, sheet.getString("startTime"), sheet.getString("dueDate"), sheet.getBoolean("evening"),
        sheet.getString("status") == "someday", writable && !busy && failedAction == null, ::closeDates,
        apply = { menu.command("taskDatesSave", JSONObject().put("revisions", sheet.getJSONObject("revisions")).put("schedule", it)) })
}

@Composable
private fun StatusMenuAction(label: String, enabled: Boolean, onClick: () -> Unit) {
    val c = LocalTheme.current.colors
    val shape = Corners.floatingShape
    Box(Modifier.fade(if (enabled) 1f else 0.5f).fillMaxWidth().heightIn(min = 48.dp).clip(shape).rnBorder(1.dp, c.border, shape)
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


internal const val SWIPE_COMMIT_DP = 96f
private const val SWIPE_RESISTANCE = 0.35f
private const val SWIPE_ZONE = 0.55f

private fun swipeColor(theme: MindwtrTheme, id: String): Color = when (id) {
    "done" -> theme.status("done").text
    "focus" -> theme.star
    "next" -> theme.status("next").text
    "dates" -> theme.status("someday").text
    "restore" -> theme.status("inbox").text
    else -> theme.einkSafe(theme.deleteAction)
}

private fun swipeIcon(action: SwipeAction): ImageVector = when (action.id) {
    "done" -> Lucide.Circle
    "focus" -> if (action.focused) Lucide.StarFilled else Lucide.Star
    "dates" -> Lucide.CalendarDays
    "restore" -> Lucide.RotateCcw
    "next" -> Lucide.ArrowRight
    else -> Lucide.Trash2
}

internal fun swipeOffset(dragged: Float, commit: Float, right: Boolean, left: Boolean): Float {
    if (dragged > 0f && !right || dragged < 0f && !left) return 0f
    val distance = abs(dragged)
    return if (distance <= commit) dragged else (commit + (distance - commit) * SWIPE_RESISTANCE) * sign(dragged)
}

internal fun startsRowSwipe(x: Float, width: Int, rtl: Boolean): Boolean = (if (rtl) width - x else x) in 0f..width * SWIPE_ZONE

/**
 * A row's own sideways swipe. It starts only on the leading part of the row, over the check and the title, and only toward a side
 * that has an action. Every other drag is left for the sidebar.
 */
@Composable
internal fun Modifier.rowSwipe(enabled: Boolean, right: Boolean = true, left: Boolean = true, anywhere: () -> Boolean = { false },
                               onStart: () -> Unit = {}, onStop: (finished: Boolean) -> Unit, onDrag: (Float) -> Unit): Modifier {
    val takesRight by rememberUpdatedState(right)
    val takesLeft by rememberUpdatedState(left)
    val whole by rememberUpdatedState(anywhere)
    val start by rememberUpdatedState(onStart)
    val stop by rememberUpdatedState(onStop)
    val drag by rememberUpdatedState(onDrag)
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    if (!enabled) return this
    return pointerInput(rtl) {
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false)
            if (!whole() && !startsRowSwipe(down.position.x, size.width, rtl)) return@awaitEachGesture
            var first = 0f
            val begun = awaitHorizontalTouchSlopOrCancellation(down.id) { change, over ->
                if (if (over > 0f) takesRight else takesLeft) { change.consume(); first = over }
            } ?: return@awaitEachGesture
            var finished = false
            start()
            try {
                drag(first)
                finished = horizontalDrag(begun.id) { drag(it.positionChange().x); it.consume() }
            } finally {
                stop(finished)
            }
        }
    }
}

internal fun swipeSide(offset: Float, commit: Float): Int = if (offset >= commit) 1 else if (offset <= -commit) -1 else 0

@Composable
private fun SwipeRow(right: SwipeAction?, left: SwipeAction?, run: (SwipeAction) -> Unit, content: @Composable () -> Unit) {
    val commit = with(LocalDensity.current) { SWIPE_COMMIT_DP.dp.toPx() }
    val scope = rememberCoroutineScope()
    val view = LocalView.current
    val moves = motionOn()
    var offset by remember { mutableFloatStateOf(0f) }
    var dragged by remember { mutableFloatStateOf(0f) }
    var armed by remember { mutableIntStateOf(0) }
    var started by remember { mutableStateOf<Pair<SwipeAction?, SwipeAction?>>(null to null) }
    var motion by remember { mutableStateOf<Job?>(null) }
    // Only recompose when the exposed side changes. Translation runs in layout.
    val side by remember { derivedStateOf { offset.compareTo(0f) } }
    fun settle() {
        motion?.cancel()
        if (moves) motion = scope.launch { animate(offset, 0f, animationSpec = Motion.spec(Motion.BASE)) { value, _ -> offset = value } }
        else offset = 0f
    }
    val enabled = right != null || left != null
    if (side != 0 && !enabled) LaunchedEffect(Unit) { settle() }
    Box((if (side != 0) Modifier.clipToBounds() else Modifier).rowSwipe(enabled, right != null, left != null,
        onStart = { motion?.cancel(); dragged = offset; armed = 0; started = right to left },
        onStop = { finished ->
            val action = if (!finished) null else if (armed > 0) right else if (armed < 0) left else null
            val shown = if (armed > 0) started.first else started.second
            settle()
            if (action != null && action == shown) run(action)
        },
    ) { delta ->
        dragged += delta
        offset = swipeOffset(dragged, commit, right != null, left != null)
        val next = swipeSide(offset, commit)
        if (next != armed) { armed = next; view.haptic(Haptic.Threshold) }
    }) {
        (if (side > 0) started.first else if (side < 0) started.second else null)?.let { SwipeBackdrop(it, side > 0, armed != 0) }
        Box(Modifier.absoluteOffset { IntOffset(offset.roundToInt(), 0) }) { content() }
    }
}

@Composable
private fun BoxScope.SwipeBackdrop(action: SwipeAction, right: Boolean, armed: Boolean) {
    val theme = LocalTheme.current
    val color = swipeColor(theme, action.id)
    Box(Modifier.matchParentSize().background(if (armed) color else theme.colors.filterBg).testTag("swipe-${action.id}").padding(horizontal = 24.dp),
        contentAlignment = if (right) AbsoluteAlignment.CenterLeft else AbsoluteAlignment.CenterRight) {
        Icon(swipeIcon(action), null, tint = if (armed) theme.onActionSurface(color) else color, modifier = Modifier.size(22.dp))
    }
}
