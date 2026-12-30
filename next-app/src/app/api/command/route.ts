// POST /api/command — issue a device change or scene activation
//
// Body shapes (per state-contract.md):
//   { "target": "lr-main",  "patch":  { "level": 40 } }
//   { "target": "movie",    "action": "activate" }
//
// Proxies to the real home-control service at STATE_API_BASE_URL.
// Returns 202 immediately; the confirmed patch arrives on /stream.

import { STATE_API_BASE_URL, commandTargetToStateId } from '@/lib/state-service';
import { type NextRequest, NextResponse } from 'next/server';
import { sessionUserId } from '@/lib/session-guard';
import { nameForLog } from '@/lib/presence';
import { isLogged } from '@/lib/security-log';

export const dynamic = 'force-dynamic';

interface CommandBody {
  target: string;
  patch?: Record<string, unknown>;
  action?: string;
}

export async function POST(req: NextRequest) {
  // See /api/state — a revoked session must not still be able to work the house.
  const userId = await sessionUserId(req);
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  let body: CommandBody;
  try {
    body = (await req.json()) as CommandBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  if (!body.target) {
    return NextResponse.json({ error: 'Missing target' }, { status: 400 });
  }

  if (!STATE_API_BASE_URL) {
    return NextResponse.json({ error: 'STATE_API_BASE_URL not configured' }, { status: 503 });
  }

  try {
    const target = await commandTargetToStateId(body.target);
    const res = await fetch(`${STATE_API_BASE_URL}/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // `by` is ours to say, never the caller's.
      body: JSON.stringify({ ...body, target, by: await isLogged(target) ? await nameForLog(userId) : undefined }),
    });
    return new Response(null, { status: res.status === 202 ? 202 : res.status });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'command proxy failed' },
      { status: 502 },
    );
  }
}
