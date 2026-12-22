package tech.dongdongbh.mindwtr.pilot

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

@Composable
fun AnytimeList(model: InboxViewModel, modifier: Modifier = Modifier) {
    ThingsList(model, modifier, Lucide.Layers) { group ->
        val c = LocalTheme.current.colors
        ThingsHeading(model, group) {
            val title = group.getString("title")
            if (group.getString("kind") == "project") {
                Row(Modifier.weight(1f).heightIn(min = 48.dp).clickable(
                    enabled = model.menu.idle && model.menu.page?.bulk == null, role = Role.Button,
                ) { model.menu.openProjects(group.getString("key")) }.semantics { heading() },
                    horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Icon(Lucide.Folder, null, tint = c.secondaryText, modifier = Modifier.size(17.dp))
                    Text(title, style = sectionLabelStyle, color = c.text, modifier = Modifier.weight(1f, fill = false))
                    Icon(Lucide.ChevronRight, null, tint = c.secondaryText, modifier = Modifier.size(14.dp))
                }
            } else {
                Text(title, style = rnText(21, 650, 28), color = c.text,
                    modifier = Modifier.weight(1f).padding(vertical = 8.dp).semantics { heading() })
            }
        }
    }
}
