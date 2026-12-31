import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { cacheStats } from './lib/cache';
import { Cover, CoverProvider } from './lib/covers';
import {
  GENRE_COLORS,
  GENRE_LABELS,
  Genre,
  type Album,
  type Author,
  type Playlist,
  type Song,
  type SpotifyExport,
} from './lib/types';

type View = 'overview' | 'liked' | 'playlists' | 'artists' | 'albums' | 'songs';
type Sort = 'added' | 'plays' | 'name';

const fmt = (n: number | null | undefined) => (n == null ? '—' : new Intl.NumberFormat('en-US').format(n));
const fmtDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
const fmtDuration = (ms: number | null | undefined) => {
  if (ms == null) return '—';
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

function App() {
  const [data, setData] = useState<SpotifyExport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>('overview');
  const [query, setQuery] = useState('');
  const [genre, setGenre] = useState<Genre | 'ALL'>('ALL');
  const [sort, setSort] = useState<Sort>('added');
  const [detail, setDetail] = useState<{ type: 'playlist' | 'artist' | 'album'; id: string } | null>(null);
  const [cachedCount, setCachedCount] = useState(0);

  useEffect(() => {
    fetch('/api/data')
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then((j: SpotifyExport) => setData(j))
      .catch((e) => setError(String(e)));
    const refresh = () => { void cacheStats().then((s) => setCachedCount(s.count)); };
    refresh();
    const timer = setInterval(refresh, 4000);
    return () => clearInterval(timer);
  }, []);

  const index = useMemo(() => {
    if (!data) return null;
    return {
      songByUri: new Map(data.songs.map((s) => [s.uri, s])),
      artistByUri: new Map(data.savedList.map((a) => [a.uri, a])),
      albumById: new Map(data.albums.map((a) => [a.id, a])),
      playlistById: new Map(data.playlists.map((p) => [p.id, p])),
    };
  }, [data]);

  const matches = useCallback((item: { name: string | null; genre?: Genre[]; artists?: string[]; albumName?: string | null }, q: string, g: Genre | 'ALL') => {
    if (g !== 'ALL' && !(item.genre ?? []).includes(g)) return false;
    if (!q) return true;
    const hay = [item.name, ...(item.artists ?? []), item.albumName].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(q);
  }, []);

  const sortSongs = useCallback((list: Song[]) => [...list].sort((a, b) => {
    if (sort === 'plays') return (b.playcount ?? 0) - (a.playcount ?? 0);
    if (sort === 'name') return (a.name ?? '').localeCompare(b.name ?? '');
    return (b.addedAt ?? '').localeCompare(a.addedAt ?? '');
  }), [sort]);

  const filtered = useMemo(() => {
    if (!data) return null;
    const q = query.trim().toLowerCase();
    return {
      songs: sortSongs(data.songs.filter((s) => matches(s, q, genre))),
      liked: sortSongs(data.songs.filter((s) => s.like && matches(s, q, genre))),
      artists: data.savedList.filter((a) => matches(a, q, genre)),
      albums: data.albums.filter((a) => matches(a, q, genre)),
      playlists: data.playlists.filter((p) => matches(p, q, 'ALL')),
    };
  }, [data, query, genre, matches, sortSongs]);

  const availableGenres = useMemo(() => {
    if (!data) return [];
    const set = new Set<Genre>();
    for (const a of data.savedList) for (const g of a.genre) set.add(g);
    for (const s of data.songs) for (const g of s.genre) set.add(g);
    return [...set].sort();
  }, [data]);

  if (error) return <div className="shell"><div className="empty">Failed to load export: {error}<br />Run <code>bun run export</code> first.</div></div>;
  if (!data || !filtered || !index) {
    return <div className="shell"><div className="empty"><div className="loading__spinner" />Loading your Spotify library…</div></div>;
  }

  const totalPlays = data.songs.reduce((sum, s) => sum + (s.playcount ?? 0), 0);
  const likedList = data.playlists.find((p) => p.format === 'liked-songs' || p.id === '37i9dQZF1F5p3rmiWPIYgZ');
  const songAddedAt = (uri: string) => likedList?.songItems?.find((i) => i.uri === uri)?.addedAt ?? null;

  const SongTable = ({ songs, showAdded = true }: { songs: Song[]; showAdded?: boolean }) => (
    <div className="songlist">
      {songs.map((s, i) => (
        <div className="songrow" key={s.uri}>
          <div className="songrow__num">{i + 1}</div>
          <Cover url={s.cover} uris={[`spotify:album:${s.albumId}`, ...s.artistUris]} ownUri={s.uri} alt={s.name ?? ''} className="cover--mini" />
          <div className="songrow__main">
            <div className="songrow__name">{s.name ?? 'Unknown track'}</div>
            <div className="songrow__sub">{s.artists.join(', ') || '—'}</div>
          </div>
          <div className="songrow__cell songrow__hide-sm">{s.albumName ?? '—'}</div>
          <div className="songrow__cell songrow__hide-sm">{showAdded ? fmtDate(s.addedAt ?? songAddedAt(s.uri)) : `${fmt(s.playcount)} plays`}</div>
          <div className="songrow__cell"><strong>{fmt(s.playcount)}</strong> plays</div>
          <div className="songrow__cell">{fmtDuration(s.durationMs)}</div>
          <a className="external" href={s.externalUrl} target="_blank" rel="noreferrer" title="Open in Spotify">↗</a>
        </div>
      ))}
      {!songs.length && <div className="empty">No songs match the current filters.</div>}
    </div>
  );

  const PlaylistCard = ({ p }: { p: Playlist }) => (
    <button className="card" style={{ textAlign: 'left', width: '100%' }} onClick={() => setDetail({ type: 'playlist', id: p.id })}>
      <Cover url={p.cover} ownUri={p.uri} alt={p.name ?? ''} />
      <div className="card__title">{p.name}</div>
      <div className="card__sub">{fmt(p.songCount)} songs · {fmtDate(p.createdAt)}</div>
      <div className="card__foot"><span className="badge">{p.format === 'liked-songs' ? 'Liked' : (p.public ? 'Playlist' : 'Private')}</span></div>
    </button>
  );

  const ArtistCard = ({ a }: { a: Author }) => (
    <button className="card" style={{ textAlign: 'left', width: '100%' }} onClick={() => setDetail({ type: 'artist', id: a.id })}>
      <Cover url={a.cover} ownUri={a.uri} alt={a.name ?? ''} rounded="round" />
      <div className="card__title">{a.name}</div>
      <div className="card__sub">{fmt(a.songCount)} songs · {fmt(a.monthlyListeners)} monthly</div>
      <div className="genre-tags">
        {a.genre.map((g) => <span className="genre-tag" key={g} style={{ color: GENRE_COLORS[g] }}>{GENRE_LABELS[g]}</span>)}
        {!a.genre.length && <span className="genre-tag">Unclassified</span>}
      </div>
      <div className="card__foot">
        <span className={`badge ${a.saved ? '' : 'badge--cyan'}`}>{a.saved ? 'Following' : 'In library'}</span>
        <a className="card__link" href={a.externalUrl} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>↗</a>
      </div>
    </button>
  );

  const AlbumCard = ({ a }: { a: Album }) => (
    <button className="card" style={{ textAlign: 'left', width: '100%' }} onClick={() => setDetail({ type: 'album', id: a.id })}>
      <Cover url={a.cover} uris={a.artistUris} ownUri={a.uri} alt={a.name ?? ''} />
      <div className="card__title">{a.name}</div>
      <div className="card__sub">{a.artists.join(', ') || '—'}</div>
      <div className="card__foot">
        <span className="badge badge--cyan">{a.songCount} songs</span>
        <span className="card__sub">{fmtDate(a.releaseDate)}</span>
      </div>
    </button>
  );

  const DetailPanel = () => {
    if (!detail) return null;
    let title = '';
    let cover: string | null | undefined = null;
    let ownUri = '';
    let related: string[] = [];
    let songs: Song[] = [];
    let subtitle = '';
    if (detail.type === 'playlist') {
      const p = index.playlistById.get(detail.id);
      if (!p) return null;
      title = p.name ?? ''; cover = p.cover; ownUri = p.uri;
      subtitle = `${fmt(p.songCount)} songs · created ${fmtDate(p.createdAt)}`;
      songs = p.songs.map((u) => index.songByUri.get(u)).filter(Boolean) as Song[];
    } else if (detail.type === 'artist') {
      const a = index.artistByUri.get(detail.id);
      if (!a) return null;
      title = a.name ?? ''; cover = a.cover; ownUri = a.uri;
      subtitle = `${fmt(a.songCount)} songs · ${fmt(a.followers)} followers`;
      songs = sortSongs(a.songs.map((u) => index.songByUri.get(u)).filter(Boolean) as Song[]);
    } else {
      const a = index.albumById.get(detail.id);
      if (!a) return null;
      title = a.name ?? ''; cover = a.cover; ownUri = a.uri; related = a.artistUris;
      subtitle = `${a.artists.join(', ')} · ${fmt(a.songCount)} songs`;
      songs = sortSongs(a.songs.map((u) => index.songByUri.get(u)).filter(Boolean) as Song[]);
    }
    return (
      <div className="section" style={{ marginTop: 30 }}>
        <div className="section__head">
          <h2 className="section__title">{title}</h2>
          <button className="chip" onClick={() => setDetail(null)}>Close ✕</button>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 16 }}>
          <div style={{ width: 86, flex: 'none' }}><Cover url={cover} uris={related} ownUri={ownUri} alt={title} /></div>
          <div className="card__sub">{subtitle}</div>
        </div>
        <SongTable songs={songs} showAdded={detail.type === 'playlist'} />
      </div>
    );
  };

  return (
    <div className="shell">
      <header className="hero">
        <div className="brand">
          <div className="brand__mark">
            <svg viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="currentColor" strokeWidth="2.2">
              <path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" />
            </svg>
          </div>
          <div>
            <div className="brand__eyebrow">Personal Spotify Archive</div>
            <h1 className="brand__title">{data.account.name ?? 'Spotify'} · Library</h1>
            <div className="brand__meta">
              <span>{data.account.email ?? 'Account email unavailable (Web API rate-limited)'}</span>
              <span>Exported {fmtDate(data.meta.exportedAt)}</span>
              <span>{cachedCount} covers cached locally</span>
            </div>
          </div>
        </div>
        <div className="hero__right">
          <span className="pill"><span className="pill__dot" />Yab session export</span>
          <span className="pill">{data.meta.api}</span>
        </div>
      </header>

      <section className="stats">
        <div className="stat"><div className="stat__label">Songs</div><div className="stat__value">{fmt(data.meta.counts.songs)}</div><div className="stat__sub">{fmt(data.meta.counts.likedSongs)} liked</div></div>
        <div className="stat"><div className="stat__label">Playlists</div><div className="stat__value">{fmt(data.meta.counts.playlists)}</div><div className="stat__sub">including Liked Songs</div></div>
        <div className="stat"><div className="stat__label">Artists</div><div className="stat__value">{fmt(data.meta.counts.artists)}</div><div className="stat__sub">in library & followed</div></div>
        <div className="stat"><div className="stat__label">Albums</div><div className="stat__value">{fmt(data.meta.counts.albums)}</div><div className="stat__sub">from saved tracks</div></div>
        <div className="stat"><div className="stat__label">Total plays</div><div className="stat__value">{fmt(totalPlays)}</div><div className="stat__sub">global track playcount</div></div>
      </section>

      <div className="toolbar">
        <div className="tabs">
          {([['overview', 'Overview'], ['liked', 'Liked Songs'], ['playlists', 'Playlists'], ['artists', 'Artists'], ['albums', 'Albums'], ['songs', 'All Songs']] as [View, string][]).map(([key, label]) => (
            <button key={key} className={`tab ${view === key ? 'tab--active' : ''}`} onClick={() => { setView(key); setDetail(null); }}>{label}</button>
          ))}
        </div>
        <div className="toolbar__spacer" />
        <label className="search">
          <span style={{ opacity: .6 }}>⌕</span>
          <input placeholder="Search title, artist, album…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <select className="select" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
          <option value="added">Recently added</option>
          <option value="plays">Most played</option>
          <option value="name">A → Z</option>
        </select>
      </div>

      {availableGenres.length > 0 && (
        <div className="chips">
          <button className={`chip ${genre === 'ALL' ? 'chip--active' : ''}`} onClick={() => setGenre('ALL')}>All genres</button>
          {availableGenres.map((g) => (
            <button key={g} className={`chip ${genre === g ? 'chip--active' : ''}`} onClick={() => setGenre(g)}>{GENRE_LABELS[g]}</button>
          ))}
        </div>
      )}

      {view === 'overview' && (
        <>
          <div className="section__head"><h2 className="section__title">Playlists</h2><span className="section__hint">Click a card to browse its tracks</span></div>
          <div className="grid">{filtered.playlists.map((p) => <PlaylistCard key={p.id} p={p} />)}</div>
          <div className="section__head"><h2 className="section__title">Recently liked</h2><span className="section__hint">Sorted by date added</span></div>
          <SongTable songs={filtered.liked.slice(0, 20)} />
          <div className="section__head"><h2 className="section__title">Most played</h2><span className="section__hint">Global Spotify playcount</span></div>
          <SongTable songs={[...filtered.songs].sort((a, b) => (b.playcount ?? 0) - (a.playcount ?? 0)).slice(0, 12)} showAdded={false} />
          <div className="section__head"><h2 className="section__title">Artists in your library</h2></div>
          <div className="grid grid--artists">{filtered.artists.slice(0, 12).map((a) => <ArtistCard key={a.uri} a={a} />)}</div>
        </>
      )}
      {view === 'liked' && (
        <><div className="section__head"><h2 className="section__title">Liked Songs ({filtered.liked.length})</h2></div><SongTable songs={filtered.liked} /></>
      )}
      {view === 'playlists' && (
        <><div className="section__head"><h2 className="section__title">Playlists ({filtered.playlists.length})</h2></div><div className="grid">{filtered.playlists.map((p) => <PlaylistCard key={p.id} p={p} />)}</div></>
      )}
      {view === 'artists' && (
        <><div className="section__head"><h2 className="section__title">Artists ({filtered.artists.length})</h2></div><div className="grid grid--artists">{filtered.artists.map((a) => <ArtistCard key={a.uri} a={a} />)}</div></>
      )}
      {view === 'albums' && (
        <><div className="section__head"><h2 className="section__title">Albums ({filtered.albums.length})</h2></div><div className="grid">{filtered.albums.map((a) => <AlbumCard key={a.id} a={a} />)}</div></>
      )}
      {view === 'songs' && (
        <><div className="section__head"><h2 className="section__title">All Songs ({filtered.songs.length})</h2></div><SongTable songs={filtered.songs} /></>
      )}

      <DetailPanel />

      <footer className="footer">
        <span>Assets are cached locally in IndexedDB & Cache API; missing covers resolve lazily via oEmbed or related resources.</span>
        <span>Genre source: {data.meta.genreSource}</span>
      </footer>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <CoverProvider><App /></CoverProvider>
);
