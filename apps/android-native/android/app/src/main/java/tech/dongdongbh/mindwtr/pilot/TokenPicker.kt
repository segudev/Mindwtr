package tech.dongdongbh.mindwtr.pilot

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.Icon
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import org.json.JSONArray
import org.json.JSONObject


internal fun MenuModel.toggleRow(list: String, id: String) {
    val picked = own(list).optJSONArray("selected").ids()
    editOwn(list) { put("selected", JSONArray(if (id in picked) picked - id else picked + id)) }
    reload()
}


private fun MenuModel.tokenPicker(open: JSONObject): JSONObject? {
    if (open.optString("list") == "bulk") {
        val bar = bulkView ?: return null
        val remove = bar.optJSONObject("removeTag") ?: return null
        val tokens = JSONArray().apply { for (item in bar.optJSONObject("picker")?.menuObjects("items").orEmpty()) put(item.getString("value")) }
        return JSONObject().put("title", remove.getString("title")).put("placeholder", remove.getString("placeholder"))
            .put("tokens", tokens).put("allowCustomValue", false).put("multiSelect", true)
    }
    val bulk = page?.view?.optJSONObject("bulk") ?: return null
    val review = open.optString("list") == "review"

    val found = bulk.optJSONObject("picker")?.takeIf { picker ->
        tokenQuery(open) != null && if (review) picker.optString("kind") == "removeTag"
            else picker.optString("field") == open.optString("field") && picker.optString("mode") == open.optString("mode")
    }?.getJSONArray("items")?.let { items -> JSONArray().apply { for (index in 0 until items.length()) put(items.optJSONObject(index)?.getString("value") ?: items.getString(index)) } }
    if (review) {
        val remove = bulk.getJSONObject("removeTag")
        return JSONObject().put("title", remove.getString("title")).put("placeholder", remove.getString("placeholder"))
            .put("tokens", found ?: remove.getJSONArray("tags")).put("allowCustomValue", false).put("multiSelect", true)
    }
    return null
}


@OptIn(ExperimentalLayoutApi::class)
@Composable
fun TokenPicker(model: InboxViewModel, open: JSONObject) = with(model.menu) {
    val picker = tokenPicker(open) ?: return
    val theme = LocalTheme.current
    val c = theme.colors
    val multi = picker.getBoolean("multiSelect")
    val custom = picker.getBoolean("allowCustomValue")
    val text = open.optString("text")
    val picked = open.optJSONArray("picked").ids()
    val values = if (multi) picked else listOfNotNull((picked.firstOrNull() ?: text.trim().takeIf { custom }).takeUnless { it.isNullOrBlank() })
    val canSave = values.isNotEmpty() && idle
    val review = open.optString("list") == "review"
    val save = {

        val selection = page?.view?.takeIf { it.has("selectedIds") } ?: page?.view?.optJSONObject("bulk")
        val ids = selection?.optJSONArray("selectedIds").ids()
        val revisions = selection?.optJSONObject("taskRevisions") ?: JSONObject()
        keepDialog(null)
        when {

            open.optString("list") == "bulk" -> bulkAction(JSONObject().put("type", "editTaskTokens").put("field", "tags").put("mode", "remove").put("values", JSONArray(values)), "removeTag")
            review -> act("reviewAction", removeTags(ids, values, revisions))
        }
    }
    Box(Modifier.fillMaxSize().windowScrim(theme.pickerScrim).clickable(role = Role.Button) { keepDialog(null) }.windowImePadding().padding(20.dp),
        contentAlignment = Alignment.Center) {
        val shape = Corners.floatingShape
        Column(Modifier.fillMaxWidth().clip(shape).background(c.cardBg).rnBorder(1.dp, c.border, shape).pointerInput(Unit) { detectTapGestures { } }
            .padding(18.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            val title = picker.getString("title")
            Text(title, style = rnText(18, 700), color = c.text, modifier = Modifier.semantics { heading() })
            Text(title, style = rnText(13, 400, 18), color = c.secondaryText)

            run {
                val focus = remember { FocusRequester() }
                LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
                val field = Corners.controlShape
                BasicTextField(text, { typed -> typeToken(JSONObject(open.toString()).put("text", typed).apply { if (!multi && picked.firstOrNull() != typed) put("picked", JSONArray()) }) },
                    singleLine = true, textStyle = rnText(15, 400).copy(color = c.text), cursorBrush = SolidColor(c.tint),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                    modifier = Modifier.fillMaxWidth().focusRequester(focus).semantics { contentDescription = picker.getString("placeholder") }.testTag("menu-dialog-field"),
                    decorationBox = { inner ->
                        Box(Modifier.heightIn(min = 44.dp).clip(field).background(c.inputBg).rnBorder(1.dp, c.border, field).padding(horizontal = 14.dp, vertical = 10.dp),
                            contentAlignment = Alignment.CenterStart) {
                            if (text.isEmpty()) Text(picker.getString("placeholder"), style = rnText(15, 400), color = c.secondaryText)
                            inner()
                        }
                    })
            }
            val list = Corners.controlShape
            val tokens = picker.optJSONArray("tokens").ids()
            Box(Modifier.testTag("token-picker-list").fillMaxWidth().heightIn(max = 240.dp).clip(list).background(c.bg).rnBorder(1.dp, c.border, list)
                .verticalScroll(rememberScrollState()).padding(12.dp)) {
                if (tokens.isEmpty()) Text(t("common.noMatches"), style = rnText(14, 400), color = c.secondaryText, textAlign = TextAlign.Center,
                    modifier = Modifier.fillMaxWidth().padding(vertical = 24.dp))
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    for (token in tokens) {
                        val on = token in picked
                        Text(token, style = rnText(13, 600), color = if (on) c.onTint else c.text, modifier = Modifier.clip(Corners.controlShape)
                            .background(if (on) c.tint else c.filterBg).rnBorder(1.dp, if (on) c.tint else c.border, Corners.controlShape)
                            .selectable(selected = on, role = Role.Button) {

                                if (multi) keepDialog(JSONObject(open.toString()).put("picked", JSONArray(if (on) picked - token else picked + token)))
                                else typeToken(JSONObject(open.toString()).put("picked", JSONArray(listOf(token))).put("text", token))
                            }.padding(horizontal = 12.dp, vertical = 8.dp))
                    }
                }
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp, Alignment.End)) {
                Text(t("common.cancel"), style = rnText(15, 600), color = c.secondaryText, modifier = Modifier.heightIn(min = 44.dp)
                    .clickable(role = Role.Button) { keepDialog(null) }.padding(horizontal = 4.dp, vertical = 12.dp))
                Text(t("common.save"), style = rnText(15, 600), color = c.tint, modifier = Modifier.heightIn(min = 44.dp)
                    .clickable(enabled = canSave, role = Role.Button) { save() }.fade(if (canSave) 1f else 0.45f).padding(horizontal = 4.dp, vertical = 12.dp))
            }
        }
    }
}
