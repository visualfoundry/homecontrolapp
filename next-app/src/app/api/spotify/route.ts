// GET  /api/spotify  — current Spotify playback state
// POST /api/spotify  — send a playback command { action: 'play'|'pause'|'next'|'prev'|'seek'|'volume'|'play_context', value?: number, context_uri?: string }

import { NextRequest, NextResponse } from 'next/server';
import { getSpotifyToken } from '@/lib/spotify-token';

export const dynamic = 'force-dynamic';

const API = 'https://api.spotify.com/v1/me/player';

async function spotifyFetch(path: string, method: string, body?: object) {
  const token = await getSpotifyToken();
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    cache: 'no-store',
  });
  return res;
}

/** Spotify's own words for a refusal, e.g. "Player command failed: Premium required". */
function spotifyMessage(text: string): string {
  try {
    const j = JSON.parse(text) as { error?: { message?: string; reason?: string } };
    return [j.error?.message, j.error?.reason].filter(Boolean).join(' / ') || text.slice(0, 200);
  } catch {
    return text.slice(0, 200);
  }
}

/** With no active device Spotify answers 404 to every command. Starting playback with an
 *  explicit device_id wakes that device instead, so the house system is the default output. */
async function fallbackDeviceId(): Promise<string | null> {
  const res = await spotifyFetch('/devices', 'GET');
  if (!res.ok) return null;
  const { devices } = (await res.json()) as {
    devices?: { id: string | null; name: string; type: string; is_restricted: boolean }[];
  };
  // House Music only: starting on "any other speaker" could mean the phone in your
  // hand, silently. If the house system is not listed, say so instead.
  const house = (devices ?? []).find(d => d.id && !d.is_restricted && /house music/i.test(d.name));
  return house?.id ?? null;
}

export async function GET() {
  try {
    const res = await spotifyFetch('', 'GET');
    // 204 = nothing playing
    if (res.status === 204) {
      return NextResponse.json({ isPlaying: false, track: null });
    }
    if (!res.ok) {
      return NextResponse.json({ error: `Spotify ${res.status}` }, { status: 502 });
    }
    const data = await res.json();
    const item = data.item;
    return NextResponse.json({
      isPlaying: data.is_playing as boolean,
      progressMs: data.progress_ms as number,
      track: item ? {
        id: item.id as string,
        name: item.name as string,
        artist: (item.artists as { name: string }[]).map(a => a.name).join(', '),
        album: item.album.name as string,
        durationMs: item.duration_ms as number,
        artUrl: (item.album.images as { url: string }[])[0]?.url ?? null,
      } : null,
      device: data.device ? {
        id: data.device.id as string,
        name: data.device.name as string,
        type: data.device.type as string,
        volumePct: data.device.volume_percent as number,
      } : null,
      context: data.context ? {
        type: data.context.type as string,
        uri: data.context.uri as string,
      } : null,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'spotify error' },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { action: string; value?: number; context_uri?: string; device_id?: string };
    const { action, value, context_uri, device_id } = body;
    // Append device_id to target a specific player (e.g. the in-browser Web Playback SDK)
    const dq = device_id ? `?device_id=${encodeURIComponent(device_id)}` : '';
    let res: Response;

    // Start playback on a device found by name when none is active, then set Spotify's
    // own volume to 100 % so the amp stays the only volume knob (as transferTo does).
    const playOnFallback = async (uri: string | undefined): Promise<Response> => {
      const id = await fallbackDeviceId();
      if (!id) return new Response('{"error":{"message":"House Music is not available in Spotify right now"}}', { status: 404 });
      const r = await spotifyFetch(`/play?device_id=${encodeURIComponent(id)}`, 'PUT', uri ? { context_uri: uri } : undefined);
      if (r.ok) {
        await new Promise(res2 => setTimeout(res2, 800));
        await spotifyFetch(`/volume?volume_percent=100&device_id=${encodeURIComponent(id)}`, 'PUT');
      }
      return r;
    };

    switch (action) {
      case 'play':
        res = await spotifyFetch(`/play${dq}`, 'PUT');
        if (res.status === 404 && !device_id) res = await playOnFallback(undefined);
        break;
      case 'pause':
        res = await spotifyFetch(`/pause${dq}`, 'PUT');
        break;
      case 'next':
        res = await spotifyFetch('/next', 'POST');
        break;
      case 'prev':
        res = await spotifyFetch('/previous', 'POST');
        break;
      case 'seek':
        res = await spotifyFetch(`/seek?position_ms=${Math.round(value ?? 0)}${device_id ? `&device_id=${encodeURIComponent(device_id)}` : ''}`, 'PUT');
        break;
      case 'volume':
        res = await spotifyFetch(`/volume?volume_percent=${Math.round(value ?? 0)}${device_id ? `&device_id=${encodeURIComponent(device_id)}` : ''}`, 'PUT');
        break;
      case 'play_context':
        res = await spotifyFetch(`/play${dq}`, 'PUT', context_uri ? { context_uri } : undefined);
        if (res.status === 404 && !device_id) res = await playOnFallback(context_uri);
        break;
      case 'transfer':
        // play:false transfers the active device without starting/resuming playback.
        res = await spotifyFetch('', 'PUT', { device_ids: [device_id], play: false });
        break;
      default:
        return NextResponse.json({ error: `unknown action: ${action}` }, { status: 400 });
    }

    // Spotify returns 204 on success for these commands
    if (res.status === 204 || res.ok) {
      return NextResponse.json({ ok: true });
    }
    // Say what Spotify said: a refused command otherwise looks like "nothing happened".
    const text = await res.text();
    const detail = spotifyMessage(text);
    console.warn(`[spotify] ${action} refused: ${res.status} ${text.slice(0, 300)}`);
    // 404/403 = no active device or a refusal — not a server error, just nothing to control
    if (res.status === 404 || res.status === 403) {
      return NextResponse.json({
        ok: false,
        reason: res.status === 404 ? 'no_active_device' : 'refused',
        status: res.status,
        detail,
      });
    }
    return NextResponse.json({ error: `Spotify ${res.status}: ${detail}` }, { status: 502 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'spotify command error' },
      { status: 500 },
    );
  }
}
