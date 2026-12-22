package tech.dongdongbh.mindwtr.pilot

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.animate
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.AbsoluteAlignment
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.lerp
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.dp
import org.json.JSONObject

internal class HeldPlus(val from: Rect, val shape: Shape, val start: Offset) {
    var point by mutableStateOf(start)
    var dock by mutableStateOf<String?>(null)
    var released by mutableStateOf(false)
    var placed = false
    var raised by mutableFloatStateOf(0f)
    var settled by mutableFloatStateOf(0f)
}

internal class PlusDrag(private val model: InboxViewModel) {
    var held by mutableStateOf<HeldPlus?>(null)
    private val docks = HashMap<String, LayoutCoordinates>()

    fun dock(name: String, bounds: LayoutCoordinates?) { if (bounds == null) docks.remove(name) else docks[name] = bounds }

    fun begin(from: Rect, shape: Shape, start: Offset): HeldPlus? {
        if (held != null || !model.menu.idle || model.capture != null) return null
        return HeldPlus(from, shape, start).also { held = it }
    }

    fun move(point: Offset): Boolean {
        val plus = held?.takeIf { !it.released } ?: return false
        plus.point = point
        return follow()
    }

    fun follow(): Boolean {
        val plus = held?.takeIf { !it.released } ?: return false
        val lists = model.listDropTargets
        val gap = lists?.gap
        val dock = plus.dock
        val over = docks.filterValues { it.isAttached && it.boundsInWindow().contains(plus.point) }.keys
        plus.dock = over.firstOrNull { it != "dock" }
        lists?.aim(if (over.isNotEmpty() || plus.from.contains(plus.point) || model.taskCard.open != null) null else lists.at(plus.point))
        return (plus.dock != null || lists?.gap != null) && (dock != plus.dock || gap != lists?.gap)
    }

    fun drop(): Boolean {
        val plus = held?.takeIf { !it.released } ?: return false
        follow()
        val target = model.listDropTargets?.gap
        val request = plus.dock?.let(::dockPlace) ?: target?.let(::listPlace)
        plus.placed = request != null
        cancel()
        when {
            request == null -> return false
            target?.heading == true -> model.openPlacedHeading(target.place.list.removePrefix("project:"), request)
            else -> model.openPlacedCapture(request)
        }
        return true
    }

    fun cancel() {
        held?.released = true
        model.listDropTargets?.aim(null)
    }
}

internal fun dockPlace(list: String) = placeRequest(list, "", "main", null, false)

private fun listPlace(target: PlusPlace): JSONObject {
    val place = target.place
    val id = place.id.takeIf { target.exact }
    return placeRequest(place.list, target.revision, place.group, id, id != null && place.after)
}

internal fun placeRequest(list: String, revision: String, group: String, id: String?, after: Boolean): JSONObject =
    JSONObject().put("list", list).put("revision", revision).put("group", group).put("id", id ?: JSONObject.NULL).put("after", after)

@Composable
internal fun Modifier.plusDock(model: InboxViewModel, name: String): Modifier {
    DisposableEffect(name) { onDispose { model.plus.dock(name, null) } }
    return onGloballyPositioned { model.plus.dock(name, it) }
}

@Composable
internal fun Modifier.plusDrag(model: InboxViewModel, enabled: Boolean, shape: Shape, face: () -> Rect?): Modifier {
    val view = LocalView.current
    val layout = remember { arrayOfNulls<LayoutCoordinates>(1) }
    val ready by rememberUpdatedState(enabled)
    return onGloballyPositioned { layout[0] = it }.pointerInput(model, shape) {
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
            if (!ready) return@awaitEachGesture
            val start = layout[0]?.localToWindow(down.position) ?: return@awaitEachGesture
            var held: HeldPlus? = null
            try {
                while (true) {
                    val event = awaitPointerEvent(PointerEventPass.Initial)
                    val change = event.changes.singleOrNull()
                    if (held == null) {
                        if (change == null || !change.pressed) return@awaitEachGesture
                        if ((change.position - down.position).getDistance() <= viewConfiguration.touchSlop) continue
                        held = face()?.let { model.plus.begin(it, shape, start) } ?: return@awaitEachGesture
                        view.haptic(Haptic.Lift)
                    }
                    val cancelled = change?.cancelled == true
                    event.changes.forEach { it.consume() }
                    if (cancelled) break
                    if (change == null || held.released) {
                        if (event.changes.any { it.pressed }) swallowGesture()
                        break
                    }
                    val moved = layout[0]?.takeIf { it.isAttached }?.localToWindow(change.position)?.let(model.plus::move)
                    if (moved == true) view.haptic(Haptic.Threshold)
                    if (change.pressed) continue
                    if (model.plus.drop()) view.haptic(Haptic.Drop)
                    break
                }
            } finally {
                if (held?.released == false) model.plus.cancel()
            }
        }
    }
}

@Composable
internal fun PlusOverlay(model: InboxViewModel) {
    val plus = model.plus.held ?: return
    val animated = motionOn()
    val density = LocalDensity.current
    var origin by remember { mutableStateOf(Offset.Zero) }
    BackHandler(enabled = !plus.released) { model.plus.cancel() }
    LaunchedEffect(plus, plus.released) {
        val spec = Motion.spec<Float>(if (plus.released) Motion.BASE else Motion.FAST)
        if (!plus.released) {
            if (animated) animate(0f, 1f, animationSpec = spec) { value, _ -> plus.raised = value } else plus.raised = 1f
        } else {
            if (animated) animate(0f, 1f, animationSpec = spec) { value, _ -> plus.settled = value }
            if (model.plus.held === plus) model.plus.held = null
        }
    }
    Box(Modifier.fillMaxSize().onGloballyPositioned { origin = it.positionInWindow() }.clearAndSetSemantics { }.pointerInput(plus) {
        awaitEachGesture {
            awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial).consume()
            if (!plus.released) model.plus.cancel()
            swallowGesture()
        }
    }) {
        val (width, height) = with(density) { plus.from.width.toDp() to plus.from.height.toDp() }
        PlusFace(Modifier.align(AbsoluteAlignment.TopLeft).graphicsLayer {
            val moved = plus.point - plus.start
            val offset = plus.from.topLeft - origin + if (plus.placed) moved else lerp(moved, Offset.Zero, plus.settled)
            translationX = offset.x
            translationY = offset.y
            val scale = 1f + .12f * plus.raised * (1f - plus.settled)
            scaleX = scale
            scaleY = scale
            alpha = if (plus.placed) 1f - plus.settled else 1f
        }, plus.shape, width, height, 6.dp)
    }
}

@Composable
internal fun BoxScope.PlusInbox(model: InboxViewModel) {
    val plus = model.plus.held?.takeIf { !it.released } ?: return
    val c = LocalTheme.current.colors
    val over = plus.dock == "inbox"
    val shape = Corners.floatingShape
    Row(Modifier.align(Alignment.BottomStart).padding(16.dp).plusDock(model, "inbox").shadow(3.dp, shape)
        .background(if (over) c.tint else c.cardBg, shape).rnBorder(1.dp, if (over) c.tint else c.border, shape)
        .heightIn(min = 56.dp).padding(horizontal = 16.dp).clearAndSetSemantics { },
        horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(Lucide.Inbox, null, tint = if (over) c.onTint else c.text, modifier = Modifier.size(20.dp))
        Text(t("things.inbox"), style = sectionLabelStyle, color = if (over) c.onTint else c.text, maxLines = 1)
    }
}
