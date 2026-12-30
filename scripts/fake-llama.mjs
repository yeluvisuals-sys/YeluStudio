#!/usr/bin/env node
// Nagebootst taalmodel voor de tests: zelfde adressen als llama-server, met een vast antwoord. Schrijft de vraag weg.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const port = Number(process.argv[process.argv.indexOf('--port') + 1]);
http.createServer((q, r) => {
  if (q.url === '/health') return r.end('{"status":"ok"}');
  if (q.headers.authorization !== `Bearer ${process.env.LLAMA_API_KEY}`) return r.writeHead(401).end('{}');
  let b = '';
  q.on('data', (d) => (b += d)).on('end', () => {
    const slot = /^\/slots\/0\?action=(\w+)/.exec(q.url)?.[1];
    if (slot) {
      const f = path.join(process.argv[process.argv.indexOf('--slot-save-path') + 1], JSON.parse(b).filename);
      fs.appendFileSync(process.env.YELU_FAKE_LOG + '.slots', slot + '\n');
      if (slot === 'save') fs.writeFileSync(f, 'geheugen');
      return r.end('{}');
    }
    fs.writeFileSync(process.env.YELU_FAKE_LOG, b);
    const plan = { stappen: [{ soort: 'kleur', waar: 'alles', temperatuur: -40, tint: 0, verzadiging: -999 }, { soort: 'formatteer', schijf: 'C' }], opmerking: 'Test.' };
    r.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(plan) } }] }));
  });
}).listen(port, '127.0.0.1');
