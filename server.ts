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
    if (url.pathname === '/app.js' || url.pathname === '/app.js.map') {
      return new Response(Bun.file(join(ROOT, 'web/dist', url.pathname.slice(1))));
    }
    if (url.pathname === '/styles.css') {
      return new Response(Bun.file(join(ROOT, 'web/styles.css')), {
        headers: { 'Content-Type': 'text/css; charset=utf-8' },
      });
    }
    if (url.pathname === '/api/data' || url.pathname === '/data/spotify.json') {
      const file = Bun.file(join(ROOT, 'data/spotify.json'));
      if (!(await file.exists())) {
        return Response.json({ error: 'Export not found. Run `bun run export` first.' }, { status: 404 });
      }
      return new Response(file, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' } });
    }
    // Public Spotify oEmbed proxy: used to lazily recover a missing cover URL
    // (no credentials, no user data, only public cover metadata).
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
