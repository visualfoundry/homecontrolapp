// GET /api/spotify/login — send the signed-in user to Spotify to approve access

import { NextRequest, NextResponse } from 'next/server';
import { sessionUserId } from '@/lib/session-guard';
import { signChallenge } from '@/lib/webauthn';
import { spotifyRedirectUri } from '@/lib/spotify-token';

export const dynamic = 'force-dynamic';

const SCOPES = [
  'user-read-playback-state', 'user-modify-playback-state', 'user-read-currently-playing',
  'streaming', 'user-read-email', 'user-read-private', // Web Playback SDK
  'playlist-read-private', 'playlist-read-collaborative', 'user-follow-read',
].join(' ');

export async function GET(req: NextRequest) {
  const userId = await sessionUserId(req);
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const clientId = process.env.SPOTIFY_CLIENT_ID;
  if (!clientId) return NextResponse.json({ error: 'SPOTIFY_CLIENT_ID is not set' }, { status: 500 });

  const url = new URL('https://accounts.spotify.com/authorize');
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    scope: SCOPES,
    redirect_uri: spotifyRedirectUri(req),
    state: await signChallenge(`spotify:${userId}`, 10 * 60), // time to type a password
  }).toString();
  return NextResponse.redirect(url);
}
