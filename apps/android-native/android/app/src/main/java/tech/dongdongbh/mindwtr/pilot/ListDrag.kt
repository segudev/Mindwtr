package tech.dongdongbh.mindwtr.pilot

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.animate
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.calculateEndPadding
import androidx.compose.foundation.layout.calculateStartPadding
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.input.pointer.AwaitPointerEventScope
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerInputChange
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.util.lerp
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.abs

internal data class PlusPlace(val place: InsertionPlace, val exact: Boolean, val heading: Boolean, val revision: String)

internal class ListDropTargets(private val scroll: LazyListState) {
    var locate: ((Offset) -> PlusPlace?)? = null
    var gap by mutableStateOf<PlusPlace?>(null); private set
    fun at(window: Offset) = locate?.invoke(window)
    fun aim(next: PlusPlace?) {
        if (gap == next) return
        gap = next
        if (next?.exact == true) scroll.requestScrollToItem(scroll.firstVisibleItemIndex, scroll.firstVisibleItemScrollOffset)
    }
}

internal data class DragActions(
    val steps: List<CustomAccessibilityAction> = emptyList(),
    val moves: List<CustomAccessibilityAction> = emptyList(),
    val picked: Boolean? = null,
    val hold: () -> Unit = {},
)
internal val LocalDragActions = compositionLocalOf<DragActions?> { null }

// The row in the hand: the lifted card behind it paints its background.
internal val LocalLifted = compositionLocalOf { false }

@Composable
internal fun Modifier.dragActions(): Modifier {
    val moves = LocalDragActions.current?.moves.orEmpty()
    return if (moves.isEmpty()) this else semantics { customActions = moves }
}

internal data class DragEntry<T>(
    val key: String, val value: T, val row: DropRow?, val task: TaskRow? = null, val temporary: Boolean = false, val revision: String? = task?.taskRevision,
) {
    val seen: Any get() = row to revision
}

internal class DragSource(
    val version: Any, val revision: String, val list: String, val manual: Boolean, val cross: Boolean, val bulk: JSONObject? = null,
    val create: Set<String> = emptySet(), val select: (String) -> Unit = {}, val slide: (Set<String>, Boolean) -> Unit = { _, _ -> },
) {
    val movable = manual || cross
    val except = bulk?.optJSONObject("selectAll") != null
    val selected = (bulk?.optJSONObject("selectAll")?.optJSONArray("except") ?: bulk?.optJSONArray("selectedIds")).ids().toSet()
    fun picked(row: DropRow) = bulk != null && (row.id in selected) != except
}

internal fun JSONObject?.creates() = this?.optJSONArray("create").ids().toSet()

internal fun MenuModel.dragSource(page: MenuPage, list: String = page.list): DragSource {
    val drag = page.view.optJSONObject("drag")
    return DragSource(page.view, page.revision, list, drag?.optBoolean("manual") == true, drag?.optBoolean("cross") == true, page.bulk, drag.creates(), ::bulkTap, ::slideSelection)
}

internal fun MenuItem.dragRow(list: String): DropRow? {
    val group = json.menuText("dropGroup") ?: json.menuText("groupId") ?: "main"
    return when {
        row != null && !json.getJSONObject("row").optBoolean("readOnly") -> DropRow(key, list, group, row.id)
        type == "heading" || type == "section" -> DropRow(key, list, json.getString("id"))
        else -> null
    }
}

private class Lift<T>(
    val entry: DragEntry<T>, val row: DropRow, val moving: Set<String>, val ids: Set<String>, val except: Boolean, val count: Int,
    val seen: Map<String, Any?>, val revision: String,
    val height: Int = 0, val start: Offset = Offset.Zero, val top: Int = 0, val ahead: Int = 0,
) {
    var point by mutableStateOf(start)
    var place by mutableStateOf<InsertionPlace?>(null)
    var moved by mutableStateOf(false)
    var released by mutableStateOf(false)
    var raised by mutableFloatStateOf(0f)
    var settled by mutableFloatStateOf(0f)
    val y get() = top + point.y - start.y
}

private class Slide(val source: DragSource, val start: String) {
    var point = Offset.Zero
    var current by mutableStateOf(source.selected)
    var released by mutableStateOf(false)
}

private class Sent(val version: Any, val moving: Set<String>, val place: InsertionPlace)

private class ListDrag<T>(val menu: MenuModel, val scroll: LazyListState) {
    val targets = ListDropTargets(scroll)
    /** The finger went down on a row's circle, whose long press opens the status menu instead of lifting the row. */
    var held = false
    val hold = { held = true }
    var source: DragSource? = null
    var entries = emptyList<DragEntry<T>>()
        set(next) {
            if (field === next) return
            field = next
            byKey = next.associateBy { it.key }
            rows = next.mapNotNull { it.row }
            tasks = next.mapNotNull { if (it.task != null) it.row?.id else null }
        }
    var byKey = emptyMap<String, DragEntry<T>>(); private set
    var rows = emptyList<DropRow>(); private set
    private var tasks = emptyList<String>()

    var lift by mutableStateOf<Lift<T>?>(null)
    private var sliding by mutableStateOf<Slide?>(null)
    private var sent by mutableStateOf<Sent?>(null)
    var slide
        get() = sliding?.takeIf { !it.released || it.source.bulk === source?.bulk }
        set(value) { sliding = value }
    val pending get() = sent?.takeIf { it.version === source?.version }

    fun free(model: InboxViewModel) = menu.idle && model.taskCard.open == null && pending == null && lift == null && slide == null

    fun visible() = scroll.layoutInfo.run {
        visibleItemsInfo.mapNotNull { info -> byKey[info.key]?.row?.let { RowBounds(it, info.offset - viewportStartOffset, info.size) } }
    }

    /** [visible], with the rows that take no drop at all, like logged to-dos. */
    private fun bounds() = scroll.layoutInfo.run {
        visibleItemsInfo.mapNotNull { info -> byKey[info.key]?.let { RowBounds(it.row ?: DropRow(it.key, "", ""), info.offset - viewportStartOffset, info.size) } }
    }

    fun topOf(key: String) = scroll.layoutInfo.run { visibleItemsInfo.firstOrNull { it.key == key }?.let { it.offset - viewportStartOffset } }

    fun place(y: Float, list: String) = insertionAt(visible(), y, list)

    fun plusPlace(y: Float, margin: Boolean): PlusPlace? {
        val source = source?.takeIf { it.create.isNotEmpty() && lift == null && slide == null && pending == null } ?: return null
        val current = targets.gap?.takeIf { it.place.key.isEmpty() || it.place.key in byKey }
        val shown = scroll.layoutInfo.visibleItemsInfo
        val local = y + scroll.layoutInfo.viewportStartOffset
        val heading = margin && source.manual && source.list.startsWith("project:")
        val place = when {
            current != null && shown.any { it.key == GAP && local >= it.offset && local < it.offset + it.size } -> current.place
            shown.isNotEmpty() && local >= shown.last().run { offset + size } ->
                endPlace(entries.filter { !it.temporary }.mapNotNull { it.row }.ifEmpty { rows.take(1) }, source.list)
            else -> place(y, source.list)
        }?.takeIf { it.group in source.create } ?: return null
        val kept = current?.place?.takeIf {
            if (source.manual) sameSlot(rows, it, place) else it.list == place.list && it.group == place.group
        } ?: place
        return PlusPlace(kept, source.manual, heading, source.revision)
    }

    private fun stacked(entry: DragEntry<T>, row: DropRow) = entry.task != null && source!!.picked(row)

    private fun carried(entry: DragEntry<T>, row: DropRow): List<DropRow> =
        if (stacked(entry, row)) rows.filter { it.list == row.list && it.id != null && source!!.picked(it) } else listOf(row)

    fun carry(entry: DragEntry<T>, row: DropRow, start: Offset = Offset.Zero): Lift<T> {
        val source = source!!
        val moving = carried(entry, row)
        val except = stacked(entry, row) && source.except
        val ids = if (except) source.selected else moving.mapNotNullTo(LinkedHashSet()) { it.id }
        val info = scroll.layoutInfo.visibleItemsInfo.firstOrNull { it.key == entry.key }
        return Lift(entry, row, moving.mapTo(HashSet()) { it.key }, ids, except, if (except) source.bulk!!.getInt("selectedCount") else ids.size,
            moving.associate { it.key to byKey[it.key]?.seen }, source.revision, info?.size ?: 0, start, topOf(entry.key) ?: 0, (info?.index ?: 0) - shown().indexOfFirst { it.key == entry.key })
    }

    fun blockedSelection(entry: DragEntry<T>, row: DropRow): Boolean {
        if (!stacked(entry, row)) return false
        val from = source!!
        val message = when {
            mixedSelection(entries, row.list, from::picked) -> "things.moveMixed"
            !from.except && incompleteSelection(entries, from.selected) -> "things.dropFailed"
            else -> return false
        }
        menu.shell.showToast(null, t(message), "error")
        return true
    }

    /** Select All also moves rows that are not loaded, so only an unchanged list is known to be what the user saw. */
    fun unchanged(item: Lift<T>) = liftHolds(item.seen, byKey) && (!item.except || item.revision == source?.revision)

    private fun allowed(row: DropRow, moving: Set<String>, target: InsertionPlace) =
        source?.allows(row, moving, target, byKey[row.key]?.task != null) == true

    private fun put(item: Lift<T>, place: InsertionPlace?) {
        if (item.place == place) return
        item.place = place
        scroll.requestScrollToItem(scroll.firstVisibleItemIndex, scroll.firstVisibleItemScrollOffset)
    }

    fun follow(item: Lift<T>) {
        put(item, followedPlace(bounds(), item.y, item.height, topOf(item.entry.key), item.row.list, item.moving, item.place?.takeIf { it.holds(rows) }) {
            allowed(item.row, item.moving, it)
        })
    }

    fun follow(range: Slide): Boolean {
        val id = visible().firstOrNull { range.point.y >= it.top && range.point.y < it.top + it.height }?.row?.id ?: return false
        val next = slideIds(tasks, range.start, id, range.source.selected, range.source.except)
        if (next == range.current) return false
        range.current = next
        return true
    }

    fun beginMove(item: Lift<T>) {
        item.moved = true
        keepInPlace(item)
    }

    fun cancel(item: Lift<T>) {
        put(item, null)
        release(item)
    }

    fun release(item: Lift<T>) {
        if (!item.moved) { lift = null; return }
        item.released = true
        keepInPlace(item)
    }

    private fun keepInPlace(item: Lift<T>) {
        if (item.row.childList == null) return
        val at = shown().indexOfFirst { it.key == item.entry.key }
        val top = topOf(item.entry.key) ?: item.y.toInt()
        if (at >= 0) scroll.requestScrollToItem(item.ahead + at, -(top + scroll.layoutInfo.viewportStartOffset))
    }

    fun drop(item: Lift<T>, place: InsertionPlace) {
        val source = source ?: return
        if (!unchanged(item) || !place.holds(rows) || !allowed(item.row, item.moving, place)) return
        val position = place.id?.let { JSONObject().put("id", it).put("edge", if (place.after) "after" else "before") } ?: "start"
        val input = JSONObject().put("revision", source.revision).put("list", place.list).put("group", place.group)
            .put("ids", JSONArray(if (item.except) emptySet<String>() else item.ids)).put("position", position)
        if (item.except) input.put("except", JSONArray(item.ids))
        sent = Sent(source.version, item.moving, place)
        queuedDrop(menu::whenIdle, { menu.idle }, failed = {
            sent = null
            menu.shell.showToast(null, t("things.dropFailed"), "error")
        }) { menu.command("listDrop", input) }
    }

    fun shown(plus: Boolean = false): List<DragEntry<T>> {
        val item = lift?.takeIf { it.moved }
        val held = item?.takeIf { !it.released }
        val place = if (held != null) held.place else pending?.place
        val moving = held?.moving ?: pending?.moving.orEmpty()
        val present = entries.filter { !it.temporary || it.key == place?.key || plus && it.row?.groupIn(source?.list.orEmpty()) in source?.create.orEmpty() || held != null && it.row?.groupIn(held.row.list) != null }
        val ordered = if (place == null) present else placedRows(present, moving, place) { it.row }
        if (item == null) return ordered
        val folded = held?.row?.childList
        val groups = if (folded == null) emptySet() else rows.mapNotNullTo(HashSet()) { row -> row.childGroup.takeIf { row.childList == folded } }
        return ordered.filter { (it.key !in item.moving || it.key == item.entry.key) &&
            (folded == null || it.row?.list != folded || it.row.group !in groups) }
    }

    fun moves(model: InboxViewModel, entry: DragEntry<T>): DragActions {
        val row = entry.row ?: return DragActions()
        val id = row.id ?: return DragActions()
        val source = source!!
        val moving = carried(entry, row).mapTo(HashSet()) { it.key }
        val steps = source.rowSteps(rows, row, moving, task = entry.task != null) { place ->
            val current = this.source
            if (!free(model) || current == null || current.version != source.version || current.bulk !== source.bulk ||
                byKey[entry.key]?.seen != entry.seen || entry.task?.let { model.finished.ticked(it) } != null || blockedSelection(entry, row)) false
            else {
                drop(carry(entry, row), place)
                true
            }
        }
        val moves = buildList {
            addAll(steps)
            if (row.key.startsWith("project:")) add(CustomAccessibilityAction(t("things.moveArea")) { model.openAreaMove(id); true })
            if (entry.task != null && source.manual && source.bulk == null && row.list == source.list && row.list.startsWith("project:") && row.group in source.create)
                add(CustomAccessibilityAction(t("things.newHeadingAbove")) {
                    model.openPlacedHeading(row.list.removePrefix("project:"), placeRequest(row.list, source.revision, row.group, id, false))
                    true
                })
            entry.task?.let { task ->
                add(CustomAccessibilityAction(t("things.move")) { model.openDestination(task); true })
                add(CustomAccessibilityAction(t("things.when")) { model.openDates(task); true })
            }
        }
        return DragActions(steps, moves)
    }
}

private fun DragSource.allows(row: DropRow, moving: Set<String>, target: InsertionPlace, task: Boolean) = when {
    row.list != target.list || target.key in moving -> false
    row.group == target.group -> !task || manual || moving.size > 1
    else -> !task || cross
}

internal fun DragSource.rowSteps(
    rows: List<DropRow>, row: DropRow, moving: Set<String>, task: Boolean,
    label: (String) -> String = ::t, move: (InsertionPlace) -> Boolean,
): List<CustomAccessibilityAction> = buildList {
    for ((key, down) in listOf("things.moveUp" to false, "things.moveDown" to true)) {
        val place = neighbourPlace(rows, row, moving, down, !task || manual)?.takeIf { allows(row, moving, it, task) } ?: continue
        add(CustomAccessibilityAction(label(key)) { move(place) })
    }
}

internal val PointerInputChange.cancelled get() = !pressed && isConsumed

internal suspend fun AwaitPointerEventScope.swallowGesture() {
    do {
        val event = awaitPointerEvent(PointerEventPass.Initial)
        event.changes.forEach { it.consume() }
    } while (event.changes.any { it.pressed })
}

private const val GAP = "gap"

@Composable
private fun PlusGap(heading: Boolean) {
    val colors = LocalTheme.current.colors
    Box(Modifier.fillMaxWidth().height(44.dp).clearAndSetSemantics { }, contentAlignment = Alignment.CenterStart) {
        if (!heading) DropGap()
        else Column(Modifier.fillMaxWidth().padding(end = 12.dp)) {
            Text(t("things.newHeading"), style = sectionLabelStyle.compact(), color = colors.text)
            Spacer(Modifier.padding(top = 4.dp).fillMaxWidth().height(2.dp).background(colors.tint))
        }
    }
}

@Composable
internal fun DropGap(modifier: Modifier = Modifier) {
    val colors = LocalTheme.current.colors
    Spacer(modifier.fillMaxWidth().padding(horizontal = 24.dp).height(2.dp).background(colors.tint, Corners.controlShape))
}

@Composable
internal fun <T> DragList(
    model: InboxViewModel, source: DragSource?, entries: List<DragEntry<T>>, modifier: Modifier,
    padding: PaddingValues, scroll: LazyListState = rememberLazyListState(),
    before: LazyListScope.() -> Unit = {}, after: LazyListScope.() -> Unit = {},
    content: @Composable (T) -> Unit,
) {
    val menu = model.menu
    val view = LocalView.current
    val density = LocalDensity.current
    val direction = LocalLayoutDirection.current
    val rtl = direction == LayoutDirection.Rtl
    val animated = motionOn()
    val drag = remember(menu, scroll) { ListDrag<T>(menu, scroll) }
    drag.source = source
    drag.entries = entries
    val item = drag.lift
    val slide = drag.slide
    val coordinates = remember { arrayOfNulls<LayoutCoordinates>(1) }
    val startPadding = padding.calculateStartPadding(direction)
    val endPadding = padding.calculateEndPadding(direction)

    val plus = model.plus.held?.takeIf { !it.released }
    fun local(window: Offset): Offset? {
        val layout = coordinates[0]?.takeIf { it.isAttached } ?: return null
        return layout.windowToLocal(window).takeIf { it.x in 0f..layout.size.width.toFloat() && it.y in 0f..layout.size.height.toFloat() }
    }

    val margin = with(density) { startPadding.toPx() + 28.dp.toPx() }
    val stay = with(density) { 12.dp.toPx() }
    DisposableEffect(drag, rtl, margin) {
        val targets = drag.targets
        targets.locate = locate@{ window ->
            val point = local(window) ?: return@locate null
            val start = if (rtl) coordinates[0]!!.size.width - point.x else point.x
            drag.plusPlace(point.y, start < margin + if (targets.gap?.heading == true) stay else 0f)
        }
        model.listDropTargets = targets
        onDispose {
            targets.locate = null
            if (model.listDropTargets === targets) model.listDropTargets = null
        }
    }
    BackHandler(enabled = item?.released == false || slide?.released == false) {
        drag.lift?.let(drag::cancel)
        drag.slide = null
    }
    if (plus != null) LaunchedEffect(plus, entries) {
        repeat(2) {
            withFrameNanos { }
            model.plus.follow()
        }
    }
    if (plus != null) LaunchedEffect(plus) { if (!scroll.canScrollBackward) scroll.requestScrollToItem(0) }
    if (item != null && item.entry.key !in drag.byKey) LaunchedEffect(item) { drag.lift = null }
    if (item?.released == false) LaunchedEffect(item, source?.version, entries) {
        if (!drag.unchanged(item)) return@LaunchedEffect drag.cancel(item)
        repeat(2) {
            withFrameNanos { }
            if (item.moved && !item.released) drag.follow(item)
        }
    }
    if (item != null) LaunchedEffect(item, item.released) {
        val spec = Motion.spec<Float>(if (item.released) Motion.BASE else Motion.FAST)
        if (!item.released) {
            if (animated) animate(0f, 1f, animationSpec = spec) { value, _ -> item.raised = value } else item.raised = 1f
        } else {
            if (animated) animate(0f, 1f, animationSpec = spec) { value, _ -> item.settled = value }
            if (drag.lift === item) drag.lift = null
        }
    }
    val edge = with(density) { 64.dp.toPx() }
    val covered = with(density) { padding.calculateBottomPadding().toPx() }
    val speed = with(density) { 840.dp.toPx() }
    LaunchedEffect(item, slide, plus) {
        if (item == null && slide == null && plus == null) return@LaunchedEffect
        var above = false
        var last = withFrameNanos { it }
        while (item?.released != true && slide?.released != true) {
            val now = withFrameNanos { it }
            val end = scroll.layoutInfo.viewportSize.height - covered
            val y = when {
                plus != null -> plus.takeIf { it.dock == null }?.let { local(it.point) }?.y?.takeIf { it < end }
                    ?.also { if (it < end - edge) above = true }?.takeIf { above }
                slide != null -> slide.point.y
                item!!.moved -> item.point.y
                else -> null
            }
            val distance = when {
                y == null -> 0f
                y < edge -> y - edge
                y > end - edge -> y - end + edge
                else -> 0f
            }
            val step = speed * (now - last) / 1_000_000_000f * (distance / edge).coerceIn(-1f, 1f)
            last = now
            if (step == 0f || scroll.scrollBy(step) == 0f) continue
            when {
                plus != null -> model.plus.follow()
                slide != null -> drag.follow(slide)
                else -> drag.follow(item!!)
            }
        }
    }
    val input = Modifier.pointerInput(drag, rtl, startPadding) {
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
            drag.held = false
            val from = drag.source
            if (from == null || down.isConsumed || !drag.free(model)) return@awaitEachGesture
            val hit = drag.visible().firstOrNull { down.position.y >= it.top && down.position.y < it.top + it.height } ?: return@awaitEachGesture
            val entry = drag.byKey[hit.row.key] ?: return@awaitEachGesture
            val id = hit.row.id ?: return@awaitEachGesture
            if (entry.task?.let { model.finished.ticked(it) } != null) return@awaitEachGesture
            val inset = (if (rtl) size.width - down.position.x else down.position.x) - startPadding.toPx()
            val circle = from.bulk != null && entry.task != null && inset <= 64.dp.toPx()
            val slop = viewConfiguration.touchSlop
            var range: Slide? = null
            val ended = withTimeoutOrNull(viewConfiguration.longPressTimeoutMillis) {
                while (true) {
                    val change = awaitPointerEvent(PointerEventPass.Initial).changes.singleOrNull()
                    if (change == null || !change.pressed || change.isConsumed) break
                    val delta = change.position - down.position
                    if (delta.getDistance() <= slop) continue
                    if (circle && abs(delta.y) > abs(delta.x)) {
                        range = Slide(from, id).also { it.point = change.position }
                        change.consume()
                    }
                    break
                }
                true
            }
            val sliding = range
            if (sliding == null && (ended != null || drag.held)) return@awaitEachGesture
            if (sliding == null && !from.movable) {
                // The long press selected the row: the rest of the gesture must not scroll or pull to search.
                if (entry.task != null) while (true) {
                    val change = awaitPointerEvent(PointerEventPass.Initial).changes.singleOrNull() ?: break
                    if (!change.pressed) break
                    if ((change.position - down.position).getDistance() > slop) change.consume()
                }
                return@awaitEachGesture
            }
            if (sliding == null && drag.blockedSelection(entry, hit.row)) return@awaitEachGesture swallowGesture()
            val item = if (sliding == null) drag.carry(entry, hit.row, down.position) else null
            drag.lift = item
            drag.slide = sliding
            view.haptic(if (item != null) Haptic.Lift else Haptic.Threshold)
            try {
                while (true) {
                    val event = awaitPointerEvent(PointerEventPass.Initial)
                    val change = event.changes.singleOrNull()
                    val cancelled = change?.cancelled == true
                    event.changes.forEach { it.consume() }
                    if (cancelled) break
                    val held = if (item != null) drag.lift === item && !item.released else drag.slide === sliding
                    if (change == null || !held) {
                        if (event.changes.any { it.pressed }) swallowGesture()
                        break
                    }
                    if (sliding != null) {
                        sliding.point = change.position
                        if (drag.follow(sliding)) view.haptic(Haptic.Threshold)
                    } else if (item != null) {
                        item.point = change.position
                        if (!item.moved && (item.point - item.start).getDistance() > slop) drag.beginMove(item)
                        else if (item.moved) drag.follow(item)
                    }
                    if (change.pressed) continue
                    if (sliding != null) {
                        sliding.released = true
                        from.slide(sliding.current, from.except)
                    } else if (item != null) {
                        val place = item.place
                        if (!item.moved && entry.task != null) from.select(id)
                        if (item.moved && place != null) {
                            view.haptic(Haptic.Drop)
                            drag.drop(item, place)
                        }
                        drag.release(item)
                    }
                    break
                }
            } finally {
                if (item != null && drag.lift === item && !item.released) drag.cancel(item)
                if (sliding != null && drag.slide === sliding && !sliding.released) drag.slide = null
            }
        }
    }
    val gap = drag.targets.gap
    val listed = remember(entries, item, item?.moved, item?.released, item?.place, drag.pending, plus != null, source?.create) { drag.shown(plus != null) }
    val shown: List<DragEntry<T>?> = remember(listed, gap) {
        val place = gap?.takeIf { it.exact }?.place ?: return@remember listed
        val at = listed.indexOfFirst { it.key == place.key }
        val index = if (at < 0) listed.size else if (place.after) at + 1 else at
        listed.take(index) + null + listed.drop(index)
    }
    val theme = LocalTheme.current
    val colors = theme.colors
    Box(modifier.onGloballyPositioned { coordinates[0] = it }.then(input)) {
        LazyColumn(Modifier.fillMaxSize(), scroll, contentPadding = padding) {
            before()
            items(shown, key = { it?.key ?: GAP }) { entry ->
                if (entry == null) return@items Box(rowMotion()) { PlusGap(gap?.heading == true) }
                val row = entry.row
                Column(rowMotion().drawWithContent {
                    drawContent()
                    val group = drag.targets.gap?.takeIf { !it.exact }?.place ?: return@drawWithContent
                    if (row?.groupIn(group.list) == group.group) drawRect(theme.tintWash)
                }) {
                    if (item != null && entry.key == item.entry.key) {
                        Spacer(Modifier.fillMaxWidth().height(with(density) { item.height.toDp() }))
                    } else {
                        val actions = remember(source?.version, source?.bulk, source?.manual, source?.cross, entries, entry) { if (source?.movable == true) drag.moves(model, entry) else DragActions() }
                        val picked by remember(slide, row?.id) { derivedStateOf { slide?.let { (row?.id in it.current) != it.source.except } } }
                        CompositionLocalProvider(LocalDragActions provides if (row?.id != null && (source?.movable == true || slide != null)) actions.copy(picked = picked, hold = drag.hold) else null) {
                            content(entry.value)
                        }
                    }
                }
            }
            after()
        }
        if (item != null) Box(Modifier.fillMaxWidth().padding(start = startPadding, end = endPadding).graphicsLayer {
            val lifted = item.raised * (1f - item.settled)
            translationX = (item.point.x - item.start.x) * (1f - item.settled)
            translationY = lerp(item.y, drag.topOf(item.entry.key)?.toFloat() ?: item.y, item.settled)
            scaleX = 1f + .012f * lifted
            scaleY = scaleX
            shape = Corners.controlShape
            shadowElevation = 8.dp.toPx() * lifted
        }.drawBehind {
            if (item.count < 2) return@drawBehind
            val corner = CornerRadius(8.dp.toPx())
            val offset = Offset(4.dp.toPx(), 4.dp.toPx() * (1f - item.settled))
            drawRoundRect(colors.cardBg, offset, Size(size.width - 2 * offset.x, size.height), corner)
            drawRoundRect(colors.border, offset, Size(size.width - 2 * offset.x, size.height), corner, Stroke(1.dp.toPx()))
        }.drawBehind {
            val lifted = item.raised * (1f - item.settled)
            val corner = CornerRadius(Corners.control.toPx())
            drawRoundRect(lerp(colors.bg, if (theme.isDark) colors.filterBg else colors.cardBg, lifted), cornerRadius = corner)
            drawRoundRect(colors.border, cornerRadius = corner, style = Stroke(1.dp.toPx()), alpha = lifted)
        }.clearAndSetSemantics { }) {
            CompositionLocalProvider(LocalLifted provides true) { content(item.entry.value) }
            if (item.count > 1) Text(item.count.toString(), style = sectionLabelStyle, color = colors.onTint,
                modifier = Modifier.align(Alignment.TopEnd).background(colors.tint, Corners.controlShape).padding(horizontal = 8.dp, vertical = 4.dp))
        }
    }
}
