package tech.dongdongbh.mindwtr.androidwidget

import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.UUID
import org.json.JSONObject


object PendingCaptureWriter {
  const val DIRECTORY = "pending-captures"
  const val SOURCE = "android-quick-capture"
  const val CAPTURE_INTENT_SOURCE = "android-capture-intent"
  const val CHECKOFF_SOURCE = "android-widget"
  const val MAX_TITLE_LENGTH = 2000
  val CREATION_STATUSES = listOf("inbox", "next", "waiting", "someday")

  fun creationStatus(value: String?): String? = value?.takeIf { it in CREATION_STATUSES }

  private fun JSONObject.putCaptureOptions(defaultStatus: String?, status: String?, destination: QuickCaptureDestination? = null) {
    creationStatus(defaultStatus)?.let { put("defaultStatus", it) }
    creationStatus(status)?.let { put("status", it) }
    destination?.let { resolved ->
      put("destination", resolved.destination.toJson())
      resolved.projectToCreate?.let { put("projectToCreate", JSONObject().put("title", it)) }
    }
  }


  @Throws(IOException::class)
  internal fun write(filesDir: File, rawTitle: String, now: Date = Date(), note: String = "", defaultStatus: String? = null, status: String? = null, destination: QuickCaptureDestination? = null): File? {
    val title = rawTitle.trim().take(MAX_TITLE_LENGTH).trim()
    if (title.isEmpty()) return null

    return writeCapture(filesDir, title, SOURCE, now, note, defaultStatus, status, destination)
  }


  @Throws(IOException::class)
  fun writeCaptureIntent(filesDir: File, rawTitle: String, now: Date = Date()): File? {
    if (rawTitle.length > MAX_TITLE_LENGTH) return null
    val title = rawTitle.trim()
    if (title.isEmpty()) return null

    return writeCapture(filesDir, title, CAPTURE_INTENT_SOURCE, now)
  }

  private fun writeCapture(filesDir: File, title: String, source: String, now: Date, note: String = "", defaultStatus: String? = null, status: String? = null, destination: QuickCaptureDestination? = null): File {
    val id = UUID.randomUUID().toString()
    val json = JSONObject()
      .put("id", id)
      .put("title", title)
      .put("createdAt", isoTimestamp(now))
      .put("source", source)
      .apply { if (note.isNotBlank()) put("note", note) }
      .apply { putCaptureOptions(defaultStatus, status, destination) }
      .toString()
    return publish(filesDir, id, json)
  }


  @Throws(IOException::class)
  fun writeCompletion(filesDir: File, taskId: String, now: Date = Date()): File {
    val id = UUID.randomUUID().toString()
    return writeCompletion(filesDir, taskId, id, now)
  }


  @Throws(IOException::class)
  fun writeCompletion(filesDir: File, taskId: String, tappedAt: Long): File {
    val id = completionId(taskId, tappedAt)
    return writeCompletion(filesDir, taskId, id, Date(tappedAt + CheckoffStore.UNDO_WINDOW_MS))
  }


  fun hasQueuedCompletion(filesDir: File, taskId: String, tappedAt: Long): Boolean =
    File(File(filesDir, DIRECTORY), "${completionId(taskId, tappedAt)}.json").isFile

  private fun completionId(taskId: String, tappedAt: Long): String =
    UUID.nameUUIDFromBytes("mindwtr-widget-checkoff:$taskId:$tappedAt".toByteArray(Charsets.UTF_8)).toString()

  private fun writeCompletion(filesDir: File, taskId: String, id: String, now: Date): File {
    val json = JSONObject()
      .put("id", id)
      .put("kind", "complete")
      .put("taskId", taskId)
      .put("completedAt", isoTimestamp(now))
      .put("source", CHECKOFF_SOURCE)
      .toString()
    return publish(filesDir, id, json)
  }


  private fun publish(filesDir: File, id: String, json: String): File {
    val directory = File(filesDir, DIRECTORY)
    if (!directory.isDirectory && !directory.mkdirs()) {
      throw IOException("Could not create ${directory.absolutePath}")
    }

    val temp = File(directory, "$id.tmp")
    val target = File(directory, "$id.json")
    if (target.exists()) {
      if (target.isFile && target.readText(Charsets.UTF_8) == json) return target
      throw IOException("Capture already exists")
    }
    FileOutputStream(temp).use { stream ->
      stream.write(json.toByteArray(Charsets.UTF_8))
      stream.fd.sync()
    }
    if (target.exists()) {
      temp.delete()
      if (target.isFile && target.readText(Charsets.UTF_8) == json) return target
      throw IOException("Capture already exists")
    }
    if (!temp.renameTo(target)) {
      temp.delete()
      throw IOException("Could not publish capture")
    }
    return target
  }

  private fun isoTimestamp(date: Date): String =
    SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
      .apply { timeZone = TimeZone.getTimeZone("UTC") }
      .format(date)
}
