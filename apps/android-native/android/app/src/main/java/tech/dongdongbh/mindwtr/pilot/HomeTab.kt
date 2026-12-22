package tech.dongdongbh.mindwtr.pilot

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp


@Composable
fun RowScope.MenuTab(model: InboxViewModel) {
    val theme = LocalTheme.current
    val c = theme.colors
    val open = model.screen == Screen.Home
    val color = if (open) c.tabIconSelected else c.tabIconDefault
    val menuLabel = t("things.home")
    val syncLabel = when (model.syncBadge.state) {
        "syncing" -> t("settings.syncBadgeSyncing")
        "healthy" -> t("settings.syncBadgeHealthy")
        "attention" -> t("settings.syncBadgeWarning")
        else -> null
    }
    if (LocalDock.current) {
        DockSlot(open, if (theme.isEink && syncLabel != null) "$menuLabel, $syncLabel" else menuLabel, { model.show(Screen.Home) }) { tint ->
            MenuGlyph(model, tint, 22.dp, 1f)
        }
        return
    }
    Column(
        Modifier.weight(1f).fillMaxHeight().rnTabPress(open) { model.show(Screen.Home) }
            .then(if (theme.isEink && syncLabel != null) Modifier.semantics { contentDescription = "$menuLabel, $syncLabel" } else Modifier),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center,
    ) {
        MenuGlyph(model, color, if (open) 26.dp else 24.dp, if (open) 1f else RN_TAB_ICON_IDLE)
        Text(menuLabel, style = rnText(10, if (open) 700 else 600, 12), color = color, maxLines = 1,
            overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 2.dp))
    }
}


@Composable
private fun MenuGlyph(model: InboxViewModel, color: Color, size: Dp, alpha: Float) {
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
