// POST /api/presence/manual — { personId, home }: a Who's Home toggle.
//
// The toggle itself writes the EISY variable through the normal command path
// (setD), like any tile. This only records that the change was made by hand, so
// the Wi-Fi sweep leaves that person alone for MANUAL_HOLD_MS instead of undoing
// it on its next pass.

import { type NextRequest, NextResponse } from 'next/server';
import { sessionUserId } from '@/lib/session-guard';
import { recordReading } from '@/lib/presence';
import { fetchConfig } from '@/lib/config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (!(await sessionUserId(req))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const body = await req.json().catch(() => null) as { personId?: string; home?: boolean } | null;
  if (!body?.personId || typeof body.home !== 'boolean') {
    return NextResponse.json({ error: 'Missing personId or home' }, { status: 400 });
  }
  const config = await fetchConfig();
  const person = config.people.find(p => p.id === body.personId);
  if (!person) return NextResponse.json({ error: 'Unknown person' }, { status: 404 });

  recordReading(person.id, { home: body.home, source: 'manual', at: Date.now() });
  console.log(`[presence] ${person.name} → ${body.home ? 'home' : 'away'} (manual)`);
  return NextResponse.json({ ok: true });
}
