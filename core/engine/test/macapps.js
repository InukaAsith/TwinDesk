// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The two apps.js modules, with no writes to a real Start menu or application directory.
'use strict';
const assert = require('node:assert/strict'), { spawnSync } = require('node:child_process'), path = require('node:path');
const { EventEmitter } = require('node:events'), Module = require('node:module'), load = Module._load;
let events, apps, allowed, link, timers, now, fail;
const emit = (...e) => events.push(structuredClone(e));
const app = { getPath: () => '/tmp', isPackaged: true, getLocale: () => 'en' };
const fakeFs = { mkdirSync() {}, existsSync: () => false, readFileSync: () => '', readdirSync: () => [],
  writeFileSync(file,text) { emit('desktop',path.basename(file),text); if(fail) throw Error('read only'); } };
class BrowserWindow extends EventEmitter {
  constructor() { super(); emit('placeholder'); }
  destroy(){ emit('destroy'); }
  isDestroyed(){return false;}
  setProgressBar(){} setMenu(){} loadURL(){} minimize(){}
}
const shell = { writeShortcutLink(file,op,o) { emit('link',path.basename(file),o); if(fail) throw Error('read only'); return true; } };
const screen = { getDisplayMatching: () => ({ scaleFactor:2,workArea:{width:1280,height:720} }) };
Module._load = function(id,...rest) {
  if(id==='electron') return {app,shell,BrowserWindow,screen};
  if(id==='fs') return fakeFs;
  if(id==='./storepkg') return {launcher:()=> 'TwinDesk.exe'};
  return load.call(this,id,...rest);
};
const Linux = require('../../../linux/apps.js'), Windows = require('../../../windows/apps.js');
Module._load = load;
process.env.APPIMAGE = '/Apps/Twin Desk';
global.setTimeout = (fn,ms) => timers.push({at:now+ms,fn});
const script=[], expected=[];
function step(op,a,b) {
  events=[]; let result=null;
  switch(op) {
    case 'start': {
      now=0; timers=[]; allowed=false;
      link=new EventEmitter();
      link.send=m=>{emit('send',m);return true;};
      const mon={isDestroyed:()=>false,webContents:{send:(_,m)=>emit('monitor',m)}};
      apps=new (a?Windows:Linux)({link,allowed:()=>allowed,getMonitor:()=>mon,peerName:()=> 'Laptop',
        popup:(_,m)=>emit('popup',m),onChange:()=>emit('change'),onWatch:()=>emit('watch')});
      break;
    }
    case 'closed':link.emit('closed');break;
    case 'msg':link.emit(a.t,a);break;
    case 'allowed':allowed=a;break;
    case 'list':apps.refresh();break;
    case 'launch':apps.launch(a);break;
    case 'pin':fail=b;result=apps.pin(a,true);fail=false;break;
    case 'advance':now+=a;while(timers.length&&timers[0].at<=now)timers.shift().fn();break;
    case 'dress':{
      const w = new EventEmitter();
      Object.assign(w,{setTitle:t=>{result=[t];},getBounds:()=>({}),setFullScreenable(){},setContentSize:(x,y)=>result.push(x,y),
        setAspectRatio:r=>result.push(r),getSize:()=>[500,500],getContentSize:()=>[500,500],setMaximumSize(){}});
      apps._dress(w,a);break;
    }
    default:assert.fail(op);
  }
  script.push(JSON.stringify([op,a,b]));
  expected.push(structuredClone([events,result,apps.view(),!!apps.opening.size]));
}
const scenes=+process.argv[3]||200,seed=+process.argv[4]||1;
let state=seed;
const rand=n=>((state=(Math.imul(state,1664525)+1013904223)>>>0)%n);
for(let i=0;i<scenes;i++){
  const id=['org.note','a b','Desk$1','Ω'][rand(4)], name=['App','Note: One','File. ','<Desk>'][rand(4)];
  step('start',!!(i%2));step('list');step('launch',id);step('allowed',true);step('list');
  step('msg',{t:'apps.result',apps:[null,{id:1,name},{id,name,icon:'invalid'}]});
  step('pin','missing');step('pin',id,true);step('pin',id,false);
  step('launch',id);step('launch',id);step('advance',29999);
  if(i%3===0)step('advance',1);
  step('msg',{t:'app.launched',id,ok:i%4!==0,why:'offline'});
  const w={wid:4,id,title:i%2?'':'Window',x:0,y:0,w:(1+rand(100))/100,h:(1+rand(100))/100};
  step('msg',{t:'app.windows',windows:[w,{...w,w:-1},{...w,wid:1.5},{...w,x:'1'}],pw:1+rand(4000),ph:1+rand(3000)});
  step('dress',4);step('launch',id);step('launch','unknown');step('closed');step('advance',30000);
}
const r=spawnSync(process.argv[2],[],{input:script.join('\n')+'\n',encoding:'utf8',maxBuffer:64<<20});
assert.equal(r.status,0,r.stderr);
const got=r.stdout.trim().split('\n').map(s=>JSON.parse(s));
assert.equal(got.length,expected.length);
got.forEach((v,i)=>assert.deepEqual(v,expected[i],i+' '+script[i]));
console.log(scenes+' Mac app scenes, '+got.length+' steps the same, seed '+seed);
