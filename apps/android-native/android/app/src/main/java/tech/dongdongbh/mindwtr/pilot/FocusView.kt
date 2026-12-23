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
