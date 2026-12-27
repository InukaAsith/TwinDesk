# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# flick-drag-test.swift's drags against a built helper: python3 flick-drag-test.py <helper> <drag>. Needs Accessibility.
import json, subprocess, sys, tempfile, threading, time
helper, drag = sys.argv[1:3]
f = tempfile.NamedTemporaryFile(prefix='Beach day ', suffix='.txt', delete=False); f.write(b'x'); f.close()
h = subprocess.Popen([helper], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
said = []
def read():
    for l in h.stdout:
        if '"flick"' in l: said.append(json.loads(l))
        elif '"id"' in l or 'rror' in l: print('  helper:', l.strip()[:200])
threading.Thread(target=read, daemon=True).start()
def send(**m): h.stdin.write(json.dumps(m) + '\n'); h.stdin.flush()
send(id=1, cmd='kvmConfig', side='left', sides=[], driveOther=False, dragFiles=False, keyboard=False)
send(id=2, cmd='flickSides', sides=['right'])
time.sleep(1.5)
bad = 0
for what, want in [('plain', []), ('near', []), ('throw', ['hold', 'drop']), ('back', ['hold', 'off']), ('slow', [])]:
    said.clear()
    out = subprocess.run([drag, what, f.name], capture_output=True, text=True, timeout=30).stdout.strip()
    time.sleep(0.8)
    got = [m['do'] for m in said if m['do'] != 'at']
    ok = got == want and all(m['side'] == 'right' for m in said) and (not want or said[0]['paths'][0].endswith(f.name.split('/')[-1]))
    bad += not ok
    print('ok ' if ok else 'BAD', what, got, 'moves', sum(m['do'] == 'at' for m in said), said[:1], out)
h.kill()
sys.exit(bad)
