#!/usr/bin/env bun
/**
 * Imports Spotify's own listening-history export and counts how many times you
 * played each track.
 *
 * Spotify exposes per-user play counts only through the account data export
 * ("Extended streaming history"), not through its API. Request it at
 * https://www.spotify.com/account/privacy (it arrives by e-mail), then:
 *
 *   bun run import:history -- ~/Downloads/my_spotify_data.zip
 *   bun run import:history -- ~/Downloads/Spotify_Account_Data/   (folder)
 *
 * Supported files: Streaming_History_Audio_*.json (Extended streaming history),
 * StreamingHistory*.json (older "Account data" format).
 * A row counts as a play when the track was played for at least 30 seconds.
 *
 * Result: data/plays.json — merged into the site by server.ts automatically.
 */

import { inflateRawSync } from 'node:zlib';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';

const ROOT = import.meta.dir;
const OUT = join(ROOT, 'data/plays.json');
const EXPORT_PATH = join(ROOT, 'data/spotify.json');
const MIN_PLAY_MS = 30_000;

interface Acc {
  plays: number;
  shortPlays: number;
  msPlayed: number;
  lastPlayed: string | null;
  firstPlayed: string | null;
}

interface SongLike {
  uri: string;
  name: string | null;
  artists: string[];
}

function readZipJson(file: string): { name: string; text: string }[] {
  const buf = readFileSync(file);
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error(`${basename(file)}: not a zip archive`);
  const count = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  const out: { name: string; text: string }[] = [];
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    p += 46 + nameLen + extraLen + commentLen;
    if (!name.toLowerCase().endsWith('.json') || name.startsWith('__MACOSX') || name.split('/').pop()!.startsWith('.')) continue;
    if (buf.readUInt32LE(localOffset) !== 0x04034b50) continue;
    const lNameLen = buf.readUInt16LE(localOffset + 26);
    const lExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(dataStart, dataStart + compSize);
    let content: Buffer;
    if (method === 0) content = raw;
    else if (method === 8) content = inflateRawSync(raw);
    else continue;
    out.push({ name, text: content.toString('utf8') });
  }
  return out;
}

function collectJsonFiles(path: string): string[] {
  const st = statSync(path);
  if (st.isFile()) return path.toLowerCase().endsWith('.json') ? [path] : [];
  const res: string[] = [];
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const full = join(path, entry.name);
    if (entry.isDirectory()) res.push(...collectJsonFiles(full));
    else if (entry.name.toLowerCase().endsWith('.json')) res.push(full);
  }
  return res;
}

const norm = (s: string) =>
  s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\(feat[^)]*\)|\[feat[^\]]*\]|\(with[^)]*\)|\(ft\.[^)]*\)/g, ' ')
    .replace(/[^a-z0-9а-яё]+/g, ' ').trim();

function main() {
  const inputs = process.argv.slice(2).filter((a) => a !== '--');
  if (!inputs.length) {
    console.error('Usage: bun run import:history -- <spotify-export.zip | folder | history.json> [...]');
    process.exit(1);
  }

  const songs: SongLike[] = existsSync(EXPORT_PATH) ? (JSON.parse(readFileSync(EXPORT_PATH, 'utf8')).songs ?? []) : [];
  const byKey = new Map<string, string>();
  const byName = new Map<string, string[]>();
  for (const s of songs) {
    if (!s.name) continue;
    const primary = s.artists?.[0] ?? '';
    byKey.set(`${norm(s.name)}|${norm(primary)}`, s.uri);
    const key = norm(s.name);
    byName.set(key, [...(byName.get(key) ?? []), s.uri]);
  }
  const resolveLegacy = (name: string, artist: string): string | null => {
    const k = `${norm(name)}|${norm(artist)}`;
    if (byKey.has(k)) return byKey.get(k)!;
    const cand = byName.get(norm(name));
    return cand && cand.length === 1 ? cand[0]! : null;
  };

  const docs: { name: string; text: string }[] = [];
  for (const input of inputs) {
    const full = resolve(input.replace(/^~(?=$|\/)/, process.env.HOME ?? '~'));
    if (!existsSync(full)) throw new Error(`Path not found: ${full}`);
    if (full.toLowerCase().endsWith('.zip')) docs.push(...readZipJson(full));
    else for (const f of collectJsonFiles(full)) docs.push({ name: basename(f), text: readFileSync(f, 'utf8') });
  }

  const tracks = new Map<string, Acc>();
  const unlinked = new Map<string, { name: string; artist: string; acc: Acc }>();
  let rows = 0, extended = 0, legacy = 0, episodes = 0, noUri = 0;
  const range: { first: string | null; last: string | null } = { first: null, last: null };

  const bump = (acc: Acc, ms: number, ts: string | null) => {
    if (ms >= MIN_PLAY_MS) acc.plays++; else acc.shortPlays++;
    acc.msPlayed += ms;
    if (ts) {
      if (!acc.firstPlayed || ts < acc.firstPlayed) acc.firstPlayed = ts;
      if (!acc.lastPlayed || ts > acc.lastPlayed) acc.lastPlayed = ts;
      if (!range.first || ts < range.first) range.first = ts;
      if (!range.last || ts > range.last) range.last = ts;
    }
  };

  for (const { name, text } of docs) {
    let data: any;
    try { data = JSON.parse(text); } catch { console.warn(`  skip ${name}: not JSON`); continue; }
    if (!Array.isArray(data)) continue;
    for (const item of data) {
      if (!item || typeof item !== 'object') continue;
      if ('spotify_track_uri' in item || 'master_metadata_track_name' in item) {
        extended++;
        rows++;
        if (item.episode_name || item.audiobook_title) { episodes++; continue; }
        const ms = Number(item.ms_played) || 0;
        const ts = typeof item.ts === 'string' ? item.ts : null;
        const uri: string | null = item.spotify_track_uri && String(item.spotify_track_uri).startsWith('spotify:track:') ? String(item.spotify_track_uri) : null;
        if (uri) {
          const acc = tracks.get(uri) ?? { plays: 0, shortPlays: 0, msPlayed: 0, lastPlayed: null, firstPlayed: null };
          bump(acc, ms, ts);
          tracks.set(uri, acc);
        } else {
          noUri++;
          const trackName = item.master_metadata_track_name ?? '';
          const artistName = item.master_metadata_album_artist_name ?? '';
          const resolved = trackName ? resolveLegacy(trackName, artistName) : null;
          if (resolved) {
            const acc = tracks.get(resolved) ?? { plays: 0, shortPlays: 0, msPlayed: 0, lastPlayed: null, firstPlayed: null };
            bump(acc, ms, ts);
            tracks.set(resolved, acc);
          } else if (trackName) {
            const key = `${norm(trackName)}|${norm(artistName)}`;
            const rec = unlinked.get(key) ?? { name: trackName, artist: artistName, acc: { plays: 0, shortPlays: 0, msPlayed: 0, lastPlayed: null, firstPlayed: null } };
            bump(rec.acc, ms, ts);
            unlinked.set(key, rec);
          }
        }
      } else if ('trackName' in item && 'endTime' in item) {
        legacy++;
        rows++;
        const ms = Number(item.msPlayed) || 0;
        const end = String(item.endTime);
        const ts = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(end) ? end.replace(' ', 'T') + ':00Z' : end;
        const resolved = resolveLegacy(String(item.trackName ?? ''), String(item.artistName ?? ''));
        if (resolved) {
          const acc = tracks.get(resolved) ?? { plays: 0, shortPlays: 0, msPlayed: 0, lastPlayed: null, firstPlayed: null };
          bump(acc, ms, ts);
          tracks.set(resolved, acc);
        } else {
          const key = `${norm(String(item.trackName ?? ''))}|${norm(String(item.artistName ?? ''))}`;
          const rec = unlinked.get(key) ?? { name: String(item.trackName ?? ''), artist: String(item.artistName ?? ''), acc: { plays: 0, shortPlays: 0, msPlayed: 0, lastPlayed: null, firstPlayed: null } };
          bump(rec.acc, ms, ts);
          unlinked.set(key, rec);
        }
      }
    }
  }

  let totalPlays = 0, totalMs = 0, totalShort = 0;
  for (const acc of tracks.values()) { totalPlays += acc.plays; totalShort += acc.shortPlays; totalMs += acc.msPlayed; }

  const result = {
    importedAt: new Date().toISOString(),
    rule: `play = row with ms_played >= ${MIN_PLAY_MS}`,
    sourceFiles: docs.map((d) => d.name),
    totals: {
      plays: totalPlays, shortPlays: totalShort, msPlayed: totalMs, rows,
      extendedRows: extended, legacyRows: legacy, episodesSkipped: episodes, rowsWithoutUri: noUri,
      firstPlayed: range.first, lastPlayed: range.last, tracksWithPlays: tracks.size,
    },
    tracks: Object.fromEntries(tracks),
    unlinked: Object.fromEntries([...unlinked.entries()].map(([, v]) => [v.name + ' — ' + v.artist, v.acc])),
  };
  writeFileSync(OUT, JSON.stringify(result, null, 2));

  const hours = (totalMs / 3600000).toFixed(1);
  console.log(`Файлов истории: ${docs.length}`);
  console.log(`Строк обработано: ${rows} (расширенный формат: ${extended}, старый: ${legacy})`);
  console.log(`Прослушиваний (>= 30 сек): ${totalPlays} · коротких пропусков: ${totalShort}`);
  console.log(`Время в музыке: ${hours} ч · треков с прослушиваниями: ${tracks.size}`);
  if (range.first || range.last) console.log(`Период: ${range.first?.slice(0, 10) ?? '—'} — ${range.last?.slice(0, 10) ?? '—'}`);
  if (unlinked.size) console.log(`Не сопоставлено с библиотекой: ${unlinked.size} записей (сохранены в unlinked)`);
  console.log(`Сохранено: ${OUT}`);
  console.log('Обновите страницу сайта — колонка «Ваши прослушивания» появится автоматически.');

  const top = [...tracks.entries()].sort((a, b) => b[1].plays - a[1].plays).slice(0, 10);
  if (top.length) {
    const songByUri = new Map(songs.map((s) => [s.uri, s]));
    console.log('\nТоп-10 по вашим прослушиваниям:');
    top.forEach(([uri, acc], i) => {
      const s = songByUri.get(uri);
      console.log(`  ${String(i + 1).padStart(2)}. ${s?.name ?? uri} — ${s?.artists?.join(', ') ?? ''} · ${acc.plays}`);
    });
  }
}

main();
