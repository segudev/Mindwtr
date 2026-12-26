package tech.dongdongbh.mindwtr.pilot

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp


internal enum class PullStage { Idle, Cancel, Find }

internal class ListPull(
    private val findAt: Float,
    private val threshold: () -> Unit,
    private val release: () -> Unit,
) : NestedScrollConnection {
    private var distance = 0f
    var stage by mutableStateOf(PullStage.Idle)
        private set

    private fun move(delta: Float): Offset {
        val consumed = delta.coerceAtLeast(-distance)
        distance += consumed
        val next = when {
            distance >= findAt -> PullStage.Find
            distance > 0f -> PullStage.Cancel
            else -> PullStage.Idle
        }
        if (next != stage && next == PullStage.Find) threshold()
        stage = next
        return Offset(0f, consumed)
    }

    override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset =
        if (source == NestedScrollSource.UserInput && distance > 0f && available.y < 0f) move(available.y) else Offset.Zero

    override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset =
        if (source == NestedScrollSource.UserInput && available.y > 0f) move(available.y) else Offset.Zero

    override suspend fun onPreFling(available: Velocity): Velocity {
        val action = stage
        distance = 0f
        stage = PullStage.Idle
        if (action == PullStage.Find) release()
        return if (action != PullStage.Idle && available.y > 0f) Velocity(0f, available.y) else Velocity.Zero
    }
}

/** Pulling a list down opens Quick Find, and does nothing while Quick Find cannot open. */
@Composable
fun PullToFind(model: InboxViewModel, modifier: Modifier, content: @Composable BoxScope.() -> Unit) {
    val c = LocalTheme.current.colors
    val view = LocalView.current
    val density = LocalDensity.current
    val find = model.menu.idle && model.menu.page?.bulk == null && model.menu.projectBulk == null
    val pull = remember(model, view, density, model.menu.list, model.openProjectId) {
        ListPull(with(density) { 64.dp.toPx() }, { view.haptic(Haptic.Threshold) }) { model.quickFind.open() }
    }
    val search = t("things.search")
    val pulls = if (find) Modifier.nestedScroll(pull).semantics {
        customActions = listOf(CustomAccessibilityAction(search) { model.quickFind.open(); true })
    } else Modifier
    Box(modifier.then(pulls)) {
        content()
        val stage = pull.stage
        if (find && stage != PullStage.Idle) {
            val (icon, label) = if (stage == PullStage.Find) Lucide.Search to search else Lucide.X to t("common.cancel")
            val shape = Corners.floatingShape
            Row(Modifier.align(Alignment.TopCenter).padding(8.dp).clip(shape).background(c.cardBg)
                .rnBorder(1.dp, c.border, shape).padding(horizontal = 16.dp, vertical = 10.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(icon, null, tint = c.tint, modifier = Modifier.size(20.dp))
                Text(label, style = sectionLabelStyle, color = c.text)
            }
        }
    }
}


@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PullToRead(modifier: Modifier, read: (done: () -> Unit) -> Unit, content: @Composable BoxScope.() -> Unit) {
    var reading by remember { mutableStateOf(false) }
    PullToRefreshBox(isRefreshing = reading, onRefresh = { reading = true; read { reading = false } }, modifier = modifier, content = content)
}
