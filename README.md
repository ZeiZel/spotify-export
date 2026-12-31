# Spotify Export

Bun + TypeScript export of a personal Spotify library from an authenticated **Yab** browser tab, plus a Bun-served React site to browse it with locally cached cover art.

## How it works

`export.ts` opens an agent tab in Yab on `open.spotify.com` using the existing signed-in session, obtains a short-lived Web Player token in memory (TOTP-protected `/api/token`), and collects:

- **Account** — name/email (when `api.spotify.com/v1/me` is not rate-limited), user id
- **Liked Songs** — all saved tracks with exact `addedAt` timestamps
- **Playlists** — all rootlist playlists with their tracks and `addedAt` timestamps
- **Artists** — followed artists plus every artist appearing in saved tracks, with avatars, followers, biography
- **Albums** — derived from saved tracks, with covers, release dates and track lists
- **Songs** — names, covers, artists, albums, duration, explicit flag, release date, `like`, `addedAt`, and **global playcount** (`getTrack`)

Because `api.spotify.com` can return 429 on shared egress IPs, the collector primarily uses the Web Player's own `spclient.wg.spotify.com` and `api-partner.spotify.com/pathfinder` endpoints, with best-effort Web API enrichment for canonical genres and account email. When genres come from the Web API they are mapped to `Genre`; otherwise a transparent heuristic tag is used (`meta.genreSource`).

Tokens are never written to disk, logged, or committed.

## Commands

```bash
bun install
bun run export          # full export (incl. playcounts) -> data/spotify.json
bun run export:fast     # skip per-track playcounts
bun run dev             # React site at http://localhost:4173 (hot restart)
bun run typecheck
```

## Data shape (`data/spotify.json`)

```ts
interface Account { name: string | null; email: string | null }
interface Spotify extends Account {
  savedList: Author[];
  playlists: Playlist[];
  albums: Album[];
  songs: Song[];
}
interface Metadata { cover?: string | null; name: string | null }
interface Status { like?: boolean }
enum Genre { METAL, METALCORE, POSTHARDCORE, RAP, EDM, WITCHHOUSE }
interface Author extends Metadata { genre: Genre[]; albums: Album[] }
interface Album extends Metadata, Status { songs: string[] }
interface Playlist extends Metadata { songs: string[] }
interface Song extends Metadata, Status { /* + addedAt, playcount, ... */ }
```

## React site and local asset caching

The site is built with `Bun.build` and served by `server.ts` (no Vite/webpack). It renders an overview, Liked Songs, Playlists, Artists, Albums and all Songs with search, genre filters, sorting and detail views in a green/cyan theme.

Cover images are downloaded once and cached locally in **IndexedDB** (Blob) + **Cache API**, and served via object URLs so subsequent visits work offline. If a cover URL is missing, `useCover` recovers it lazily:

1. from a cover learned for a related Spotify URI (album / artist / playlist),
2. via the local Bun server's `/api/oembed?url=spotify:...` proxy,
3. or when an image for a related resource arrives (`<Cover onLoad>` → `CoverRegistry.registerArrival`), which propagates and caches the new cover automatically.
