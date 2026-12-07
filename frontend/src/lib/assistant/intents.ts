/**
 * RUN 02 -- the assistant's intent catalogue (pure, no I/O). Czech and English questions; answers are always Czech (D7).
 * Pattern style adapted from MicroCRM v1.2.0 `src/lib/assistant/intents.ts` (869997c); vocabulary and order are ClearSpace's own.
 * ORDER MATTERS: specific intents first (draft / revise / briefing / commitments ...) so that a word like "porada" in
 * "Připrav mě na poradu" or "Jaké porady máme tento týden?" can no longer fall through to "last meeting" (RUN 01 order bug).
 */
export type Intent =
  | 'revise_draft' | 'draft_follow_up' | 'draft_message' | 'prepare_meeting'
  | 'commitments' | 'decisions' | 'risks' | 'documents' | 'search'
  | 'upcoming_meetings' | 'changes' | 'owners' | 'team' | 'review' | 'my_overdue' | 'daily_brief'
  | 'week' | 'last_meeting' | 'workload' | 'deadlines' | 'attention' | 'focus' | 'summary' | 'status' | 'help' | 'other';

export const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

const MEETING = '(porad|schuz|meeting|jednani|call|sync)';

export const RULES: [Intent, RegExp][] = [
  ['help', /(co (vsechno )?umis|s cim (mi )?(muzes|umis) pomoct|jak mi muzes pomoct|napoveda|\bhelp\b|what can you (do|answer))/],
  ['revise_draft', /(zkrat|kratsi|strucnej|zkratit|formalnej|neformalnej|uprav (tu|ten|to)|prepis (tu|ten|to)|pridej do (zpravy|ni)|shorter|shorten|make it (shorter|more formal|less formal)|more formal|rewrite (it|this|the)|zmen[a-z]* (prijemce|adresat)|posli (to|ji|tu zpravu) |change the recipient|send (it|this) to|address (it|this) to)/],
  ['draft_follow_up', /(follow[- ]?up|navazujici (zpravu|e-?mail|mail)|zapis (z|po) (porad|schuz)|shrnuti (po|z) (porad|schuz)[a-z]* (pro|k odeslani)|recap e-?mail)/],
  ['draft_message', /((priprav|napis|navrhni|sestav|vytvor|draft|write|compose)[a-z]* .{0,40}(zprav|e-?mail|mail\b|vzkaz|message|pripomin|upozorn|note to))/],
  ['prepare_meeting', new RegExp(`((priprav|briefing|podklad|prepare|brief me)[a-z]* .{0,40}${MEETING}|na co se (mam )?pripravit|co (mam|bych mel) vedet pred ${MEETING}|meeting (prep|briefing))`)],
  ['commitments', /(zavaz|domluvil|dohodl|domluven|dohodnut|action item|commitment|\bagree|ukoly z (porad|schuz|meeting)|co (z porady|ze schuzky|z meetingu) plyne|kdo (ma )?(splnit|dodat))/],
  ['decisions', /(rozhodl|rozhodnut|schvalil|schvalen|odsouhlas|decision|\bdecide|approved|otevren[a-z]* otazk|nevyresen[a-z]* otazk|open question)/],
  ['attention', /(ohrozen|vyzaduj[a-z]* pozornost|pozornost|at risk|need[s]? attention|attention)/],
  ['risks', /(rizik|\brisk|blok|block|brzdi|zavislost|dependen|blocker|co (nam )?bran)/],
  ['documents', /(dokument|dokumentac|soubor|prilohy|\bpodklad|kde najdu|odkazy? na|\bdocs?\b|documentation|\bfiles?\b|google drive|\bdrive\b)/],
  // "Co jsme řešili na poslední poradě?" is about that meeting, not a free-text search
  ['last_meeting', new RegExp(`(na|z|ze) (posledni|minule|predchozi|last|previous) ${MEETING}`)],
  ['search', /(co (jsme|se) .{0,20}(resil|resilo|psal|psalo|rikal|rikalo|probir|zminoval)|najdi|vyhledej|hledej|dohledej|zminky?|zminil|\bohledne\b|\bsearch\b|\bfind\b|what did we (discuss|say|write) about|anything about)/],
  ['upcoming_meetings', new RegExp(`(${MEETING}[a-z]* .{0,30}(tento tyden|tenhle tyden|tomto tydnu|pristi tyden|zitra|dnes|nadchazej|cekaj|planovan|this week|next week|tomorrow|today|upcoming)|(nadchazejici|planovane|dalsi|upcoming|next|scheduled) ${MEETING}|(jake|ktere|kdy) (mame|mam|budou|bude|jsou) ${MEETING}|what meetings|which meetings)`)],
  ['changes', /(zmenil|zmeny|zmena|od vcerej|novinky|co je noveho|co se stalo|naposledy zmen|what changed|what's new|whats new|changes since)/],
  ['owners', /(kdo (to |je |ho |je to )?(ma )?(na starosti|resi|odpovida|zodpovida|vlastni)|kdo za to odpovida|kdo to ma|who (is |'s )?(responsible|in charge)|who owns|who handles)/],
  ['team', /(na cem (pracuje|pracuji|delaji|dela)|co (dela|delaji) (muj |nas )?tym|what (is|are) (my |the )?team (working|doing)|team responsibilit)/],
  ['review', /(ceka na (dokonceni|kontrol|revizi|schvaleni)|cekaji na (dokonceni|kontrol|revizi|schvaleni)|k revizi|ke kontrole|rozpracovan|in review|in progress|awaiting (review|completion))/],
  ['my_overdue', /((\bmam\b|\bmoje\b|\bmoj\b|\bmych\b|\bmne\b|\bi have\b|\bmy\b|\bmine\b).{0,30}(po termin|zpozd|overdue|late|meskam)|(po termin|zpozd|overdue).{0,25}(\bmam\b|\bmoje\b|\bmine\b|\bmy\b))/],
  ['daily_brief', /(prehled dne|denni prehled|muj den|plan (na )?dne|dnesni den|co me dnes ceka|daily brief|my day|today's plan|todays plan|plan for today)/],
  ['week', /(tento tyden|tenhle tyden|tomto tydnu|do konce tydne|co me ceka|this week|end of (the )?week)/],
  ['last_meeting', new RegExp(`((posledni|minul|predchozi|last|previous|recent)[a-z]* ${MEETING}|resili jsme|${MEETING}[a-z]*\\b)`)],
  ['workload', /(kdo ma (nejvic|nejvice|nejmene|kolik)|nejvice otevren|vytizen|workload|pretizen|kolik ukolu ma|who has the most)/],
  ['deadlines', /(termin|hori|deadline|zpozd|po splatnosti|overdue|due (soon|date)|late tasks)/],
  ['focus', /(soustred|zamer|co mam (dnes |ted )?delat|priorit|na co bych|co bych mel|focus|what should i (do|work on))/],
  ['summary', /(souhrn|shrn|prehled|summary|summari[sz]e|report|overview)/],
  ['status', /(stav|jak (je|jsme|jsou) na tom|jak to vypada|jak se dari|status|postup|progress|how is .{0,40} (going|doing))/],
];

export function classifyIntent(message: string): Intent {
  const m = fold(message);
  for (const [intent, re] of RULES) if (re.test(m)) return intent;
  return 'other';
}

/** Intents the bounded LLM router may choose (never help / revise / other). */
export const ROUTABLE: Intent[] = ['status', 'summary', 'deadlines', 'my_overdue', 'focus', 'daily_brief', 'week', 'attention', 'risks',
  'workload', 'team', 'review', 'owners', 'changes', 'last_meeting', 'upcoming_meetings', 'commitments', 'decisions', 'prepare_meeting',
  'documents', 'search', 'draft_message', 'draft_follow_up'];

/**
 * A follow-up that leans on the previous answer ("A co termíny?", "Kdo to má na starosti?", "A co jsme si domluvili minule?",
 * "Zkrať tu zprávu"): short, or starts with "a/and", or uses a pronoun instead of naming a project.
 */
export function isFollowUp(message: string): boolean {
  const m = fold(message);
  // RUN 03 eval: an explicit plural / "all" scope is a new question about every project, never a follow-up of the focused one, however
  // short ("Které projekty vyžadují pozornost?", "Co blokuje dokončení projektů?"). Diacritics matter: "projektů" is plural, "projektu" is not.
  if (/projekt(y|ů|ech|ům|ami)(?!\p{L})|(^|\P{L})všech|(^|\P{L})(all|every|projects)(?!\p{L})/u.test(message.toLowerCase())) return false;
  if (/^(a|and|ok|dobre|a jeste|jeste)\b/.test(m)) return true;
  if (/\b(it|that|those|them|this one)\b/.test(m)) return true;
  // Czech pronouns only in a Czech sentence: English "to" ("likely to slip") is not the pronoun "to" (RUN 03 evaluation)
  const english = /\b(what|which|who|how|is|are|the|any|anything|about|does|did|will|should)\b/.test(m);
  if (!english && /\b(to|tu|ten|tom|tam|tech|nich|nimi|toho|tohle|tuhle|minule)\b/.test(m)) return true;
  return m.split(' ').length <= 4;
}

/** True when the question asks about the caller's own work ("moje", "mám", "my"). */
export const asksAboutMe = (message: string) => /(\bmam\b|\bmoje\b|\bmoji\b|\bmych\b|\bmuj\b|\bmne\b|\bme\b|\bmy\b|\bmine\b|\bi\b)/.test(fold(message));

/** "od poslední porady" -- the changes window starts at the last meeting instead of yesterday. */
export const sinceLastMeeting = (message: string) => new RegExp(`(od (posledni|minule) ${MEETING}|since (the )?last ${MEETING})`).test(fold(message));

/** Search terms of a free-text question: question words and filler removed, diacritics folded. */
const SEARCH_STOP = new Set(('co jsme se resili resilo resil psali psalo rikali rikalo probirali zminoval zminky zminil ohledne najdi vyhledej hledej dohledej '
  + 'o k ke ve na za do pro z ze s a i nebo jak kde kdy kdo je jsou byl bylo byla mame mam mi me nam nas vas jaky jake jaka ktery ktere ktera '
  + 'projekt projektu projektech ukol ukolu ukoly tom tu ten to tech tema tematu vsechno vse neco nejake prosim muzes '
  + 'what did we discuss say write about anything find search the a an of in on for to is are was were any our my').split(' '));
export function searchTerms(message: string): string[] {
  return [...new Set(fold(message).split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !SEARCH_STOP.has(w)))].slice(0, 6);
}
