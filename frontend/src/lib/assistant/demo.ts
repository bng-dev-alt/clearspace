import type { User } from '@supabase/supabase-js';

/**
 * RUN 02 (D2): the PUBLIC DEMO visitor = the server-configured demo account (DEMO_VISITOR_EMAIL, the account /api/demo/enter signs in).
 * Not the user_metadata.demo flag: a user can edit their own metadata, and demo mode lets a caller past the AI allowlist (deterministic only).
 */
export function isDemoVisitor(user: Pick<User, 'email' | 'user_metadata'>, env: Record<string, string | undefined> = process.env): boolean {
  const demoEmail = env.DEMO_VISITOR_EMAIL?.trim().toLowerCase();
  // RUN 02 review: the email only. user_metadata is editable by its owner, so a flag there must never OPEN the assistant to a non-pilot account
  void user.user_metadata;
  return !!demoEmail && user.email?.toLowerCase() === demoEmail;
}
