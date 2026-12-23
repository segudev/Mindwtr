package tech.dongdongbh.mindwtr.pilot

import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.lazy.LazyListState
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.ui.semantics.heading
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.animation.core.animate
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.zIndex
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch


@Composable
fun RowScope.MenuTab(model: InboxViewModel) {
    val theme = LocalTheme.current
    val c = theme.colors
    val open = model.menu.sheet
    val color = if (open) c.tabIconSelected else c.tabIconDefault
    val menuLabel = homeLabel()
    val spoken = sidebarLabel(model)
    Column(
        Modifier.weight(1f).fillMaxHeight().rnTabPress(open) { model.menu.toggleSheet() }
            .semantics { contentDescription = spoken },
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center,
    ) {
        MenuGlyph(model, Lucide.Menu, color, if (open) 26.dp else 24.dp, if (open) 1f else RN_TAB_ICON_IDLE)
        Text(menuLabel, style = rnText(10, if (open) 700 else 600, 12), color = color, maxLines = 1,
            overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 2.dp))
    }
}


@Composable
private fun MenuGlyph(model: InboxViewModel, icon: ImageVector, color: androidx.compose.ui.graphics.Color, size: androidx.compose.ui.unit.Dp, alpha: Float) {
    val theme = LocalTheme.current
    val c = theme.colors
    Box {
        Icon(icon, null, tint = color, modifier = Modifier.size(size).fade(alpha))


        coreColorOrNull(model.syncBadge.color)?.let { dot ->
            val syncIcon = if (theme.isEink) when (model.syncBadge.state) {
                "syncing" -> SettingsLucide.RefreshCw
                "healthy" -> Lucide.Check
                "attention" -> Lucide.TriangleAlert
                else -> null
            } else null
            if (syncIcon != null) Icon(syncIcon, null, tint = c.text,
                modifier = Modifier.align(Alignment.TopEnd).offset(x = 8.dp, y = (-3).dp).size(14.dp).background(c.cardBg, CircleShape).clearAndSetSemantics { }.testTag("menu-sync-${model.syncBadge.state}"))
            else Box(Modifier.align(Alignment.TopEnd).offset(x = 7.dp, y = (-2).dp).size(7.dp).fade(0.85f).clip(CircleShape).background(dot)
                .rnBorder(1.5.dp, c.cardBg, CircleShape).clearAndSetSemantics { }.testTag("menu-sync-dot"))
        }
    }
}


private fun homeLabel() = t("things.home")

/** What TalkBack says for a control that opens the sidebar: its name, then the sync state its dot shows. */
private fun sidebarLabel(model: InboxViewModel): String = listOfNotNull(homeLabel(), when (model.syncBadge.state) {
    "syncing" -> t("settings.syncBadgeSyncing")
    "healthy" -> t("settings.syncBadgeHealthy")
    "attention" -> t("settings.syncBadgeWarning")
    else -> null
}).joinToString(", ")

/**
 * The page with the sidebar behind its leading edge. Swiping toward the end anywhere on the page, or the header's sidebar button,
 * slides the page aside; swiping back, tapping the page or Back returns it. A row's own swipe, which starts on its leading part, and sideways scrollers come first.
 */
@Composable
fun SidebarHost(model: InboxViewModel, enabled: Boolean, page: @Composable () -> Unit) {
    val menu = model.menu
    val theme = LocalTheme.current
    val c = theme.colors
    val density = LocalDensity.current
    val open = enabled && menu.sheet
    val width = minOf(LocalConfiguration.current.screenWidthDp.dp * 0.83f, 360.dp)
    val reach = with(density) { width.toPx() }
    val fling = with(density) { 400.dp.toPx() }
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    val scroll = rememberLazyListState()
    var offset by remember { mutableFloatStateOf(if (open) reach else 0f) }
    var motion by remember { mutableStateOf<Job?>(null) }
    val scope = rememberCoroutineScope()
    val moves = motionOn()
    fun settle(to: Float) {
        motion?.cancel()
        if (moves) motion = scope.launch { animate(offset, to, animationSpec = Motion.spec(Motion.SLOW)) { value, _ -> offset = value } }
        else offset = to
    }
    LaunchedEffect(open, reach) { settle(if (open) reach else 0f) }
    val moved by remember { derivedStateOf { offset > 0f } }
    val shown = open || moved
    val focus = LocalFocusManager.current
    LaunchedEffect(shown) { if (shown) { focus.clearFocus(); menu.readMore() } }
    Box(Modifier.fillMaxSize().background(c.bg).draggable(
        state = rememberDraggableState { delta -> offset = (offset + delta).coerceIn(0f, reach) },
        orientation = Orientation.Horizontal, enabled = enabled, reverseDirection = rtl,
        onDragStarted = { motion?.cancel() },
        onDragStopped = { velocity ->
            val opens = velocity > fling || (velocity > -fling && offset > reach / 2)
            if (opens != open) menu.toggleSheet() else settle(if (open) reach else 0f)
        },
    )) {
        Box(Modifier.zIndex(1f).fillMaxSize().graphicsLayer {
            translationX = if (rtl) -offset else offset
            clip = offset > 0f
            shape = Corners.pageShape
        }) {
            // While the sidebar is out, the page behind it is one "close" target, for touch and for TalkBack alike.
            Box(if (open) Modifier.fillMaxSize().clearAndSetSemantics { } else Modifier.fillMaxSize()) { page() }
            if (shown) {
                val close = t("common.close")
                Box(Modifier.fillMaxSize().drawBehind { drawRect(theme.pageDim, alpha = offset / reach) }.rnBorder(1.dp, c.border, Corners.pageShape)
                    .clickable(remember { MutableInteractionSource() }, null, role = Role.Button) { if (menu.sheet) menu.closeSheet() }
                    .semantics { contentDescription = close })
            }
        }
        // The last handler added takes Back first, so this comes after the page and before the sidebar's own open field.
        if (shown) {
            BackHandler(open) { menu.closeSheet() }
            Sidebar(model, scroll, Modifier.width(width))
        }
    }
}


/** Opens the sidebar from a page header, carrying the sync state. The side rail has its own, so it steps aside there. */
@Composable
fun SidebarButton(model: InboxViewModel) {
    if (LocalRailed.current) return
    val c = LocalTheme.current.colors
    val label = sidebarLabel(model)
    Box(Modifier.size(48.dp).clickable(remember { MutableInteractionSource() }, null, role = Role.Button) { model.menu.toggleSheet() }
        .semantics { contentDescription = label }.testTag("sidebar-button"), contentAlignment = Alignment.Center) {
        Box(Modifier.size(40.dp).background(c.filterBg, CircleShape), contentAlignment = Alignment.Center) { MenuGlyph(model, Lucide.PanelLeft, c.text, 20.dp, 1f) }
    }
}


@Composable
private fun Sidebar(model: InboxViewModel, scroll: LazyListState, modifier: Modifier) {
    Column(modifier.fillMaxHeight().semantics { testTagsAsResourceId = true }.testTag("sidebar")
        .windowInsetsPadding(WindowInsets.systemBars.only(WindowInsetsSides.Top + WindowInsetsSides.Start))) {
        Text(homeLabel(), style = pageTitleStyle, color = LocalTheme.current.colors.text,
            modifier = Modifier.padding(start = 16.dp, top = 12.dp, bottom = 8.dp).semantics { heading() })
        HomeScreen(model, scroll, Modifier.weight(1f))
    }
}
