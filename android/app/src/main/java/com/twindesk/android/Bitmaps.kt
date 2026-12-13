// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Pictures decoded no bigger than they're shown. BitmapFactory decodes at full size by default, and a
// picture from a computer (album art, a notification or Deck icon) or on the clipboard can be a small
// PNG, HEIC or WebP that is tens of thousands of pixels across: gigabytes once decoded, and the app is
// out of memory. Here the size is read first (inJustDecodeBounds) and the picture decoded sampled down
// by powers of two until its longest side is at most maxSide.
package com.twindesk.android

import android.content.ContentResolver
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.util.Base64

object Bitmaps {
    const val ICON = 256
    const val ART = 1024
    const val VIEW = 2048
    const val CLIP = 4096

    // The power of two that brings the longest side to maxSide or under.
    fun sampleFor(w: Int, h: Int, maxSide: Int): Int {
        val edge = maxOf(w, h)
        var s = 1
        while (edge / s > maxSide && s < 1 shl 14) s *= 2
        return s
    }

    private fun decode(maxSide: Int, read: (BitmapFactory.Options?) -> Bitmap?): Bitmap? = runCatching {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        read(bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        read(BitmapFactory.Options().apply { inSampleSize = sampleFor(bounds.outWidth, bounds.outHeight, maxSide) })
    }.getOrNull()

    fun decode(b: ByteArray, maxSide: Int): Bitmap? = decode(maxSide) { o -> BitmapFactory.decodeByteArray(b, 0, b.size, o) }

    // A content: or file: picture, read twice (bounds, then pixels).
    fun decode(cr: ContentResolver, uri: Uri, maxSide: Int): Bitmap? =
        decode(maxSide) { o -> cr.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, o) } }

    // A data: URL's picture ("data:image/png;base64,…"), or anything after "base64,".
    fun dataUrl(url: String?, maxSide: Int): Bitmap? {
        val s = url ?: return null
        val b = runCatching { Base64.decode(s.substringAfter("base64,"), Base64.DEFAULT) }.getOrNull() ?: return null
        return decode(b, maxSide)
    }
}
