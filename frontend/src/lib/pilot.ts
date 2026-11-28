/**
 * RUN 12B: one rule for the env pilot lists (HUB_PILOT_USER_IDS, NOTIFY_PILOT_USER_IDS). Fail closed:
 *   comma-separated ClearSpace user ids (UUIDs) -> only those accounts; anything that is not a UUID is ignored;
 *   unset, empty or no valid id               -> NOBODY;
 *   `*`                                        -> everyone, but ONLY in local development (never in a production build or on Vercel).
 */
type Env = Record<string, string | undefined>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function pilotAllows(raw: string | undefined, userId: string, env: Env = process.env): boolean {
  const v = (raw ?? '').trim();
  if (v === '*') return env.NODE_ENV !== 'production' && !env.VERCEL_ENV;
  const ids = v.split(',').map((s) => s.trim().toLowerCase()).filter((s) => UUID.test(s));
  return ids.includes(userId.toLowerCase());
}
