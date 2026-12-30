// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Today's Linux app under the native window, whole, with a stand-in tablet paired to it: the deck, the remote, the pair's switches,
// the page's own switches clicked and saved, a picture each way. To look at by eye ("NO" is what didn't come); not in CI.
//   WS_MODULE=<folder of ws> xvfb-run -a -s '-screen 0 1280x800x24' node native/shell/test/app.js native
//   ELECTRON=<path to electron> … app.js electron: the same under Electron, to compare (its page isn't clicked there)
const cp=require('child_process'),fs=require('fs'),os=require('os'),path=require('path'),crypto=require('crypto');
const ROOT=path.join(__dirname,'..','..','..'),WebSocket=require(process.env.WS_MODULE||'ws');
const native=process.argv[2]!=='electron';
const h=fs.mkdtempSync(os.tmpdir()+'/e2e-'),ud=h+'/ud';fs.mkdirSync(ud);
const TOKEN='ab'.repeat(32);
fs.writeFileSync(ud+'/paired.json',JSON.stringify([{id:'a'.repeat(32),name:'Tab',os:'android',tokenHash:crypto.createHash('sha256').update(TOKEN).digest('hex'),pairedAt:Date.now(),lastSeen:Date.now()}]));
fs.writeFileSync(ud+'/settings.json',JSON.stringify({app:{tcpPort:47910,udpPort:47911}}));
const env={...process.env,HOME:h,XDG_CONFIG_HOME:h,XDG_CACHE_HOME:h,XDG_RUNTIME_DIR:h,GDK_BACKEND:'x11',NODE_OPTIONS:'--require '+path.join(__dirname,'app-drive.js'),TWINDESK_SHELL_LOG:'1'};
const A=path.join(ROOT,'linux');
const p=native?cp.spawn('dbus-run-session',['--',path.join(ROOT,'native/shell/out/twindesk-shell'),'--app='+A,'--user-data-dir='+ud],{env,detached:true}):cp.spawn('dbus-run-session',['--',process.env.ELECTRON,'--no-sandbox','-r',path.join(__dirname,'app-drive.js'),A,'--user-data-dir='+ud],{env:{...env,NODE_OPTIONS:''},detached:true});
let log='';for(const o of[p.stdout,p.stderr])o.on('data',d=>log+=d);
const end=(c)=>{try{process.kill(-p.pid,'SIGKILL')}catch{}console.log('---- log\n'+log.split('\n').filter(l=>!/dbus|portal|dbind|DRI3|libEGL|GetVSync|^$/.test(l)).map(l=>l.slice(0,230)).slice(-45).join('\n'));process.exit(c)};
setTimeout(()=>end(2),75000);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 let ws;const got=[];
 for(let k=0;k<50;k++){await sleep(500);try{ws=await new Promise((ok,no)=>{const w=new WebSocket('wss://127.0.0.1:47910',{rejectUnauthorized:false});w.on('open',()=>ok(w));w.on('error',no)});break}catch(e){if(k==49)throw e}}
 const send=m=>ws.send(JSON.stringify(m));
 ws.on('message',d=>{const m=JSON.parse(d);if(m.t==='ping')return send({t:'pong',ts:m.ts});got.push(m)});ws.on('close',c=>console.log('closed',c));
 send({t:'hello',v:1,id:'a'.repeat(32),name:'Tab',os:'android',token:TOKEN});
 const wait=async(what,f,ms=5000)=>{for(const e=Date.now()+ms;Date.now()<e;await sleep(30)){const x=got.find(f);if(x){console.log('ok  ',what);return x}}console.log('NO  ',what)};
 await wait('welcome',m=>m.t==='welcome');
 const js=(c)=>new Promise((ok,no)=>{const s=require('net').connect(47999,'127.0.0.1');let b='';s.on('error',e=>ok('E '+e.message));s.on('data',d=>{b+=d;if(b.includes('\n')){s.end();const m=JSON.parse(b);ok(m.e||m.r)}});s.on('connect',()=>s.write(JSON.stringify({js:c})+'\n'))});
 await wait('deck.offer',m=>m.t==='deck.offer');send({t:'deck.hello'});
 const l=await wait('deck.layout',m=>m.t==='deck.layout');
 console.log('layout pages',l&&JSON.stringify(l.layout).slice(0,200));
 send({t:'deck.apps'});const a=await wait('deck.apps',m=>m.t==='deck.apps',15000);console.log('apps',a&&a.apps.length);
 send({t:'deck.state'});await wait('deck.state',m=>m.t==='deck.state');
 send({t:'remote.hello'});const r=await wait('remote.state',m=>m.t==='remote.state');console.log(JSON.stringify(r));
 got.length=0;send({t:'pair.sync',feature:'remote',dir:'out',on:true});await sleep(500);send({t:'remote.hello'});
 const r2=await wait('remote.state on',m=>m.t==='remote.state'&&m.allowed);console.log(JSON.stringify(got.filter(m=>/remote|pair/.test(m.t))).slice(0,300));
 send({t:'remote.mm',dx:5,dy:5});
 got.length=0;send({t:'pair.sync',feature:'clipboard',dir:'out',on:true});await sleep(300);
 console.log('settings', JSON.stringify((()=>{const s=JSON.parse(fs.readFileSync(ud+'/settings.json'));return{c:s.clipboard,r:s.remote}})()).slice(0,300));
 console.log('api', await js(`Object.keys(window).filter(k=>/td|app|mac|twin|api|bridge/i.test(k)).join()`));
 got.length=0;
 const click=(pg,n)=>js(`(async()=>{UI.go?UI.go('${pg}'):UI.show('${pg}');let p;for(let k=0;k<40&&!((p=document.getElementById('page-${pg}'))&&p.querySelector('input[type=checkbox]'));k++)await new Promise(r=>setTimeout(r,100));const x=[...p.querySelectorAll('input[type=checkbox],[role=switch]')].find(x=>(x.id||x.getAttribute('aria-label')||x.closest('label,.row')?.innerText||'').startsWith('${n}'));if(!x)return 'no switch';const was=x.checked;x.click();await new Promise(r=>setTimeout(r,900));return was+' -> '+x.checked+' visible '+(x.getClientRects().length>0)})()`);
 for(const[pg,n]of[['clipboard','Clipboard'],['clipboard','Pictures'],['cursor','Mouse'],['files','Drag files'],['files','Flick without'],['files','Accept'],['files','Send files']])console.log(pg,n,await click(pg,n));
 await sleep(500);const s=JSON.parse(fs.readFileSync(ud+'/settings.json'));
 console.log('saved',JSON.stringify({clip:s.clipboard.enabled,pictures:s.clipboard.images,mouse:s.kvm.mouse,edgeDrag:s.files.edgeDrag,flick:s.files.flickThrow,accept:s.files.acceptFromMac,send:s.files.dropToMac}));
 console.log('tablet heard',got.map(m=>m.t+(m.t==='clip.policy'||m.t==='pair.sync'?JSON.stringify(m).slice(0,160):'')).join(' ; ').slice(0,1800));
 // a picture, both ways
 send({t:'clip.policy',accept:true,images:true,maxBytes:1e6});await sleep(300);
 const zlib=require('zlib');const crc=b=>{const o=Buffer.alloc(4);o.writeUInt32BE(zlib.crc32(b));return o};const ch=(t,d)=>{const l=Buffer.alloc(4);l.writeUInt32BE(d.length);const x=Buffer.concat([Buffer.from(t),d]);return Buffer.concat([l,x,crc(x)])};
 const png=(w,hh,c)=>{const H=Buffer.alloc(13);H.writeUInt32BE(w,0);H.writeUInt32BE(hh,4);H[8]=8;H[9]=2;return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),ch('IHDR',H),ch('IDAT',zlib.deflateSync(Buffer.concat(Array.from({length:hh},()=>Buffer.concat([Buffer.from([0]),Buffer.alloc(w*3,c)]))))),ch('IEND',Buffer.alloc(0))])};
 const a1=png(40,30,200);send({t:'clip.image',id:'p1',w:40,h:30,bytes:a1.length,parts:1});send({t:'clip.image.part',id:'p1',i:0,data:a1.toString('base64')});await sleep(1500);
 const {execFileSync}=cp;let back='';try{back=execFileSync('xclip',['-selection','clipboard','-t','image/png','-o'],{env:{...process.env},timeout:4000}).length}catch(e){back='no: '+e.message.slice(0,80)}
 console.log('picture from the tablet on this clipboard:',back);
 got.length=0;fs.writeFileSync(h+'/x.png',png(50,20,90));try{cp.spawn('xclip',['-selection','clipboard','-t','image/png','-i',h+'/x.png'],{detached:true,stdio:'ignore'}).on('error',e=>console.log(e.message))}catch{}
 await wait('picture copied here reaches the tablet',m=>m.t==='clip.image',9000);
 try{console.log('targets',execFileSync('xclip',['-selection','clipboard','-t','TARGETS','-o'],{timeout:4000}).toString().replace(/\n/g,' '))}catch(e){console.log('targets',e.message)}
 console.log('heard',got.map(m=>m.t).join());console.log('view',JSON.stringify(await js(`macshare.getState?macshare.getState().then(s=>JSON.stringify(s.clip||s.clipboard).slice(0,700)):'?'`)));
 end(0);
})().catch(e=>{console.log(e);end(1)});
