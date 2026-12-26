package tech.dongdongbh.mindwtr.pilot

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

@Composable
internal fun PageIcon(icon: ImageVector) = Icon(icon, null, tint = LocalTheme.current.colors.text, modifier = Modifier.size(24.dp))

/**
 * The header of every page: the icon and name the sidebar gives it, then [more] for the page's own actions, then the area lens.
 * The lens comes last so it never moves from page to page. [onBack] is null on a tab, where the title opens the sidebar instead.
 */
@Composable
internal fun PageHeader(
    model: InboxViewModel, title: String, icon: (@Composable () -> Unit)?, onBack: (() -> Unit)? = null, lens: Boolean = true,
    more: (@Composable () -> Unit)? = null,
) {
    val c = LocalTheme.current.colors
    Row(Modifier.fillMaxWidth().background(c.bg).windowInsetsPadding(WindowInsets.displayCutout.only(WindowInsetsSides.Horizontal))
        .heightIn(min = 60.dp).padding(start = if (onBack == null) 16.dp else 8.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        onBack?.let { HeaderCircleButton(Ionicons.ChevronBack, t("common.back"), model.failedAction == null, it) }
        Row(Modifier.weight(1f).padding(start = if (onBack == null) 0.dp else 4.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            icon?.invoke()
            // Large text or a named lens shrinks the title before cutting it.
            BasicText(title, style = pageHeaderStyle.copy(color = c.text), maxLines = 1, softWrap = false, overflow = TextOverflow.Ellipsis,
                autoSize = TextAutoSize.StepBased(minFontSize = 16.sp, maxFontSize = pageHeaderStyle.fontSize),
                modifier = Modifier.weight(1f).semantics { heading() }.then(if (onBack == null) Modifier.opensSidebar(model) else Modifier))
        }
        more?.invoke()
        if (lens) AreaTrigger(model, Modifier.padding(start = 4.dp, end = 8.dp).widthIn(max = 140.dp))
    }
}

/** A page's own actions, behind the same button on every page that has some. */
@Composable
internal fun MoreButton(label: String = t("taskEdit.moreOptions"), enabled: Boolean = true, onClick: () -> Unit) =
    HeaderCircleButton(Lucide.MoreHorizontal, label, enabled, onClick)
