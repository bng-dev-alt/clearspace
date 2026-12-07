/** Czech count agreement: 1 návrh · 2–4 návrhy · 0, 5+ návrhů. (Shared since RUN 11; was private in projectIntelligence.ts.) */
export function plural(n: number, one: string, few: string, many: string): string {
  if (n === 1) return one;
  if (n >= 2 && n <= 4) return few;
  return many;
}

/** Czech verb agreement with a count: 1 and 0 / 5+ take the singular ("je 5 úkolů"), 2–4 the plural ("jsou 3 úkoly"). RUN 03. */
export const verb = (n: number, singular: string, pluralForm: string): string => (n >= 2 && n <= 4 ? pluralForm : singular);
