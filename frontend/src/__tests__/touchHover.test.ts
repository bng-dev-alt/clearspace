import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * RUN 13 regression (iPadOS Safari "double tap" on the Board tab): a :hover rule on a navigation tab that starts a transition
 * makes the first tap a "hover" and swallows the click. The tab hover rules must therefore sit inside `@media (hover: hover)`.
 * This is a static guard of the cause; the behaviour itself on a real iPad is an owner check (OWNER_CHECKLIST).
 */
const TABS = ['.view-switch-btn', '.nav-link', '.mg-tab', '.mg-subnav a'];

/** CSS with every `@media (hover: hover) { … }` block removed (brace matching), so only UNGUARDED rules remain. */
function unguarded(css: string): string {
  let out = ''; let i = 0;
  for (;;) {
    const j = css.indexOf('@media (hover: hover)', i);
    if (j < 0) return out + css.slice(i);
    out += css.slice(i, j);
    let k = css.indexOf('{', j), depth = 1; k++;
    while (depth > 0 && k < css.length) { if (css[k] === '{') depth++; else if (css[k] === '}') depth--; k++; }
    i = k;
  }
}
const read = (f: string) => fs.readFileSync(path.resolve(__dirname, '../app', f), 'utf8');

describe('touch: navigation tab hover is guarded by (hover: hover)', () => {
  for (const file of ['globals.css', 'monograph.css']) {
    const css = read(file);
    const bare = unguarded(css);
    for (const tab of TABS) {
      it(`${file}: no unguarded ${tab}:hover`, () => {
        const bad = bare.split('}').map((r) => r.split('{')[0]).filter((sel) => sel.includes(':hover') && sel.split(',').some((s) => s.includes(tab + ':hover')));
        expect(bad).toEqual([]);
      });
    }
  }
  it('the guarded hover rules still exist (desktop pointer keeps its hover feedback)', () => {
    const all = read('globals.css') + read('monograph.css');
    for (const tab of TABS) expect(all).toMatch(new RegExp(`@media \\(hover: hover\\)[^]*?${tab.replace('.', '\\.')}:hover`));
  });
});
