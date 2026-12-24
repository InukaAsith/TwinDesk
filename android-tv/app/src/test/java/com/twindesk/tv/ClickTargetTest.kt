// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
package com.twindesk.tv

import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test

class ClickTargetTest {
    private data class Node(
        val clickable: Boolean = true,
        val enabled: Boolean = true,
        val containsPoint: Boolean = true,
        val children: List<Node> = emptyList(),
    )

    private fun target(root: Node) = findUnambiguousClickTarget(
        root, Node::containsPoint, { it.children.asSequence() }, Node::clickable, Node::enabled,
    )

    @Test
    fun selectsClickableChildInsteadOfItsClickableParent() {
        val child = Node()
        val root = Node(children = listOf(child, Node(containsPoint = false)))
        assertSame(child, target(root))
    }

    @Test
    fun skipsOverlappingSiblingsInEitherOrder() {
        val first = Node()
        val second = Node()
        assertNull(target(Node(children = listOf(first, second))))
        assertNull(target(Node(children = listOf(second, first))))
    }

    @Test
    fun skipsOverlapAcrossNestedBranchesEvenIfParentIsClickable() {
        val branch = Node(clickable = false, children = listOf(Node()))
        val root = Node(children = listOf(branch, Node()))
        assertNull(target(root))
    }

    @Test
    fun doesNotClickThroughAnOverlappingDisabledItem() {
        assertNull(target(Node(children = listOf(Node(enabled = false), Node()))))
    }

    @Test
    fun rejectsDisabledTargetAndUsesClickableParentForNonclickableContent() {
        assertNull(target(Node(enabled = false)))
        val root = Node(children = listOf(Node(clickable = false)))
        assertSame(root, target(root))
    }
}
