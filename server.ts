import { join } from 'node:path';

const ROOT = import.meta.dir;
const PORT = Number(process.env.PORT ?? 4173);

const built = await Bun.build({
  entrypoints: [join(ROOT, 'web/app.tsx')],
  outdir: join(ROOT, 'web/dist'),
  target: 'browser',
  format: 'esm',
  minify: process.env.NODE_ENV === 'production',
  sourcemap: 'linked',
});

if (!built.success) {
  for (const log of built.logs) console.error(log);
  throw new Error('Bun.build failed');
}

let cache: { key: string; data: any } | null = null;

async function loadData() {
  const dataFile = Bun.file(join(ROOT, 'data/spotify.json'));
  if (!(await dataFile.exists())) return null;
  const playsFile = Bun.file(join(ROOT, 'data/plays.json'));
  const hasPlays = await playsFile.exists();
  const key = `${dataFile.lastModified}:${hasPlays ? playsFile.lastModified : 0}`;
  if (cache && cache.key === key) return cache.data;

  const data = await dataFile.json();
  if (hasPlays) {
    const plays = await playsFile.json() as {
      importedAt?: string;
      totals?: { plays?: number; msPlayed?: number; firstPlayed?: string | null; lastPlayed?: string | null };
      tracks?: Record<string, { plays?: number; msPlayed?: number; lastPlayed?: string | null }>;
    };
    const tracks = plays.tracks ?? {};
    for (const song of data.songs as { uri: string; plays?: number; msPlayed?: number; lastPlayed?: string | null }[]) {
      const p = tracks[song.uri];
      song.plays = p?.plays ?? 0;
      song.msPlayed = p?.msPlayed ?? 0;
      song.lastPlayed = p?.lastPlayed ?? null;
    }
    const byUri = new Map<string, { plays?: number }>((data.songs as { uri: string; plays?: number }[]).map((s) => [s.uri, s]));
    for (const album of data.albums as { songs: string[]; plays?: number }[]) {
      album.plays = (album.songs ?? []).reduce((sum, uri) => sum + (byUri.get(uri)?.plays ?? 0), 0);
    }
    for (const artist of data.savedList as { songs: string[]; plays?: number }[]) {
      artist.plays = (artist.songs ?? []).reduce((sum, uri) => sum + (byUri.get(uri)?.plays ?? 0), 0);
    }
    data.meta.plays = {
      totalPlays: plays.totals?.plays ?? 0,
      totalMs: plays.totals?.msPlayed ?? 0,
      firstPlayed: plays.totals?.firstPlayed ?? null,
      lastPlayed: plays.totals?.lastPlayed ?? null,
      importedAt: plays.importedAt,
    };
  }
  cache = { key, data };
  return data;
}

const oembedCache = new Map<string, { thumbnail_url?: string; title?: string }>();

const server = Bun.serve({
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);

    if (url.pathname === '/' || url.pathname === '/index.html') {
      return new Response(Bun.file(join(ROOT, 'web/index.html')), {
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }
    if (url.pathname === '/app.js' || url.pathname === '/app.js.map' || url.pathname === '/app.css' || url.pathname === '/app.css.map') {
      const file = Bun.file(join(ROOT, 'web/dist', url.pathname.slice(1)));
      if (await file.exists()) return new Response(file);
      return new Response('Not built', { status: 404 });
    }
    if (url.pathname === '/styles.css') {
      return new Response(Bun.file(join(ROOT, 'web/styles.css')), {
        headers: { 'Content-Type': 'text/css; charset=utf-8' },
      });
    }
    if (url.pathname === '/api/data') {
      const data = await loadData();
      if (!data) return Response.json({ error: 'Export not found. Run bun run export first.' }, { status: 404 });
      return Response.json(data, { headers: { 'Cache-Control': 'no-cache' } });
    }
    // Public Spotify oEmbed proxy: used to lazily recover a missing cover URL.
    if (url.pathname === '/api/oembed') {
      const uri = url.searchParams.get('url');
      if (!uri || !/^spotify:(track|album|artist|playlist):[A-Za-z0-9]+$/.test(uri)) {
        return Response.json({ error: 'Invalid spotify uri' }, { status: 400 });
      }
      const cached = oembedCache.get(uri);
      if (cached) return Response.json(cached);
      try {
        const res = await fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(uri)}`);
        if (!res.ok) return Response.json({ error: 'oembed failed' }, { status: 502 });
        const j = await res.json() as { thumbnail_url?: string; title?: string };
        const out = { thumbnail_url: j.thumbnail_url, title: j.title };
        oembedCache.set(uri, out);
        return Response.json(out);
      } catch {
        return Response.json({ error: 'oembed unavailable' }, { status: 502 });
      }
    }
    return new Response('Not found', { status: 404 });
  },
});

console.log(`Spotify Export UI running at http://localhost:${server.port}`);
