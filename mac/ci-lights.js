// Test only: the control window's title bar with the real traffic lights, for a picture.
const { app, BrowserWindow, nativeTheme } = require('electron');
const root = process.argv[process.argv.length - 1];
app.whenReady().then(() => {
  nativeTheme.themeSource = 'dark';
  for (const [i, brand] of ['side', 'bar'].entries()) {
    const w = new BrowserWindow({ x: 40 + i * 480, y: 60, width: 460, height: 420, titleBarStyle: 'hiddenInset', vibrancy: 'sidebar', backgroundColor: '#17202b' });
    w.loadFile(root + '/mac/mesh/control.html');
    w.webContents.on('did-finish-load', () => setTimeout(() => {
      w.webContents.executeJavaScript(i ? "document.documentElement.dataset.brand='bar'; document.querySelector('.tw')?.remove(); JSON.stringify(document.querySelector('.app-mark').getBoundingClientRect())" : "document.querySelector('.tw')?.remove(); 0").then(console.log, console.error);
    }, 3000));
  }
});
