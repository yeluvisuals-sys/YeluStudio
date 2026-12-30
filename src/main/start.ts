// Opstart van YeluStudio. Mislukt het starten, dan sluit de app zichzelf volledig af: een half gestarte
// app zonder venster blijft anders onzichtbaar draaien en houdt haar bestanden bezet voor de installatie.
import { app, dialog } from 'electron';

let started = false;
app.once('browser-window-created', () => { started = true; });

function fail(e: unknown) {
  const text = e instanceof Error ? (e.stack ?? e.message) : String(e);
  console.error(text);
  if (process.argv.includes('--self-test')) return app.exit(1);
  if (started) return dialog.showErrorBox('Er liep iets mis in YeluStudio', text);
  dialog.showErrorBox('YeluStudio kan niet starten', `Installeer YeluStudio opnieuw. Blijft dit gebeuren, bewaar dan deze tekst:\n\n${text}`);
  app.exit(1);
}
process.on('uncaughtException', fail);
process.on('unhandledRejection', (e) => (started ? console.error('onverwachte fout', e) : fail(e)));

try {
  require('./main');
} catch (e) {
  fail(e);
}
