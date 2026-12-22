package tech.dongdongbh.mindwtr.pilot

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.SavedStateHandle
import org.json.JSONObject

internal class QuickFind(private val model: InboxViewModel, private val saved: SavedStateHandle) {
    var query by mutableStateOf(saved.get<String>("quickFind"))
        private set

    fun edit(value: String?) {
        query = value
        saved["quickFind"] = value
    }

    fun open() = edit("")
    fun close() = edit(null)

    private fun screen() = projectReturnText(ProjectReturn(model.screen, model.menu.screen))!!

    private val returns get() = saved.get<ArrayList<String>>("findReturns").orEmpty()

    fun clearReturns() { saved.remove<ArrayList<String>>("findReturns") }

    fun select(row: JSONObject): Unit = with(model) {
        if (!menu.idle) return
        val id = row.getString("id")
        val kind = row.getString("kind")
        close()
        when (kind) {
            "task" -> return openEditor(id)
            "search" -> return openSearch(SearchState(query = id))
            "tag" -> return openSearch(SearchState(filters = row.getJSONObject("filters")))
        }

        val origin = screen()
        val previous = returns
        val back = JSONObject().put("from", origin).put("project", openProjectId)
            .put("projectReturn", projectReturnText(projectReturn)).put("history", menu.historyTab)
            .put("area", menu.own("area").menuText("id")).put("areaFrom", saved.get<String>("areaFrom"))
        val project = id.takeIf { kind == "project" }
        if (openProjectId != null && openProjectId != project) closeProject()
        when (kind) {
            "project" -> menu.openProjects(id)
            "area" -> menu.openArea(id)
            "list" -> menu.openTile(if (id == "logbook") "history" else id)
        }
        val destination = screen()
        if (origin == destination && back.menuText("project") == project &&
            back.menuText("area") == menu.own("area").menuText("id") && back.getString("history") == menu.historyTab) return
        back.put("to", destination).put("targetProject", project)
        saved["findReturns"] = ArrayList(previous + back.toString())
    }

    fun back(): Boolean = with(model) {
        val stack = returns
        val back = stack.lastOrNull()?.let(::JSONObject) ?: return false
        if (back.getString("to") != screen() || back.menuText("targetProject") != openProjectId) return false
        val from = projectReturnOf(back.getString("from")) ?: return false
        if (openProjectId != null) closeProject()
        if (from.menu == MenuScreen.Area) {
            menu.editOwn("area") { put("id", back.getString("area")) }
            saved["areaFrom"] = back.menuText("areaFrom")
        }
        menu.returnTo(from)
        if (from.menu == MenuScreen.History) menu.showTab(back.getString("history"))
        keepProjectReturn(projectReturnOf(back.menuText("projectReturn")))
        back.menuText("project")?.let(::openProject)
        saved["findReturns"] = ArrayList(stack.dropLast(1))
        true
    }
}
