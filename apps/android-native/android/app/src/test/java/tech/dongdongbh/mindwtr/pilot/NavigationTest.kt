package tech.dongdongbh.mindwtr.pilot

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class NavigationTest {
    private fun route(screen: Screen, menu: MenuScreen? = null, project: String? = null, area: String? = null, search: Boolean = false) =
        lastRouteOf(screen, "projects", menu, "done", project, null, area, search)?.pathname

    @Test
    fun `every top level screen saves a route it can be restored from`() {
        assertEquals("/menu", route(Screen.Home))
        assertEquals("/today", route(Screen.Today))
        assertEquals("/inbox", route(Screen.Inbox))
        assertEquals("/focus", route(Screen.Focus))
        assertEquals("/projects", route(Screen.Projects))
    }

    @Test
    fun `an area page saves its area`() {
        assertEquals("/area/a1", route(Screen.Home, MenuScreen.Area, area = "a1"))
        assertNull(route(Screen.Home, MenuScreen.Area))
        assertEquals("/upcoming", route(Screen.Home, MenuScreen.Upcoming, area = "a1"))
        assertNull(route(Screen.Home, MenuScreen.Area, area = "a1", search = true))
    }

    @Test
    fun `a project returns to the area page or the Home it was opened from`() {
        val fromArea = projectReturnFrom(Screen.Home, MenuScreen.Area, true, null, null)
        assertEquals(ProjectReturn(Screen.Home, MenuScreen.Area), fromArea)
        assertEquals(fromArea, projectReturnOf(projectReturnText(fromArea)))
        assertEquals(ProjectReturn(Screen.Home, null), projectReturnFrom(Screen.Home, null, true, null, null))
        assertEquals(fromArea, projectReturnFrom(Screen.Projects, null, true, "p1", fromArea))
        assertNull(projectReturnFrom(Screen.Projects, null, true, null, fromArea))
    }

    @Test
    fun `a return saved by an older version for a removed screen still opens its tab`() {
        assertEquals(ProjectReturn(Screen.Focus, null), projectReturnOf("Focus|Today"))
    }
}
