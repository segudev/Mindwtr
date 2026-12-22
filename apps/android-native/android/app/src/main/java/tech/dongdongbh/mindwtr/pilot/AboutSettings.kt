package tech.dongdongbh.mindwtr.pilot

import android.content.Intent
import android.util.Log
import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.material3.Text
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import tech.dongdongbh.mindwtr.pilot.core.CoreHost

private class AboutRow(val label: String, val value: String, val url: String? = null)

@Composable
internal fun AboutSettings() {
    val theme = LocalTheme.current
    val c = theme.colors
    val context = LocalContext.current
    val rows = listOf(
        AboutRow("settings.documentation", "docs.mindwtr.app", "https://docs.mindwtr.app"),
        AboutRow("settings.github", "dongdongbh/Mindwtr", "https://github.com/dongdongbh/Mindwtr"),
        AboutRow("settings.license", "AGPL-3.0"),
    )
    Card(top = 0) {
        Column(Modifier.fillMaxWidth().heightIn(min = 196.dp).padding(horizontal = 24.dp, vertical = 28.dp),
            horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
            Image(painterResource(R.drawable.about_app_icon), null, contentScale = ContentScale.Crop,
                modifier = Modifier.padding(bottom = 16.dp).size(84.dp).clip(Corners.floatingShape))
            Text(BuildConfig.RN_NAME, style = rnText(24, 700), color = c.text, modifier = Modifier.padding(bottom = 6.dp))
            Text("${t("settings.version")} ${BuildConfig.RN_VERSION}", style = rnText(15, 500), color = c.secondaryText, modifier = Modifier.testTag("about-version"))
        }
        for (row in rows) {
            val open = row.url?.let { url ->
                {
                    runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, url.toUri())) }
                        .onFailure { Log.w(CoreHost.TAG, "About link not opened ${it.javaClass.simpleName}") }
                    Unit
                }
            }
            Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).rnBorderTop(c.border)
                .then(if (open != null) Modifier.clickable(role = Role.Button, onClick = open) else Modifier.semantics(mergeDescendants = true) {})
                .padding(16.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(t(row.label), style = rnText(16, 500, 21), color = c.text, modifier = Modifier.weight(1f))
                Text(row.value, style = rnText(16, 400, 21), color = if (open != null) theme.settingsLink else c.secondaryText)
            }
        }
    }
}
