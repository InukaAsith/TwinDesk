// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
const {app,BrowserWindow,nativeTheme} = require('electron');
const path = require('path');
const assert = require('assert');
const mac = path.resolve(__dirname,'../../../mac');
const scale = Number(process.argv[2]);
app.disableHardwareAcceleration();
app.whenReady().then(async()=>{
  const win = new BrowserWindow({width:800,height:450,useContentSize:true,show:true,
    webPreferences:{preload:path.join(mac,'preload-pcview.js'),backgroundThrottling:false}});
  const page = win.webContents;
  page.debugger.attach();
  await page.debugger.sendCommand('Emulation.setDeviceMetricsOverride',{width:800,height:450,deviceScaleFactor:scale,mobile:false});
  for(const theme of ['light','dark']) {
    nativeTheme.themeSource = theme;
    await win.loadFile(path.join(mac,'pcview.html'),{query:{language:'en'}});
    page.send('pcview',{t:'stop',why:'Waiting for the other computer…'});
    await page.executeJavaScript('pokeBar({clientX:400,clientY:0})');
    await new Promise(r=>setTimeout(r,600));
    assert.strictEqual(await page.executeJavaScript('Math.round(bar.getBoundingClientRect().top)'),8);
    const {data}=await page.debugger.sendCommand('Page.captureScreenshot',{format:'png',captureBeyondViewport:true});
    const png = Buffer.from(data,'base64');
    assert.strictEqual(png.readUInt32BE(16),800*scale);
    assert.strictEqual(png.readUInt32BE(20),450*scale);
    require('fs').writeFileSync(`shots/today-${scale}x-${theme}.png`,png);
  }
  app.quit();
}).catch(e=>{console.error(e);app.exit(1);});
