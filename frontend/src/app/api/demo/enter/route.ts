import { NextRequest, NextResponse } from 'next/server';

/**
 * POST /api/demo/enter -- public demo entry. Signs in the dedicated READ-ONLY demo visitor (project role 'viewer' on the demo
 * projects, no Google/Slack connections, not on the AI pilot allowlist) with credentials held ONLY in server env, and returns
 * that visitor's session. The presenter account is never used. Off unless DEMO_VISITOR_EMAIL/PASSWORD are set.
 */
const hits = new Map<string, number[]>(); // ponytail: per-instance limiter; the viewer role + allowlists are the real guard
const LIMIT = 8, WINDOW = 10 * 60_000;

export async function POST(req: NextRequest) {
  const email = process.env.DEMO_VISITOR_EMAIL, password = process.env.DEMO_VISITOR_PASSWORD;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const off = NextResponse.json({ message: 'Demo je dočasně nedostupné.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  if (!email || !password || !url || !anon) return off;
  const ip = (req.headers.get('x-forwarded-for') ?? 'x').split(',')[0].trim();
  const now = Date.now(), recent = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW);
  if (recent.length >= LIMIT) return NextResponse.json({ message: 'Příliš mnoho pokusů. Zkuste to prosím za chvíli.' }, { status: 429 });
  hits.set(ip, [...recent, now]);
  if (hits.size > 5000) hits.clear();
  const r = await fetch(`${url}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: anon, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j?.access_token) return off;
  return NextResponse.json({ access_token: j.access_token, refresh_token: j.refresh_token }, { headers: { 'Cache-Control': 'no-store' } });
}
