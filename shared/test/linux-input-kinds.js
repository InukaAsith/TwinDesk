// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// linux/system.js inputKinds: which event devices are keyboards and pointers, so Input access isn't
// OK while only the mouse can be read (#508). A power button or a lid switch is no keyboard.
'use strict';
const assert = require('assert');
const { inputKinds } = require('../../linux/system.js');

const proc = `I: Bus=0019 Vendor=0000 Product=0001 Version=0000
N: Name="Power Button"
H: Handlers=kbd event0
B: PROP=0
B: EV=3
B: KEY=10000000000000 0

I: Bus=0011 Vendor=0001 Product=0001 Version=ab83
N: Name="AT Translated Set 2 keyboard"
H: Handlers=sysrq kbd leds event3
B: PROP=0
B: EV=120013
B: KEY=402000000 3803078f800d001 feffffdfffefffff fffffffffffffffe

I: Bus=0003 Vendor=046d Product=c52b Version=0111
N: Name="Logitech USB Receiver"
H: Handlers=mouse0 event5
B: PROP=0
B: EV=17

I: Bus=0018 Vendor=06cb Product=ce7e Version=0100
N: Name="SYNA Touchpad"
H: Handlers=event7 mouse1
B: PROP=5
B: EV=1b
`;
assert.deepStrictEqual(inputKinds(proc), { keyboards: ['/dev/input/event3'], pointers: ['/dev/input/event5', '/dev/input/event7'] });
assert.deepStrictEqual(inputKinds(''), { keyboards: [], pointers: [] });
console.log('linux-input-kinds: ok');
