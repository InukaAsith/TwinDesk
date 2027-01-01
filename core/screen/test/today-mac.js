// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
const {app,BrowserWindow,nativeTheme,ipcMain} = require('electron');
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
  for(const theme of ['light','dark']) {
    nativeTheme.themeSource = theme;
    await win.loadFile(path.join(mac,'pcview.html'),{query:{language:'en'}});
    await page.debugger.sendCommand('Emulation.setDeviceMetricsOverride',{width:800,height:450,deviceScaleFactor:scale,mobile:false});
    for (const live of [false,true]) {
      const state = live ? 'live' : 'waiting';
      if (live) {
        page.send('pcview',{t:'remote',on:true,remote:true,mode:'extend',modes:['extend','mirror']});
        await page.executeJavaScript('setOverlay("")');
      } else page.send('pcview',{t:'stop',why:'Waiting for the other computer…'});
      await page.executeJavaScript(`(async()=>{
        await document.fonts.ready;
        const bar = document.getElementById('bar');
        bar.getBoundingClientRect();
        pokeBar({clientX:400,clientY:0});
        await new Promise(requestAnimationFrame);
        await Promise.all(bar.getAnimations().map(a=>a.finished));
        await new Promise(requestAnimationFrame);
      })()`);
      const info = await page.executeJavaScript(`['extend','mirror'].map(id=>!document.getElementById('b-'+id).hidden)`);
      assert.deepStrictEqual(info,[live,live]);
      assert.strictEqual(await page.executeJavaScript("Math.round(document.getElementById('bar').getBoundingClientRect().top)"),8);
      const {data}=await page.debugger.sendCommand('Page.captureScreenshot',{format:'png',captureBeyondViewport:true});
      const png = Buffer.from(data,'base64');
      console.log(state,theme,scale,png.readUInt32BE(16),png.readUInt32BE(20));
      assert.strictEqual(png.readUInt32BE(16),800*scale);
      assert.strictEqual(png.readUInt32BE(20),450*scale);
      require('fs').writeFileSync(`shots/today-${state}-${scale}x-${theme}.png`,png);
      if (live) for (const mode of ['extend','mirror']) {
        const command = new Promise(resolve=>ipcMain.once('pcview:ctl',(_,m)=>resolve(m)));
        await page.executeJavaScript(`document.getElementById('b-${mode}').click()`);
        assert.deepStrictEqual(await command,{mode});
      }
    }
  }
  app.quit();
}).catch(e=>{console.error(e);app.exit(1);});
