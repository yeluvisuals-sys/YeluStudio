// Draait de GPU-tests in Electron (zonder venster) en toont het resultaat.
const { app, BrowserWindow } = require('electron');
const path = require('path');
if (process.env.YELU_SOFTWARE_GPU === '1') {
  app.commandLine.appendSwitch('enable-unsafe-webgpu');
  app.commandLine.appendSwitch('use-angle', 'swiftshader');
  app.commandLine.appendSwitch('use-webgpu-adapter', 'swiftshader');
  app.commandLine.appendSwitch('enable-unsafe-swiftshader');
}
app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false });
  w.webContents.on('console-message', (e) => console.log('[pagina]', e.message));
  await w.loadFile(path.join(__dirname, '..', '..', 'out', 'gputest', 'index.html'));
  const res = await w.webContents.executeJavaScript('window.__done');
  let fail = 0;
  for (const r of res) {
    console.log(`${r.ok ? 'OK  ' : 'FOUT'} ${r.name}${r.detail ? '  (' + r.detail + ')' : ''}`);
    if (!r.ok) fail++;
  }
  console.log(`${res.length - fail}/${res.length} GPU-tests geslaagd`);
  app.exit(fail ? 1 : 0);
});
