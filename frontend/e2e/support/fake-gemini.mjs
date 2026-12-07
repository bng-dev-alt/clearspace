// Falešný Gemini pro lokální E2E (žádná síť ven, žádné kredity). Spuštění: node e2e/support/fake-gemini.mjs <port>
// Odpovídá na POST /v1beta/models/<model>:generateContent. Výstup se odvozuje z přepisu v promptu, takže citace
// jsou doslovné; navíc záměrně vrací halucinované položky, aby E2E ověřilo, že je validátor zahodí.
import http from 'node:http';

const port = Number(process.argv[2] || 55590);
let calls = 0;
const prompts = [];
let last = { system: '', text: '' };
let mode = 'ok'; // FP-06.07: switched by POST /__mode/<ok|fail|invalid|slow> (E2E only)

function reply(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function segmentsFrom(text) {
  // řádky tvaru "[seg-3] 1:05 Petr: text"
  const out = [];
  for (const line of text.split('\n')) {
    const m = /^\[(seg-[\w-]+)\](?: \d+:\d{2}(?::\d{2})?)?(?: ([^:\n]{1,60}):)? (.+)$/.exec(line.trim());
    if (m) out.push({ id: m[1], speaker: m[2] ?? null, text: m[3] });
  }
  return out;
}



// Scénář "Plánovací porada" (e2e/meeting-flow.spec.ts): odpověď podobná skutečnému modelu. Citace nesou jméno mluvčího jako prefix
// ("Petr Novák: release posuneme na pátek"), jedno rozhodnutí je ZÁPORNÉ ("Nerozhodli jsme se zrušit ..."), jedno má jméno JINÉHO mluvčího
// (falešné přisouzení), jeden úkol má vymyšleného vlastníka a jeden vymyšlenou citaci. Validátor musí vše správné nechat a ostatní zahodit/označit.
function planningBrief(segs) {
  const by = (re) => segs.find((s) => re.test(s.text));
  const pre = (s, quote) => `${s.speaker ? s.speaker + ': ' : ''}${quote}`;
  const dec = by(/release posuneme/i);
  const act = by(/připraví migraci/i);
  const neg = by(/Nerozhodli jsme se zrušit/i);
  const risk = by(/Riziko/i);
  const ask = by(/Kdo zajistí/i);
  return {
    summary: 'Plánovací porada řešila release, migraci databáze a testovací prostředí.',
    decisions: [
      ...(dec ? [{ text: 'Release se posouvá na pátek.', evidence: [{ segment_id: dec.id, quote: pre(dec, 'release posuneme na pátek') }] }] : []),
      ...(neg ? [{ text: 'Testovací prostředí se ruší.', evidence: [{ segment_id: neg.id, quote: pre(neg, 'zrušit testovací prostředí') }] }] : []),
      ...(dec ? [{ text: 'Release posouvá Honza.', evidence: [{ segment_id: dec.id, quote: 'Honza Novák: release posuneme na pátek' }] }] : []),
    ],
    action_items: [
      ...(act ? [{ text: 'Připravit migraci databáze.', evidence: [{ segment_id: act.id, quote: pre(act, 'připraví migraci databáze') }], owner_text: 'Honza', due_text: '25. listopadu', existing_card_id: null }] : []),
      ...(act ? [{ text: 'Zkontrolovat certifikát.', evidence: [{ segment_id: act.id, quote: pre(act, 'připraví migraci databáze') }], owner_text: 'Karel Dvořák', due_text: null, existing_card_id: null }] : []),
      { text: 'Vymyšlený úkol.', evidence: [{ segment_id: 'seg-999', quote: 'nikdo to neřekl' }], owner_text: null, due_text: null, existing_card_id: null },
    ],
    follow_ups: [],
    risks: risk ? [{ text: 'Dodavatel může zpozdit certifikát.', evidence: [{ segment_id: risk.id, quote: pre(risk, 'dodavatel může zpozdit certifikát') }] }] : [],
    blockers: [],
    open_questions: ask ? [{ text: 'Kdo zajistí školení týmu?', evidence: [{ segment_id: ask.id, quote: pre(ask, 'Kdo zajistí školení týmu?') }] }] : [],
  };
}

function meetingBrief(text) {
  const segs = segmentsFrom(text);
  if (segs.some((x) => /Plánovací scénář/.test(x.text))) return planningBrief(segs);
  const find = (re) => segs.find((s) => re.test(s.text));
  const decision = find(/Rozhodli/i);
  const action = find(/připraví|pripravi/i);
  const risk = find(/Riziko/i);
  const q = (s, re) => (s.text.match(re) || [s.text.slice(0, 40)])[0];
  return {
    summary: 'Porada řešila release a přípravu migrace.',
    decisions: decision ? [{ text: 'Release se posouvá na pátek.', evidence: [{ segment_id: decision.id, quote: q(decision, /release posuneme na pátek/i) }] }] : [],
    action_items: [
      ...(action ? [{ text: 'Připravit migraci databáze.', evidence: [{ segment_id: action.id, quote: q(action, /připraví migraci databáze/i) }], owner_text: 'Honza', due_text: 'do 25. listopadu', existing_card_id: null }] : []),
      ...(action ? [{ text: 'Zkontrolovat certifikát.', evidence: [{ segment_id: action.id, quote: q(action, /připraví migraci databáze/i) }], owner_text: 'Karel Dvořák', due_text: 'příští týden', existing_card_id: null }] : []),
      { text: 'Vymyšlený úkol.', evidence: [{ segment_id: 'seg-999', quote: 'nikdo to neřekl' }], owner_text: null, due_text: null, existing_card_id: null },
    ],
    follow_ups: [],
    risks: risk ? [{ text: 'Dodavatel může zpozdit certifikát.', evidence: [{ segment_id: risk.id, quote: q(risk, /dodavatel může zpozdit certifikát/i) }] }] : [],
    blockers: [],
    open_questions: [],
  };
}

// Řádky kontextu tvaru "[card:ID] "Název" | ..." a "[item:ID] druh: text"
function refsIn(text) {
  const out = [];
  for (const m of text.matchAll(/\[((?:card|comment|check|activity|item):[^\]\s]+)\]([^\n]*)/g)) out.push({ ref: m[1], rest: m[2] });
  return out;
}

function projectBrief(text) {
  const refs = refsIn(text);
  const blocked = refs.find((r) => r.ref.startsWith('card:') && /Blokováno/.test(r.rest));
  const item = refs.find((r) => r.ref.startsWith('item:'));
  const cardId = blocked ? blocked.ref.slice(5) : null;
  return {
    summary: 'Projekt je ohrožen blokovanou migrací.',
    health_narrative: 'Skóre vychází z blokátoru a úkolu po termínu.',
    risks: [
      // halucinace: neexistující zdroj (musí být zahozeno) + citace, která ve zdroji není (musí být "neověřeno")
      { text: 'Vymyšlené riziko.', severity: 'high', refs: ['card:neexistuje', 'comment:fake'], quote: null },
      ...(blocked ? [{ text: 'Migrace může ohrozit termín.', severity: 'medium', refs: [blocked.ref], quote: 'tohle ve zdroji není' }] : []),
    ],
    blockers: blocked ? [{ text: 'Migrace je blokovaná.', refs: [blocked.ref], quote: null }] : [],
    next_actions: blocked ? [{ text: 'Odblokovat migraci.', kind: 'unblock', refs: [blocked.ref], target_card_id: cardId }, { text: 'Nesmyslný cíl.', kind: 'update', refs: [blocked.ref], target_card_id: 'card-foreign' }] : [],
    open_questions: item ? [{ text: 'Je rozhodnutí z porady stále platné?', refs: [item.ref], quote: null }] : [],
    notes_on_data: [],
  };
}

// V1.2 FP-11: the workspace assistant gets FACTS as JSON; answer with real refs + one invented ref (must be dropped).
// mode 'invalid' = an invented percentage (the server must reject the answer and show the deterministic one).
function assistant(text) {
  const m = /<<<DATA:FACTS>>>\n([\s\S]*?)\n<<<END DATA:FACTS>>>/.exec(text);
  let facts = { projects: [] };
  try { facts = JSON.parse(m?.[1] ?? '{}'); } catch { /* keep empty */ }
  const p = facts.projects?.[0];
  if (!p) return 'Fakta: nejsou k dispozici žádné projekty.';
  if (mode === 'invalid') return `Fakta: ${p.name} [${p.ref}] je hotový na 97 %.`;
  const t = p.overdue?.[0] ?? p.dueSoon?.[0];
  return `Fakta: ${p.name} [${p.ref}] má ${p.counts.overdue} úkolů po termínu${t ? ` (například ${t.title} [${t.ref}])` : ''}.\n`
    + `Doporučení: nejdřív projděte úkoly po termínu. Vymyšlený zdroj [task:neexistuje] se zahodí.`;
}

// RUN 02: cited JSON contract -- one supported line, one invented number and one foreign ref (both must be dropped), one next step.
function assistantJson(text) {
  const m = /<<<DATA:FACTS>>>\n([\s\S]*?)\n<<<END DATA:FACTS>>>/.exec(text);
  let facts = { projects: [] };
  try { facts = JSON.parse(m?.[1] ?? '{}'); } catch { /* keep empty */ }
  const p = facts.projects?.[0];
  if (!p) return JSON.stringify({ answer: [] });
  const t = p.overdue?.[0] ?? p.blocked?.[0] ?? p.dueSoon?.[0];
  if (mode === 'invalid') return JSON.stringify({ answer: [{ text: `${p.name} je hotový na 97 %.`, refs: [p.ref] }] });
  return JSON.stringify({
    answer: [
      { text: `${p.name} má ${p.counts.overdue} úkolů po termínu.`, refs: [p.ref] },
      ...(t ? [{ text: `Nejnaléhavější je ${t.title}.`, refs: [t.ref] }] : []),
      { text: `${p.name} je hotový na 97 %.`, refs: [p.ref] },
      { text: 'Projekt Atlas je ohrožený.', refs: ['project:neexistuje'] },
    ],
    nextSteps: t ? [{ text: `Projděte s řešitelem ${t.title}.`, refs: [t.ref] }] : [],
    missing: ['Odhady pracnosti v datech nejsou.'],
  });
}

// V1.2 FP-14: description cleanup -- returns the draft tidied; mode 'invalid' invents a deadline (the server must reject it)
function cleanup(text) {
  const m = /<<<DATA:DRAFT>>>\n([\s\S]*?)\n<<<END DATA:DRAFT>>>/.exec(text);
  const draft = (m?.[1] ?? '').trim();
  if (mode === 'invalid') return JSON.stringify({ text: `${draft}\n\nTermín: 31. 12. 2026.` });
  const sentences = draft.replace(/\s+/g, ' ').split(/(?<=[.!?])\s+/).filter(Boolean);
  return JSON.stringify({ text: sentences.map((s) => `- ${s.charAt(0).toUpperCase()}${s.slice(1)}`).join('\n') });
}

function chat(text) {
  const blocked = refsIn(text).find((r) => r.ref.startsWith('card:') && /Blokováno/.test(r.rest));
  return `Blokuje to ${blocked ? `[${blocked.ref}]` : 'nějaká karta'}. Vymyšlený zdroj [card:neexistuje] se zahodí.`;
}

http
  .createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/__stats') return reply(res, 200, { calls });
    if (req.method === 'GET' && req.url === '/__last') return reply(res, 200, last);
    if (req.method === 'GET' && req.url === '/__prompts') return reply(res, 200, prompts);   // RUN 03: what the model received (security gate)
    // FP-06.07 (E2E only): next answers fail / are invalid / are slow, to prove a failed regeneration keeps the saved result
    const m = /^\/__mode\/(ok|fail|invalid|slow)$/.exec(req.url ?? '');
    if (req.method === 'POST' && m) { mode = m[1]; return reply(res, 200, { mode }); }
    if (req.method !== 'POST' || !/:generateContent/.test(req.url ?? '')) return reply(res, 404, { error: { message: 'not found' } });
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', async () => {
      calls += 1;
      if (mode === 'fail') return reply(res, 503, { error: { message: 'fake outage', status: 'UNAVAILABLE' } });
      if (mode === 'slow') await new Promise((r) => setTimeout(r, 4000));
      let payload = {};
      try { payload = JSON.parse(raw); } catch { return reply(res, 400, { error: { message: 'bad json' } }); }
      const text = (payload.contents ?? []).flatMap((c) => c.parts ?? []).map((p) => p.text ?? '').join('\n');
      const system = (payload.systemInstruction?.parts ?? []).map((p) => p.text ?? '').join('\n');
      last = { system, text };
      prompts.push(`${system}\n${text}`); if (prompts.length > 200) prompts.shift();
      let out;
      if (/analytik porad/.test(system)) out = meetingBrief(text);
      // R7: existující featury; PM záměrně vrací vlastní (halucinované) healthScore, které server musí přepsat vzorcem
      // FP-06.07: the daily-brief prompt also says "AI Project Manager" -> match it first (it used to get the PM shape)
      else if (/Daily Executive Briefing/.test(system)) out = mode === 'invalid' ? { greeting: 'x' } : { greeting: 'Dobré ráno', executiveSummary: `ok (odpověď ${calls})`, completedYesterday: [], topPrioritiesToday: [], capacityAlerts: [], recommendedActions: [] };
      else if (/AI Project Manager/.test(system)) out = { summary: 'PM shrnutí', healthScore: 3, confidenceScore: 80, risks: [], blockers: [], suggestedChanges: [] };
      else if (/optimalizaci a vylepšování zadání/.test(system)) out = { details: 'Lepší popis', acceptanceCriteria: '1.', risks: '', missingInfo: '', checklist: [] };
      else if (/Project Brief/.test(system)) out = projectBrief(text);
      else out = null; // chat = prostý text
      const answer = /asistent týmového pracovního prostoru ClearSpace/.test(system) ? assistantJson(text)
        : /Zařaďte otázku uživatele/.test(system) ? JSON.stringify({ intent: /rozpočet|budget/i.test(text) ? 'search' : /projekt|úkol|stav/i.test(text.split('Otázka:').pop() ?? '') ? 'status' : 'other' })
        : /asistent pracovního prostoru ClearSpace/.test(system) ? assistant(text)
        : /redaktor zadání úkolů/.test(system) ? cleanup(text)
        : out === null ? chat(text) : JSON.stringify(out);
      reply(res, 200, {
        candidates: [{ content: { role: 'model', parts: [{ text: answer }] }, finishReason: 'STOP', index: 0 }],
        usageMetadata: { promptTokenCount: 321, candidatesTokenCount: 123, totalTokenCount: 444 },
        modelVersion: 'fake-gemini',
      });
    });
  })
  .listen(port, '127.0.0.1', () => console.log(`fake gemini on ${port}`));
