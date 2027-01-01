// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Between the screen and its encoder (Mirror.kt): the screen draws into a texture, and a picture of it goes on to the encoder only
// when the line has room for one. What waited meanwhile is never sent late: the next one is always the screen as it is by then.
package com.twindesk.android

import android.graphics.SurfaceTexture
import android.opengl.EGL14
import android.opengl.EGLConfig
import android.opengl.EGLContext
import android.opengl.EGLDisplay
import android.opengl.EGLExt
import android.opengl.EGLSurface
import android.opengl.GLES11Ext
import android.opengl.GLES20
import android.opengl.Matrix
import android.os.Handler
import android.os.HandlerThread
import android.os.Process
import android.os.SystemClock
import android.view.Surface
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

// may: is there room for a picture now? Asked on the thread of its own, as broken is told. surface: what the screen draws into.
// w, h: the encoder's; tw, th: the texture's; turned: how many quarter turns bring it upright.
class EncodeGate(private val encoder: Surface, private val w: Int, private val h: Int, private val tw: Int, private val th: Int, turned: Int, private val pace: EncodePace, private val may: () -> Boolean, private val broken: (Throwable) -> Unit) {
    private val thread = HandlerThread("td-mirror-gate", Process.THREAD_PRIORITY_URGENT_DISPLAY).apply { start() }
    private val on = Handler(thread.looper)
    private var display: EGLDisplay = EGL14.EGL_NO_DISPLAY
    private var context: EGLContext = EGL14.EGL_NO_CONTEXT
    private var target: EGLSurface = EGL14.EGL_NO_SURFACE
    private var texture: SurfaceTexture? = null
    private var matrixAt = 0
    private val its = FloatArray(16)
    private val matrix = FloatArray(16)
    private val turn = FloatArray(16).also {
        Matrix.setIdentityM(it, 0)
        Matrix.translateM(it, 0, 0.5f, 0.5f, 0f)
        Matrix.rotateM(it, 0, 90f * turned, 0f, 0f, 1f)
        Matrix.translateM(it, 0, -0.5f, -0.5f, 0f)
    }
    private var fresh = false // drawn, and not encoded yet
    private var drawn = false // has it ever been?
    private var again = 0 // a screen that stands still is sent a few times more: each makes it sharper
    private var over = false
    private val look = Runnable { look() }
    lateinit var surface: Surface
        private set

    init {
        var error: Throwable? = null
        val ready = CountDownLatch(1)
        on.post { try { open() } catch (e: Throwable) { error = e; shut() } finally { ready.countDown() } }
        if (!ready.await(3, TimeUnit.SECONDS)) error = IllegalStateException("the graphics didn’t start")
        error?.let { thread.quitSafely(); throw it }
    }

    fun close() {
        val done = CountDownLatch(1)
        on.post { shut(); done.countDown() }
        done.await(1, TimeUnit.SECONDS)
        thread.quitSafely()
    }

    private fun open() {
        display = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY)
        val v = IntArray(2)
        check(EGL14.eglInitialize(display, v, 0, v, 1)) { "eglInitialize" }
        val configs = arrayOfNulls<EGLConfig>(1)
        val n = IntArray(1)
        val want = intArrayOf(EGL14.EGL_RED_SIZE, 8, EGL14.EGL_GREEN_SIZE, 8, EGL14.EGL_BLUE_SIZE, 8, EGL14.EGL_RENDERABLE_TYPE, EGL14.EGL_OPENGL_ES2_BIT, EGLExt.EGL_RECORDABLE_ANDROID, 1, EGL14.EGL_NONE)
        check(EGL14.eglChooseConfig(display, want, 0, configs, 0, 1, n, 0) && n[0] > 0) { "eglChooseConfig" }
        context = EGL14.eglCreateContext(display, configs[0], EGL14.EGL_NO_CONTEXT, intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION, 2, EGL14.EGL_NONE), 0)
        target = EGL14.eglCreateWindowSurface(display, configs[0], encoder, intArrayOf(EGL14.EGL_NONE), 0)
        check(EGL14.eglMakeCurrent(display, target, target, context)) { "eglMakeCurrent" }
        val p = GLES20.glCreateProgram()
        for ((kind, text) in listOf(GLES20.GL_VERTEX_SHADER to VERTEX, GLES20.GL_FRAGMENT_SHADER to FRAGMENT)) {
            val s = GLES20.glCreateShader(kind)
            GLES20.glShaderSource(s, text)
            GLES20.glCompileShader(s)
            GLES20.glAttachShader(p, s)
        }
        GLES20.glLinkProgram(p)
        GLES20.glGetProgramiv(p, GLES20.GL_LINK_STATUS, n, 0)
        check(n[0] == GLES20.GL_TRUE) { "shader: ${GLES20.glGetProgramInfoLog(p)}" }
        GLES20.glUseProgram(p)
        matrixAt = GLES20.glGetUniformLocation(p, "m")
        val corners = ByteBuffer.allocateDirect(32).order(ByteOrder.nativeOrder()).asFloatBuffer().put(floatArrayOf(-1f, -1f, 1f, -1f, -1f, 1f, 1f, 1f))
        corners.position(0)
        val at = GLES20.glGetAttribLocation(p, "p")
        GLES20.glVertexAttribPointer(at, 2, GLES20.GL_FLOAT, false, 0, corners)
        GLES20.glEnableVertexAttribArray(at)
        GLES20.glGenTextures(1, n, 0)
        GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, n[0])
        GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_NEAREST) // pixel for pixel
        GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_NEAREST)
        GLES20.glViewport(0, 0, w, h)
        texture = SurfaceTexture(n[0]).apply {
            setDefaultBufferSize(tw, th)
            setOnFrameAvailableListener({
                if (!over) { runCatching { updateTexImage() }; fresh = true; drawn = true; again = AGAIN; look() }
            }, on)
            surface = Surface(this)
        }
    }

    // A picture, if there's anything to send and room for it; else soon again.
    private fun look() {
        on.removeCallbacks(look)
        if (over || !drawn) return
        val wait = pace.wait(SystemClock.elapsedRealtimeNanos() / 1000)
        if (wait > 0) { on.postDelayed(look, (wait + 999) / 1000); return }
        if (!may()) { on.postDelayed(look, if (fresh) 2 else 50); return }
        try {
            texture?.getTransformMatrix(its)
            Matrix.multiplyMM(matrix, 0, its, 0, turn, 0)
            GLES20.glUniformMatrix4fv(matrixAt, 1, false, matrix, 0)
            GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4)
            val at = SystemClock.elapsedRealtimeNanos() / 1000
            EGLExt.eglPresentationTimeANDROID(display, target, at * 1000)
            pace.went(at) // first: it may be out before the next line is
            check(EGL14.eglSwapBuffers(display, target)) { "eglSwapBuffers" }
        } catch (e: Throwable) {
            over = true
            return broken(e)
        }
        fresh = false
        // Later now and then all the same: a viewer that lost its way gets its key frame from a still screen too.
        on.postDelayed(look, if (again > 0) 50 else 500)
        if (again > 0) again--
    }

    private fun shut() {
        over = true
        on.removeCallbacks(look)
        runCatching { if (::surface.isInitialized) surface.release() }
        texture?.release(); texture = null
        if (display == EGL14.EGL_NO_DISPLAY) return
        EGL14.eglMakeCurrent(display, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT)
        if (target != EGL14.EGL_NO_SURFACE) EGL14.eglDestroySurface(display, target)
        if (context != EGL14.EGL_NO_CONTEXT) EGL14.eglDestroyContext(display, context)
        EGL14.eglReleaseThread() // not eglTerminate: the display is the whole app's
        display = EGL14.EGL_NO_DISPLAY
    }

    private companion object {
        const val AGAIN = 12
        const val VERTEX = "attribute vec2 p; uniform mat4 m; varying vec2 t; void main() { gl_Position = vec4(p, 0.0, 1.0); t = (m * vec4(p * 0.5 + 0.5, 0.0, 1.0)).xy; }"
        const val FRAGMENT = "#extension GL_OES_EGL_image_external : require\nprecision mediump float; varying highp vec2 t; uniform samplerExternalOES s; void main() { gl_FragColor = texture2D(s, t); }"
    }
}
