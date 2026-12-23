package tech.dongdongbh.mindwtr.pilot

import org.json.JSONObject


data class LastRoute(val pathname: String, val params: JSONObject = JSONObject())

fun lastRouteOf(
    screen: Screen,
    quickView: String,
    menuScreen: MenuScreen?,
    historyTab: String,
    openProjectId: String?,
    savedSearchId: String?,
    areaId: String?,
    searchOpen: Boolean,
): LastRoute? {
    if (searchOpen) return null
    val project = { JSONObject().apply { openProjectId?.let { put("projectId", it) } } }
    return when (menuScreen) {
        MenuScreen.Upcoming -> LastRoute("/upcoming")
        MenuScreen.Anytime -> LastRoute("/anytime")
        MenuScreen.Area -> areaId?.let { LastRoute("/area/$it") }
        MenuScreen.Waiting -> LastRoute("/waiting")
        MenuScreen.Someday -> LastRoute("/someday")
        MenuScreen.History -> LastRoute("/history", JSONObject().put("tab", historyTab))
        MenuScreen.Trash -> LastRoute("/trash")
        MenuScreen.Review -> LastRoute("/review")
        MenuScreen.Projects -> LastRoute("/projects-screen", project())
        MenuScreen.Calendar -> LastRoute("/calendar")
        MenuScreen.SavedSearch -> savedSearchId?.let { LastRoute("/saved-search/$it") }
        MenuScreen.Settings, MenuScreen.Weekly, MenuScreen.Daily, MenuScreen.MindSweep, MenuScreen.WidgetList -> null

        null -> when (screen) {
            Screen.Today -> LastRoute("/today")
            Screen.Inbox -> LastRoute("/inbox")
            Screen.Projects -> when (quickView) {
                "review" -> LastRoute("/review-tab")
                "calendar" -> LastRoute("/calendar-tab")
                else -> LastRoute("/projects", project())
            }
        }
    }
}
