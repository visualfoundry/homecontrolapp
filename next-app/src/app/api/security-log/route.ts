// GET /api/security-log?group=Security|Doors — recent events, newest first

import { type NextRequest, NextResponse } from 'next/server';
import { sessionUserId } from '@/lib/session-guard';
import { readSecurityLog } from '@/lib/security-log';

export const dynamic = 'force-dynamic';

const LIMIT = 200;

export async function GET(req: NextRequest) {
  if (!(await sessionUserId(req))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    return NextResponse.json({ events: await readSecurityLog(req.nextUrl.searchParams.get('group'), LIMIT) });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'security log failed' }, { status: 502 });
  }
}
