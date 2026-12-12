package `in`.drishtivani.app.ask.wispr

import android.graphics.Rect
import android.view.accessibility.AccessibilityNodeInfo

/** [UiNode] over a live AccessibilityNodeInfo. Children are read lazily, once. */
class AccessibilityUiNode(val info: AccessibilityNodeInfo, private val windowPackage: String?) : UiNode {
    override val packageName: String? get() = info.packageName?.toString() ?: windowPackage
    override val text: String? get() = info.text?.toString()
    override val contentDescription: String? get() = info.contentDescription?.toString()
    override val viewId: String? get() = info.viewIdResourceName
    override val className: String? get() = info.className?.toString()
    override val isClickable: Boolean get() = info.isClickable
    override val isVisible: Boolean get() = info.isVisibleToUser

    override val bounds: NodeBounds by lazy {
        val r = Rect()
        info.getBoundsInScreen(r)
        NodeBounds(r.left, r.top, r.right, r.bottom)
    }

    override val children: List<UiNode> by lazy {
        (0 until info.childCount).mapNotNull { i -> info.getChild(i)?.let { AccessibilityUiNode(it, packageName) } }
    }
}
