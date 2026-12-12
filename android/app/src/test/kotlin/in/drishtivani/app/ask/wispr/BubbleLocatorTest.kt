package `in`.drishtivani.app.ask.wispr

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test

class BubbleLocatorTest {
    private data class FakeNode(
        override val packageName: String? = BubbleLocator.WISPR_PACKAGE,
        override val text: String? = null,
        override val contentDescription: String? = null,
        override val viewId: String? = null,
        override val className: String? = "android.view.View",
        override val isClickable: Boolean = false,
        override val isVisible: Boolean = true,
        override val bounds: NodeBounds = NodeBounds(900, 1200, 1040, 1340),
        override val children: List<UiNode> = emptyList(),
    ) : UiNode

    private val fullScreen = NodeBounds(0, 0, 1080, 2400)
    private val ourApp = FakeNode(
        packageName = "in.drishtivani.app",
        bounds = fullScreen,
        children = listOf(FakeNode(packageName = "in.drishtivani.app", viewId = "in.drishtivani.app:id/askField", text = "record")),
    )

    @Test
    fun `finds the bubble by view id`() {
        val bubble = FakeNode(viewId = "com.wispr.flowapp:id/flow_bubble", isClickable = true)
        val window = FakeNode(bounds = fullScreen, children = listOf(FakeNode(), bubble))
        val match = BubbleLocator.locate(listOf(ourApp, window))
        assertNotNull(match)
        assertSame(bubble, match!!.node)
        assertSame(bubble, match.clickTarget)
        assertEquals(6, match.score) // id 4 + clickable 1 + small 1
    }

    @Test
    fun `finds the bubble by content description and clicks its clickable parent`() {
        val icon = FakeNode(contentDescription = "Start Flow dictation", bounds = NodeBounds(920, 1220, 1020, 1320))
        val parent = FakeNode(isClickable = true, children = listOf(icon))
        val match = BubbleLocator.locate(listOf(FakeNode(bounds = fullScreen, children = listOf(parent))))
        assertSame(icon, match!!.node)
        assertSame(parent, match.clickTarget)
    }

    @Test
    fun `falls back to a small Wispr Flow overlay window`() {
        val inner = FakeNode(isClickable = true)
        val overlay = FakeNode(bounds = NodeBounds(950, 1300, 1080, 1430), children = listOf(inner))
        val match = BubbleLocator.locate(listOf(ourApp, overlay))
        assertEquals("small overlay window", match!!.reason)
        assertSame(inner, match.clickTarget)
    }

    @Test
    fun `ignores other apps, hidden nodes and big unlabelled Wispr windows`() {
        assertNull(BubbleLocator.locate(listOf(ourApp)))
        val hidden = FakeNode(viewId = "com.wispr.flowapp:id/flow_bubble", isVisible = false)
        assertNull(BubbleLocator.locate(listOf(FakeNode(bounds = fullScreen, children = listOf(hidden)))))
        val keyboardLike = FakeNode(bounds = fullScreen, children = listOf(FakeNode(text = "Settings", isClickable = true)))
        assertNull(BubbleLocator.locate(listOf(keyboardLike)))
        val impostor = FakeNode(packageName = "com.wispr.flow.fake", viewId = "x:id/flow_bubble", isClickable = true)
        assertNull(BubbleLocator.locate(listOf(impostor)))
    }

    @Test
    fun `prefers the highest-scoring node`() {
        val weak = FakeNode(text = "mic", isClickable = true, bounds = NodeBounds(0, 0, 1080, 600)) // 2 + 1
        val strong = FakeNode(viewId = "com.wispr.flowapp:id/bubble_root", isClickable = true)
        val match = BubbleLocator.locate(listOf(FakeNode(bounds = fullScreen, children = listOf(weak, strong))))
        assertSame(strong, match!!.node)
    }
}
