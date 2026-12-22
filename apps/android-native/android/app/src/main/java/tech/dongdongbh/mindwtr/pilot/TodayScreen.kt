package tech.dongdongbh.mindwtr.pilot

import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

@Composable
fun TodayList(model: InboxViewModel, modifier: Modifier = Modifier) {
    ThingsList(model, modifier, Lucide.CheckCircle2Thin) { group ->
        val c = LocalTheme.current.colors
        ThingsHeading(model, group) {
            Icon(Lucide.Moon, null, tint = c.secondaryText, modifier = Modifier.size(19.dp))
            Text(group.getString("title"), style = rnText(18, 650, 24), color = c.text,
                modifier = Modifier.weight(1f).semantics { heading() })
        }
    }
}
