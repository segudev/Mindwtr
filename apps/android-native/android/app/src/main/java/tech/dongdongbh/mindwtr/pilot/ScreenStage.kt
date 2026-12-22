package tech.dongdongbh.mindwtr.pilot

import androidx.compose.animation.core.animate
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.layer.GraphicsLayer
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.graphics.rememberGraphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull


private const val HOLD = 500L

private class Turn(val key: String?, val live: GraphicsLayer, val held: GraphicsLayer?, val direction: Float) {
    var progress by mutableFloatStateOf(if (held == null) 1f else 0f)
    val picture get() = held?.takeIf { progress == 0f } ?: live
}

private fun ArrayList<String>.returnsTo(key: String): Boolean {
    val at = indexOf(key)
    if (at < 0) add(key) else subList(at + 1, size).clear()
    return at >= 0
}


@Composable
internal fun ScreenStage(key: String?, root: String, slides: Boolean, ready: () -> Boolean, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val first = rememberGraphicsLayer()
    val second = rememberGraphicsLayer()
    val density = LocalDensity.current
    val reading = LocalLayoutDirection.current
    val motion = motionOn()
    val keys = rememberSaveable { arrayListOf(root) }
    val last = remember { arrayOfNulls<Turn>(1) }
    val turn = remember(key) {
        Snapshot.withoutReadObservation {
            val before = last[0]
            val back = key != null && keys.returnsTo(key)
            val held = before?.takeIf { it.key != null && key != null && (motion || !ready()) }?.picture
            val live = if (held === first) second else first
            live.alpha = 1f
            live.translationX = 0f
            Turn(key, live, held, if (!slides) 0f else if (back == (reading == LayoutDirection.Rtl)) 1f else -1f).also { last[0] = it }
        }
    }
    val shift = with(density) { 30.dp.toPx() } * turn.direction
    if (turn.held != null) LaunchedEffect(turn) {
        withTimeoutOrNull(HOLD) { snapshotFlow { ready() }.first { it } }
        if (motion) animate(0f, 1f, animationSpec = Motion.spec(if (slides) Motion.SLOW else Motion.FAST)) { next, _ -> turn.progress = next }
        turn.progress = 1f
        turn.held.record(density, reading, IntSize.Zero) { }
    }
    Box(modifier.drawWithContent {
        drawContent()
        val shown = turn.progress
        if (turn.held != null && shown < 1f) {
            turn.held.alpha = 1f - shown
            turn.held.translationX = -shift * shown
            drawLayer(turn.held)
        }
    }) {
        Box(Modifier.fillMaxSize().graphicsLayer { translationX = shift * (1f - turn.progress) }.drawWithContent {
            turn.live.record { this@drawWithContent.drawContent() }
            drawLayer(turn.live)
        }) { content() }
    }
}
