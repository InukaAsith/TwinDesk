// Temporary (try-mac.yml): two trips to the other computer and back, then the helper's CPU while nothing happens.
const { spawn, execSync } = require('child_process');
const [, , bin, name] = process.argv;
const p = spawn(bin, [], { stdio: ['pipe', 'pipe', 'pipe'] });
const say = (d) => { for (const l of String(d).split('\n')) if (/tap|"id"|captureEnded|error/i.test(l)) console.log(name, l.slice(0, 200)); };
p.stdout.on('data', say); p.stderr.on('data', say);
let id = 0;
const send = (cmd, o = {}) => p.stdin.write(JSON.stringify({ id: ++id, cmd, ...o }) + '\n');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const cpu = () => { const t = execSync(`ps -o cputime= -p ${p.pid}`).toString().trim().split(':').map(Number); return t.reduce((a, b) => a * 60 + b, 0); };
(async () => {
  await wait(1500);
  send('permissions'); send('kvmConfig', { side: 'right', driveOther: true });
  await wait(1000);
  for (let trip = 1; trip <= 2; trip++) {
    send('capture', { on: true });
    for (let i = 0; i < 4; i++) { await wait(400); p.stdin.write('{"cmd":"keepalive"}\n'); }
    send('capture', { on: false });
    await wait(2500);
    const a = cpu(); await wait(6000);
    console.log(`RESULT helper ${name}, home after trip ${trip}: ${((cpu() - a) / 6 * 100).toFixed(1)} % CPU`);
  }
  p.kill(); process.exit(0);
})();
