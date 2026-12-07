#!/usr/bin/env node
// RUN 03: HARD spending guard for the real Gemini evaluation. A loopback proxy between the LOCAL app (GEMINI_BASE_URL, honoured only outside
// production builds) and Google. Every call is reserved in a PERSISTENT ledger file BEFORE it is forwarded; a call that could exceed the
// owner-approved budget (MAX_CALLS calls, MAX_USD with conservative prices) is refused with 429 and never reaches Google. The ledger only
// grows: restarting the guard or the evaluation never resets the budget. Only non-streaming generateContent is forwarded (exact usage).
//   node scripts/run03-gemini-guard.mjs <port> <ledger.json> <calls-dir>
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const [port = '55697', LEDGER, DIR] = process.argv.slice(2);
if (!LEDGER || !DIR) { console.error('usage: run03-gemini-guard.mjs <port> <ledger.json> <calls-dir>'); process.exit(2); }
const MAX_CALLS = 40, MAX_USD = 0.5;                       // owner approval RUN 03 (do not raise)
const IN_USD = 1.0 / 1e6, OUT_USD = 6.0 / 1e6;             // conservative upper bound per token (input / output incl. thinking)
const UPSTREAM = /^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.GUARD_UPSTREAM ?? '') ? process.env.GUARD_UPSTREAM : 'https://generativelanguage.googleapis.com';   // loopback fake only (dry run)
fs.mkdirSync(DIR, { recursive: true });
const load = () => (fs.existsSync(LEDGER) ? JSON.parse(fs.readFileSync(LEDGER, 'utf8'))
  : { maxCalls: MAX_CALLS, maxUsd: MAX_USD, calls: 0, refused: 0, inputTokens: 0, outputTokens: 0, thoughtTokens: 0, usd: 0, entries: [] });
const save = (l) => { fs.writeFileSync(`${LEDGER}.tmp`, JSON.stringify(l, null, 2)); fs.renameSync(`${LEDGER}.tmp`, LEDGER); };
const reply = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };

http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/__ledger') { const { entries, ...sum } = load(); return reply(res, 200, { ...sum, n: entries.length }); }
  if (req.method !== 'POST' || !/^\/v1beta\/models\/[A-Za-z0-9.-]+:generateContent(\?|$)/.test(req.url ?? '')) return reply(res, 400, { error: { message: 'guard: only generateContent' } });
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', async () => {
    let body; try { body = JSON.parse(raw); } catch { return reply(res, 400, { error: { message: 'guard: bad json' } }); }
    const l = load();
    const maxOut = Number(body.generationConfig?.maxOutputTokens ?? 4000);
    const worst = Math.ceil(raw.length / 2) * IN_USD + 2 * maxOut * OUT_USD;   // thinking can add as much again
    if (l.calls + 1 > MAX_CALLS || l.usd + worst > MAX_USD) {
      l.refused += 1; save(l);
      return reply(res, 429, { error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: `guard: RUN 03 budget (${l.calls}/${MAX_CALLS} calls, $${l.usd.toFixed(4)}/$${MAX_USD})` } });
    }
    const n = l.calls + 1; l.calls = n; l.entries.push({ n, at: new Date().toISOString(), model: req.url.split('/')[3].split(':')[0], state: 'reserved', worstUsd: worst });
    save(l);                                                  // reserved BEFORE the request leaves the machine
    let status = 502, text = '';
    try {
      const r = await fetch(UPSTREAM + req.url, { method: 'POST', body: raw, signal: AbortSignal.timeout(90_000), headers: {
        'Content-Type': 'application/json', 'x-goog-api-key': String(req.headers['x-goog-api-key'] ?? ''), ...(req.headers['x-goog-api-client'] ? { 'x-goog-api-client': String(req.headers['x-goog-api-client']) } : {}) } });
      status = r.status; text = await r.text();
    } catch (e) { text = JSON.stringify({ error: { message: `guard: upstream ${e?.name ?? 'error'}` } }); }
    let u = {}; try { u = JSON.parse(text).usageMetadata ?? {}; } catch { /* non-JSON error */ }
    const inT = u.promptTokenCount ?? 0, outT = u.candidatesTokenCount ?? 0, thT = u.thoughtsTokenCount ?? 0;
    const usd = inT * IN_USD + (outT + thT) * OUT_USD;
    const l2 = load(); const e = l2.entries.find((x) => x.n === n);
    Object.assign(e, { state: 'done', status, inputTokens: inT, outputTokens: outT, thoughtTokens: thT, usd });
    l2.inputTokens += inT; l2.outputTokens += outT; l2.thoughtTokens += thT; l2.usd += usd; save(l2);
    fs.writeFileSync(path.join(DIR, `${String(n).padStart(2, '0')}.json`), JSON.stringify({ n, status, request: body, response: (() => { try { return JSON.parse(text); } catch { return text; } })() }, null, 2));
    console.log(`call ${n}: ${status} in=${inT} out=${outT} thought=${thT} usd=${usd.toFixed(5)} total=${l2.usd.toFixed(4)}`);
    res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(text);
  });
}).listen(Number(port), '127.0.0.1', () => console.log(`gemini guard on 127.0.0.1:${port}, ledger ${LEDGER}`));
