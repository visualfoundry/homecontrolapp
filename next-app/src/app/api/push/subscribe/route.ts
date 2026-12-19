import { NextRequest, NextResponse } from 'next/server';
import { addSubscription, removeSubscription, type PushSub } from '@/lib/push';
import { sessionUserId } from '@/lib/session-guard';
import { personForUser } from '@/lib/presence';

// POST /api/push/subscribe — save a browser push subscription
export async function POST(req: NextRequest) {
  const body = await req.json() as Partial<PushSub>;
  if (!body?.endpoint || !body?.keys?.p256dh || !body?.keys?.auth) {
    return NextResponse.json({ error: 'Invalid subscription' }, { status: 400 });
  }
  // Whose phone this is, so person-specific alerts (House Security while you're
  // out) reach the right people. Unknown when the user matches no person.
  const userId = await sessionUserId(req);
  const person = userId ? await personForUser(userId) : null;
  addSubscription({
    endpoint: body.endpoint,
    keys: body.keys,
    ...(person ? { personId: person.id } : {}),
  });
  return NextResponse.json({ ok: true });
}

// DELETE /api/push/subscribe — remove a subscription (unsubscribe)
export async function DELETE(req: NextRequest) {
  const { endpoint } = await req.json() as { endpoint?: string };
  if (!endpoint) return NextResponse.json({ error: 'Missing endpoint' }, { status: 400 });
  removeSubscription(endpoint);
  return NextResponse.json({ ok: true });
}
