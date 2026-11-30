import { NextRequest } from 'next/server';
import { loadSavedAi } from '../../../../lib/ai/gateway';
import { aiFeatures } from '../../../../lib/ai/features';
import { authenticate, errorResponse } from '../../../../lib/ai/gateway';
import { AiGatewayError } from '../../../../lib/ai/errors';

// FP-06.07: the caller's saved result of a durable AI analysis + freshness. No quota reservation, no model call (see loadSavedAi).
const SAVED = {
  daily_brief: aiFeatures.dailyBrief,
  project_manager: aiFeatures.projectManager,
  capacity_planning: aiFeatures.capacityPlanning,
  risk_analysis: aiFeatures.riskAnalysis,
  improve: aiFeatures.improve,
} as const;

export const POST = async (req: NextRequest) => {
  const name = req.nextUrl.searchParams.get('feature') ?? '';
  const feature = (SAVED as Record<string, (typeof SAVED)[keyof typeof SAVED]>)[name];
  if (!feature) {
    // an anonymous caller learns nothing (401 first, like every other owner route)
    try { await authenticate(req); } catch (err) { if (err instanceof AiGatewayError) return errorResponse(err); }
    return errorResponse(new AiGatewayError('bad_request', 'Neznámá funkce.'));
  }
  return loadSavedAi(req, feature as Parameters<typeof loadSavedAi>[1]);
};
