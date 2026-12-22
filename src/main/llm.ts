// Het lokale taalmodel voor tekstopdrachten: start llama-server (llama.cpp) alleen op deze computer, op een
// willekeurige poort met een eigen sleutel, en sluit het weer af als het even niet gebruikt wordt.
import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { app } from 'electron';
import { modelInfo } from './models';

export const LLM_ID = 'taalmodel';
const IDLE_MS = 3 * 60_000;

function serverPath(): string | null {
  const exe = process.platform === 'win32' ? 'llama-server.exe' : 'llama-server';
  const c = [process.env.YELU_LLAMA_SERVER ?? '', path.join(process.resourcesPath ?? '', 'llm', exe), path.join(app.getAppPath(), 'engine', 'llama-win', exe)];
  return c.find((p) => p && fs.existsSync(p)) ?? null;
}

const files = (dir: string) => {
  const all = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.gguf')) : [];
  return { model: all.find((f) => !f.startsWith('mmproj')), vision: all.find((f) => f.startsWith('mmproj')) };
};

/** Kan het taalmodel hier draaien? 'ready', 'download' (nog op te halen) of 'none'. */
export function llmState(): 'ready' | 'download' | 'none' {
  if (!serverPath()) return 'none';
  const m = modelInfo(LLM_ID);
  if (m.installed && files(m.dir).model) return 'ready';
  return m.bytes > 0 ? 'download' : 'none';
}

let proc: ChildProcess | null = null;
let port = 0;
let key = '';
let vision = false;
let starting: Promise<void> | null = null;
let idle: NodeJS.Timeout | null = null;

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const p = (s.address() as net.AddressInfo).port;
      s.close(() => resolve(p));
    });
  });

function request(method: string, url: string, body?: unknown, signal?: AbortSignal): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
    const r = http.request({ host: '127.0.0.1', port, method, path: url, signal, headers: { authorization: `Bearer ${key}`, ...(data ? { 'content-type': 'application/json', 'content-length': data.length } : {}) } }, (res) => {
      const parts: Buffer[] = [];
      res.on('data', (d) => parts.push(d));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(parts).toString('utf8') }));
      res.on('error', reject);
    });
    r.on('error', reject);
    r.end(data);
  });
}

function armIdle() {
  if (idle) clearTimeout(idle);
  idle = setTimeout(stopLlm, IDLE_MS);
}

export function stopLlm() {
  if (idle) clearTimeout(idle);
  idle = null;
  const p = proc;
  proc = null;
  p?.kill();
}

async function start() {
  const exe = serverPath();
  const dir = modelInfo(LLM_ID).dir;
  const f = files(dir);
  if (!exe || !f.model) throw new Error('Het taalmodel staat niet op deze computer.');
  port = await freePort();
  key = crypto.randomBytes(24).toString('hex');
  vision = !!f.vision;
  const threads = Math.max(2, Math.min(8, Math.ceil(os.cpus().length / 2)));
  const args = ['-m', path.join(dir, f.model), '--host', '127.0.0.1', '--port', String(port), '-c', '8192', '-np', '1', '-t', String(threads), '--no-webui'];
  if (f.vision) args.push('--mmproj', path.join(dir, f.vision));
  // de sleutel gaat via de omgeving, zodat ze niet in de proceslijst staat
  const p = spawn(exe, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true, env: { ...process.env, LLAMA_API_KEY: key } });
  let tail = '';
  p.stderr!.on('data', (d: Buffer) => (tail = (tail + d.toString()).slice(-1500)));
  let gone = false;
  p.on('error', () => (gone = true));
  p.on('exit', () => {
    gone = true;
    if (proc === p) proc = null;
  });
  proc = p;
  const end = Date.now() + 120_000;
  while (Date.now() < end) {
    if (gone || proc !== p) {
      console.error('[taalmodel]', tail);
      throw new Error('Het taalmodel kon niet starten.');
    }
    const ok = await request('GET', '/health').then((r) => r.status === 200, () => false);
    if (ok) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  stopLlm();
  throw new Error('Het taalmodel startte niet op tijd.');
}

let current: AbortController | null = null;
export const cancelPrompt = () => current?.abort();

/** Leest uitleg en voorbeelden alvast in, zodat de eerste opdracht niet op dat inlezen wacht. */
export async function warmLlm(messages: unknown[]) {
  if (proc || starting || current || llmState() !== 'ready') return;
  try {
    await (starting = start().finally(() => (starting = null)));
    armIdle();
    await request('POST', '/v1/chat/completions', { messages, max_tokens: 1, cache_prompt: true, chat_template_kwargs: { enable_thinking: false } });
  } catch (e) {
    console.error('[taalmodel]', e);
  }
}

/** Stelt een vraag en geeft het JSON-antwoord terug dat aan het schema voldoet. */
export async function askLlm(messages: unknown[], schema: unknown): Promise<unknown> {
  if (idle) clearTimeout(idle);
  const ctl = (current = new AbortController());
  try {
    if (starting || !proc) await (starting ??= start().finally(() => (starting = null)));
    if (idle) clearTimeout(idle);
    if (ctl.signal.aborted) throw new Error('geannuleerd');
    // zonder beeldbestand kan het model de foto niet bekijken: dan alleen de tekst
    const msgs = vision ? messages : (messages as { role: string; content: unknown }[]).map((m) => (Array.isArray(m.content) ? { ...m, content: m.content.filter((c: any) => c.type === 'text').map((c: any) => c.text).join('\n') } : m));
    const r = await request('POST', '/v1/chat/completions', { messages: msgs, temperature: 0.2, max_tokens: 900, cache_prompt: true, chat_template_kwargs: { enable_thinking: false }, response_format: { type: 'json_schema', json_schema: { name: 'plan', strict: true, schema } } }, ctl.signal);
    if (r.status !== 200) throw new Error(`Het taalmodel gaf een fout (${r.status}).`);
    const c = JSON.parse(r.text).choices?.[0];
    if (c?.finish_reason === 'length') throw new Error('Het antwoord van het taalmodel was te lang.');
    return JSON.parse(c.message.content);
  } catch (e) {
    if (ctl.signal.aborted) throw new Error('geannuleerd');
    throw e;
  } finally {
    if (current === ctl) current = null;
    armIdle();
  }
}
