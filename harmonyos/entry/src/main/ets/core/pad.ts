// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The gamepad page's controls and the keys each can press, as Remote.kt and Remote.swift have them.
export const CONTROLS: string[][] = [
  ['lsUp', 'Left stick up'], ['lsLeft', 'Left stick left'], ['lsDown', 'Left stick down'], ['lsRight', 'Left stick right'],
  ['l3', 'L3'], ['r3', 'R3'], ['a', 'A'], ['b', 'B'], ['x', 'X'], ['y', 'Y'], ['lb', 'LB'], ['rb', 'RB'], ['lt', 'LT'], ['rt', 'RT'],
  ['up', 'D-pad up'], ['down', 'D-pad down'], ['left', 'D-pad left'], ['right', 'D-pad right'],
  ['back', 'gamepad|Back'], ['start', 'gamepad|Start'],
];

export const DEFAULTS: Record<string, string> = {
  lsUp: 'KeyW', lsLeft: 'KeyA', lsDown: 'KeyS', lsRight: 'KeyD', l3: 'ShiftLeft', r3: 'KeyV',
  a: 'Space', b: 'ControlLeft', x: 'KeyR', y: 'KeyE', lb: 'KeyQ', rb: 'KeyF', lt: 'Mouse1', rt: 'Mouse0',
  up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', back: 'Tab', start: 'Escape',
};

const same = (s: string): string[][] => s.split(' ').map((k) => [k, k]);

export const KEYS: string[][] = [
  ['', 'Nothing'], ['Mouse0', 'Left click'], ['Mouse1', 'Right click'], ['Mouse2', 'Middle click'],
  ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((c) => ['Key' + c, c]),
  ...'0123456789'.split('').map((c) => ['Digit' + c, c]),
  ['Space', 'Space'], ['Enter', 'Enter'], ['Escape', 'Esc'], ['Tab', 'Tab'], ['Backspace', 'Backspace'],
  ['ShiftLeft', 'Shift'], ['ControlLeft', 'Ctrl'], ['AltLeft', 'Alt'],
  ['ArrowUp', 'Up arrow'], ['ArrowDown', 'Down arrow'], ['ArrowLeft', 'Left arrow'], ['ArrowRight', 'Right arrow'],
  ['Minus', '-'], ['Equal', '='], ['BracketLeft', '['], ['BracketRight', ']'], ['Semicolon', ';'], ['Quote', '\''],
  ['Comma', ','], ['Period', '.'], ['Slash', '/'], ['Backquote', '`'],
  ...same('F1 F2 F3 F4 F5 F6 F7 F8 F9 F10 F11 F12 Insert Delete Home End'),
  ['PageUp', 'Page Up'], ['PageDown', 'Page Down'],
];
