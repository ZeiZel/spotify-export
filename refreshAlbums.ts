#!/usr/bin/env bun
/**
 * Fills in full album tracklists (tracks, release date, type) for albums that
 * missed them during the main export (e.g. because of Spotify throttling).
 *
 *   bun run refreshAlbums.ts
 *
 * Reads data/spotify.json, fetches missing albums via the Web Player's
 * `getAlbum` query in an agent tab, and writes the enriched file back.
 */

import { join } from 'node:path';
import { obtainPlayerToken, yab, yabJson } from './export.ts';

const ROOT = import.meta.dir;
const FILE = join(ROOT, 'data/spotify.json');

const data = JSON.parse(await Bun.file(FILE).text()) as any;

function fetchSlice(tabId: string, token: string, uris: string[]) {
  const code = `(async () => {
    const H = { Authorization: 'Bearer ' + ${JSON.stringify(token)}, 'spotify-app-version': '896000000', 'Content-Type': 'application/json', Accept: 'application/json' };
    const SHA = '0b6ce3511e1b02e4a40fa95440f992acbe85080eb308af9194322d708fc1914f';
    const best = (s) => Array.isArray(s) && s.length ? ([...s].sort((a, b) => (b.width || 0) - (a.width || 0))[0]?.url ?? null) : null;
    const one = async (uri) => {
      const tracks = []; let offset = 0, total = 0, info = null;
      for (;;) {
        const body = JSON.stringify({ variables: { uri, locale: '', offset, limit: 50 }, operationName: 'getAlbum', extensions: { persistedQuery: { version: 1, sha256Hash: SHA } } });
        const r = await fetch('https://api-partner.spotify.com/pathfinder/v1/query', { method: 'POST', headers: H, body });
        if (!r.ok) return null;
        const j = await r.json();
        const a = j?.data?.albumUnion;
        if (!a || !a.tracksV2) return null;
        if (!info) info = {
          name: a.name ?? null, releaseDate: a.date?.isoString ?? null, albumType: a.type ?? null,
          cover: best(a.coverArt?.sources),
          artists: (a.artists?.items ?? []).map((x) => ({ uri: x.uri, name: x.profile?.name })).filter((x) => x.uri),
        };
        const items = a.tracksV2.items ?? [];
        for (const it of items) {
          const t = it?.track;
          if (!t?.uri || !t.uri.startsWith('spotify:track:')) continue;
          tracks.push({ uri: t.uri, name: t.name ?? null,
            artists: (t.artists?.items ?? []).map((x) => x.profile?.name).filter(Boolean),
            artistUris: (t.artists?.items ?? []).map((x) => x.uri).filter(Boolean),
            durationMs: t.duration?.totalMilliseconds ?? null, trackNumber: t.trackNumber ?? null,
            discNumber: t.discNumber ?? null, explicit: t.contentRating?.label === 'EXPLICIT' });
        }
        offset += items.length; total = a.tracksV2.totalCount ?? 0;
        if (!items.length || offset >= total || offset >= 500) break;
      }
      return info ? { ...info, tracks } : null;
    };
    const out = {};
    await Promise.all(${JSON.stringify(uris)}.map(async (u) => { const info = await one(u); if (info) out[u] = info; }));
    return JSON.stringify(out);
  })()`;
  return yabJson(`const t = tab(${JSON.stringify(tabId)}); return await t.eval(${JSON.stringify(code)});`) as Record<string, any>;
}

function merge(uri: string, info: any) {
  const album = data.albums.find((a: any) => a.uri === uri);
  if (!album) return;
  const songUris = new Set<string>(data.songs.map((s: any) => s.uri));
  const tracks = (info.tracks ?? []).map((t: any) => ({ ...t, inLibrary: songUris.has(t.uri) }));
  album.name = info.name ?? album.name;
  album.releaseDate = info.releaseDate ?? album.releaseDate;
  album.albumType = info.albumType ?? album.albumType;
  album.cover = info.cover ?? album.cover;
  if (info.artists?.length) {
    album.artists = info.artists.map((a: any) => a.name).filter(Boolean);
    album.artistUris = info.artists.map((a: any) => a.uri);
  }
  album.tracks = tracks;
  album.songs = tracks.length ? tracks.map((t: any) => t.uri) : album.songs;
  album.songCount = tracks.length || album.songCount;
  album.librarySongCount = (album.librarySongCount ?? 0) || tracks.filter((t: any) => t.inLibrary).length;
  for (const s of data.songs as any[]) {
    if (s.albumId === album.id) s.releaseDate = album.releaseDate;
  }
}

const missing: string[] = data.albums.filter((a: any) => !(a.tracks && a.tracks.length)).map((a: any) => a.uri);
console.log(`[albums] ${missing.length} of ${data.albums.length} albums need tracklists`);

if (missing.length) {
  const tabId = yabJson('const t = open("https://open.spotify.com/collection/tracks"); return JSON.stringify({id: t.id})').id as string;
  const token = obtainPlayerToken(tabId);
  let pending = [...missing];
  let waitMs = 2000;
  let filled = 0;

  for (let pass = 0; pass < 12 && pending.length; pass++) {
    if (pass > 0) {
      console.log(`[albums] pass ${pass + 1}: ${pending.length} left, waiting ${Math.round(waitMs / 1000)}s...`);
      await Bun.sleep(waitMs);
      waitMs = Math.min(waitMs * 2, 30000);
    }
    const failed: string[] = [];
    for (let i = 0; i < pending.length; i += 5) {
      const slice = pending.slice(i, i + 5);
      let res: Record<string, any> = {};
      try {
        res = fetchSlice(tabId, token, slice);
      } catch (e) {
        failed.push(...slice);
        continue;
      }
      let sliceOk = 0;
      for (const uri of slice) {
        if (res[uri]) { merge(uri, res[uri]); filled++; sliceOk++; } else failed.push(uri);
      }
      // If an entire slice fails, we are probably throttled: stop this pass early.
      if (sliceOk === 0) {
        failed.push(...pending.slice(i + 5));
        break;
      }
      process.stdout.write(`[albums] filled ${filled}/${missing.length} (pass ${pass + 1}, pending ${failed.length})\r`);
    }
    pending = failed;
    if (filled % 25 === 0 || pass > 0) await Bun.write(FILE, JSON.stringify(data, null, 2));
  }
  console.log('');
  await Bun.write(FILE, JSON.stringify(data, null, 2));
  console.log(`[albums] done: filled ${filled}, still missing ${missing.length - filled}`);
  try { yab(`const t = tab(${JSON.stringify(tabId)}); t.close(); return 'ok';`); } catch { /* ignore */ }
}
