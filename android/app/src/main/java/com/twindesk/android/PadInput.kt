// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A controller plugged into this device or paired to it, while the gamepad page is open as a real controller on
// the computer: read here as its events come. Through the page it was read once a frame.
package com.twindesk.android

import android.app.Activity
import android.hardware.input.InputManager
import android.os.Build
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import kotlin.math.abs

class PadInput(private val remote: Remote, im: InputManager) : InputManager.InputDeviceListener {
    companion object {
        private const val DEAD = 0.12 // the page's (remote.js)
        private val BIT = mapOf(
            KeyEvent.KEYCODE_BUTTON_A to 0, KeyEvent.KEYCODE_BUTTON_B to 1, KeyEvent.KEYCODE_BUTTON_X to 2, KeyEvent.KEYCODE_BUTTON_Y to 3,
            KeyEvent.KEYCODE_BUTTON_L1 to 4, KeyEvent.KEYCODE_BUTTON_R1 to 5, KeyEvent.KEYCODE_BUTTON_SELECT to 6, KeyEvent.KEYCODE_BUTTON_START to 7,
            KeyEvent.KEYCODE_BUTTON_THUMBL to 8, KeyEvent.KEYCODE_BUTTON_THUMBR to 9,
            KeyEvent.KEYCODE_DPAD_UP to 10, KeyEvent.KEYCODE_DPAD_DOWN to 11, KeyEvent.KEYCODE_DPAD_LEFT to 12, KeyEvent.KEYCODE_DPAD_RIGHT to 13,
            KeyEvent.KEYCODE_BUTTON_MODE to 14,
        )

        // Android holds a stick's events back until the next frame unless it's asked not to.
        fun prompt(a: Activity) {
            if (Build.VERSION.SDK_INT >= 30) a.window.decorView.requestUnbufferedDispatch(InputDevice.SOURCE_CLASS_JOYSTICK)
        }
    }

    private var device = -1
    private var keys = 0 // as buttons
    private var hat = 0 // … and the D-pad as an axis
    private var l2 = false
    private var r2 = false
    private var s = PadState()

    init { im.registerInputDeviceListener(this, null) }

    private fun pad(d: InputDevice?) = d != null && d.supportsSource(InputDevice.SOURCE_GAMEPAD) || d != null && d.supportsSource(InputDevice.SOURCE_JOYSTICK)

    fun key(e: KeyEvent): Boolean {
        if (!remote.direct || !pad(e.device)) return false
        val down = e.action == KeyEvent.ACTION_DOWN
        val bit = BIT[e.keyCode]
        when {
            bit != null -> keys = if (down) keys or (1 shl bit) else keys and (1 shl bit).inv()
            e.keyCode == KeyEvent.KEYCODE_BUTTON_L2 -> l2 = down
            e.keyCode == KeyEvent.KEYCODE_BUTTON_R2 -> r2 = down
            else -> return false
        }
        out(e.deviceId)
        return true
    }

    fun move(e: MotionEvent): Boolean {
        if (!remote.direct || !e.isFromSource(InputDevice.SOURCE_JOYSTICK) || e.action != MotionEvent.ACTION_MOVE) return false
        fun v(axis: Int) = e.getAxisValue(axis).toDouble()
        fun dz(axis: Int) = v(axis).let { if (abs(it) < DEAD) 0.0 else it.coerceIn(-1.0, 1.0) }
        fun trigger(a: Int, b: Int) = maxOf(v(a), v(b)).coerceIn(0.0, 1.0)
        val x = v(MotionEvent.AXIS_HAT_X)
        val y = v(MotionEvent.AXIS_HAT_Y)
        hat = (if (y < -0.5) 1 shl 10 else 0) or (if (y > 0.5) 1 shl 11 else 0) or (if (x < -0.5) 1 shl 12 else 0) or (if (x > 0.5) 1 shl 13 else 0)
        s = PadState(0, dz(MotionEvent.AXIS_X), dz(MotionEvent.AXIS_Y), dz(MotionEvent.AXIS_Z), dz(MotionEvent.AXIS_RZ),
            trigger(MotionEvent.AXIS_LTRIGGER, MotionEvent.AXIS_BRAKE), trigger(MotionEvent.AXIS_RTRIGGER, MotionEvent.AXIS_GAS))
        out(e.deviceId)
        return true
    }

    private fun out(id: Int) {
        device = id
        // One without analog triggers only says they're pressed.
        remote.controller(s.copy(b = keys or hat, lt = if (l2 && s.lt == 0.0) 1.0 else s.lt, rt = if (r2 && s.rt == 0.0) 1.0 else s.rt))
    }

    fun rest() { device = -1; keys = 0; hat = 0; l2 = false; r2 = false; s = PadState() }

    override fun onInputDeviceAdded(id: Int) {}
    override fun onInputDeviceChanged(id: Int) {}
    override fun onInputDeviceRemoved(id: Int) { if (id == device) { rest(); remote.controller(null) } }
}
