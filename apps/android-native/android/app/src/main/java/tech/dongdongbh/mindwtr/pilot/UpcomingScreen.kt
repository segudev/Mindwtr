package tech.dongdongbh.mindwtr.pilot

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

@Composable
fun UpcomingList(model: InboxViewModel, modifier: Modifier = Modifier) {
    ThingsList(model, modifier, Lucide.CalendarDays) { group ->
        val c = LocalTheme.current.colors
        Box(Modifier.padding(top = 12.dp).rnBorderTop(c.border).padding(top = 4.dp)) {
            ThingsHeading(model, group) {
                val title = group.getString("title")
                if (group.getString("kind") == "day") {
                    Text(group.getString("number"), style = pageTitleStyle, color = c.text,
                        modifier = Modifier.clearAndSetSemantics {})
                    Text(group.getString("weekday"), style = sectionLabelStyle, color = c.secondaryText,
                        modifier = Modifier.weight(1f).clearAndSetSemantics { heading(); contentDescription = title })
                } else {
                    Text(title, style = rnText(21, 650, 28), color = c.text, modifier = Modifier.weight(1f).semantics { heading() })
                }
            }
        }
    }
}
