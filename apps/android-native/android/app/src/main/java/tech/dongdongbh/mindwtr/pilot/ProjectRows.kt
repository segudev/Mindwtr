package tech.dongdongbh.mindwtr.pilot

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

@Composable
internal fun ProjectPie(row: ProjectRow, size: Dp, tint: Color? = null) {
    val theme = LocalTheme.current
    val color = tint ?: theme.identityColorOrNull(row.color) ?: theme.colors.text
    val fraction = if (motionOn()) animateFloatAsState(row.fraction, Motion.spec(Motion.SLOW), label = "progress") else rememberUpdatedState(row.fraction)
    Canvas(Modifier.size(size)) {
        val unit = this.size.minDimension / 16f
        drawCircle(color, 6.8f * unit, style = Stroke(1.4f * unit))
        drawArc(color, -90f, 360f * fraction.value, useCenter = true,
            topLeft = Offset(center.x - 4.6f * unit, center.y - 4.6f * unit), size = Size(9.2f * unit, 9.2f * unit))
    }
}

internal fun ProjectRow.spokenState(): String? =
    listOfNotNull(progressLabel, deadline?.let { "${t("taskEdit.dueDateLabel")}: ${it.exactLabel}" }).joinToString(", ").ifEmpty { null }

@Composable
internal fun DeadlineMark(deadline: ProjectDeadline?) {
    if (deadline == null) return
    val c = LocalTheme.current.colors
    val color = if (deadline.urgent) c.danger else c.secondaryText
    Row(Modifier.clearAndSetSemantics { }, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Icon(Lucide.AlarmClock, null, tint = color, modifier = Modifier.size(12.dp))
        Text(deadline.label, style = rnText(12, 500), color = color, maxLines = 1)
    }
}

@Composable
internal fun ProjectLine(row: ProjectRow, enabled: Boolean, open: () -> Unit) {
    val theme = LocalTheme.current
    val c = theme.colors
    val count = "${row.activeTaskCount} ${t("common.tasks")}"
    Row(Modifier.fillMaxWidth().clip(Corners.controlShape).clickable(enabled = enabled, role = Role.Button, onClick = open)
        .semantics { row.spokenState()?.let { stateDescription = it } }.dragActions()
        .heightIn(min = 48.dp).padding(horizontal = 8.dp, vertical = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        // The project's own icon takes the pie's place, so every title starts on the same line.
        Box(Modifier.size(20.dp), contentAlignment = Alignment.Center) {
            ItemIcon(row.icon, theme.identityColorOrNull(row.color) ?: c.secondaryText, 20.dp) { ProjectPie(row, 20.dp) }
        }
        Text(row.title, style = rnText(16, 450, 22), color = c.text, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
        DeadlineMark(row.deadline)
        if (row.activeTaskCount > 0) Text("${row.activeTaskCount}", style = rnText(14, 500), color = c.secondaryText,
            modifier = Modifier.semantics { contentDescription = count })
    }
}

@Composable
internal fun FoldButton(open: Boolean, name: String, toggle: () -> Unit) {
    val label = "${t(if (open) "markdown.collapse" else "markdown.expand")} $name"
    Box(Modifier.size(48.dp).clip(Corners.controlShape).clickable(role = Role.Button, onClick = toggle).semantics { contentDescription = label },
        contentAlignment = Alignment.CenterEnd) {
        // The arrow has 4dp of space inside its own box, so its tip ends on the 8dp line that the row counts end on.
        FoldChevron(open, LocalTheme.current.colors.secondaryText, 16.dp, Modifier.padding(end = 4.dp))
    }
}
