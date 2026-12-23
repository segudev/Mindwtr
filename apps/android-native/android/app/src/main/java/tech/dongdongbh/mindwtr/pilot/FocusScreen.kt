package tech.dongdongbh.mindwtr.pilot

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.withFrameNanos
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.collapse
import androidx.compose.ui.semantics.expand
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.text
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.delay
import org.json.JSONObject


data class FocusSection(val key: String, val title: String, val total: Int, val rows: List<TaskRow>,
                        val rowTotal: Int = total, val groups: List<JSONObject> = emptyList(),
                        val countLabel: String = total.toString(), val hiddenByAreaLabel: String? = null, val keepsOpen: Boolean = false)

data class ReviewProject(val id: String, val title: String, val status: String, val color: String?, val reviewDate: String?)


data class FocusView(val revision: String, val dateLabel: String, val sections: List<FocusSection>, val reviewProjects: List<ReviewProject>,
                     val controls: JSONObject? = null) {
    val state: JSONObject get() = controls?.optJSONObject("state") ?: JSONObject()

    fun section(key: String) = sections.firstOrNull { it.key == key }

    fun shown(state: FocusViewState): Map<String, Boolean> =
        sections.associate { it.key to state.shows(it.key, it.keepsOpen) } + ("reviewProjects" to state.isOpen("reviewProjects"))


    fun sameShown(other: FocusView): Boolean = dateLabel == other.dateLabel && reviewProjects == other.reviewProjects
        && controls?.toString() == other.controls?.toString() && sections.size == other.sections.size
        && sections.zip(other.sections).all { (mine, theirs) ->
            mine.copy(groups = emptyList()) == theirs.copy(groups = emptyList()) && mine.groups.map { it.toString() } == theirs.groups.map { it.toString() }
        }


    fun append(window: JSONObject): FocusView {
        check(window.getInt("version") == 1 && window.getString("revision") == revision) { "Unexpected Focus window" }
        val key = window.getString("key")
        return copy(sections = sections.map { section ->
            if (section.key == key) section.copy(total = window.getInt("total"), rows = section.rows + window.taskRows(),
                rowTotal = window.optInt("rowTotal", window.getInt("total")), groups = section.groups + window.menuObjects("groups")) else section
        })
    }

    companion object {
        fun parse(json: JSONObject): FocusView {
            check(json.getInt("version") == 1) { "Unsupported core contract" }
            val items = json.getJSONArray("sections")
            val review = json.getJSONArray("reviewProjects")
            return FocusView(json.getString("revision"), json.getString("dateLabel"), List(items.length()) { index ->
                items.getJSONObject(index).let {
                    FocusSection(it.getString("key"), it.getString("title"), it.getInt("total"), it.taskRows(),
                        it.optInt("rowTotal", it.getInt("total")), it.menuObjects("groups"),
                        it.optString("countLabel", it.getInt("total").toString()),
                        if (it.isNull("hiddenByAreaLabel")) null else it.getString("hiddenByAreaLabel"), it.optBoolean("keepsOpen", false))
                }
            }, List(review.length()) { index ->
                review.getJSONObject(index).let {
                    ReviewProject(it.getString("id"), it.getString("title"), it.getString("status"),
                        if (it.isNull("color")) null else it.getString("color"), if (it.isNull("reviewDateLabel")) null else it.getString("reviewDateLabel"))
                }
            }, json.optJSONObject("controls"))
        }
    }
}


private class FocusEntry(val key: String, val row: TaskRow? = null, val content: @Composable () -> Unit)


// Kept rows outlive their list, so their content must not be remembered by position: this stays outside composition.
private fun focusEntries(model: InboxViewModel, view: FocusView?, controls: JSONObject?, openSections: Map<String, Boolean>, rowMenus: FocusRowMenus?,
                         openMenu: (FocusRowMenu) -> Unit): List<FocusEntry> = with(model) {
    val more = t("common.more")
    val sections = view?.sections.orEmpty()
    val reviewCount = view?.reviewProjects?.size ?: 0
    buildList {
        fun show(key: String, row: TaskRow? = null, content: @Composable () -> Unit) { add(FocusEntry(key, row, content)) }
        var first = true
        // Rhythm: a header after task rows gets room to open a new group; one after a folded header stays close.
        var afterRows = false
        for (section in sections) {
            if (section.total == 0) continue
            val open = focusView.shows(section.key, section.keepsOpen)

            val reorderable = controls?.optJSONObject("reorder")?.takeIf { section.key == "focus" }
            val top = if (first) 12.dp else if (afterRows) 20.dp else 4.dp
            show("title:${section.key}") {

                // Spacing sits on the row so the reorder grip centres on the title, not on the title plus its gap.
                Row(Modifier.fillMaxWidth().padding(top = top, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FocusSectionTitle(section.key, section.title, section.total, open, section.countLabel) {
                        toggleFocusSection(section.key, openSections)
                    }
                    reorderable?.let { ReorderToggle(model, it.getString("label"), it.getString("screenHint")) }
                }
            }
            section.hiddenByAreaLabel?.let { label ->
                show("area-hidden:${section.key}") {
                    Text(label, style = rnText(12, 400), color = LocalTheme.current.colors.secondaryText,
                        modifier = Modifier.padding(start = 4.dp, bottom = 10.dp))
                }
            }
            first = false
            afterRows = open
            if (!open) continue


            var group: String? = null
            var nextHeading = 0
            fun headingsTo(index: Int) {
                while (nextHeading < section.groups.size && section.groups[nextHeading].getInt("start") <= index) {
                    val shown = section.groups[nextHeading++]
                    group = shown.getString("id")
                    show("group:${section.key}:${shown.getString("id")}") { FocusGroupHeading(shown) { toggleFocusGroup(shown) } }
                }
            }
            section.rows.forEachIndexed { index, task ->
                headingsTo(index)
                val grouped = group != null

                show("${section.key}:${group}:${task.id}", task) {
                    GroupedRow(grouped) {
                        TaskRowItem(model, task, status = if (section.key == "reviewDue") RowStatus.Icon else RowStatus.Hidden,
                            // Rows under Today's Focus are starred by definition, so the star there is noise.
                            star = if (section.key == "focus") RowStar.Hidden else RowStar.Shown, starBlocked = task.focusBlockedLabel, inboxRow = true,
                            details = focusView.showDetails, actions = focusRowActions(rowMenus, task, section.key == "reviewDue", openMenu))
                    }
                }
            }

            headingsTo(section.rows.size)
            if (section.rows.size < section.rowTotal) show("more:${section.key}") {
                Box(Modifier.fillMaxWidth().padding(vertical = 8.dp), contentAlignment = Alignment.Center) {
                    PillButton(more, onClick = { loadMoreFocus(section.key) }, enabled = writable && !busy && failedAction == null,
                        description = "$more ${section.title}")
                }
            }
        }
        if (reviewCount > 0) {
            val open = focusView.isOpen("reviewProjects")
            val top = if (first) 12.dp else if (afterRows) 20.dp else 4.dp
            show("title:reviewProjects") {
                Row(Modifier.fillMaxWidth().padding(top = top, bottom = 4.dp)) {
                    FocusSectionTitle("reviewProjects", t("agenda.reviewDueProjects"), reviewCount, open) { toggleFocusSection("reviewProjects", openSections) }
                }
            }
            if (open) for (project in view!!.reviewProjects) show("review:${project.id}") { ReviewProjectCard(model, project) }
        }
    }
}


@Composable
fun FocusList(model: InboxViewModel, modifier: Modifier) {


    val owner = LocalLifecycleOwner.current
    LaunchedEffect(owner) {
        owner.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            // Let the first page draw before expanding it. Later resumes and
            // minute ticks still refresh time-sensitive sections.
            if (model.needsFocusReadOnResume()) withFrameNanos { } else delay(60_000)
            while (true) {
                model.refreshFocus()
                delay(60_000)
            }
        }
    }
    var rowMenu by remember { mutableStateOf<FocusRowMenu?>(null) }
    var rowMenus by remember { mutableStateOf<FocusRowMenus?>(null) }
    val menuIds = remember(model.focus, model.focusView) { focusMenuIds(model.focus, model.focusView) }
    LaunchedEffect(menuIds, model.busy, model.failedAction) {
        if (menuIds.defer.isEmpty() && menuIds.review.isEmpty()) rowMenus = null
        else if (!model.busy && model.failedAction == null) model.readFocusRowMenus(menuIds) { rowMenus = it }
    }
    with(model) {
        val controls = focus?.controls

        val reorder = controls?.optJSONObject("reorder")?.takeIf { menu.focusControls.reordering }
        BackHandler(enabled = failedAction == null && reorder != null && menu.focusControls.dialog == null) { menu.focusControls.reorder(false) }
        if (reorder != null) return FocusReorder(model, reorder, modifier)

        val view = focus
        val sections = view?.sections.orEmpty()
        val reviewCount = view?.reviewProjects?.size ?: 0
        val shown = sections.count { it.total > 0 }

        val others = sections.count { it.total > 0 && it.key != "focus" } + (if (reviewCount > 0) 1 else 0)
        val othersOpen = !focusView.focusOnly
        val openSections = view?.shown(focusView).orEmpty()

        val entries = remember(model, view, controls, focusView, rowMenus) { focusEntries(model, view, controls, openSections, rowMenus) { rowMenu = it } }
        val rows = lingering(model, Unit, entries, FocusEntry::key, FocusEntry::row) { it.key.startsWith("title:") || it.key.startsWith("group:") }

        PullToSync(model, modifier) {
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(start = 12.dp, end = 12.dp, bottom = 12.dp + LocalDockInset.current)) {
                val pomodoro = pomodoro.panel.pomodoroShown() != null
                if (view != null && pomodoro) item(key = "pomodoro") { Box(Modifier.padding(top = 6.dp)) { PomodoroCard(model) } }
                if (view != null) item(key = "date") {

                    Row(Modifier.fillMaxWidth().padding(end = 4.dp, top = if (pomodoro) 0.dp else 6.dp), verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        SidebarButton(model)
                        FocusDateLabel(view.dateLabel, Modifier.weight(1f).padding(start = 4.dp, end = 4.dp))
                        view.controls?.let { FocusToolbar(model, it, others, othersOpen) { toggleFocusOnly() } }
                    }
                }

                view?.controls?.let { item(key = "controls") { FocusFilterRows(model, it) } }

                if (view != null && shown == 0 && reviewCount == 0 && rows.isEmpty()) item(key = "empty") {
                    val empty = view.controls?.optJSONObject("empty")
                    IconEmptyState(Lucide.CheckCircle2Thin, empty?.getString("title") ?: t("agenda.allClear"),
                        empty?.getString("subtitle") ?: t("agenda.noTasks"))
                }
                items(rows, key = { it.key }) { entry -> Box(rowMotion()) { entry.content() } }
            }
        }
        rowMenu?.let { open -> FocusRowMenuDialog(model, open) { next -> rowMenu = next } }
    }
}


@Composable
private fun RowScope.FocusSectionTitle(key: String, title: String, count: Int, open: Boolean, countLabel: String = count.toString(), margin: Modifier = Modifier,
                                       onToggle: () -> Unit) {
    val c = LocalTheme.current.colors
    val state = t(if (open) "markdown.collapse" else "markdown.expand")
    val spoken = "$title · $countLabel"
    Row(
        Modifier.weight(1f).then(margin)
            .clearAndSetSemantics {
                text = AnnotatedString(spoken); heading(); role = Role.Button
                onClick(label = state) { onToggle(); true }
                // TalkBack speaks "expanded" or "collapsed" from these, in the system language.
                if (open) collapse { onToggle(); true } else expand { onToggle(); true }
            }
            .clip(Corners.controlShape).clickable(onClick = onToggle).heightIn(min = 44.dp).padding(start = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        FocusSectionIcon(key)
        Text(title, style = rnText(18, 650, 24, -0.3f), color = c.text, maxLines = 2,
            overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = 10.dp).weight(1f, fill = false))
        Text(countLabel, style = rnText(14, 400), color = c.secondaryText, modifier = Modifier.padding(start = 8.dp))
        FoldChevron(open, c.secondaryText, 14.dp, Modifier.padding(start = 6.dp))
    }
}


@Composable
private fun ReviewProjectCard(model: InboxViewModel, project: ReviewProject) = with(model) {
    val c = LocalTheme.current.colors
    val shape = Corners.controlShape
    val label = "${t("common.open")} ${project.title}"
    Row(
        Modifier.fillMaxWidth().heightIn(min = 72.dp).rnBorderBottom(c.border)
            .clickable(enabled = writable && !busy && failedAction == null, role = Role.Button) { menu.openProjects(project.id) }
            .clearAndSetSemantics { contentDescription = label }
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        val tile = Corners.controlShape
        Box(Modifier.size(36.dp).clip(tile).background(c.filterBg).rnBorder(1.dp, LocalTheme.current.identityColorOrNull(project.color) ?: c.border, tile),
            contentAlignment = Alignment.Center) {
            Icon(Lucide.Folder, null, tint = c.text, modifier = Modifier.size(18.dp))
        }
        Column(Modifier.weight(1f).padding(start = 10.dp)) {
            Text(project.title, style = rnText(16, 700), color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(t("status.${project.status}"), style = rnText(12, 600), color = c.secondaryText, modifier = Modifier.padding(top = 2.dp))
        }
        project.reviewDate?.let { Text(it, style = rnText(12, 700), color = c.secondaryText, modifier = Modifier.padding(start = 12.dp)) }
    }
}
