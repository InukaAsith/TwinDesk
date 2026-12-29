# Temporary (try-ios.yml): what the main thread did, from sample's call tree: whole time under each function, once per stack.
import re, sys, collections
tot = collections.Counter(); own = collections.Counter(); stack = []; main = False; total = 0
for l in open(sys.argv[1], errors='replace'):
    if re.match(r'\s+\d+ Thread_', l):
        if main: break
        main = 'main-thread' in l or 'Main Thread' in l; stack = []
        if main: total = int(l.split()[0])
        continue
    if not main: continue
    m = re.match(r'([ +!:|]*)(\d+) (.*?)  \(in ([^)]*)\)', l)
    if not m: continue
    d, n, f, lib = len(m[1]), int(m[2]), m[3][:150], m[4]
    while stack and stack[-1][0] >= d: stack.pop()
    k = f'{lib}: {f}'
    if all(k != s[1] for s in stack): tot[k] += n
    stack.append((d, k))
print('RESULT HOT total samples', total)
for lib, n in (('TwinDesk: ', 90), ('', 120)):
    for k, v in [x for x in tot.most_common(3000) if x[0].startswith(lib)][:n]: print('RESULT HOT', v, k)
