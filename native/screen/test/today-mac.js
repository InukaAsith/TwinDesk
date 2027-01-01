// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
const {app,BrowserWindow,nativeTheme} = require('electron');
const path = require('path');
const mac = path.resolve(__dirname,'../../../mac');
const scale = Number(process.argv[2]);
app.commandLine.appendSwitch('force-device-scale-factor',String(scale));
app.whenReady().then(async()=>{
  for(const theme of ['light','dark']) {
    nativeTheme.themeSource = theme;
    const win = new BrowserWindow({width:800,height:450,useContentSize:true,show:false,
      webPreferences:{preload:path.join(mac,'preload-pcview.js'),backgroundThrottling:false}});
    await win.loadFile(path.join(mac,'pcview.html'),{query:{language:'en'}});
    win.webContents.send('pcview',{t:'stop',why:'Waiting for the other computer…'});
    await win.webContents.executeJavaScript('pokeBar({clientX:400,clientY:0})');
    await new Promise(r=>setTimeout(r,400));
    const shot=await win.webContents.capturePage();
    require('fs').writeFileSync(`shots/today-${scale}x-${theme}.png`,shot.toPNG({scaleFactor:scale}));
    win.destroy();
  }
  app.quit();
}).catch(e=>{console.error(e);app.exit(1);});
