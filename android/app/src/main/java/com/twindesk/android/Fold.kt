// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A phone that folds (Galaxy Z Fold, Pixel Fold…). Open flat it is a wide screen like any other. Half open, its hinge splits what
// is on it: stood up like a laptop, the computer's screen keeps to the upper half and the Remote and the Deck to the lower one,
// where the hands are; held like a book, the sidebar ends at the hinge and the page begins after it. Only told by the system as
// the hinge moves; on a phone without one nothing happens.
package com.twindesk.android

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.graphics.Color
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.window.layout.FoldingFeature
import androidx.window.layout.WindowInfoTracker
import androidx.window.layout.WindowLayoutInfo
import kotlinx.coroutines.launch

object Fold {
    // from, to: where the hinge begins and ends in the window, in pixels: from its top (a laptop) or its left (a book).
    data class Hinge(val book: Boolean, val from: Int, val to: Int)

    fun of(i: WindowLayoutInfo): Hinge? = i.displayFeatures.filterIsInstance<FoldingFeature>().firstOrNull { it.state == FoldingFeature.State.HALF_OPENED }?.let {
        if (it.orientation == FoldingFeature.Orientation.VERTICAL) Hinge(true, it.bounds.left, it.bounds.right) else Hinge(false, it.bounds.top, it.bounds.bottom)
    }

    // A full-screen activity keeps to one half while the phone stands like a laptop.
    fun stand(act: ComponentActivity, lower: Boolean) {
        act.lifecycleScope.launch {
            act.repeatOnLifecycle(Lifecycle.State.STARTED) {
                WindowInfoTracker.getOrCreate(act).windowLayoutInfo(act).collect { info ->
                    val h = of(info)?.takeIf { !it.book }
                    val v = act.findViewById<ViewGroup>(android.R.id.content) ?: return@collect
                    val tall = act.window.decorView.height
                    val (top, bottom) = if (h == null || tall <= 0) 0 to 0 else if (lower) h.to to 0 else 0 to (tall - h.from).coerceAtLeast(0)
                    if (v.paddingTop == top && v.paddingBottom == bottom) return@collect
                    if (h != null && v.background == null) v.setBackgroundColor(Color.BLACK)
                    v.setPadding(0, top, 0, bottom)
                }
            }
        }
    }

    private fun activity(c: Context): Activity? { var x: Context? = c; while (x is ContextWrapper) { if (x is Activity) return x; x = x.baseContext }; return null }

    // Held like a book: the hinge, for a page in two parts.
    @Composable
    fun book(): Hinge? {
        val act = activity(LocalContext.current) ?: return null
        val h by produceState<Hinge?>(null, act) { WindowInfoTracker.getOrCreate(act).windowLayoutInfo(act).collect { value = of(it)?.takeIf { x -> x.book } } }
        return h
    }
}
