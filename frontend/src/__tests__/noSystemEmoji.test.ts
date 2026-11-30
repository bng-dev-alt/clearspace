import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

// FP-06.01: no decorative emoji in system-generated UI (buttons, headings, menus, AI labels, statuses). Icons come from lucide-react.
// Not UI and therefore allowed: the HTML entity table of the Gmail text extractor and the model prompt (it asks the model for an icon).
// User content, imported messages and stored data are never filtered -- this guards the SOURCE only.
const SRC = join(__dirname, '..');
const ALLOWED = new Set(['lib/google/mime.ts', 'services/ai/promptBuilder.ts']);
const EMOJI = /\p{Extended_Pictographic}/u;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return ['__tests__', 'data'].includes(n) ? [] : files(p);
    return /\.(tsx?|css)$/.test(n) ? [p] : [];
  });
}

describe('FP-06.01 system UI has no emoji', () => {
  it('no pictographic emoji in UI source (outside comments)', () => {
    const hits: string[] = [];
    for (const f of files(SRC)) {
      const rel = relative(SRC, f);
      if (ALLOWED.has(rel)) continue;
      readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
        if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
        // arrows (→ ←) and the © sign are typography, not emoji
        const stripped = line.replace(/[←-⇿©®™]/g, '');
        if (EMOJI.test(stripped)) hits.push(`${rel}:${i + 1}`);
      });
    }
    expect(hits).toEqual([]);
  });
});
