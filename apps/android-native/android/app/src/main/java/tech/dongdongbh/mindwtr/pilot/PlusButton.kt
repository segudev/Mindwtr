package tech.dongdongbh.mindwtr.pilot

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

@Composable
internal fun PlusButton(label: String, modifier: Modifier, shape: Shape = CircleShape, width: Dp = 44.dp, height: Dp = 44.dp,
                        lift: Dp = 0.dp, shadow: Dp = 0.dp, enabled: Boolean = true, onClick: () -> Unit) {
    val colors = LocalTheme.current.colors
    Box(modifier.clickable(enabled = enabled, role = Role.Button, onClick = onClick).semantics { contentDescription = label },
        contentAlignment = Alignment.Center) {
        Box(Modifier.offset(y = -lift).size(width, height).shadow(shadow, shape).clip(shape).background(colors.tint), contentAlignment = Alignment.Center) {
            Icon(Lucide.Plus, null, tint = colors.onTint, modifier = Modifier.size(28.dp))
        }
    }
}
