// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
const {grid} = require('../../../shared/screen-place');
const assert = require('assert');
const src = require('fs').readFileSync(require.resolve('../../../mac/pcview-renderer'), 'utf8');
let area;
const video = { videoWidth:1920, videoHeight:1080, getBoundingClientRect:()=>({left:0,top:0,...area}) };
const norm = Function('video', src.slice(src.indexOf('function drawnRect'),src.indexOf('const send ='))+';return norm')(video);
let seed = 7351;
const rand = n => Math.floor(((seed = (Math.imul(seed,1664525)+1013904223)>>>0)/2**32)*n);
const input = [], expected = [];
for (let k=0;k<1000;k++) {
  area = {x:rand(4000)-2000,y:rand(2000)-1000,width:320+rand(4000),height:240+rand(2000)};
  const count = k<4?k+1:1+rand(64), i=rand(count);
  const p = grid(area,count)[i];
  const x=k<4?area.width/2:rand(area.width), y=k<4?area.height/2:rand(area.height);
  const pos = norm({clientX:x,clientY:y},false) || {x:-1,y:-1};
  input.push([...Object.values(area),i,count,x,y].join(' '));
  expected.push([p.x,p.y,p.width,p.height,pos.x,pos.y]);
}
const out = require('child_process').execFileSync(process.argv[2],[],{input:input.join('\n'),encoding:'utf8',timeout:15000});
assert.deepStrictEqual(out.trim().split('\n').map(line=>line.split(' ').map(Number)),expected);
