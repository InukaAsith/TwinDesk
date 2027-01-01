// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
const { FrameGen } = require('../../../shared/framegen');
const assert = require('assert');
const g = new FrameGen({videoWidth:320,videoHeight:240,requestVideoFrameCallback(){}},{});
let tick;
global.requestAnimationFrame = fn=>{tick=fn;};
g.gl = new Proxy({},{get:()=>()=>{}});
g.frames = [0,1];
g.luma = [{},{}];
g.mv = {};
g.p = {interp:3,extrap:4};
g._bind = (_,unit,name,tex)=>{if(name==='cur') g.copy = tex===g.frames[1]?2:1;};
g.gl = new Proxy({uniform1f:(_,x)=>g.at=x},{get:(obj,k)=>obj[k]||(()=>{})});
g._draw = (p,target)=>{if(!target) g.result=[p||g.copy,p?g.at:0];};
g.start();
let now = 0, seed = 829;
const input = [], want = [];
for(let i=0;i<1500;i++) {
  seed = (Math.imul(1664525,seed)+1013904223)>>>0;
  now += i<200?8:8+(seed%11);
  const frame = i<200 ? i%4===0 : (seed>>8)%3!==0;
  if(frame) g._upload(now);
  g.result=[0,0];
  tick(now);
  input.push(now+' '+Number(frame));
  want.push(g.result);
}
const out = require('child_process').execFileSync(process.argv[2],[],{input:input.join('\n'),encoding:'utf8',timeout:15000});
const got=out.trim().split('\n');
assert.strictEqual(got.length,want.length);
got.forEach((line,i)=>{
  const [kind,t]=line.split(' ').map(Number);
  assert(kind===want[i][0] && Math.abs(t-want[i][1])<1e-5, JSON.stringify({i,line,want:want[i]}));
});
assert.strictEqual(new Set(want.map(x=>x[0])).size,5);
