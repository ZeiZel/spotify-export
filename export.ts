#!/usr/bin/env bun
/**
 * Spotify library exporter — Bun + TypeScript, driven by the signed-in Yab browser.
 *
 * Exports ONLY what is saved in the profile:
 *   • saved tracks   — Liked Songs (with added dates)
 *   • saved albums   — albums saved (liked) in the library, with their tracklists
 *   • followed artists — artists the user follows (subscriptions)
 *   • playlists      — the user's own playlists (tracks + added dates)
 *
 * Track metadata for playlist entries is kept in `catalog` so playlists can be
 * rendered, but the "songs" collection is Liked Songs only. No discographies
 * or unrelated albums/tracks are collected.
 *
 * Endpoints: Spotify Web Player ones used by the player itself (spclient +
 * Pathfinder) with an in-memory TOTP token, plus the official Web API for
 * artist genres (best-effort; a local genre cache is kept in
 * data/genres-cache.json so genres survive Web API quota limits).
 *
 * Tokens and cookies never touch the disk and are never logged.
 *
 * Usage:
 *   bun run export.ts                  # full export -> data/spotify.json
 *   bun run export.ts --skip-overview  # skip artist bios (faster)
 */

import { createHash, createHmac, randomBytes } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const OUT = resolve(ROOT, args.includes('--out') ? args[args.indexOf('--out') + 1]! : 'data/spotify.json');
const CACHE_PATH = join(ROOT, 'data/genres-cache.json');
const WITH_ARTIST_OVERVIEW = !args.includes('--skip-overview');

const OAUTH_CLIENT_ID = 'cfe923b2d660439caf2b557b21f31221';
const OAUTH_REDIRECT = 'https://developer.spotify.com';
const OAUTH_SCOPES = [
  'email', 'openid', 'profile', 'user-read-email', 'user-read-private',
  'user-library-read', 'playlist-read-private', 'playlist-read-collaborative',
  'user-follow-read', 'user-top-read', 'user-read-recently-played',
].join(' ');

// Spotify Web Player's public TOTP secret (version 61), decoded as the player
// bundle does: XOR each char code with (index % 33 + 9), join decimal numbers
// as ASCII digits, and use those bytes as the HMAC-SHA1 key.
const TOTP_SECRET_V61 = [...',7/*F("rLJ2oxaKL^f+E1xvP@N']
  .map((c, i) => String(c.charCodeAt(0) ^ ((i % 33) + 9)))
  .join('');

function totp(serverTimeSec: number): string {
  const counter = Math.floor(serverTimeSec / 30);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const h = createHmac('sha1', TOTP_SECRET_V61).update(buf).digest();
  const o = h[h.length - 1]! & 0x0f;
  const v = ((h[o]! & 0x7f) << 24) | (h[o + 1]! << 16) | (h[o + 2]! << 8) | h[o + 3]!;
  return String(v % 1_000_000).padStart(6, '0');
}

function parseFirstJson(text: string): any {
  const clean = text.replace(/\n\(\d+ steps?\)\s*$/, '').trim();
  try {
    return JSON.parse(clean);
  } catch {
    const starts = [clean.indexOf('{'), clean.indexOf('[')].filter((i) => i >= 0);
    const start = Math.min(...starts);
    const ends = [clean.lastIndexOf('}'), clean.lastIndexOf(']')].filter((i) => i >= 0);
    const end = Math.max(...ends);
    if (start < 0 || end < start) throw new Error(`No JSON in response: ${clean.slice(0, 200)}`);
    return JSON.parse(clean.slice(start, end + 1));
  }
}

export function yab(code: string, timeout = 600): string {
  let lastError = '';
  for (let attempt = 0; attempt < 6; attempt++) {
    const p = Bun.spawnSync(['yab', 'exec', '-', '--json', '--output-limit', '32000', '--timeout', String(timeout)], {
      stdin: new TextEncoder().encode(code),
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const stdout = p.stdout.toString('utf8');
    if (p.exitCode !== 0) {
      lastError = `yab exec failed (${p.exitCode}): ${stdout} ${p.stderr.toString('utf8')}`;
      if (/permission expired|Start a new task/i.test(lastError) && attempt < 5) {
        Bun.sleepSync(600);
        continue;
      }
      throw new Error(lastError);
    }
    const outer = JSON.parse(stdout);
    const text: string = (outer.content ?? []).map((c: { text: string }) => c.text).join('\n');
    if (outer.isError) {
      lastError = text;
      if (/permission expired|Start a new task/i.test(text) && attempt < 5) {
        Bun.sleepSync(600);
        continue;
      }
      throw new Error(text);
    }
    return text;
  }
  throw new Error(lastError || 'yab exec failed');
}

export function yabJson(code: string, timeout = 600): any {
  return parseFirstJson(yab(code, timeout));
}

export function obtainPlayerToken(tabId: string): string {
  const ref = JSON.stringify(tabId);
  const st = yabJson(`return __tool("fetch", {url: "https://open.spotify.com/api/server-time", tab: ${ref}})`);
  const m = (typeof st === 'string' ? st : JSON.stringify(st)).match(/serverTime[^0-9]*(\d+)/);
  if (!m) throw new Error('Could not read Spotify server time from Yab');
  const code = totp(Number(m[1]));
  const url = `https://open.spotify.com/api/token?reason=transport&productType=web_player&totp=${code}&totpServer=${code}&totpVer=61`;
  const res = yabJson(`return __tool("fetch", {url: ${JSON.stringify(url)}, tab: ${ref}})`);
  const obj = typeof res === 'string' ? parseFirstJson(res) : res;
  if (!obj.accessToken) throw new Error(`Spotify token error: ${obj.error?.message ?? 'unknown'}`);
  return obj.accessToken as string;
}

/**
 * Web API token with user scopes via the PKCE flow of Spotify's web client:
 * the accounts.spotify.com authorization page is opened in an agent tab and
 * approved silently by the signed-in session (prompt=none).
 */
export async function obtainWebApiToken(): Promise<string> {
  const verifier = randomBytes(64).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: OAUTH_CLIENT_ID,
    scope: OAUTH_SCOPES,
    redirect_uri: OAUTH_REDIRECT,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state: randomBytes(16).toString('base64url'),
    response_mode: 'web_message',
    prompt: 'none',
  });
  const authUrl = 'https://accounts.spotify.com/oauth2/v2/auth?' + params.toString();
  const tabId = yabJson(`const t = open(${JSON.stringify(authUrl)}); return JSON.stringify({id: t.id})`).id as string;
  let html = '';
  try {
    html = yab(`const t = tab(${JSON.stringify(tabId)}); const h = await t.eval("document.documentElement.outerHTML"); t.close(); return h;`) as string;
  } catch (e) {
    try { yab(`const t = tab(${JSON.stringify(tabId)}); t.close(); return "ok";`); } catch { /* ignore */ }
    throw e;
  }
  const codeMatch = html.match(/"code":\s*"([^"]+)"/);
  if (!codeMatch) {
    const err = html.match(/"error":\s*"([^"]+)"/);
    throw new Error(`Spotify authorization failed${err ? `: ${err[1]}` : ''}`);
  }
  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: OAUTH_CLIENT_ID,
      grant_type: 'authorization_code',
      code: codeMatch[1]!,
      redirect_uri: OAUTH_REDIRECT,
      code_verifier: verifier,
    }).toString(),
  });
  const json = await res.json() as { access_token?: string; error_description?: string; error?: string };
  if (!json.access_token) throw new Error(`Spotify token exchange failed: ${json.error_description ?? json.error ?? res.status}`);
  return json.access_token;
}

/** Browser-side helpers, installed once per agent tab; every call is short (<20s). */
function installerScript(playerToken: string): string {
  return `(async () => {
    const TOKEN = ${JSON.stringify(playerToken)};
    const H = { Authorization: 'Bearer ' + TOKEN, 'spotify-app-version': '896000000', Accept: 'application/json' };
    const SPCLIENT = 'https://spclient.wg.spotify.com';
    const PATHFINDER = 'https://api-partner.spotify.com/pathfinder/v1/query';
    const SHA = {
      decorateContextTracks: '383de00240775c39a6afe0b1055dc562b2a3930894201f9762f3fc32a74971c7',
      queryArtistOverview: 'eafb1620d783ece118e72fbfede2b0064483e029d3c1aafafa1c2de0e25a89e7',
      fetchPlaylist: '5c94045b048151be305a86df3e5c339309cbe07082e2f7975dbf14b055b06e6b',
      getAlbum: '0b6ce3511e1b02e4a40fa95440f992acbe85080eb308af9194322d708fc1914f',
      libraryV3: '83c39c86ce0bd2f045ba068154ef1bf7a75483951fa1c7f1bf28a77b9540f38c',
    };
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const idOf = (uri) => String(uri || '').split(':').pop();
    const bestCover = (sources) => Array.isArray(sources) && sources.length
      ? ([...sources].sort((a, b) => (b.width || 0) - (a.width || 0))[0]?.url ?? null) : null;
    const getJSON = async (url) => {
      for (let a = 0; a < 3; a++) {
        try {
          const r = await fetch(url, { headers: H });
          if (r.ok) return await r.json();
          if (r.status === 429 || r.status >= 500) { await sleep(300 * (a + 1)); continue; }
          return null;
        } catch { await sleep(300 * (a + 1)); }
      }
      return null;
    };
    const gq = async (op, variables) => {
      const body = JSON.stringify({
        variables, operationName: op,
        extensions: { persistedQuery: { version: 1, sha256Hash: SHA[op] } },
      });
      for (let a = 0; a < 3; a++) {
        try {
          const r = await fetch(PATHFINDER, {
            method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body,
          });
          if (r.ok) return (await r.json()).data ?? null;
          if (r.status === 429 || r.status >= 500) { await sleep(300 * (a + 1)); continue; }
          return null;
        } catch { await sleep(300 * (a + 1)); }
      }
      return null;
    };
    const mapLimit = async (items, limit, fn) => {
      const out = new Array(items.length);
      let idx = 0;
      await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (idx < items.length) { const i = idx++; out[i] = await fn(items[i]); }
      }));
      return out;
    };

    const S = {
      uid: null, profile: null, rootItems: [], following: null, publicPlaylists: null,
      liked: null, playlistsRaw: [],
      trackEntries: {}, trackUris: [], likedUris: [], decorated: {},
      followUris: [], followedNames: {}, artistDetails: {}, playlistMeta: {},
      savedAlbums: [], albumUris: [], albumInfo: {},
      webToken: null, webMe: null, artistWeb: {},
    };
    window.__spState = S;

    window.__spApi = {
      async collectIdentity() {
        let uid = null;
        const key = Object.keys(localStorage).find((k) => /^[a-z0-9]{22}:/.test(k));
        if (key) uid = key.slice(0, 22);
        if (!uid) {
          const link = document.querySelector('a[href^="/user/"]');
          if (link) uid = link.getAttribute('href').split('/')[2];
        }
        if (!uid) throw new Error('Could not determine Spotify user id');
        S.uid = uid;
        S.profile = await getJSON(SPCLIENT + '/user-profile-view/v3/profile/' + uid);
        const rootlist = await getJSON(SPCLIENT + '/playlist/v2/user/' + uid + '/rootlist?format=json');
        S.rootItems = rootlist?.contents?.items ?? [];
        S.following = await getJSON(SPCLIENT + '/user-profile-view/v3/profile/' + uid + '/following');
        S.publicPlaylists = await getJSON(SPCLIENT + '/user-profile-view/v3/profile/' + uid + '/playlists');
        return JSON.stringify({ uid, playlists: S.rootItems.length, following: S.following?.profiles?.length ?? 0 });
      },

      async collectPlaylist(playlistId) {
        const items = [];
        let from = 0, total = 0, attributes = {};
        for (;;) {
          const page = await getJSON(SPCLIENT + '/playlist/v2/playlist/' + playlistId +
            '?format=json&from=' + from + '&length=100');
          if (!page) break;
          attributes = page.attributes || attributes;
          total = page.length ?? total;
          const batch = page.contents?.items ?? [];
          items.push(...batch);
          from += batch.length;
          if (!batch.length || from >= total) break;
        }
        return { id: playlistId, attributes, total, items };
      },

      async collectLiked() {
        S.liked = await this.collectPlaylist('37i9dQZF1F5p3rmiWPIYgZ');
        return JSON.stringify({ liked: S.liked.items.length });
      },

      async collectPlaylistByIndex(i) {
        const entry = S.rootItems[i];
        if (!entry) return JSON.stringify({ done: true });
        S.playlistsRaw[i] = await this.collectPlaylist(idOf(entry.uri));
        return JSON.stringify({ index: i, items: S.playlistsRaw[i].items.length, name: S.playlistsRaw[i].attributes?.name });
      },

      buildTrackIndex() {
        S.trackEntries = {};
        const add = (uri, ts, addedBy, source) => {
          if (!uri || !uri.startsWith('spotify:track:')) return;
          const cur = S.trackEntries[uri] ?? { uri, addedAt: ts ?? null, addedBy: addedBy ?? null, playlists: [] };
          if (source) cur.playlists.push(source);
          S.trackEntries[uri] = cur;
        };
        S.likedUris = [];
        for (const item of S.liked?.items ?? []) {
          S.likedUris.push(item.uri);
          add(item.uri, item.attributes?.timestamp, item.attributes?.addedBy, 'Liked Songs');
        }
        for (const pl of S.playlistsRaw.filter(Boolean)) {
          for (const item of pl.items) {
            add(item.uri, item.attributes?.timestamp, item.attributes?.addedBy, pl.attributes?.name ?? pl.id);
          }
        }
        S.trackUris = Object.keys(S.trackEntries);
        return JSON.stringify({ tracks: S.trackUris.length, liked: S.likedUris.length, playlists: S.playlistsRaw.filter(Boolean).length });
      },

      async decorateBatch(start, count) {
        const chunk = S.trackUris.slice(start, start + count);
        const data = await gq('decorateContextTracks', { uris: chunk });
        for (const t of data?.tracks ?? []) S.decorated[t.uri] = t;
        return JSON.stringify({ start, got: (data?.tracks ?? []).length });
      },

      async collectSavedAlbums() {
        S.savedAlbums = [];
        let offset = 0, total = 0, ok = true;
        for (;;) {
          const body = JSON.stringify({
            variables: {
              filters: ['Albums'], order: null, textFilter: null,
              features: ['LIKED_SONGS', 'YOUR_EPISODES_V2', 'CLIPS', 'EVENTS'],
              limit: 50, offset, flatten: false, expandedFolders: [], folderUri: null, includeFoldersWhenFlattening: true,
            },
            operationName: 'libraryV3',
            extensions: { persistedQuery: { version: 1, sha256Hash: SHA.libraryV3 } },
          });
          const r = await fetch(PATHFINDER, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body });
          if (!r.ok) { ok = false; break; }
          const j = await r.json();
          const lib = j?.data?.me?.libraryV3;
          if (!lib) { ok = false; break; }
          total = lib.totalCount ?? total;
          const items = lib.items ?? [];
          for (const it of items) {
            const uri = it?.item?._uri;
            if (uri && uri.startsWith('spotify:album:')) {
              S.savedAlbums.push({ uri, addedAt: it.addedAt?.isoString ?? null });
            }
          }
          offset += items.length;
          if (!items.length || offset >= total) break;
        }
        S.albumUris = S.savedAlbums.map((a) => a.uri);
        return JSON.stringify({ albums: S.savedAlbums.length, ok });
      },

      collectFollowed() {
        S.followUris = [];
        S.followedNames = {};
        for (const p of S.following?.profiles ?? []) {
          if (!p.uri) continue;
          if (!S.followUris.includes(p.uri)) S.followUris.push(p.uri);
          if (p.name) S.followedNames[p.uri] = p.name;
        }
        return JSON.stringify({ followed: S.followUris.length });
      },

      followedBatch(start, count) {
        const chunk = S.followUris.slice(start, start + count);
        return mapLimit(chunk, 5, async (uri) => {
          const d = await gq('queryArtistOverview', { uri, locale: 'en' });
          const a = d?.artistUnion;
          if (!a) return;
          S.artistDetails[uri] = {
            uri,
            name: a.profile?.name ?? S.followedNames[uri] ?? idOf(uri),
            cover: bestCover(a.visuals?.avatarImage?.sources) ??
              (S.following?.profiles ?? []).find((p) => p.uri === uri)?.image_url ?? null,
            followers: a.stats?.followers ?? null,
            monthlyListeners: a.stats?.monthlyListeners ?? null,
            biography: a.profile?.biography?.text ?? null,
          };
        }).then(() => JSON.stringify({ start, got: chunk.length }));
      },

      async playlistMetaSlice(start, count) {
        const all = S.playlistsRaw.filter(Boolean).map((p) => p.id);
        const ids = all.slice(start, start + count);
        await mapLimit(ids, 4, async (id) => {
          const d = await gq('fetchPlaylist', { uri: 'spotify:playlist:' + id, offset: 0, limit: 1, enableWatchFeedEntrypoint: false });
          const p = d?.playlistV2;
          if (p?.__typename === 'Playlist') {
            S.playlistMeta[id] = {
              name: p.name ?? null,
              description: p.description ?? null,
              format: p.format ?? null,
              cover: p.images?.items?.[0]?.sources?.[0]?.url ?? null,
            };
          }
        });
        return JSON.stringify({ got: ids.length });
      },

      async albumSlice(start, count) {
        const uris = S.albumUris.slice(start, start + count);
        await mapLimit(uris, 4, async (uri) => {
          const tracks = [];
          let offset = 0, total = 0, info = null;
          for (;;) {
            const d = await gq('getAlbum', { uri, locale: '', offset, limit: 50 });
            const a = d?.albumUnion;
            if (!a) break;
            if (!info) {
              info = {
                name: a.name ?? null,
                releaseDate: a.date?.isoString ?? null,
                albumType: a.type ?? null,
                cover: bestCover(a.coverArt?.sources),
                artists: (a.artists?.items ?? []).map((x) => ({ uri: x.uri, name: x.profile?.name })).filter((x) => x.uri),
              };
            }
            const items = a.tracksV2?.items ?? [];
            for (const it of items) {
              const t = it?.track;
              if (!t?.uri || !t.uri.startsWith('spotify:track:')) continue;
              tracks.push({
                uri: t.uri,
                name: t.name ?? null,
                artists: (t.artists?.items ?? []).map((x) => x.profile?.name).filter(Boolean),
                artistUris: (t.artists?.items ?? []).map((x) => x.uri).filter(Boolean),
                durationMs: t.duration?.totalMilliseconds ?? null,
                trackNumber: t.trackNumber ?? null,
                discNumber: t.discNumber ?? null,
                explicit: t.contentRating?.label === 'EXPLICIT',
              });
            }
            offset += items.length;
            total = a.tracksV2?.totalCount ?? 0;
            if (!items.length || offset >= total || offset >= 500) break;
          }
          if (info) S.albumInfo[uri] = { ...info, tracks };
        });
        return JSON.stringify({ got: uris.length });
      },

      setWebToken(token) { S.webToken = token; return JSON.stringify({ ok: true }); },

      async webApiMe() {
        const r = await fetch('https://api.spotify.com/v1/me', { headers: { Authorization: 'Bearer ' + S.webToken } });
        if (!r.ok) return JSON.stringify({ ok: false, status: r.status });
        S.webMe = await r.json();
        return JSON.stringify({ ok: true, name: S.webMe.display_name ?? null, hasEmail: Boolean(S.webMe.email), product: S.webMe.product ?? null });
      },

      async webApiArtistBatch(uris) {
        const ids = uris.map(idOf).join(',');
        const r = await fetch('https://api.spotify.com/v1/artists?ids=' + encodeURIComponent(ids), {
          headers: { Authorization: 'Bearer ' + S.webToken },
        });
        if (!r.ok) return JSON.stringify({ ok: false, status: r.status });
        const j = await r.json();
        for (const a of j.artists ?? []) {
          if (!a?.id) continue;
          S.artistWeb['spotify:artist:' + a.id] = {
            genres: a.genres ?? [],
            popularity: a.popularity ?? null,
            followers: a.followers?.total ?? null,
            image: a.images?.[0]?.url ?? null,
          };
        }
        return JSON.stringify({ ok: true, got: (j.artists ?? []).length });
      },

      assemble() {
        const likedSet = new Set(S.likedUris);
        const toSong = (uri) => {
          const d = S.decorated[uri] ?? {};
          const entry = S.trackEntries[uri] ?? {};
          const items = d.artists?.items ?? [];
          return {
            kind: 'Song', id: idOf(uri), uri,
            name: d.name ?? null,
            cover: bestCover(d.albumOfTrack?.coverArt?.sources),
            like: likedSet.has(uri),
            addedAt: entry.addedAt ? new Date(Number(entry.addedAt)).toISOString() : null,
            addedBy: entry.addedBy ?? null,
            playlists: entry.playlists ?? [],
            durationMs: d.duration?.totalMilliseconds ?? null,
            explicit: d.contentRating?.label === 'EXPLICIT',
            artists: items.map((a) => a.profile?.name).filter(Boolean),
            artistUris: items.map((a) => a.uri).filter(Boolean),
            albumId: idOf(d.albumOfTrack?.uri),
            albumUri: d.albumOfTrack?.uri ?? null,
            albumName: d.albumOfTrack?.name ?? null,
            releaseDate: null,
            externalUrl: 'https://open.spotify.com/track/' + idOf(uri),
            genres: [], genre: [],
          };
        };

        const catalog = S.trackUris.map(toSong);
        const byUri = new Map(catalog.map((s) => [s.uri, s]));
        const likedSongs = S.likedUris.map((u) => byUri.get(u)).filter(Boolean);

        const albums = S.savedAlbums.map(({ uri, addedAt }) => {
          const info = S.albumInfo[uri] ?? {};
          const id = idOf(uri);
          const tracks = (info.tracks ?? []).map((t) => ({ ...t, inLibrary: likedSet.has(t.uri) }));
          const artistUris = (info.artists ?? []).map((a) => a.uri).filter(Boolean);
          const artists = (info.artists ?? []).map((a) => a.name).filter(Boolean);
          for (const t of tracks) {
            const c = byUri.get(t.uri);
            if (c && info.releaseDate) c.releaseDate = info.releaseDate;
          }
          return {
            kind: 'Album', id, uri,
            name: info.name ?? null,
            cover: info.cover ?? null,
            like: true,
            savedAt: addedAt ?? null,
            releaseDate: info.releaseDate ?? null,
            albumType: info.albumType ?? null,
            artists, artistUris,
            songs: tracks.map((t) => t.uri),
            tracks,
            songCount: tracks.length,
            librarySongCount: tracks.filter((t) => t.inLibrary).length,
            externalUrl: 'https://open.spotify.com/album/' + id,
            genres: [], genre: [],
          };
        });

        const followedProfiles = S.following?.profiles ?? [];
        const savedList = S.followUris.map((uri) => {
          const det = S.artistDetails[uri] ?? {};
          const prof = followedProfiles.find((p) => p.uri === uri) ?? {};
          const albumsBy = albums.filter((a) => a.artistUris.includes(uri));
          const songsBy = likedSongs.filter((s) => s.artistUris.includes(uri));
          return {
            kind: 'Author', id: idOf(uri), uri,
            name: det.name ?? prof.name ?? idOf(uri),
            cover: det.cover ?? prof.image_url ?? null,
            genres: [], genre: [],
            saved: true,
            followers: det.followers ?? null,
            monthlyListeners: det.monthlyListeners ?? null,
            popularity: null,
            biography: det.biography ?? null,
            albums: albumsBy.map((a) => ({
              kind: 'Album', id: a.id, uri: a.uri, name: a.name, cover: a.cover,
              releaseDate: a.releaseDate, albumType: a.albumType, like: true,
              songs: [], songCount: a.songCount, externalUrl: a.externalUrl,
            })),
            libraryAlbums: albumsBy.map((a) => a.id),
            songs: songsBy.map((s) => s.uri),
            songCount: songsBy.length,
            externalUrl: 'https://open.spotify.com/artist/' + idOf(uri),
          };
        });

        const publicByName = new Map((S.publicPlaylists?.public_playlists ?? []).map((p) => [p.uri, p]));
        const playlists = S.playlistsRaw.filter(Boolean).map((pl) => {
          const id = pl.id;
          const attrs = pl.attributes ?? {};
          const rootEntry = S.rootItems.find((r) => idOf(r.uri) === id);
          const pub = publicByName.get('spotify:playlist:' + id);
          const meta = S.playlistMeta[id] ?? {};
          const items = (pl.items ?? []).map((it) => ({
            uri: it.uri,
            addedAt: it.attributes?.timestamp ? new Date(Number(it.attributes.timestamp)).toISOString() : null,
            addedBy: it.attributes?.addedBy ?? null,
          }));
          const cover = (attrs.pictureSize ?? []).sort((a, b) => (b.width || 0) - (a.width ?? 0))[0]?.url ??
            meta.cover ?? pub?.image_url ?? null;
          return {
            kind: 'Playlist', id, uri: 'spotify:playlist:' + id,
            name: attrs.name ?? meta.name ?? pub?.name ?? id,
            description: attrs.description ?? meta.description ?? pub?.description ?? null,
            cover, format: attrs.format ?? meta.format ?? null, owner: attrs.owner ?? S.uid,
            public: attrs.public ?? Boolean(pub),
            createdAt: rootEntry?.attributes?.timestamp ? new Date(Number(rootEntry.attributes.timestamp)).toISOString() : null,
            songs: items.map((i) => i.uri).filter((u) => u.startsWith('spotify:track:')),
            songItems: items,
            songCount: pl.total ?? items.length,
            externalUrl: 'https://open.spotify.com/playlist/' + id,
          };
        });

        const data = {
          meta: {
            exportedAt: new Date().toISOString(),
            counts: {
              songs: likedSongs.length, albums: albums.length, artists: savedList.length,
              playlists: playlists.length, catalogTracks: catalog.length, likedSongs: likedSet.size,
            },
          },
          account: {
            name: S.webMe?.display_name ?? S.profile?.name ?? null,
            email: S.webMe?.email ?? null,
            id: S.uid,
            country: S.webMe?.country ?? S.profile?.country ?? null,
            product: S.webMe?.product ?? null,
          },
          savedList, playlists, albums, songs: likedSongs, catalog,
          webArtists: S.artistWeb,
        };
        window.__spotifyExportJson = JSON.stringify(data);
        return JSON.stringify({ ok: true, length: window.__spotifyExportJson.length, counts: data.meta.counts });
      },
    };
    return JSON.stringify('installed');
  })()`;
}

const GENRE_RULES: [string, string[]][] = [
  ['METALCORE', ['metalcore', 'deathcore', 'mathcore', 'electronicore', 'trancecore']],
  ['POSTHARDCORE', ['post-hardcore', 'post hardcore', 'screamo', 'emo', 'pop punk', 'punk', 'alternative rock', 'post-punk', 'post punk', 'hardcore', 'midwest emo', 'emo rap']],
  ['METAL', ['metal', 'doom', 'thrash', 'sludge', 'stoner', 'grindcore', 'djent', 'metalcore', 'deathcore']],
  ['RAP', ['rap', 'hip hop', 'hip-hop', 'trap', 'drill', 'grime', 'phonk', 'r&b', 'drift phonk', 'cloud rap', 'emo rap', 'hyperpop']],
  ['EDM', ['edm', 'electronic', 'hardstyle', 'hardcore techno', 'techno', 'house', 'trance', 'dubstep', 'electro', 'synthwave', 'drum and bass', 'dnb', 'future bass', 'bass', 'idm', 'uk garage', 'breakbeat', 'happy hardcore', 'hard dance', 'rawstyle', 'uptempo', 'frenchcore', 'gabber']],
  ['WITCHHOUSE', ['witch house', 'witchhouse', 'darkwave', 'dark wave', 'industrial', 'goth', 'grave wave', 'occult', 'hexd']],
];

function classify(genres: string[]): string[] {
  const text = genres.join(' ').toLowerCase();
  return GENRE_RULES.filter(([, keys]) => keys.some((k) => text.includes(k))).map(([g]) => g);
}

interface CacheArtist {
  genres: string[];
  followers?: number | null;
  popularity?: number | null;
}
interface GenreCache {
  updatedAt?: string;
  artists: Record<string, CacheArtist>;
}

/** Applies Spotify genres from the local cache (updated with fresh Web API data). */
function applyGenres(data: any, cache: GenreCache): void {
  const fresh: Record<string, any> = data.webArtists ?? {};
  for (const [uri, w] of Object.entries(fresh)) {
    const prev = cache.artists[uri] ?? { genres: [] };
    cache.artists[uri] = {
      genres: (w as any).genres?.length ? (w as any).genres : prev.genres,
      followers: (w as any).followers ?? prev.followers ?? null,
      popularity: (w as any).popularity ?? prev.popularity ?? null,
    };
  }
  delete data.webArtists;
  cache.updatedAt = new Date().toISOString();

  const genresOf = (uri: string): string[] => cache.artists[uri]?.genres ?? [];

  for (const a of data.savedList as any[]) {
    a.genres = [...new Set([...(genresOf(a.uri)), ...a.genres])];
    a.genre = classify(a.genres);
    a.followers = a.followers ?? cache.artists[a.uri]?.followers ?? null;
    a.popularity = a.popularity ?? cache.artists[a.uri]?.popularity ?? null;
  }
  for (const s of data.catalog as any[]) {
    s.genres = [...new Set((s.artistUris ?? []).flatMap(genresOf))];
    s.genre = classify(s.genres);
  }
  for (const s of data.songs as any[]) {
    s.genres = [...new Set((s.artistUris ?? []).flatMap(genresOf))];
    s.genre = classify(s.genres);
  }
  for (const a of data.albums as any[]) {
    a.genres = [...new Set((a.artistUris ?? []).flatMap(genresOf))];
    a.genre = classify(a.genres);
  }
  data.meta.genresSource = 'spotify-web-api';
  data.meta.genresCached = Object.values(cache.artists).filter((a) => a.genres.length).length;
}

async function main() {
  const previous = (await Bun.file(OUT).exists()) ? JSON.parse(await Bun.file(OUT).text()) : null;
  let cache: GenreCache = (await Bun.file(CACHE_PATH).exists())
    ? JSON.parse(await Bun.file(CACHE_PATH).text())
    : { artists: {} };
  if (!cache.artists) cache.artists = {};
  // Seed the cache with genres from the previous export snapshot, if any.
  if (previous?.savedList) {
    for (const a of previous.savedList as any[]) {
      if ((a.genres?.length || a.followers != null) && !cache.artists[a.uri]) {
        cache.artists[a.uri] = { genres: a.genres ?? [], followers: a.followers ?? null, popularity: a.popularity ?? null };
      }
    }
  }

  const tabArg = args.indexOf('--tab');
  let tabId: string;
  if (tabArg >= 0 && args[tabArg + 1]) {
    tabId = args[tabArg + 1]!;
  } else {
    console.log('[export] Opening the authenticated Spotify tab in Yab...');
    tabId = yabJson('const t = open("https://open.spotify.com/collection/tracks"); return JSON.stringify({id: t.id})').id as string;
  }
  const ref = JSON.stringify(tabId);
  const call = (expression: string): any =>
    yabJson(`const t = tab(${ref}); return await t.eval(${JSON.stringify(expression)});`);

  const playerToken = obtainPlayerToken(tabId);
  call(installerScript(playerToken));

  console.log('[export] Library:');
  console.log('  ', call('window.__spApi.collectIdentity()'));
  console.log('  ', call('window.__spApi.collectLiked()'));
  const rootCount = JSON.parse(call('JSON.stringify(window.__spState.rootItems.length)')) as number;
  for (let i = 0; i < rootCount; i++) {
    process.stdout.write(`  playlist ${i + 1}/${rootCount}\r`);
    call(`window.__spApi.collectPlaylistByIndex(${i})`);
  }
  console.log('');
  console.log('  ', call('window.__spApi.buildTrackIndex()'));
  const trackCount = JSON.parse(call('JSON.stringify(window.__spState.trackUris.length)')) as number;
  for (let i = 0; i < trackCount; i += 50) {
    process.stdout.write(`  track metadata ${Math.min(i + 50, trackCount)}/${trackCount}\r`);
    call(`window.__spApi.decorateBatch(${i}, 50)`);
  }
  console.log('');

  console.log('[export] Saved albums:');
  console.log('  ', call('window.__spApi.collectSavedAlbums()'));

  console.log('[export] Followed artists:');
  console.log('  ', call('window.__spApi.collectFollowed()'));
  const followedCount = JSON.parse(call('JSON.stringify(window.__spState.followUris.length)')) as number;
  if (WITH_ARTIST_OVERVIEW) {
    for (let i = 0; i < followedCount; i += 12) {
      process.stdout.write(`  artist bios ${Math.min(i + 12, followedCount)}/${followedCount}\r`);
      call(`window.__spApi.followedBatch(${i}, 12)`);
    }
    console.log('');
  }

  // Optional: refresh genres/account via the official Web API when quota allows.
  try {
    const webToken = await obtainWebApiToken();
    call(`window.__spApi.setWebToken(${JSON.stringify(webToken)})`);
    const me = call('window.__spApi.webApiMe()');
    console.log('[export] Web API:', JSON.stringify(me));
    if (me?.ok) {
      const candidateUris = JSON.parse(call('JSON.stringify([...new Set([...window.__spState.followUris, ...window.__spState.likedUris.flatMap((u) => (window.__spState.decorated[u]?.artists?.items ?? []).map((a) => a.uri)).filter(Boolean)])])'));
      const missing = (candidateUris as string[]).filter((u) => !cache.artists[u]?.genres?.length);
      if (missing.length) {
        console.log(`[export] Requesting Spotify genres for ${missing.length} artists not in cache...`);
        let quotaBlocked = false;
        for (let i = 0; i < missing.length && !quotaBlocked; i += 50) {
          const res = call(`window.__spApi.webApiArtistBatch(${JSON.stringify(missing.slice(i, i + 50))})`);
          if (!res?.ok) { quotaBlocked = true; console.log(`  Web API quota limit hit (${res?.status}); using local genre cache`); }
          else process.stdout.write(`  genres ${Math.min(i + 50, missing.length)}/${missing.length}\r`);
        }
        console.log('');
      }
    }
  } catch (e) {
    console.warn('[export] Web API enrichment skipped:', String(e).slice(0, 160));
  }

  const playlistCount = JSON.parse(call('JSON.stringify(window.__spState.playlistsRaw.filter(Boolean).length)')) as number;
  for (let i = 0; i < playlistCount; i += 10) {
    process.stdout.write(`  playlist details ${Math.min(i + 10, playlistCount)}/${playlistCount}\r`);
    call(`window.__spApi.playlistMetaSlice(${i}, 10)`);
  }
  console.log('');

  const albumCount = JSON.parse(call('JSON.stringify(window.__spState.albumUris.length)')) as number;
  console.log(`[export] Fetching tracklists for ${albumCount} saved albums...`);
  for (let i = 0; i < albumCount; i += 8) {
    process.stdout.write(`  albums ${Math.min(i + 8, albumCount)}/${albumCount}\r`);
    call(`window.__spApi.albumSlice(${i}, 8)`);
  }
  console.log('');

  const result = call('window.__spApi.assemble()');
  if (!result.ok) throw new Error(`Assembly failed: ${JSON.stringify(result)}`);
  console.log('[export] Collected:', JSON.stringify(result.counts));

  const total = result.length as number;
  const chunkSize = 24_000;
  let json = '';
  for (let pos = 0; pos < total; pos += chunkSize) {
    const end = Math.min(pos + chunkSize, total);
    const piece = call(`JSON.stringify(window.__spotifyExportJson.slice(${pos},${end}))`) as string;
    json += piece;
    process.stdout.write(`[export] Saving ${json.length}/${total}\r`);
  }
  process.stdout.write('\n');
  const data = JSON.parse(json);

  // Account details are kept from the previous export if the Web API is unavailable.
  if (previous?.account) {
    data.account = {
      name: data.account?.name ?? previous.account.name ?? null,
      email: data.account?.email ?? previous.account.email ?? null,
      id: data.account?.id ?? previous.account.id ?? null,
      country: data.account?.country ?? previous.account.country ?? null,
      product: data.account?.product ?? previous.account.product ?? null,
    };
  }

  applyGenres(data, cache);
  await Bun.write(CACHE_PATH, JSON.stringify(cache));
  await Bun.write(OUT, JSON.stringify(data, null, 2));
  console.log(`[export] Saved ${OUT} (${(Buffer.byteLength(JSON.stringify(data)) / 1024 / 1024).toFixed(2)} MB)`);
  console.log(`[export] Genres cache: ${Object.keys(cache.artists).length} artists`);
  try { yab(`const t = tab(${ref}); t.close(); return 'ok';`); } catch { /* tab might already be closed */ }
}

if (import.meta.main) await main();
