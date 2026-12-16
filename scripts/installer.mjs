// Maakt het Windows-installatiebestand met Inno Setup uit release/win-unpacked.
// Gebruik (op Windows): node scripts/installer.mjs
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const src = join(root, 'release', 'win-unpacked');
if (!existsSync(join(src, 'YeluStudio.exe'))) throw new Error('Eerst bouwen: electron-builder --win dir');

const candidates = [
  process.env.ISCC,
  join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Inno Setup 6', 'ISCC.exe'),
  join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Inno Setup 6', 'ISCC.exe'),
  join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Inno Setup 6', 'ISCC.exe'),
].filter(Boolean);
const iscc = candidates.find((p) => existsSync(p));
if (!iscc) throw new Error('Inno Setup 6 (ISCC.exe) niet gevonden. Installeer het of zet de omgevingsvariabele ISCC.');

execFileSync(iscc, [`/DAppVersion=${version}`, `/DSourceDir=${src}`, join(root, 'build', 'installer.iss')], { stdio: 'inherit' });
console.log(`Klaar: release/YeluStudio-Setup-${version}.exe`);
