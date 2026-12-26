// Server-side Spotify access token manager.
// Uses the stored refresh token to get/renew access tokens without user interaction.
//
// Spotify expires refresh tokens six months after sign-in, however much they are
// used, so the app has to be able to sign in again: /api/spotify/login starts it and
// /api/spotify/callback saves the new token here. That saved token wins over
// SPOTIFY_REFRESH_TOKEN, which only seeds a fresh install.

import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { NextResponse } from 'next/server';

const TOKEN_URL = 'https://accounts.spotify.com/api/token';

/** Outside the app folder on purpose: that folder sits inside Apache's document root. */
const TOKEN_FILE = process.env.SPOTIFY_TOKEN_FILE ?? join(homedir(), '.hca-spotify.json');

/** The saved sign-in is missing or no longer accepted; only signing in again helps. */
export class SpotifyLoginExpired extends Error {
  constructor() { super('Spotify login expired'); }
}

let cachedToken: string | null = null;
let expiresAt = 0;
/** Refresh token Spotify has rejected, so the 5 s poll does not keep retrying it. */
let rejectedToken: string | null = null;

function loadRefreshToken(): string | null {
  try {
    const saved = JSON.parse(readFileSync(TOKEN_FILE, 'utf8')) as { refreshToken?: string };
    if (saved.refreshToken) return saved.refreshToken;
  } catch { /* nothing saved yet */ }
  return process.env.SPOTIFY_REFRESH_TOKEN || null;
}

function saveRefreshToken(refreshToken: string): void {
  const tmp = `${TOKEN_FILE}.tmp`;
  writeFileSync(tmp, JSON.stringify({ refreshToken, savedAt: new Date().toISOString() }), { mode: 0o600 });
  renameSync(tmp, TOKEN_FILE);
}

async function requestToken(params: Record<string, string>) {
  const { SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET } = process.env;
  if (!SPOTIFY_CLIENT_ID || !SPOTIFY_CLIENT_SECRET) {
    throw new Error('Spotify env vars not set (SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET)');
  }
  const creds = Buffer.from(`${SPOTIFY_CLIENT_ID}:${SPOTIFY_CLIENT_SECRET}`).toString('base64');
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: {
      'Authorization': `Basic ${creds}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams(params),
    cache: 'no-store',
  });
  if (!res.ok) {
    const text = (await res.text()).slice(0, 300);
    console.warn(`[spotify] ${params.grant_type} failed: ${res.status} ${text}`);
    if (res.status === 400 && text.includes('invalid_grant')) throw new SpotifyLoginExpired();
    throw new Error(`Spotify token request failed ${res.status}`);
  }
  return (await res.json()) as { access_token: string; expires_in: number; refresh_token?: string };
}

export async function getSpotifyToken(): Promise<string> {
  if (cachedToken && Date.now() < expiresAt - 30_000) {
    return cachedToken;
  }

  const refreshToken = loadRefreshToken();
  if (!refreshToken || refreshToken === rejectedToken) throw new SpotifyLoginExpired();

  try {
    const data = await requestToken({ grant_type: 'refresh_token', refresh_token: refreshToken });
    if (data.refresh_token && data.refresh_token !== refreshToken) saveRefreshToken(data.refresh_token);
    cachedToken = data.access_token;
    expiresAt = Date.now() + data.expires_in * 1000;
    return cachedToken;
  } catch (err) {
    if (err instanceof SpotifyLoginExpired) rejectedToken = refreshToken;
    throw err;
  }
}

/** Finish a sign-in: swap the one-time code for a refresh token and save it. */
export async function completeSpotifyLogin(code: string, redirectUri: string): Promise<void> {
  const data = await requestToken({ grant_type: 'authorization_code', code, redirect_uri: redirectUri });
  if (!data.refresh_token) throw new Error('Spotify returned no refresh token');
  saveRefreshToken(data.refresh_token);
}

/** Must match an address registered in the Spotify developer dashboard exactly. */
export function spotifyRedirectUri(req: Request): string {
  const host = req.headers.get('host') ?? '';
  const scheme = /^(localhost|127\.0\.0\.1)(:|$)/.test(host) ? 'http' : 'https';
  return `${scheme}://${host}/api/spotify/callback`;
}

/** Shared failure response. Not a 401: the app reads that as its own session ending. */
export function spotifyErrorResponse(err: unknown): NextResponse {
  if (err instanceof SpotifyLoginExpired) {
    return NextResponse.json({ error: err.message, loginExpired: true }, { status: 502 });
  }
  const message = err instanceof Error ? err.message : 'spotify error';
  console.warn(`[spotify] ${message}`);
  return NextResponse.json({ error: message }, { status: 500 });
}
