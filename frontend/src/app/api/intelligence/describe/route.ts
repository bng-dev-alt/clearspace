import { NextRequest } from 'next/server';
import { runAi } from '../../../../lib/ai/gateway';
import { describeCleanupFeature } from '../../../../lib/ai/describeCleanup';

// V1.2 FP-14 "Upravit pomocí AI": same gateway (login, AI allowlist, per-minute limit, daily budget, ledger) as every /api/intelligence route.
export const POST = (req: NextRequest) => runAi(req, describeCleanupFeature);
