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
import org.json.JSONObject


internal enum class PullStage { Idle, Cancel, Find, Sync }

internal class ListPull(
    private val findAt: Float,
    private val syncAt: Float,
    private val threshold: () -> Unit,
    private val release: (PullStage) -> Unit,
) : NestedScrollConnection {
    private var distance = 0f
    var stage by mutableStateOf(PullStage.Idle)
        private set

    private fun move(delta: Float): Offset {
        val consumed = delta.coerceAtLeast(-distance)
        distance += consumed
        val next = when {
            distance >= syncAt -> PullStage.Sync
            distance >= findAt -> PullStage.Find
            distance > 0f -> PullStage.Cancel
            else -> PullStage.Idle
        }
        if (next != stage && (next == PullStage.Find || next == PullStage.Sync)) threshold()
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
        if (action == PullStage.Find || action == PullStage.Sync) release(action)
        return if (action != PullStage.Idle && available.y > 0f) Velocity(0f, available.y) else Velocity.Zero
    }
}

@Composable
fun PullToSync(model: InboxViewModel, modifier: Modifier, content: @Composable BoxScope.() -> Unit) {
    val c = LocalTheme.current.colors
    val state = model.pullSync
    val view = LocalView.current
    val density = LocalDensity.current
    val find = model.menu.idle && model.menu.page?.bulk == null && model.menu.projectBulk == null
    val pull = remember(model, view, density, find, model.menu.list, model.openProjectId) {
        with(density) {
            ListPull(if (find) 64.dp.toPx() else Float.POSITIVE_INFINITY, 160.dp.toPx(), { view.haptic(Haptic.Threshold) }) {
                if (it == PullStage.Find) model.quickFind.open() else model.pullToSync()
            }
        }
    }
    val search = t("things.search")
    val sync = t("things.sync")
    val actions = buildList {
        if (find) add(CustomAccessibilityAction(search) { model.quickFind.open(); true })
        if (state != "syncing") add(CustomAccessibilityAction(sync) { model.pullToSync(); true })
    }
    Box(modifier.nestedScroll(pull).semantics { customActions = actions }) {
        content()
        if (state != "idle") Box(Modifier.align(Alignment.TopCenter).size(112.dp, 4.dp).clip(Corners.controlShape)
            .background(when (state) { "error" -> c.danger; "success" -> c.success; else -> c.tint }))
        val stage = pull.stage
        if (stage != PullStage.Idle) {
            val (icon, label) = when (stage) {
                PullStage.Find -> Lucide.Search to search
                PullStage.Sync -> Lucide.RefreshCw to if (state == "syncing") t("settings.syncBadgeSyncing") else sync
                else -> Lucide.X to t("common.cancel")
            }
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


internal fun pullSyncFailure(title: String, failure: Throwable): JSONObject = JSONObject().put("indicator", "error").put("toast",
    JSONObject().put("title", title).put("message", failure.message?.takeIf { it.isNotBlank() } ?: title).put("tone", "error").put("durationMs", 5200))
