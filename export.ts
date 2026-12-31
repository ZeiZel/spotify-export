#!/usr/bin/env bun
/**
 * Spotify library exporter — Bun + TypeScript, driven by the authenticated Yab browser.
 *
 * The Spotify Web Player in Yab holds a signed-in session. This script obtains a
 * short-lived session token in memory (TOTP-protected /api/token, exactly as the
 * web player does), then collects the library through the Web Player's own
 * endpoints (spclient.wg.spotify.com + api-partner.spotify.com Pathfinder),
 * because api.spotify.com can be rate-limited (429) on shared egress IPs.
 *
 * The token is never written to disk, printed, or committed.
 *
 * Usage:
 *   bun run export.ts                  # full export -> data/spotify.json
 *   bun run export.ts --no-playcounts  # faster, skips per-track playcount lookup
 *   bun run export.ts --out path.json  # custom output path
 */

import { createHmac } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const OUT = resolve(ROOT, args.includes('--out') ? args[args.indexOf('--out') + 1]! : 'data/spotify.json');
const WITH_PLAYCOUNTS = !args.includes('--no-playcounts');

// Spotify Web Player's public TOTP secret (version 61), decoded as the player's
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
    if (start < 0 || end < start) throw new Error(`No JSON in response: ${clean.slice(0, 160)}`);
    return JSON.parse(clean.slice(start, end + 1));
  }
}

function yab(code: string, timeout = 600): string {
  const p = Bun.spawnSync(['yab', 'exec', '-', '--json', '--output-limit', '32000', '--timeout', String(timeout)], {
    stdin: new TextEncoder().encode(code),
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const stdout = p.stdout.toString('utf8');
  if (p.exitCode !== 0) {
    throw new Error(`yab exec failed (${p.exitCode}): ${stdout} ${p.stderr.toString('utf8')}`);
  }
  const outer = JSON.parse(stdout);
  const text: string = (outer.content ?? []).map((c: { text: string }) => c.text).join('\n');
  if (outer.isError) throw new Error(text);
  return text;
}

function yabJson(code: string, timeout = 600): any {
  return parseFirstJson(yab(code, timeout));
}

function obtainToken(tabId: string): string {
  const ref = JSON.stringify(tabId);
  const st = yabJson(`return __tool("fetch", {url: "https://open.spotify.com/api/server-time", tab: ${ref}})`);
  const stText = typeof st === 'string' ? st : JSON.stringify(st);
  const m = stText.match(/serverTime[^0-9]*(\d+)/);
  if (!m) throw new Error('Could not read Spotify server time from Yab');
  const code = totp(Number(m[1]));
  const url = `https://open.spotify.com/api/token?reason=transport&productType=web_player&totp=${code}&totpServer=${code}&totpVer=61`;
  const res = yabJson(`return __tool("fetch", {url: ${JSON.stringify(url)}, tab: ${ref}})`);
  const obj = typeof res === 'string' ? parseFirstJson(res) : res;
  if (!obj.accessToken) throw new Error(`Spotify token error: ${obj.error?.message ?? 'unknown'}`);
  return obj.accessToken as string;
}

/** Installs the browser-side helper API once; each method is short (<20s). */
function installerScript(token: string, withPlaycounts: boolean): string {
  return `(async () => {
    const TOKEN = ${JSON.stringify(token)};
    const WITH_PLAYCOUNTS = ${JSON.stringify(withPlaycounts)};
    const H = { Authorization: 'Bearer ' + TOKEN, 'spotify-app-version': '896000000', Accept: 'application/json' };
    const SPCLIENT = 'https://spclient.wg.spotify.com';
    const PATHFINDER = 'https://api-partner.spotify.com/pathfinder/v1/query';
    const SHA = {
      decorateContextTracks: '383de00240775c39a6afe0b1055dc562b2a3930894201f9762f3fc32a74971c7',
      getTrack: 'e7b1bf4e95cb3d733d48b442f93006e9712fd504e8b88d7a82e6e3bac9306a6b',
      queryArtistOverview: 'eafb1620d783ece118e72fbfede2b0064483e029d3c1aafafa1c2de0e25a89e7',
      fetchPlaylist: '5c94045b048151be305a86df3e5c339309cbe07082e2f7975dbf14b055b06e6b',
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
      uid: null, me: null, profile: null, rootItems: [], following: null, publicPlaylists: null,
      liked: null, playlistsRaw: [],
      trackEntries: {}, trackUris: [], likedUris: [],
      decorated: {}, playInfo: {}, artistUris: [], artistNames: {}, artistDetails: {},
      genresByArtist: {}, apiTracks: {}, playlistMeta: {},
    };
    window.__spState = S;

    window.__spApi = {
      async collectIdentity() {
        S.me = await getJSON('https://api.spotify.com/v1/me');
        let uid = S.me?.id ?? null;
        if (!uid) {
          const key = Object.keys(localStorage).find((k) => /^[a-z0-9]{22}:/.test(k));
          if (key) uid = key.slice(0, 22);
        }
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
        const LIKED_ID = '37i9dQZF1F5p3rmiWPIYgZ';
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

      async playcountBatch(start, count) {
        const chunk = S.trackUris.slice(start, start + count);
        const results = await mapLimit(chunk, 6, async (uri) => {
          const d = await gq('getTrack', { uri, locale: 'en' });
          const t = d?.trackUnion;
          if (!t) return null;
          return {
            uri,
            playcount: t.playcount ? Number(t.playcount) : null,
            saved: typeof t.saved === 'boolean' ? t.saved : null,
            trackNumber: t.trackNumber ?? null,
            explicit: t.contentRating?.label === 'EXPLICIT' || t.contentRatingV2?.label === 'EXPLICIT',
            releaseDate: t.albumOfTrack?.date?.isoString ?? null,
            artistsFull: [
              ...(t.firstArtist?.items ?? []).map((a) => ({ uri: a.uri, name: a.profile?.name })),
              ...(t.otherArtists?.items ?? []).map((a) => ({ uri: a.uri, name: a.profile?.name })),
            ],
          };
        });
        for (const r of results) if (r) S.playInfo[r.uri] = r;
        return JSON.stringify({ start, got: results.filter(Boolean).length });
      },

      collectArtistUris() {
        const set = new Set(S.artistUris);
        for (const t of Object.values(S.decorated)) {
          for (const a of t.artists?.items ?? []) {
            if (a.uri) { set.add(a.uri); if (a.profile?.name) S.artistNames[a.uri] = a.profile.name; }
          }
        }
        for (const p of Object.values(S.playInfo)) {
          for (const a of (p.artistsFull ?? [])) {
            if (a?.uri) { set.add(a.uri); if (a.name) S.artistNames[a.uri] = a.name; }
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
              date: r.date?.isoString ?? (r.date?.year ? String(r.date.year) : null),
            }))),
          };
        });
        return JSON.stringify({ start, got: chunk.length });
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
              followers: p.followers ?? null,
            };
          }
        });
        return JSON.stringify({ got: playlistIds.length });
      },

      async webApiBatch(kind, start, count) {
        const uris = kind === 'artists' ? S.artistUris : S.trackUris;
        const chunk = uris.slice(start, start + count);
        const ids = chunk.map(idOf).join(',');
        const data = await getJSON('https://api.spotify.com/v1/' + kind + '?ids=' + encodeURIComponent(ids));
        if (kind === 'artists') {
          for (const a of data?.artists ?? []) if (a?.id) S.genresByArtist['spotify:artist:' + a.id] = a.genres ?? [];
        } else {
          for (const t of data?.tracks ?? []) if (t?.id) S.apiTracks['spotify:track:' + t.id] = t;
        }
        return JSON.stringify({ kind, start, ok: Boolean(data) });
      },

      assemble() {
        const GENRE_KEYWORDS = {
          METAL: ['metal', 'black metal', 'death metal', 'heavy metal', 'doom', 'thrash', 'power metal', 'folk metal', 'gothic metal', 'sludge', 'stoner'],
          METALCORE: ['metalcore', 'deathcore', 'mathcore', 'hardcore', 'melodic metalcore'],
          POSTHARDCORE: ['post-hardcore', 'post hardcore', 'screamo', 'emo', 'alternative rock', 'punk'],
          RAP: ['rap', 'hip hop', 'hip-hop', 'trap', 'drill', 'grime', 'phonk', 'r&b'],
          EDM: ['edm', 'electronic', 'hardstyle', 'techno', 'house', 'trance', 'dubstep', 'electro', 'synthwave', 'drum and bass', 'dnb', 'ambient'],
          WITCHHOUSE: ['witch house', 'witchhouse', 'darkwave', 'dark wave', 'goth', 'industrial'],
        };
        const inferGenres = (raw) => {
          const text = String(raw || []).toLowerCase();
          return Object.entries(GENRE_KEYWORDS)
            .filter(([, keys]) => keys.some((k) => text.includes(k)))
            .map(([genre]) => genre);
        };
        const likedSet = new Set(S.likedUris);

        const songs = S.trackUris.map((uri) => {
          const d = S.decorated[uri] ?? {};
          const pi = S.playInfo[uri] ?? {};
          const api = S.apiTracks[uri] ?? {};
          const entry = S.trackEntries[uri] ?? {};
          const artistItems = d.artists?.items?.length ? d.artists.items : (pi.artistsFull ?? []);
          const artistUrisForTrack = artistItems.map((a) => a.uri).filter(Boolean);
          const artistNamesForTrack = artistItems.map((a) => a.profile?.name ?? a.name).filter(Boolean);
          const albumUri = d.albumOfTrack?.uri ?? null;
          const rawGenres = [...new Set(artistUrisForTrack.flatMap((u) => S.genresByArtist[u] ?? []))];
          const inferred = inferGenres(rawGenres.join(' ') + ' ' + artistNamesForTrack.join(' '));
          return {
            kind: 'Song', id: idOf(uri), uri,
            name: d.name ?? api.name ?? null,
            cover: bestCover(d.albumOfTrack?.coverArt?.sources) ?? (api.album?.images?.[0]?.url ?? null),
            like: likedSet.has(uri) || pi.saved === true || api.saved === true,
            addedAt: entry.addedAt ? new Date(Number(entry.addedAt)).toISOString() : null,
            addedBy: entry.addedBy ?? null,
            playlists: entry.playlists ?? [],
            playcount: pi.playcount ?? null,
            popularity: api.popularity ?? null,
            durationMs: d.duration?.totalMilliseconds ?? api.duration_ms ?? null,
            trackNumber: pi.trackNumber ?? api.track_number ?? d.trackNumber ?? null,
            explicit: pi.explicit ?? api.explicit ?? (d.contentRating?.label === 'EXPLICIT'),
            releaseDate: pi.releaseDate ?? api.album?.release_date ?? null,
            artists: artistNamesForTrack,
            artistUris: artistUrisForTrack,
            albumId: idOf(albumUri),
            albumName: d.albumOfTrack?.name ?? api.album?.name ?? null,
            externalUrl: 'https://open.spotify.com/track/' + idOf(uri),
            genre: rawGenres.length ? inferGenres(rawGenres) : inferred,
            rawGenres,
            genreSource: rawGenres.length ? 'spotify' : (inferred.length ? 'heuristic' : 'unknown'),
          };
        });

        const songsByAlbum = {};
        const songsByArtist = {};
        for (const s of songs) {
          if (s.albumId && s.albumName) (songsByAlbum[s.albumId] ??= []).push(s);
          for (const a of s.artistUris) (songsByArtist[a] ??= []).push(s);
        }

        const albums = Object.entries(songsByAlbum).map(([albumId, list]) => {
          const first = list[0];
          return {
            kind: 'Album', id: albumId, uri: 'spotify:album:' + albumId,
            name: first.albumName, cover: first.cover,
            like: list.some((s) => s.like),
            releaseDate: list.find((s) => s.releaseDate)?.releaseDate ?? null,
            artists: first.artists, artistUris: first.artistUris,
            songs: list.map((s) => s.uri), songCount: list.length,
            externalUrl: 'https://open.spotify.com/album/' + albumId,
            genre: first.genre, rawGenres: first.rawGenres, genreSource: first.genreSource,
          };
        });

        const followingProfiles = S.following?.profiles ?? [];
        const savedList = S.artistUris.map((uri) => {
          const det = S.artistDetails[uri] ?? {};
          const knownAlbums = (det.discography ?? []).map((r) => ({
            kind: 'Album', id: idOf(r.uri), uri: r.uri, name: r.name, cover: r.cover,
            releaseDate: r.date, like: false, songs: [], songCount: 0,
            externalUrl: 'https://open.spotify.com/album/' + idOf(r.uri),
          }));
          const rawGenres = S.genresByArtist[uri] ?? [];
          const inferred = inferGenres(rawGenres.join(' ') + ' ' + (det.name ?? ''));
          return {
            kind: 'Author', id: idOf(uri), uri,
            name: det.name ?? S.artistNames[uri] ?? idOf(uri),
            cover: det.cover ?? followingProfiles.find((p) => p.uri === uri)?.image_url ?? null,
            genre: rawGenres.length ? inferGenres(rawGenres) : inferred,
            rawGenres,
            genreSource: rawGenres.length ? 'spotify' : (inferred.length ? 'heuristic' : 'unknown'),
            saved: det.saved ?? followingProfiles.some((p) => p.uri === uri),
            followers: det.followers ?? null,
            monthlyListeners: det.monthlyListeners ?? null,
            biography: det.biography ?? null,
            albums: knownAlbums,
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

        const data = {
          meta: {
            exportedAt: new Date().toISOString(),
            source: 'Yab browser (authenticated Spotify Web Player)',
            api: 'spclient.wg.spotify.com + api-partner.spotify.com/pathfinder' + (WITH_PLAYCOUNTS ? ' + getTrack playcount' : ''),
            genreSource: Object.values(S.genresByArtist).some((g) => g.length) ? 'spotify+heuristic' : 'heuristic',
            counts: {
              songs: songs.length, albums: albums.length, artists: savedList.length,
              playlists: playlists.length, likedSongs: S.likedUris.length,
            },
          },
          account: {
            name: S.me?.display_name ?? S.profile?.name ?? null,
            email: S.me?.email ?? null,
            id: S.uid, country: S.me?.country ?? null, product: S.me?.product ?? null,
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

type StepResult = any;

function main() {
  console.log('[export] Opening authenticated Spotify tab in Yab...');
  const tabId = yabJson('const t = open("https://open.spotify.com/collection/tracks"); return JSON.stringify({id: t.id})').id as string;
  const ref = JSON.stringify(tabId);
  const call = (expression: string, timeout = 20): StepResult =>
    yabJson(`const t = tab(${ref}); return await t.eval(${JSON.stringify(expression)});`, timeout);

  const token = obtainToken(tabId);
  console.log('[export] Session token obtained (in memory only)');
  call(installerScript(token, WITH_PLAYCOUNTS));
  console.log('[export] Identity & library:');
  console.log('  ', call('window.__spApi.collectIdentity()'));
  console.log('  ', call('window.__spApi.collectLiked()'));
  const rootCount = JSON.parse(call('JSON.stringify(window.__spState.rootItems.length)'));
  for (let i = 0; i < rootCount; i++) {
    process.stdout.write(`  playlist ${i + 1}/${rootCount}\r`);
    call(`window.__spApi.collectPlaylistByIndex(${i})`);
  }
  console.log('');
  console.log('  ', call('window.__spApi.buildTrackIndex()'));

  const trackCount = JSON.parse(call('JSON.stringify(window.__spState.trackUris.length)'));
  for (let i = 0; i < trackCount; i += 50) {
    process.stdout.write(`  decorate ${Math.min(i + 50, trackCount)}/${trackCount}\r`);
    call(`window.__spApi.decorateBatch(${i}, 50)`);
  }
  console.log('');

  if (WITH_PLAYCOUNTS) {
    for (let i = 0; i < trackCount; i += 15) {
      process.stdout.write(`  playcounts ${Math.min(i + 15, trackCount)}/${trackCount}\r`);
      call(`window.__spApi.playcountBatch(${i}, 15)`);
    }
    console.log('');
  }

  console.log('  ', call('window.__spApi.collectArtistUris()'));
  const artistCount = JSON.parse(call('JSON.stringify(window.__spState.artistUris.length)'));
  for (let i = 0; i < artistCount; i += 15) {
    process.stdout.write(`  artists ${Math.min(i + 15, artistCount)}/${artistCount}\r`);
    call(`window.__spApi.artistBatch(${i}, 15)`);
  }
  console.log('');

  const playlistIds = JSON.parse(call('JSON.stringify([window.__spState.liked.id, ...window.__spState.playlistsRaw.filter(Boolean).map(p => p.id)])'));
  for (let i = 0; i < playlistIds.length; i += 10) {
    process.stdout.write(`  playlist metadata ${Math.min(i + 10, playlistIds.length)}/${playlistIds.length}\r`);
    call(`window.__spApi.playlistMetaBatch(${JSON.stringify(playlistIds.slice(i, i + 10))})`);
  }
  console.log('');

  // Best-effort enrichment via public Web API (may be 429 on shared IPs)
  for (let i = 0; i < artistCount; i += 50) call(`window.__spApi.webApiBatch("artists", ${i}, 50)`);
  for (let i = 0; i < trackCount; i += 50) call(`window.__spApi.webApiBatch("tracks", ${i}, 50)`);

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
    process.stdout.write(`[export] Downloaded ${json.length}/${total}\r`);
  }
  process.stdout.write('\n');
  const parsed = JSON.parse(json);
  Bun.write(OUT, JSON.stringify(parsed, null, 2));
  console.log(`[export] Saved ${OUT} (${(Buffer.byteLength(json) / 1024 / 1024).toFixed(2)} MB)`);
}

main();
