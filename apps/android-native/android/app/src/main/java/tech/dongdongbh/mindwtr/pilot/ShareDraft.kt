package tech.dongdongbh.mindwtr.pilot

import java.net.URI
import org.json.JSONArray
import org.json.JSONObject

private val webLink = Regex("""https?://\S+""", RegexOption.IGNORE_CASE)

// Keep the original link (including its query) in notes. Never fetch the URL.
internal fun shareInput(uris: List<String>, text: String?, title: String?, subject: String?): JSONObject {
    val labels = listOfNotNull(title, subject).map { it.trim() }.filter { it.isNotBlank() }
    val body = text.orEmpty().trim().ifBlank { labels.firstOrNull { webLink.matches(it) }.orEmpty() }
    val heading = labels.firstOrNull { !webLink.matches(it) && it != body }
    val first = body.lineSequence().first().trim()
    val link = webLink.find(body)?.value
    val host = link?.let { runCatching { URI(it).host?.removePrefix("www.") }.getOrNull() }
    val label = heading ?: webLink.replace(first, "").trim(' ', '-', '–', '—', ':').ifBlank { host ?: first }
    val line = label.lineSequence().first().trim()
    val short = if (line.length > 96) line.take(95).trimEnd().trimEnd { it.isHighSurrogate() } + "…" else line
    val notes = when {
        heading != null && heading != short -> listOf(heading, body).filter { it.isNotBlank() }.joinToString("\n\n")
        short == body -> null
        heading == null && short == first -> body.substringAfter('\n', "").trim()
        else -> body
    }
    val files = uris.distinct().take(SharedFileStager.MAX_FILES)
    // The host expects text-only shares in text, or subject + text for drafts with notes.
    val input = JSONObject().put("kind", if (files.isEmpty()) "share" else "files")
        .put("text", notes?.ifBlank { null } ?: short.ifBlank { null } ?: JSONObject.NULL)
        .put("subject", if (!notes.isNullOrBlank() && short.isNotBlank()) short else JSONObject.NULL)
    return if (files.isEmpty()) input.put("title", JSONObject.NULL) else input.put("uris", JSONArray(files))
}
