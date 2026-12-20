package tech.dongdongbh.mindwtr.pilot

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.absolutePadding
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Icon
import androidx.compose.ui.semantics.heading
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.AbsoluteAlignment
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import org.json.JSONObject
import kotlin.math.roundToInt


@Composable
fun RowScope.MenuTab(model: InboxViewModel) {
    val theme = LocalTheme.current
    val c = theme.colors
    val open = model.menu.sheet
    val color = if (open) c.tabIconSelected else c.tabIconDefault
    val menuLabel = homeLabel()
    val syncLabel = when (model.syncBadge.state) {
        "syncing" -> t("settings.syncBadgeSyncing")
        "healthy" -> t("settings.syncBadgeHealthy")
        "attention" -> t("settings.syncBadgeWarning")
        else -> null
    }
    if (LocalDock.current) {
        DockSlot(open, if (theme.isEink && syncLabel != null) "$menuLabel, $syncLabel" else menuLabel, { model.menu.toggleSheet() }) { tint ->
            MenuGlyph(model, tint, 22.dp, 1f)
        }
        return
    }
    Column(
        Modifier.weight(1f).fillMaxHeight().rnTabPress(open) { model.menu.toggleSheet() }
            .then(if (theme.isEink && syncLabel != null) Modifier.semantics { contentDescription = "$menuLabel, $syncLabel" } else Modifier),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center,
    ) {
        MenuGlyph(model, color, if (open) 26.dp else 24.dp, if (open) 1f else RN_TAB_ICON_IDLE)
        Text(menuLabel, style = rnText(10, if (open) 700 else 600, 12), color = color, maxLines = 1,
            overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 2.dp))
    }
}


@Composable
private fun MenuGlyph(model: InboxViewModel, color: androidx.compose.ui.graphics.Color, size: androidx.compose.ui.unit.Dp, alpha: Float) {
    val theme = LocalTheme.current
    val c = theme.colors
    Box {
        Icon(Lucide.Menu, null, tint = color, modifier = Modifier.size(size).fade(alpha))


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


private fun JSONObject.icon(): ImageVector? = Ionicons.bySymbol[getString("icon")]


private fun homeLabel() = when (Labels.language?.substringBefore('-')) {
    "fr" -> "Accueil"
    "en" -> "Home"
    else -> t("tab.menu")
}

@Composable
fun MoreSheet(model: InboxViewModel) = with(model.menu) {
    val theme = LocalTheme.current
    val c = theme.colors
    val density = LocalDensity.current
    val height = LocalConfiguration.current.screenHeightDp
    val hidden = with(density) { (height * 0.82f).dp.toPx() }
    val offset = remember { Animatable(hidden) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(Unit) { offset.animateTo(0f, tween(220)) }
    val dismiss = { scope.launch { offset.animateTo(hidden, tween(180)); closeSheet() }; Unit }
    BackHandler { dismiss() }
    Box(Modifier.fillMaxSize().testTag("more-sheet")) {
        val close = t("common.close")
        Box(Modifier.fillMaxSize().background(theme.sheetScrim).clickable(role = Role.Button) { dismiss() }.semantics { contentDescription = close })
        val frame = LocalMoreSheetFrame.current
        val shape = if (frame == null) RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp) else RoundedCornerShape(24.dp)
        Column(
            (if (frame == null) Modifier.align(Alignment.BottomCenter).fillMaxWidth().heightIn(max = (height * 0.82f).dp)
            else Modifier.align(AbsoluteAlignment.BottomLeft).absolutePadding(left = frame.left.dp, bottom = frame.bottom.dp).width(frame.width.dp).heightIn(max = frame.maxHeight.dp))
                .offset { IntOffset(0, offset.value.roundToInt()) }
                .draggable(
                    state = rememberDraggableState { delta -> scope.launch { offset.snapTo((offset.value + delta).coerceAtLeast(0f)) } },
                    orientation = Orientation.Vertical,
                    onDragStopped = { velocity ->
                        val dragged = with(density) { offset.value.toDp() }
                        if (dragged > 72.dp || (dragged > 24.dp && velocity > with(density) { 750.dp.toPx() })) dismiss()
                        else scope.launch { offset.animateTo(0f, tween(140)) }
                    },
                )
                .clip(shape).background(c.cardBg).rnBorder(1.dp, c.border, shape).pointerInput(Unit) { detectTapGestures { } }
                .padding(start = 18.dp, end = 18.dp, top = 10.dp, bottom = 16.dp),
        ) {
            Box(Modifier.align(Alignment.CenterHorizontally).padding(bottom = 18.dp).size(44.dp, 5.dp).clip(RoundedCornerShape(3.dp)).background(c.border))
            val sheet = more
            Text(homeLabel(), style = rnText(28, 700), color = c.text,
                modifier = Modifier.padding(start = 8.dp, bottom = 8.dp).semantics { heading() })
            LazyColumn(Modifier.weight(1f, fill = false)) {
                // Inbox and Focus live in the dock, so Home opens on what the dock can't reach: pinned projects first.
                val pinned = model.projects?.buckets?.get("active").orEmpty().flatMap { it.projects }.filter { it.pinned }
                if (pinned.isNotEmpty()) {
                    item { HomeHeading(t("nav.pinnedProjects")) }
                    items(pinned, key = { "pinned:" + it.id }) { project ->
                        HomeRow(project.title, Lucide.Folder, theme.identityColorOrNull(project.color) ?: c.tint,
                            idle, project.activeTaskCount, project.icon) { openProjects(project.id) }
                    }
                    item { Box(Modifier.padding(vertical = 10.dp).fillMaxWidth().height(1.dp).background(c.border)) }
                }
                if (sheet != null) {
                    items(sheet.view.list("primary")) { HomeDestination(model, it) }
                    val searches = sheet.collection("savedSearches")
                    if (searches.isNotEmpty()) {
                        item { HomeHeading(sheet.view.getString("savedSearchesTitle")) }
                        items(searches) { HomeDestination(model, it) }
                        if (searches.size < sheet.collectionTotal("savedSearches")) {
                            item { MoreChip(idle) { loadCollection("savedSearches") } }
                        }
                    }
                }
                // A pinned project already sits at the top, so its area list skips it.
                for (group in model.projects?.buckets?.get("active").orEmpty()) {
                    val rest = group.projects.filterNot { it.pinned }
                    if (rest.isEmpty()) continue
                    item { HomeHeading(group.areaName ?: t("nav.projects")) }
                    items(rest, key = { "project:" + it.id }) { project ->
                        HomeRow(project.title, Lucide.Folder, theme.identityColorOrNull(project.color) ?: c.tint,
                            idle, project.activeTaskCount, project.icon) { openProjects(project.id) }
                    }
                }
                if (sheet != null) {
                    item { Box(Modifier.padding(vertical = 10.dp).fillMaxWidth().height(1.dp).background(c.border)) }
                    items(sheet.view.list("utilities")) { HomeDestination(model, it) }
                }
            }
        }
    }
}

@Composable
private fun HomeHeading(label: String) {
    Text(label, style = rnText(14, 600), color = LocalTheme.current.colors.secondaryText,
        modifier = Modifier.padding(start = 8.dp, top = 18.dp, bottom = 4.dp).semantics { heading() })
}

@Composable
private fun HomeDestination(model: InboxViewModel, item: JSONObject) {
    val theme = LocalTheme.current
    val id = item.getString("id")
    HomeRow(item.getString("label"), item.icon(), theme.identityColorOrNull(item.getString("iconColor")) ?: theme.colors.tint,
        model.menu.opens(id) && model.menu.idle) { model.menu.openTile(id) }
}

@Composable
private fun HomeRow(label: String, icon: ImageVector?, tint: androidx.compose.ui.graphics.Color,
                    enabled: Boolean, count: Int? = null, iconName: String? = null, open: () -> Unit) {
    val c = LocalTheme.current.colors
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).fade(if (enabled) 1f else 0.45f)
        .clickable(enabled = enabled, role = Role.Button, onClick = open)
        .heightIn(min = 48.dp).padding(horizontal = 8.dp, vertical = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(21.dp), contentAlignment = Alignment.Center) {
            ItemIcon(iconName, tint, 21.dp) { Icon(icon ?: Lucide.Folder, null, tint = tint, modifier = Modifier.size(21.dp)) }
        }
        Text(label, style = rnText(16, 500, 22), color = c.text, modifier = Modifier.weight(1f),
            maxLines = 2, overflow = TextOverflow.Ellipsis)
        if (count != null && count > 0) Text(count.toString(), style = rnText(14, 500), color = c.secondaryText)
    }
}

private fun JSONObject.list(name: String): List<JSONObject> = optJSONArray(name)?.let { items -> List(items.length()) { items.getJSONObject(it) } }.orEmpty()
