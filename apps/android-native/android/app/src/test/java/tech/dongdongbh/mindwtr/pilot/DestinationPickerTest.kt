package tech.dongdongbh.mindwtr.pilot

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

class DestinationPickerTest {
    private fun project(id: String, title: String, area: String?, deferred: Boolean = false) = JSONObject()
        .put("areaId", area ?: JSONObject.NULL).put("deferred", deferred).put("project", JSONObject().put("id", id).put("title", title)
            .put("status", "active").put("statusLabel", "Active").put("isFocused", false).put("focusDisabled", false).put("activeTaskCount", 0)
            .put("focusedWithoutNextAction", false).put("progress", JSONObject().put("fraction", 0.0).put("label", "").put("total", 0)))

    private val picker = JSONObject()
        .put("areas", JSONArray(listOf(JSONObject().put("id", "home").put("name", "Home"), JSONObject().put("id", "work").put("name", "Work"))))
        .put("projects", JSONArray(listOf(project("p1", "Fix homepage", "work"), project("p2", "Loose", null), project("p3", "Sail", "home", deferred = true))))

    private val choices = destinationChoices(picker)

    @Test
    fun projectsAreGroupedByAreaWithDeferredOnesLast() {
        assertEquals(listOf("Loose", "Fix homepage", "Sail"), choices.projects.map { it.title })
        assertEquals(listOf(null to listOf("Loose"), "Work" to listOf("Fix homepage"), "Later" to listOf("Sail")),
            choices.projectGroups("Later").map { (area, group) -> area to group.map { it.title } })
        assertEquals(listOf("Home", "Work"), choices.areas.map { it.title })
    }

    @Test
    fun searchingKeepsTheSectionsAndPicksTheTitleThatStartsWithTheQuery() {
        assertEquals(listOf("Fix homepage", "Home"), choices.matching(" HOME ").all.map { it.title })
        assertEquals("Home", choices.best(" HOME ")?.title)
        assertEquals(null, choices.best("nothing"))
    }

    private fun short(count: Int, recent: List<String> = emptyList(), current: String? = null) =
        shortList(('a'..'z').take(count).map { "$it" }, recent, { it }, current)

    @Test
    fun aShortListShowsAllUnlessMoreWouldHideTwo() {
        assertEquals(listOf("a", "b", "c", "d"), short(4, listOf("d")))
        assertEquals(listOf("a", "b", "c"), short(5))
    }

    @Test
    fun aShortListPutsRecentOnesFirstAndAlwaysShowsTheCurrentOne() {
        assertEquals(listOf("e", "b", "a"), short(6, listOf("e", "gone", "B")))
        assertEquals(listOf("e", "b", "f"), short(6, listOf("e", "b", "c"), "f"))
        assertEquals(listOf("e", "b", "c"), short(6, listOf("e", "b", "c"), "c"))
    }

    @Test
    fun recentPicksKeepEightOfEachKind() {
        var recent = listOf("project:p")
        for (tag in 1..10) recent = recentPicks(recent, "tag:#$tag")
        recent = recentPicks(recent, "tag:#5")
        assertEquals(listOf("tag:#5", "tag:#10", "tag:#9", "tag:#8", "tag:#7", "tag:#6", "tag:#4", "tag:#3"), recent.filter { it.startsWith("tag:") })
        assertEquals(listOf("project:p"), recent.filter { it.startsWith("project:") })
    }

    @Test
    fun aTypedTagIsNewOnlyWhenNoneHasThatName() {
        val known = listOf("#homework", "#Home")
        assertEquals(null, TagSearch("home", known).fresh)
        assertEquals("#Home", TagSearch("@home", known).submitted)
        assertEquals("#work", TagSearch(" work ", known).submitted)
        assertEquals(listOf("#homework"), TagSearch("work", known).matches)
        assertEquals(null, TagSearch("a, b", known).fresh)
        assertEquals(null, TagSearch("#", known).submitted)
    }

    @Test
    fun tokenItemsKeepQuotedCommasTogether() {
        val items = tokenItems("#a, \"#b, \"\"c\"\"\",#d e ,")
        assertEquals(listOf("#a", "\"#b, \"\"c\"\"\"", "#d e"), items)
        assertEquals(listOf("#a", "#b, \"c\"", "#d e"), items.map(::tokenOf))
        assertEquals(emptyList<String>(), tokenItems(" "))
    }

    @Test
    fun togglingATagNeverMovesItsRow() {
        val known = listOf("#a", "#b", "#c")
        val order = listOf("#b", "#a", "#c")
        assertEquals(order, stableTagOrder(emptyList(), listOf("#b"), listOf("#b"), known))
        assertEquals(order, stableTagOrder(emptyList(), listOf("#b"), listOf("#c"), known))
        assertEquals(listOf("#new") + order, stableTagOrder(listOf("#new"), listOf("#b"), listOf("#b", "#new"), known + "#new"))
    }
}
