#!/usr/bin/env bun
/**
 * Spotify library exporter — Bun + TypeScript, driven by the signed-in Yab browser.
 *
 * 1. Library data (Liked Songs, playlists, tracks, artists, playlists metadata)
 *    comes from the Spotify Web Player endpoints used by the player itself,
 *    with a short-lived Web Player token obtained in memory via TOTP.
 * 2. Real Spotify genres, account e-mail and artist popularity come from the
 *    official Web API. The Web API token is obtained through the PKCE flow
 *    that Spotify's own web client uses: the accounts.spotify.com page is
 *    opened in an agent tab (so the already signed-in session authorises it),
 *    the code is exchanged in memory, and API calls run inside that tab.
 * 3. Albums get their full tracklist via the Web Player's `getAlbum` query.
 *
 * Tokens and cookies never touch the disk and are never logged.
 *
 * Usage:
 *   bun run export.ts                  # full export -> data/spotify.json
 *   bun run export.ts --skip-albums    # skip full album tracklists (faster)
 *   bun run export.ts --skip-overview  # skip artist overview/discography (faster)
 */

import { createHash, createHmac, randomBytes } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const OUT = resolve(ROOT, args.includes('--out') ? args[args.indexOf('--out') + 1]! : 'data/spotify.json');
const WITH_ALBUM_TRACKS = !args.includes('--skip-albums');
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
 * Full Web API token with user scopes, obtained with the same PKCE flow
 * Spotify's own web client uses. The authorization page is opened in an agent
 * tab, so the signed-in session approves it silently (prompt=none).
 */
async function obtainWebApiToken(): Promise<string> {
  const verifier = randomBytes(64).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const state = randomBytes(16).toString('base64url');
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: OAUTH_CLIENT_ID,
    scope: OAUTH_SCOPES,
    redirect_uri: OAUTH_REDIRECT,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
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
  const body = new URLSearchParams({
    client_id: OAUTH_CLIENT_ID,
    grant_type: 'authorization_code',
    code: codeMatch[1]!,
    redirect_uri: OAUTH_REDIRECT,
    code_verifier: verifier,
  });
  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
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
      trackEntries: {}, trackUris: [], likedUris: [],
      decorated: {}, artistUris: [], artistNames: {}, artistDetails: {}, playlistMeta: {},
      albumInfo: {}, albumUris: [], webToken: null, webMe: null, artistWeb: {},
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
        return JSON.stringify({ uid, playlists: S.rootItems.length, followed: S.following?.profiles?.length ?? 0 });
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
        S.artistUris = [];
        S.artistNames = {};
        for (const p of S.following?.profiles ?? []) {
          if (p.uri) { S.artistUris.push(p.uri); if (p.name) S.artistNames[p.uri] = p.name; }
        }
        return JSON.stringify({ tracks: S.trackUris.length, liked: S.likedUris.length, playlists: S.playlistsRaw.filter(Boolean).length });
      },

      async decorateBatch(start, count) {
        const chunk = S.trackUris.slice(start, start + count);
        const data = await gq('decorateContextTracks', { uris: chunk });
        for (const t of data?.tracks ?? []) S.decorated[t.uri] = t;
        return JSON.stringify({ start, got: (data?.tracks ?? []).length });
      },

      collectArtistUris() {
        const set = new Set(S.artistUris);
        for (const t of Object.values(S.decorated)) {
          for (const a of t.artists?.items ?? []) {
            if (a.uri) { set.add(a.uri); if (a.profile?.name) S.artistNames[a.uri] = a.profile.name; }
          }
        }
        S.artistUris = [...set];
        return JSON.stringify({ artists: S.artistUris.length });
      },

      async artistBatch(start, count) {
        const chunk = S.artistUris.slice(start, start + count);
        await mapLimit(chunk, 5, async (uri) => {
          const d = await gq('queryArtistOverview', { uri, locale: 'en' });
          const a = d?.artistUnion;
          if (!a) return;
          S.artistDetails[uri] = {
            uri,
            name: a.profile?.name ?? S.artistNames[uri] ?? idOf(uri),
            cover: bestCover(a.visuals?.avatarImage?.sources) ??
              (S.following?.profiles ?? []).find((p) => p.uri === uri)?.image_url ?? null,
            followers: a.stats?.followers ?? null,
            monthlyListeners: a.stats?.monthlyListeners ?? null,
            biography: a.profile?.biography?.text ?? null,
            saved: typeof a.saved === 'boolean' ? a.saved : (S.following?.profiles ?? []).some((p) => p.uri === uri),
            discography: (a.discography?.albums?.items ?? []).flatMap((g) => (g.releases?.items ?? []).map((r) => ({
              uri: r.uri, name: r.name, cover: bestCover(r.coverArt?.sources),
              releaseDate: r.date?.isoString ?? (r.date?.year ? String(r.date.year) : null),
              type: r.type ?? null,
            }))),
          };
        });
        return JSON.stringify({ start, got: chunk.length });
      },

      collectAlbumUris() {
        const list = [];
        for (const t of Object.values(S.decorated)) {
          const a = t?.albumOfTrack?.uri;
          if (a && !list.includes(a)) list.push(a);
        }
        S.albumUris = list;
        return JSON.stringify({ albums: list.length });
      },

      async playlistMetaSlice(start, count) {
        const all = [S.liked.id, ...S.playlistsRaw.filter(Boolean).map((p) => p.id)];
        return await this.playlistMetaBatch(all.slice(start, start + count));
      },

      async playlistMetaBatch(playlistIds) {
        await mapLimit(playlistIds, 4, async (id) => {
          const d = await gq('fetchPlaylist', {
            uri: 'spotify:playlist:' + id, offset: 0, limit: 1, enableWatchFeedEntrypoint: false,
          });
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
        return JSON.stringify({ got: playlistIds.length });
      },

      async albumSlice(start, count) {
        return await this.albumBatch((S.albumUris ?? []).slice(start, start + count));
      },

      async albumBatch(albumUris) {
        await mapLimit(albumUris, 4, async (uri) => {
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
        return JSON.stringify({ got: albumUris.length });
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
        const GENRE_RULES = [
          ['METALCORE', ['metalcore', 'deathcore', 'mathcore', 'electronicore', 'trancecore']],
          ['POSTHARDCORE', ['post-hardcore', 'post hardcore', 'screamo', 'emo', 'pop punk', 'punk', 'alternative rock', 'post-punk', 'post punk', 'hardcore', 'midwest emo', 'emo rap']],
          ['METAL', ['metal', 'doom', 'thrash', 'sludge', 'stoner', 'grindcore', 'djent', 'metalcore', 'deathcore']],
          ['RAP', ['rap', 'hip hop', 'hip-hop', 'trap', 'drill', 'grime', 'phonk', 'r&b', 'drift phonk', 'cloud rap', 'emo rap', 'hyperpop']],
          ['EDM', ['edm', 'electronic', 'hardstyle', 'hardcore techno', 'techno', 'house', 'trance', 'dubstep', 'electro', 'synthwave', 'drum and bass', 'dnb', 'future bass', 'bass', 'idm', 'uk garage', 'breakbeat', 'happy hardcore', 'hard dance', 'rawstyle', 'uptempo', 'frenchcore', 'gabber']],
          ['WITCHHOUSE', ['witch house', 'witchhouse', 'darkwave', 'dark wave', 'industrial', 'goth', 'grave wave', 'occult', 'hexd']],
        ];
        const classify = (genres) => {
          const text = (genres || []).join(' ').toLowerCase();
          return GENRE_RULES.filter(([, keys]) => keys.some((k) => text.includes(k))).map(([g]) => g);
        };
        const likedSet = new Set(S.likedUris);

        const songs = S.trackUris.map((uri) => {
          const d = S.decorated[uri] ?? {};
          const entry = S.trackEntries[uri] ?? {};
          const artistItems = d.artists?.items ?? [];
          const artistUrisForTrack = artistItems.map((a) => a.uri).filter(Boolean);
          const artistNamesForTrack = artistItems.map((a) => a.profile?.name).filter(Boolean);
          const albumUri = d.albumOfTrack?.uri ?? null;
          const genres = [...new Set(artistUrisForTrack.flatMap((u) => S.artistWeb[u]?.genres ?? []))];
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
            artists: artistNamesForTrack,
            artistUris: artistUrisForTrack,
            albumId: idOf(albumUri),
            albumUri,
            albumName: d.albumOfTrack?.name ?? null,
            releaseDate: null,
            externalUrl: 'https://open.spotify.com/track/' + idOf(uri),
            genres,
            genre: classify(genres),
          };
        });

        const songsByAlbum = {};
        const songsByArtist = {};
        for (const s of songs) {
          if (s.albumId) (songsByAlbum[s.albumId] ??= []).push(s);
          for (const a of s.artistUris) (songsByArtist[a] ??= []).push(s);
        }

        const albums = Object.entries(songsByAlbum).map(([albumId, list]) => {
          const first = list[0];
          const uri = 'spotify:album:' + albumId;
          const info = S.albumInfo[uri] ?? null;
          const fullTracks = (info?.tracks ?? []).map((t) => ({ ...t, inLibrary: Boolean(S.trackEntries[t.uri]) }));
          const artistUris = info?.artists?.length ? info.artists.map((a) => a.uri) : first.artistUris;
          const artistNames = info?.artists?.length ? info.artists.map((a) => a.name).filter(Boolean) : first.artists;
          const genres = [...new Set(artistUris.flatMap((u) => S.artistWeb[u]?.genres ?? []))];
          const releaseDate = info?.releaseDate ?? null;
          for (const s of list) s.releaseDate = releaseDate;
          return {
            kind: 'Album', id: albumId, uri,
            name: info?.name ?? first.albumName,
            cover: info?.cover ?? first.cover,
            like: list.some((s) => s.like),
            releaseDate,
            albumType: info?.albumType ?? null,
            artists: artistNames,
            artistUris,
            songs: fullTracks.length ? fullTracks.map((t) => t.uri) : list.map((s) => s.uri),
            tracks: fullTracks,
            songCount: fullTracks.length || list.length,
            librarySongCount: list.length,
            externalUrl: 'https://open.spotify.com/album/' + albumId,
            genres,
            genre: classify(genres),
          };
        });

        const followingProfiles = S.following?.profiles ?? [];
        const savedList = S.artistUris.map((uri) => {
          const det = S.artistDetails[uri] ?? {};
          const web = S.artistWeb[uri] ?? {};
          const genres = web.genres ?? [];
          const albumsOut = (det.discography ?? []).map((r) => ({
            kind: 'Album', id: idOf(r.uri), uri: r.uri, name: r.name, cover: r.cover,
            releaseDate: r.releaseDate, albumType: r.type, like: false, songs: [], songCount: 0,
            externalUrl: 'https://open.spotify.com/album/' + idOf(r.uri),
          }));
          return {
            kind: 'Author', id: idOf(uri), uri,
            name: det.name ?? S.artistNames[uri] ?? idOf(uri),
            cover: det.cover ?? web.image ?? followingProfiles.find((p) => p.uri === uri)?.image_url ?? null,
            genres,
            genre: classify(genres),
            saved: det.saved ?? followingProfiles.some((p) => p.uri === uri),
            followers: web.followers ?? det.followers ?? null,
            monthlyListeners: det.monthlyListeners ?? null,
            popularity: web.popularity ?? null,
            biography: det.biography ?? null,
            albums: albumsOut,
            libraryAlbums: albums.filter((a) => a.artistUris.includes(uri)).map((a) => a.id),
            songs: (songsByArtist[uri] ?? []).map((s) => s.uri),
            songCount: (songsByArtist[uri] ?? []).length,
            externalUrl: 'https://open.spotify.com/artist/' + idOf(uri),
          };
        });

        const LIKED_ID = '37i9dQZF1F5p3rmiWPIYgZ';
        const publicByName = new Map((S.publicPlaylists?.public_playlists ?? []).map((p) => [p.uri, p]));
        const allPlaylists = [S.liked, ...S.playlistsRaw.filter(Boolean)];
        const playlists = allPlaylists.map((pl, idx) => {
          const id = idx === 0 ? LIKED_ID : pl.id;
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
            meta.cover ?? pub?.image_url ?? (id === LIKED_ID ? 'https://misc.scdn.co/liked-songs/liked-songs-640.png' : null);
          return {
            kind: 'Playlist', id, uri: 'spotify:playlist:' + id,
            name: attrs.name ?? meta.name ?? pub?.name ?? (id === LIKED_ID ? 'Liked Songs' : id),
            description: attrs.description ?? meta.description ?? pub?.description ?? null,
            cover, format: attrs.format ?? meta.format ?? null, owner: attrs.owner ?? S.uid,
            public: attrs.public ?? Boolean(pub),
            createdAt: rootEntry?.attributes?.timestamp ? new Date(Number(rootEntry.attributes.timestamp)).toISOString() : null,
            songs: items.map((i) => i.uri),
            songItems: items,
            songCount: pl.total ?? items.length,
            externalUrl: 'https://open.spotify.com/playlist/' + id,
          };
        });

        const webGenresCount = Object.values(S.artistWeb).filter((a) => (a.genres || []).length).length;
        const data = {
          meta: {
            exportedAt: new Date().toISOString(),
            genresSource: webGenresCount ? 'spotify-web-api' : 'unavailable',
            counts: {
              songs: songs.length, albums: albums.length, artists: savedList.length,
              playlists: playlists.length, likedSongs: S.likedUris.length,
              artistsWithSpotifyGenres: webGenresCount,
            },
          },
          account: {
            name: S.webMe?.display_name ?? S.profile?.name ?? null,
            email: S.webMe?.email ?? null,
            id: S.uid,
            country: S.webMe?.country ?? S.profile?.country ?? null,
            product: S.webMe?.product ?? null,
          },
          savedList, playlists, albums, songs,
        };
        window.__spotifyExportJson = JSON.stringify(data);
        return JSON.stringify({ ok: true, length: window.__spotifyExportJson.length, counts: data.meta.counts });
      },
    };
    return JSON.stringify('installed');
  })()`;
}

export async function main() {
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

  const stateInfo = call('JSON.stringify(typeof window.__spState === "object" && typeof window.__spApi === "object" ? { tracks: window.__spState.trackUris.length, artistsDone: Object.keys(window.__spState.artistDetails || {}).length } : { tracks: 0, artistsDone: 0 })');
  const resuming = stateInfo.tracks > 0;

  if (!resuming) {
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
      process.stdout.write(`  tracks ${Math.min(i + 50, trackCount)}/${trackCount}\r`);
      call(`window.__spApi.decorateBatch(${i}, 50)`);
    }
    console.log('');
    console.log('[export] Collecting artist references...');
    console.log('  ', call('window.__spApi.collectArtistUris()'));
  } else {
    console.log(`[export] Resuming in tab ${tabId}: ${stateInfo.tracks} tracks, ${stateInfo.artistsDone} artist overviews already collected`);
  }

  const artistCount = JSON.parse(call('JSON.stringify(window.__spState.artistUris.length)')) as number;
  const artistsDone = JSON.parse(call('JSON.stringify(Object.keys(window.__spState.artistDetails || {}).length)')) as number;
  if (WITH_ARTIST_OVERVIEW) {
    const start = Math.floor(artistsDone / 12) * 12;
    for (let i = start; i < artistCount; i += 12) {
      process.stdout.write(`  artists ${Math.min(i + 12, artistCount)}/${artistCount}\r`);
      call(`window.__spApi.artistBatch(${i}, 12)`);
    }
    console.log('');
  }

  console.log('[export] Authorising Spotify Web API (genres, e-mail)...');
  let webToken: string | null = null;
  try {
    webToken = await obtainWebApiToken();
    call(`window.__spApi.setWebToken(${JSON.stringify(webToken)})`);
    const me = call('window.__spApi.webApiMe()');
    console.log('  ', me);
    const artistTotal = JSON.parse(call('JSON.stringify(window.__spState.artistUris.length)')) as number;
    let ok = 0;
    for (let i = 0; i < artistTotal; i += 50) {
      process.stdout.write(`  genres ${Math.min(i + 50, artistTotal)}/${artistTotal}\r`);
      const res = call(`window.__spApi.webApiArtistBatch(window.__spState.artistUris.slice(${i}, ${i + 50}))`);
      if (res?.ok) ok += res.got ?? 0;
    }
    console.log('');
    console.log(`  Web API artists with data: ${ok}`);
  } catch (e) {
    console.warn('  Web API enrichment failed:', String(e).slice(0, 300));
  }

  const playlistCount = JSON.parse(call('JSON.stringify(1 + window.__spState.playlistsRaw.filter(Boolean).length)')) as number;
  const playlistDone = JSON.parse(call('JSON.stringify(Object.keys(window.__spState.playlistMeta || {}).length)')) as number;
  for (let i = Math.floor(playlistDone / 10) * 10; i < playlistCount; i += 10) {
    process.stdout.write(`  playlist details ${Math.min(i + 10, playlistCount)}/${playlistCount}\r`);
    call(`window.__spApi.playlistMetaSlice(${i}, 10)`);
  }
  console.log('');

  if (WITH_ALBUM_TRACKS) {
    const albumCount = call('window.__spApi.collectAlbumUris()').albums as number;
    const albumsDone = JSON.parse(call('JSON.stringify(Object.keys(window.__spState.albumInfo || {}).length)')) as number;
    console.log(`[export] Fetching full tracklists for ${albumCount} albums (already ${albumsDone})...`);
    for (let i = Math.floor(albumsDone / 8) * 8; i < albumCount; i += 8) {
      process.stdout.write(`  albums ${Math.min(i + 8, albumCount)}/${albumCount}\r`);
      call(`window.__spApi.albumSlice(${i}, 8)`);
    }
    console.log('');
  }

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
  const parsed = JSON.parse(json);
  await Bun.write(OUT, JSON.stringify(parsed, null, 2));
  console.log(`[export] Saved ${OUT} (${(Buffer.byteLength(json) / 1024 / 1024).toFixed(2)} MB)`);
  try { yab(`const t = tab(${ref}); t.close(); return 'ok';`); } catch { /* tab might already be closed */ }
}

if (import.meta.main) await main();
