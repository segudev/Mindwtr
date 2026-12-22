package tech.dongdongbh.mindwtr.pilot

import androidx.compose.foundation.background
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.clickable
import androidx.compose.foundation.indication
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

internal val PlusRoom = 88.dp

// Lifts a toast over the floating button.
internal val PlusToastLift = 72.dp

@Composable
internal fun PlusButton(model: InboxViewModel, label: String, modifier: Modifier, shape: Shape = CircleShape, width: Dp = 44.dp, height: Dp = 44.dp,
                        lift: Dp = 0.dp, shadow: Dp = 0.dp, enabled: Boolean = true, onClick: () -> Unit) {
    val face = remember { arrayOfNulls<LayoutCoordinates>(1) }
    val press = remember { MutableInteractionSource() }
    Box(modifier.plusDrag(model, enabled, shape) { face[0]?.takeIf { it.isAttached }?.boundsInWindow() }
        .clickable(press, indication = null, enabled = enabled, role = Role.Button, onClick = onClick).semantics { contentDescription = label },
        contentAlignment = Alignment.Center) {
        PlusFace(Modifier.offset(y = -lift).onGloballyPositioned { face[0] = it }.fade(if (model.plus.held == null) 1f else .25f), shape, width, height, shadow, Modifier.indication(press, LocalIndication.current))
    }
}

@Composable
internal fun PlusFace(modifier: Modifier, shape: Shape, width: Dp, height: Dp, shadow: Dp, pressed: Modifier = Modifier) {
    val colors = LocalTheme.current.colors
    Box(modifier.size(width, height).shadow(shadow, shape).clip(shape).background(colors.tint).then(pressed), contentAlignment = Alignment.Center) {
        Icon(Lucide.Plus, null, tint = colors.onTint, modifier = Modifier.size(28.dp))
    }
}
