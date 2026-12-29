// Verbinding met de Rust-beeldmotor, die als apart proces draait.
// Crasht de motor, dan blijft de interface werken en wordt hij opnieuw gestart.
import { spawn, ChildProcessWithoutNullStreams } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { app } from 'electron';

interface Pending {
  resolve: (v: { head: any; payload: Buffer }) => void;
  reject: (e: Error) => void;
}

export function enginePath(): string {
  const exe = process.platform === 'win32' ? 'yelu-engine.exe' : 'yelu-engine';
  const candidates = [
    path.join(process.resourcesPath ?? '', 'engine', exe),
    path.join(app.getAppPath(), 'engine', 'target', 'release', exe),
    path.join(__dirname, '..', '..', 'engine', 'target', 'release', exe),
  ];
  for (const c of candidates) if (fs.existsSync(c)) return c;
  throw new Error('Beeldmotor niet gevonden. Installeer YeluStudio opnieuw.');
}

/**
 * Windows controleert een nieuw programma de eerste keer dat het start (gemeten: 8 tot 11 seconden) en houdt intussen
 * het venster tegen. Daarom start de motor na het openen van de app één keer leeg, via een tussenproces dat mag wachten.
 */
export function warmEngine() {
  if (process.platform !== 'win32') return;
  spawn('cmd.exe', ['/d', '/c', `""${enginePath()}""`], { stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true }).on('error', () => undefined);
}

/** Hoort bij de meegeleverde rekenmotoren: na een andere versie wordt alles opnieuw gemeten. */
export const AI_ENGINES = 'openvino-2026.5.1-a';
/** Notities, metingen en klaargezette modellen van de snellere AI-motoren. */
export const aiDir = () => path.join(app.getPath('userData'), 'ai-motor');

export class Engine {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private buf: Buffer = Buffer.alloc(0);
  private pending = new Map<number, Pending>();
  private nextId = 1;
  private queue: Promise<unknown> = Promise.resolve();
  /** voor de prestatietest: welke opdrachten de motor krijgt */
  log?: (op: string, bytes: number) => void;

  /** `ai`: mag deze motor de snellere AI-motoren gebruiken? `rustig`: met lage voorrang, voor werk op de achtergrond. */
  constructor(private ai: () => boolean = () => false, private rustig = false) {}

  private start() {
    const p = spawn(enginePath(), [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env: { ...process.env, YELU_AI_DIR: this.ai() ? aiDir() : '' } });
    if (this.rustig && p.pid)
      try {
        os.setPriority(p.pid, os.constants.priority.PRIORITY_LOW);
      } catch {
        /* dan maar met gewone voorrang */
      }
    this.proc = p;
    this.buf = Buffer.alloc(0);
    this.head = null;
    this.payload = null;
    p.stdout.on('data', (d: Buffer) => this.proc === p && this.onData(d));
    p.stdin.on('error', () => undefined); // de motor is weg; 'exit' meldt het
    p.stderr.on('data', (d: Buffer) => console.error('[beeldmotor]', d.toString()));
    p.on('exit', (code) => {
      // een gestopte of vervangen motor heeft niets meer te melden
      if (this.proc !== p) return;
      this.proc = null;
      const err = new Error(`De beeldmotor is onverwacht gestopt (code ${code}). Probeer het opnieuw.`);
      for (const [, pend] of this.pending) pend.reject(err);
      this.pending.clear();
    });
  }

  // Toestandsmachine: eerst de kop lezen, dan de gegevens rechtstreeks in een buffer
  // van de juiste grootte kopiëren (geen herhaalde samenvoeging van grote blokken).
  private head: any = null;
  private payload: Buffer | null = null;
  private filled = 0;

  private onData(d: Buffer) {
    let data = d;
    while (data.length > 0) {
      if (this.payload) {
        const n = Math.min(data.length, this.payload.length - this.filled);
        data.copy(this.payload, this.filled, 0, n);
        this.filled += n;
        data = data.subarray(n);
        if (this.filled === this.payload.length) this.finish();
        continue;
      }
      this.buf = this.buf.length ? Buffer.concat([this.buf, data]) : data;
      data = Buffer.alloc(0);
      if (this.buf.length < 4) return;
      const hl = this.buf.readUInt32LE(0);
      if (this.buf.length < 4 + hl + 8) return;
      this.head = JSON.parse(this.buf.subarray(4, 4 + hl).toString('utf8'));
      const pl = Number(this.buf.readBigUInt64LE(4 + hl));
      const rest = this.buf.subarray(4 + hl + 8);
      this.buf = Buffer.alloc(0);
      this.payload = Buffer.allocUnsafe(pl);
      this.filled = 0;
      if (pl === 0) this.finish();
      data = rest;
    }
  }

  private finish() {
    const head = this.head;
    const payload = this.payload!;
    this.head = null;
    this.payload = null;
    this.filled = 0;
    const pend = this.pending.get(head.id);
    if (pend) {
      this.pending.delete(head.id);
      if (head.ok) pend.resolve({ head, payload });
      else pend.reject(new Error(head.error ?? 'onbekende fout in de beeldmotor'));
    }
  }

  request(cmd: Record<string, unknown>, payload?: Buffer | Uint8Array): Promise<{ head: any; payload: Buffer }> {
    this.log?.(String(cmd.op), payload?.length ?? 0);
    const run = () =>
      new Promise<{ head: any; payload: Buffer }>((resolve, reject) => {
        if (!this.proc) this.start();
        const id = this.nextId++;
        this.pending.set(id, { resolve, reject });
        const head = Buffer.from(JSON.stringify({ ...cmd, id }), 'utf8');
        const hl = Buffer.alloc(4);
        hl.writeUInt32LE(head.length);
        const pl = Buffer.alloc(8);
        const body = payload ?? Buffer.alloc(0);
        pl.writeBigUInt64LE(BigInt(body.length));
        const stdin = this.proc!.stdin;
        stdin.write(hl);
        stdin.write(head);
        stdin.write(pl);
        if (body.length) stdin.write(body);
      });
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => undefined);
    return p;
  }

  /** Stopt waar de motor mee bezig is; de volgende vraag start een nieuwe. Alleen voor voorbeelden op het scherm. */
  cancel() {
    if (!this.pending.size) return;
    const p = this.proc;
    this.proc = null;
    for (const [, pend] of this.pending) pend.reject(new Error('Geannuleerd'));
    this.pending.clear();
    p?.kill();
  }

  get busy() {
    return this.pending.size > 0;
  }

  stop() {
    this.proc?.stdin.end();
    this.proc = null;
  }
}
