package tech.dongdongbh.mindwtr.androidwidget


/** The draft of one quick capture window. It outlives the activity, so a rotation or a switch to another app loses nothing. */
internal class QuickCaptureSession(
  private val onClosed: (QuickCaptureSession) -> Unit = {},
  val defaultStatus: String = "inbox",
  initialCaptureStatus: String? = null,
  initialTitle: String = "",
  initialDestination: WidgetPayload.CaptureDestination? = null,
  initialSelectedDestination: WidgetPayload.CaptureDestination? = null,
  initialCatalog: WidgetPayload.CaptureDestinations? = null,
) {
  var title = initialTitle
    private set
  var note = ""
    private set
  var closed = false
    private set
  var captureStatus: String? = PendingCaptureWriter.creationStatus(initialCaptureStatus)
    private set
  var defaultDestination = initialDestination ?: initialCatalog?.defaultDestination
    private set
  var selectedDestination = initialSelectedDestination
    private set
  var destinationCatalog = initialCatalog
    private set
  private var observerToken: Any? = null
  private var observer: (() -> Unit)? = null

  val canSave: Boolean get() = !closed && title.isNotBlank()

  fun resolveDestination(text: String = title) = QuickCaptureDestination.resolve(text, destinationCatalog, defaultDestination, selectedDestination)

  fun attach(nextObserver: () -> Unit): Any {
    val token = Any()
    observerToken = token
    observer = nextObserver
    nextObserver()
    return token
  }

  fun detach(token: Any) {
    if (observerToken !== token) return
    observerToken = null
    observer = null
  }

  fun updateDestinationCatalog(catalog: WidgetPayload.CaptureDestinations?) {
    if (catalog == null) return
    change {
      destinationCatalog = catalog
      if (defaultDestination == null) defaultDestination = catalog.defaultDestination
    }
  }

  fun selectDestination(destination: WidgetPayload.CaptureDestination) = change { selectedDestination = destination }

  fun selectCaptureStatus(value: String) {
    val next = PendingCaptureWriter.creationStatus(value) ?: return
    change { captureStatus = next }
  }

  fun updateTitle(next: String) = change { title = next }

  fun updateNote(next: String) = change { note = next }

  fun close() {
    if (closed) return
    closed = true
    onClosed(this)
    observer?.invoke()
  }

  private inline fun change(apply: () -> Unit) {
    if (closed) return
    apply()
    observer?.invoke()
  }
}


internal object QuickCaptureSessionStore {
  private val retained = mutableMapOf<String, QuickCaptureSession>()

  @Synchronized
  fun acquire(owner: String, factory: () -> QuickCaptureSession): QuickCaptureSession = retained.getOrPut(owner, factory)

  @Synchronized
  fun release(session: QuickCaptureSession) {
    retained.entries.removeAll { it.value === session }
  }
}
