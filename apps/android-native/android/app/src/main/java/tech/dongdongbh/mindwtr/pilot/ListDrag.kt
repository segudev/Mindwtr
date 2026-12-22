package tech.dongdongbh.mindwtr.pilot

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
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
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerEventPass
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
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.abs
import kotlin.math.roundToInt

internal class ListDropTargets {
    var locate: ((Offset) -> InsertionPlace?)? = null
    var gap by mutableStateOf<InsertionPlace?>(null)
    fun at(window: Offset) = locate?.invoke(window)
}

internal data class DragActions(val moves: List<CustomAccessibilityAction>, val picked: Boolean?)
internal val LocalDragActions = compositionLocalOf<DragActions?> { null }

internal data class DragEntry<T>(val key: String, val value: T, val row: DropRow?, val task: TaskRow? = null, val temporary: Boolean = false)

internal fun MenuItem.dragRow(list: String): DropRow? {
    val group = json.menuText("dropGroup") ?: json.menuText("groupId") ?: "main"
    return when {
        row != null && !json.getJSONObject("row").optBoolean("readOnly") -> DropRow(key, list, group, row.id)
        type == "heading" || type == "section" -> DropRow(key, list, json.getString("id"))
        else -> null
    }
}

private class Lift<T>(
    val entry: DragEntry<T>, val moving: Set<String>, val ids: Set<String>, val except: Boolean, val count: Int,
    val height: Int, val start: Offset, val top: Int,
) {
    var point by mutableStateOf(start)
    var place by mutableStateOf<InsertionPlace?>(null)
    var moved by mutableStateOf(false)
}

private class Slide(val start: String, val ids: Set<String>, val except: Boolean) {
    var current by mutableStateOf(ids)
}

@Composable
internal fun DropGap(modifier: Modifier = Modifier) {
    val colors = LocalTheme.current.colors
    Spacer(modifier.fillMaxWidth().padding(horizontal = 12.dp).height(5.dp).background(colors.tint, Corners.controlShape))
}

@Composable
internal fun <T> DragList(
    model: InboxViewModel, page: MenuPage?, entries: List<DragEntry<T>>, modifier: Modifier,
    padding: PaddingValues, scroll: LazyListState = rememberLazyListState(),
    before: LazyListScope.() -> Unit = {}, after: LazyListScope.() -> Unit = {},
    content: @Composable (T) -> Unit,
) {
    val menu = model.menu
    val view = LocalView.current
    val density = LocalDensity.current
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    val options = page?.view?.optJSONObject("drag")
    val home = page?.list == "more"
    val manual = home || options?.optBoolean("manual") == true
    val cross = home || options?.optBoolean("cross") == true
    val bulk = page?.bulk
    val except = bulk?.optJSONObject("selectAll") != null
    val selected = remember(bulk) {
        (bulk?.optJSONObject("selectAll")?.optJSONArray("except") ?: bulk?.optJSONArray("selectedIds")).ids().toSet()
    }
    val rows = remember(entries) { entries.mapNotNull { it.row }.associateBy { it.key } }
    val tasks = remember(entries) { entries.mapNotNull { if (it.task != null) it.row?.id else null } }
    val index = remember(entries) { entries.associateBy { it.key } }
    var lift by remember(page) { mutableStateOf<Lift<T>?>(null) }
    var slide by remember(page) { mutableStateOf<Slide?>(null) }
    var pending by remember(page?.view) { mutableStateOf<Pair<Set<String>, InsertionPlace>?>(null) }
    val dragging = lift
    val selecting = slide
    val external = remember { ListDropTargets() }
    var coordinates by remember { mutableStateOf<LayoutCoordinates?>(null) }
    val list = page?.list.orEmpty()
    val edge = with(density) { 64.dp.toPx() }
    val bottom = with(density) { padding.calculateBottomPadding().toPx() }
    val step = with(density) { 14.dp.toPx() }
    fun bounds() = scroll.layoutInfo.visibleItemsInfo.mapNotNull { info ->
        rows[info.key]?.let { RowBounds(it, info.offset, info.size) }
    }
    fun pick(row: DropRow) = bulk != null && (row.id in selected) != except
    fun carry(entry: DragEntry<T>, start: Offset, top: Int, height: Int): Lift<T> {
        val row = entry.row!!
        val stack = pick(row)
        val ids = if (stack) selected else setOf(row.id!!)
        val moving = rows.values.filter { it.list == row.list && it.id != null &&
            (if (stack) pick(it) else it.key == row.key) }.mapTo(mutableSetOf()) { it.key }
        return Lift(entry, moving, ids, stack && except, if (stack) bulk!!.getInt("selectedCount") else 1, height, start, top)
    }
    fun allowed(item: Lift<T>, target: InsertionPlace): Boolean {
        val source = item.entry.row!!
        if (target.key in item.moving || source.list != target.list) return false
        return if (source.group == target.group) manual || item.count > 1 else cross
    }
    fun update(item: Lift<T>) {
        val place = insertionAt(bounds(), item.point.y, item.entry.row!!.list) ?: return
        if (allowed(item, place)) item.place = place
    }
    fun drop(item: Lift<T>, place: InsertionPlace) {
        if (!menu.idle || page == null || !allowed(item, place)) return
        val position = place.id?.let { JSONObject().put("id", it).put("edge", if (place.after) "after" else "before") } ?: "start"
        val input = JSONObject().put("revision", page.revision).put("list", place.list).put("group", place.group)
            .put("ids", JSONArray(if (item.except) emptySet<String>() else item.ids)).put("position", position)
        if (item.except) input.put("except", JSONArray(item.ids))
        pending = item.moving to place
        view.haptic(Haptic.Drop)
        menu.command("listDrop", input)
    }
    val currentLocate by rememberUpdatedState<(Offset) -> InsertionPlace?> { window ->
        coordinates?.takeIf { it.isAttached }?.let { layout ->
            val local = layout.windowToLocal(window)
            if (local.x in 0f..layout.size.width.toFloat() && local.y in 0f..layout.size.height.toFloat())
                insertionAt(bounds(), local.y, if (home) "projects" else list) else null
        }
    }
    DisposableEffect(external) {
        external.locate = { currentLocate(it) }
        model.listDropTargets = external
        onDispose {
            external.locate = null
            if (model.listDropTargets === external) model.listDropTargets = null
        }
    }
    BackHandler(enabled = dragging != null || selecting != null) { lift = null; slide = null }
    LaunchedEffect(dragging) {
        val item = dragging ?: return@LaunchedEffect
        while (true) {
            withFrameNanos { }
            if (!item.moved) continue
            val y = item.point.y
            val end = scroll.layoutInfo.viewportEndOffset - bottom
            val distance = when {
                y < edge -> y - edge
                y > end - edge -> y - end + edge
                else -> 0f
            }
            if (distance != 0f && scroll.scrollBy(step * (distance / edge).coerceIn(-1f, 1f)) != 0f) update(item)
        }
    }
    val input = Modifier.pointerInput(page, entries, rtl) {
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
            if (down.isConsumed || !menu.idle || model.taskCard.open != null || pending != null) return@awaitEachGesture
            val info = scroll.layoutInfo.visibleItemsInfo.firstOrNull { down.position.y >= it.offset && down.position.y < it.offset + it.size }
                ?: return@awaitEachGesture
            val entry = index[info.key] ?: return@awaitEachGesture
            val row = entry.row ?: return@awaitEachGesture
            if (row.id == null || entry.task?.let { model.finished.ticked(it) } != null) return@awaitEachGesture
            val circle = bulk != null && entry.task != null && (if (rtl) size.width - down.position.x else down.position.x) <= 64.dp.toPx()
            val slop = viewConfiguration.touchSlop
            try {
                val early = withTimeoutOrNull(viewConfiguration.longPressTimeoutMillis) {
                    var stop = false
                    while (!stop) {
                        val event = awaitPointerEvent(PointerEventPass.Initial)
                        val change = event.changes.singleOrNull()
                        if (change == null || !change.pressed || change.isConsumed) stop = true
                        else {
                            val delta = change.position - down.position
                            if (delta.getDistance() > slop) {
                                if (circle && abs(delta.y) > abs(delta.x)) {
                                    slide = Slide(row.id, selected, except)
                                    change.consume()
                                }
                                stop = true
                            }
                        }
                    }
                    true
                }
                if (early == true && slide == null) return@awaitEachGesture
                if (slide == null) {
                    if (!manual && !cross) return@awaitEachGesture
                    lift = carry(entry, down.position, info.offset, info.size)
                    view.haptic(Haptic.Lift)
                }
                while (true) {
                    val event = awaitPointerEvent(PointerEventPass.Initial)
                    val change = event.changes.singleOrNull() ?: break
                    if (change.isConsumed) break
                    change.consume()
                    val range = slide
                    val item = lift
                    if (range == null && item == null) break
                    if (range != null) {
                        val hit = bounds().firstOrNull { change.position.y >= it.top && change.position.y < it.top + it.height }?.row
                        hit?.id?.let { range.current = slideIds(tasks, range.start, it, range.ids, range.except) }
                    } else if (item != null) {
                        item.point = change.position
                        if ((item.point - item.start).getDistance() > slop) item.moved = true
                        if (item.moved) update(item)
                    }
                    if (!change.pressed) {
                        if (range != null) menu.slideSelection(range.current, range.except)
                        else if (item != null && item.moved) item.place?.let { drop(item, it) }
                        else if (entry.task != null) menu.bulkTap(row.id)
                        break
                    }
                }
            } finally { lift = null; slide = null }
        }
    }
    val place = dragging?.place ?: pending?.second
    val moving = dragging?.moving ?: pending?.first.orEmpty()
    val shown = remember(entries, dragging, place, moving, external.gap) {
        val base = entries.filter { !it.temporary || dragging != null || place?.group == it.row?.group || external.gap != null }
        val ordered = if (place == null) base else placedRows(base, moving, place) { it.row }
        if (dragging == null) ordered else ordered.filter { (it.key !in moving || it.key == dragging.entry.key) &&
            (dragging.entry.row?.childList == null || it.row?.list != dragging.entry.row.childList) }
    }
    val colors = LocalTheme.current.colors
    val animated = motionOn()
    Box(modifier.onGloballyPositioned { coordinates = it }.then(input)) {
        LazyColumn(Modifier.fillMaxSize(), scroll, contentPadding = padding) {
            before()
            items(shown, key = { it.key }) { entry ->
                val row = entry.row
                val gap = external.gap?.takeIf { it.key == entry.key }
                val actions = remember(page, entries, entry) {
                    buildList {
                        if (row?.id == null || !manual && !cross) return@buildList
                        val item = carry(entry, Offset.Zero, 0, 0)
                        val peers = rows.values.filter { it.list == row.list && it.id != null && (it.key == row.key || it.key !in item.moving) }
                        val at = peers.indexOf(row)
                        fun move(label: String, target: DropRow, after: Boolean) {
                            val destination = InsertionPlace(row.list, target.group, target.id, after, target.key)
                            if (allowed(item, destination)) add(CustomAccessibilityAction(label) { drop(item, destination); true })
                        }
                        peers.getOrNull(at - 1)?.let { move(t("things.moveUp"), it, false) }
                        peers.getOrNull(at + 1)?.let { move(t("things.moveDown"), it, true) }
                        if (row.list == "projects") add(CustomAccessibilityAction(t("things.moveArea")) { model.openAreaMove(row.id); true })
                        entry.task?.let { task ->
                            add(CustomAccessibilityAction(t("things.move")) { model.openDestination(task); true })
                            add(CustomAccessibilityAction(t("things.when")) { model.openDates(task); true })
                        }
                    }
                }
                val actionModifier = if (entry.task == null && actions.isNotEmpty()) Modifier.semantics { customActions = actions } else Modifier
                androidx.compose.foundation.layout.Column(rowMotion().then(actionModifier)) {
                    if (gap?.after == false) DropGap()
                    if (entry.key == dragging?.entry?.key) {
                        Box(Modifier.fillMaxWidth().height(with(density) { dragging.height.toDp() }), contentAlignment = Alignment.Center) {
                            if (dragging.moved) DropGap()
                        }
                    } else {
                        val picked = selecting?.let { (row?.id in it.current) != it.except }
                        val drag = if (entry.task != null && row != null && (manual || cross)) DragActions(actions, picked) else null
                        CompositionLocalProvider(LocalDragActions provides drag) { content(entry.value) }
                    }
                    if (gap?.after == true) DropGap()
                }
            }
            after()
        }
        if (dragging != null) {
            val progress = rememberProgress(true)
            Box(Modifier.fillMaxWidth().offset {
                val delta = dragging.point - dragging.start
                IntOffset((if (rtl) -delta.x else delta.x).roundToInt(), dragging.top + delta.y.roundToInt())
            }.padding(horizontal = 6.dp).graphicsLayer {
                shape = Corners.controlShape
                clip = true
                shadowElevation = 8.dp.toPx()
                if (animated) { scaleX = 1f + .012f * progress(); scaleY = scaleX }
            }.background(colors.bg).clearAndSetSemantics { }) {
                content(dragging.entry.value)
                if (dragging.count > 1) Text(dragging.count.toString(), style = sectionLabelStyle, color = colors.onTint,
                    modifier = Modifier.align(Alignment.TopEnd).background(colors.tint, Corners.controlShape).padding(horizontal = 8.dp, vertical = 4.dp))
            }
        }
    }
}
