package `in`.drishtivani.app.ask

/** A spoken question, as recognised. [alternatives] are lower-confidence readings, best first. */
data class Query(val transcript: String, val languageTag: String, val alternatives: List<String> = emptyList())

/** What to say back. */
data class Answer(val text: String, val languageTag: String)

/**
 * Answers a question. Later ports plug in here: intent router, memory lookup, cloud Q&A with the
 * current camera frame. Implementations may answer asynchronously but must call [reply] once,
 * on the main thread.
 */
fun interface QueryHandler {
    fun handle(query: Query, reply: (Answer) -> Unit)
}
