package tech.dongdongbh.mindwtr.pilot

import org.junit.Assert.*
import org.junit.Test

class ShareDraftTest {
    private val url = "https://www.example.org/page?x=1&y=2#details"

    @Test fun bareLinkKeepsFullUrlInNotes() {
        val draft = shareInput(emptyList(), url, url, null)
        assertEquals("share", draft.getString("kind"))
        assertEquals("example.org", draft.getString("subject"))
        assertEquals(url, draft.getString("text"))
    }

    @Test fun acceptsUrlInTitleWithoutText() {
        val draft = shareInput(emptyList(), null, url, "Page")
        assertEquals("Page", draft.getString("subject"))
        assertEquals(url, draft.getString("text"))
    }

    @Test fun prefersSenderTitleAndPreservesBody() {
        val draft = shareInput(emptyList(), url, "Page title", "Email subject")
        assertEquals("Page title", draft.getString("subject"))
        assertEquals(url, draft.getString("text"))
        val inline = shareInput(emptyList(), "Read this $url", null, null)
        assertEquals("Read this", inline.getString("subject"))
        assertEquals("Read this $url", inline.getString("text"))
    }

    @Test fun multilineTextIsOneDraft() {
        val draft = shareInput(emptyList(), "Trip ideas\nParis\nLyon", null, null)
        assertEquals("Trip ideas", draft.getString("subject"))
        assertEquals("Paris\nLyon", draft.getString("text"))
        val long = "x".repeat(220)
        val article = shareInput(emptyList(), long, null, null)
        assertTrue(article.getString("subject").length <= 96)
        assertEquals(long, article.getString("text"))
    }

    @Test fun attachmentsKeepCaptionsAndDeduplicateStreams() {
        val draft = shareInput(listOf("content://a", "content://a", "content://b"), "Caption", null, "Photos")
        assertEquals("files", draft.getString("kind"))
        assertEquals(2, draft.getJSONArray("uris").length())
        assertEquals("Photos", draft.getString("subject"))
        assertEquals("Caption", draft.getString("text"))
        val screenshot = shareInput(listOf("content://a"), null, null, null)
        assertTrue(screenshot.isNull("subject") && screenshot.isNull("text"))
    }
}
