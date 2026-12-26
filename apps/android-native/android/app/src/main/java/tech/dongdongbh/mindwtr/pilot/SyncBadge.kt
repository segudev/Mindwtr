package tech.dongdongbh.mindwtr.pilot

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay

private const val SYNC_BADGE_LINGER = 1_200L

private enum class SyncPhase { Syncing, Done, Failed }

/** Shows in the top corner while a sync transfers data, then briefly how it ended. It takes no touches. */
@Composable
fun SyncBadge(model: InboxViewModel) {
    val c = LocalTheme.current.colors
    val moves = motionOn()
    val active = model.syncActive
    val synced = model.synced
    val failed = model.syncFailed
    var shown by remember { mutableStateOf(false) }
    var phase by remember { mutableStateOf(SyncPhase.Syncing) }
    LaunchedEffect(active, synced, failed) {
        val configured = model.syncBadge.state != "hidden"
        val done = configured && synced != ProcessCoreHost.syncedShown
        val broke = configured && failed != ProcessCoreHost.syncFailedShown
        ProcessCoreHost.syncedShown = synced
        ProcessCoreHost.syncFailedShown = failed
        when {
            active -> { phase = SyncPhase.Syncing; shown = true }
            broke -> { phase = SyncPhase.Failed; shown = true }
            done -> { phase = SyncPhase.Done; shown = true }
        }
        if (!active && shown) { delay(SYNC_BADGE_LINGER); shown = false }
    }
    Box(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal))
        .padding(top = 2.dp, end = 4.dp), contentAlignment = Alignment.TopEnd) {
        AnimatedVisibility(shown, enter = if (moves) fadeIn(Motion.spec(Motion.BASE)) else EnterTransition.None,
            exit = if (moves) fadeOut(Motion.spec(Motion.SLOW)) else ExitTransition.None) {
            val label = t(when (phase) {
                SyncPhase.Syncing -> "settings.syncBadgeSyncing"
                SyncPhase.Done -> "settings.syncBadgeHealthy"
                SyncPhase.Failed -> "settings.syncBadgeWarning"
            })
            Box(Modifier.size(22.dp).clip(CircleShape).background(c.cardBg).rnBorder(1.dp, c.border, CircleShape)
                .semantics { contentDescription = label }.testTag("sync-badge"), contentAlignment = Alignment.Center) {
                val size = Modifier.size(13.dp)
                when (phase) {
                    SyncPhase.Syncing -> {
                        val turn = if (moves) rememberInfiniteTransition(label = "sync").animateFloat(0f, 360f,
                            infiniteRepeatable(tween(1_000, easing = LinearEasing)), label = "sync") else null
                        Icon(Lucide.RefreshCw, null, tint = c.tint, modifier = size.graphicsLayer { rotationZ = turn?.value ?: 0f })
                    }
                    SyncPhase.Done -> Icon(Lucide.Check, null, tint = c.success, modifier = size)
                    SyncPhase.Failed -> Icon(Lucide.TriangleAlert, null, tint = c.danger, modifier = size)
                }
            }
        }
    }
}
