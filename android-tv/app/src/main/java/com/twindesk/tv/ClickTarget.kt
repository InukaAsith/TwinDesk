// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
package com.twindesk.tv

// A clickable descendant takes precedence over its ancestors. Sibling branches have no reliable Z
// order in the accessibility tree, so an overlapping candidate makes the fallback ambiguous.
internal fun <T : Any> findUnambiguousClickTarget(
    root: T,
    containsPoint: (T) -> Boolean,
    children: (T) -> Sequence<T>,
    isClickable: (T) -> Boolean,
    isEnabled: (T) -> Boolean,
    onAmbiguous: () -> Unit = {},
): T? {
    var target: T? = null
    var ambiguous = false

    fun visit(node: T): Boolean {
        if (!containsPoint(node)) return false
        var childMatches = false
        for (child in children(node)) {
            if (visit(child)) childMatches = true
            if (ambiguous) return true
        }
        if (childMatches) return true
        if (!isClickable(node)) return false
        if (target == null) target = node else ambiguous = true
        return true
    }

    visit(root)
    if (ambiguous) onAmbiguous()
    return if (ambiguous) null else target?.takeIf(isEnabled)
}
