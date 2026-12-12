package `in`.drishtivani.app.ask.wispr

/** Screen rectangle in pixels (mirrors android.graphics.Rect without the Android dependency). */
data class NodeBounds(val left: Int, val top: Int, val right: Int, val bottom: Int) {
    val width: Int get() = right - left
    val height: Int get() = bottom - top
    val centerX: Int get() = (left + right) / 2
    val centerY: Int get() = (top + bottom) / 2
    val isEmpty: Boolean get() = width <= 0 || height <= 0
}

/**
 * A node of another app's window, abstracted from AccessibilityNodeInfo so the lookup is
 * unit-testable. Production: AccessibilityUiNode.
 */
interface UiNode {
    val packageName: String?
    val text: String?
    val contentDescription: String?

    /** Fully qualified resource id, e.g. "com.wispr.flowapp:id/flow_bubble", or null. */
    val viewId: String?
    val className: String?
    val isClickable: Boolean
    val isVisible: Boolean
    val bounds: NodeBounds
    val children: List<UiNode>
}

/**
 * @param node the node that looks like the bubble.
 * @param clickTarget [node] if clickable, else its nearest clickable ancestor, else null (then
 *   the caller taps [node]'s bounds with a gesture).
 */
data class BubbleMatch(val node: UiNode, val clickTarget: UiNode?, val score: Int, val reason: String)

/**
 * Finds Wispr Flow's floating "Flow Bubble" among the on-screen windows.
 *
 * Wispr Flow has no public API, Intent or SDK to start dictation (checked 2026-12-08), so Drishti
 * taps the bubble through its accessibility service. This lookup is a heuristic and WILL break if
 * a Wispr Flow update renames or restructures the bubble. Heuristics, in order of weight:
 *
 *  1. Only nodes whose window / package is Wispr Flow ([WISPR_PACKAGES]).
 *  2. View id containing "bubble" (+4) or another id keyword ("flow", "mic", "record",
 *     "dictat", "voice") (+3).
 *  3. Content description or text containing a label keyword ("flow", "wispr", "dictat",
 *     "record", "mic", "voice", "speak", "start") (+2).
 *  4. Clickable (+1); small (both sides <= [SMALL_PX], like a floating bubble) (+1).
 *  A node needs [MIN_SCORE] to match. If nothing matches but Wispr Flow has a small overlay
 *  window (the bubble's own window), that window's root is used ("small overlay window").
 *
 * Invisible or zero-size nodes are ignored. Pure; no Android types.
 */
object BubbleLocator {
    /** Google Play id of the official Wispr Flow app (vendor help: "Fake Android apps"). */
    const val WISPR_PACKAGE = "com.wispr.flowapp"
    val WISPR_PACKAGES: Set<String> = setOf(WISPR_PACKAGE)

    const val MIN_SCORE = 3
    const val SMALL_PX = 320

    private val ID_STRONG = listOf("bubble")
    private val ID_KEYWORDS = listOf("flow", "mic", "record", "dictat", "voice")
    private val LABEL_KEYWORDS = listOf("flow", "wispr", "dictat", "record", "mic", "voice", "speak", "start")

    fun isWisprPackage(pkg: String?, packages: Set<String> = WISPR_PACKAGES) = pkg != null && pkg in packages

    /** @param windowRoots the root node of every on-screen window (any app). */
    fun locate(windowRoots: List<UiNode>, packages: Set<String> = WISPR_PACKAGES): BubbleMatch? {
        var best: BubbleMatch? = null
        var smallOverlay: UiNode? = null
        for (root in windowRoots) {
            if (!isWisprPackage(root.packageName, packages)) continue
            if (root.isVisible && !root.bounds.isEmpty && isSmall(root.bounds) && smallOverlay == null) smallOverlay = root
            walk(root, emptyList()) { node, ancestors ->
                val (score, reason) = score(node)
                if (score >= MIN_SCORE && (best == null || score > best!!.score)) {
                    best = BubbleMatch(node, clickTargetOf(node, ancestors), score, reason)
                }
            }
        }
        best?.let { return it }
        val overlay = smallOverlay ?: return null
        val clickable = firstClickable(overlay)
        return BubbleMatch(overlay, clickable, 0, "small overlay window")
    }

    fun score(node: UiNode): Pair<Int, String> {
        if (!node.isVisible || node.bounds.isEmpty) return 0 to "hidden"
        var score = 0
        val reasons = mutableListOf<String>()
        val id = node.viewId?.substringAfter(":id/")?.lowercase().orEmpty()
        when {
            ID_STRONG.any { it in id } -> {
                score += 4
                reasons += "id=$id"
            }
            ID_KEYWORDS.any { it in id } -> {
                score += 3
                reasons += "id=$id"
            }
        }
        val label = listOfNotNull(node.contentDescription, node.text).joinToString(" ").lowercase()
        if (LABEL_KEYWORDS.any { it in label }) {
            score += 2
            reasons += "label=\"$label\""
        }
        if (score > 0) {
            if (node.isClickable) score += 1
            if (isSmall(node.bounds)) score += 1
        }
        return score to reasons.joinToString(", ")
    }

    private fun isSmall(b: NodeBounds) = b.width <= SMALL_PX && b.height <= SMALL_PX

    private fun clickTargetOf(node: UiNode, ancestors: List<UiNode>): UiNode? =
        if (node.isClickable) node else ancestors.lastOrNull { it.isClickable }

    private fun firstClickable(root: UiNode): UiNode? {
        if (root.isClickable && root.isVisible) return root
        for (c in root.children) firstClickable(c)?.let { return it }
        return null
    }

    private fun walk(node: UiNode, ancestors: List<UiNode>, visit: (UiNode, List<UiNode>) -> Unit) {
        if (ancestors.size > MAX_DEPTH) return
        visit(node, ancestors)
        val next = ancestors + node
        for (c in node.children) walk(c, next, visit)
    }

    private const val MAX_DEPTH = 30
}
