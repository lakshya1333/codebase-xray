import { aiConfig } from '@/lib/ai/provider';

export const dynamic = 'force-dynamic';
export function GET() {
  const c = aiConfig();
  return Response.json({ ai: c.enabled, model: c.enabled ? c.model : null });
}
