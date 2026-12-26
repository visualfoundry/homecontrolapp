// GET /api/spotify/callback — Spotify returns here after the user approves access
//
// Not behind the session middleware: an installed iPhone app opens Spotify in a
// browser sheet that does not carry the app's cookie. The signed, short-lived state
// proves the sign-in was started by someone signed in to this app.

import { NextRequest } from 'next/server';
import { verifyAndClearChallenge } from '@/lib/webauthn';
import { completeSpotifyLogin, spotifyRedirectUri } from '@/lib/spotify-token';

export const dynamic = 'force-dynamic';

const page = (message: string, status: number) => new Response(
  `<!doctype html><meta name="viewport" content="width=device-width"><title>Spotify</title><p>${message}</p>`,
  { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } },
);

export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams;
  const state = await verifyAndClearChallenge(params.get('state') ?? undefined);
  if (!state?.startsWith('spotify:')) {
    return page('This Spotify sign-in link is no longer valid. Tap Reconnect Spotify in Home Control to try again.', 400);
  }
  const code = params.get('code');
  if (!code) {
    return page('Spotify was not connected. Tap Reconnect Spotify in Home Control to try again.', 400);
  }
  try {
    await completeSpotifyLogin(code, spotifyRedirectUri(req));
    console.log(`[spotify] reconnected by user ${state.slice('spotify:'.length)}`);
    return page('Spotify is connected. You can close this page and go back to Home Control.', 200);
  } catch (err) {
    console.warn('[spotify] sign-in failed:', err instanceof Error ? err.message : err);
    return page('Spotify could not be connected. Tap Reconnect Spotify in Home Control to try again.', 502);
  }
}
