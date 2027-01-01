// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Loaded into today's app by app.js: runs what it's sent in the app's page.
// loaded into the app's node (NODE_OPTIONS): lines in → JS run in the main window
if (process.argv[2] && /(linux|mac)$/.test(process.argv[2]) || process.type==='browser') setTimeout(()=>{
  const net=require('net');const {BrowserWindow}=require('electron');
  net.createServer(s=>{let b='';s.on('data',async d=>{b+=d;let i;while((i=b.indexOf('\n'))>=0){const c=JSON.parse(b.slice(0,i));b=b.slice(i+1);
    try{const w=BrowserWindow.getAllWindows().find(w=>/(app|control)\.html/.test(w.webContents.getURL()));const r=await w.webContents.executeJavaScript(c.js);s.write(JSON.stringify({r})+'\n');}catch(e){s.write(JSON.stringify({e:String(e.stack||e)})+'\n');}}})}).listen(47999,'127.0.0.1');
},4000);
