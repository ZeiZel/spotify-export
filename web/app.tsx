import { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { App as AntApp, ConfigProvider, Menu, Result, Spin, theme } from 'antd';
import { HashRouter, Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import 'antd/dist/reset.css';
import { CoverProvider } from './lib/covers';
import { fmtDate } from './lib/format';
import { StoreContext, type GenreStat, type Store } from './lib/store';
import type { Album, Author, Playlist, Song, SpotifyExport } from './lib/types';
import { HomePage } from './pages/HomePage';
import { SongsPage } from './pages/SongsPage';
import { PlaylistsPage } from './pages/PlaylistsPage';
import { PlaylistPage } from './pages/PlaylistPage';
import { ArtistsPage } from './pages/ArtistsPage';
import { ArtistPage } from './pages/ArtistPage';
import { AlbumsPage } from './pages/AlbumsPage';
import { AlbumPage } from './pages/AlbumPage';
import { GenresPage } from './pages/GenresPage';

const themeConfig = {
  algorithm: theme.darkAlgorithm,
  token: {
    colorPrimary: '#2ee6a6',
    colorInfo: '#38d6ff',
    colorSuccess: '#2ee6a6',
    colorLink: '#7ce7ff',
    colorBgBase: '#04161b',
    colorBgContainer: '#0b2e35',
    colorBgElevated: '#0e3942',
    colorBorder: 'rgba(86, 224, 196, 0.18)',
    colorBorderSecondary: 'rgba(86, 224, 196, 0.10)',
    colorText: '#e6faf6',
    colorTextSecondary: '#9cc5c5',
    colorTextTertiary: '#7ea8a8',
    colorTextQuaternary: '#5d8a8a',
    borderRadius: 12,
    borderRadiusLG: 16,
    fontFamily: '-apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif',
    fontSize: 14,
  },
  components: {
    Menu: {
      horizontalItemSelectedColor: '#2ee6a6',
      itemColor: '#9cc5c5',
      itemHoverColor: '#e6faf6',
      horizontalLineHeight: '46px',
      activeBarBorderWidth: 0,
      itemBg: 'transparent',
      horizontalItemBorderRadius: 10,
    },
    Table: {
      headerBg: 'rgba(46, 230, 166, 0.06)',
      headerColor: '#9cc5c5',
      rowHoverBg: 'rgba(56, 214, 255, 0.08)',
      borderColor: 'rgba(86, 224, 196, 0.08)',
      cellPaddingBlockMD: 10,
    },
    Card: {
      colorBgContainer: 'rgba(11, 46, 53, 0.78)',
    },
    Statistic: {
      contentFontSize: 26,
    },
    Tag: {
      defaultBg: 'rgba(56, 214, 255, 0.12)',
      defaultColor: '#a7ecff',
    },
  },
};

const NAV = [
  { key: '/', label: 'Обзор' },
  { key: '/songs', label: 'Треки' },
  { key: '/playlists', label: 'Плейлисты' },
  { key: '/artists', label: 'Исполнители' },
  { key: '/albums', label: 'Альбомы' },
  { key: '/genres', label: 'Жанры' },
];

function buildStore(data: SpotifyExport): Store {
  const songByUri = new Map<string, Song>();
  for (const song of [...data.songs, ...(data.catalog ?? [])]) {
    if (!songByUri.has(song.uri)) songByUri.set(song.uri, song);
  }
  const artistByUri = new Map<string, Author>(data.savedList.map((a) => [a.uri, a]));
  const albumById = new Map<string, Album>(data.albums.map((a) => [a.id, a]));
  const playlistById = new Map<string, Playlist>(data.playlists.map((p) => [p.id, p]));

  const artistCount = new Map<string, number>();
  for (const a of data.savedList) for (const g of a.genres) artistCount.set(g, (artistCount.get(g) ?? 0) + 1);
  const songCount = new Map<string, number>();
  for (const s of data.songs) for (const g of s.genres) songCount.set(g, (songCount.get(g) ?? 0) + 1);
  const genreStats: GenreStat[] = [...songCount.entries()]
    .map(([name, songs]) => ({ name, songs, artists: artistCount.get(name) ?? 0 }))
    .sort((a, b) => b.songs - a.songs || b.artists - a.artists || a.name.localeCompare(b.name));

  return {
    data,
    songByUri,
    artistByUri,
    albumById,
    playlistById,
    hasPlays: Boolean(data.meta.plays),
    genreStats,
  };
}

function AppShell() {
  const location = useLocation();
  const [data, setData] = useState<SpotifyExport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/data')
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((json: SpotifyExport) => setData(json))
      .catch((e) => setError(String(e)));
  }, []);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [location.pathname, location.search]);

  const store = useMemo(() => (data ? buildStore(data) : null), [data]);

  if (error) {
    return (
      <div className="app-center">
        <Result status="warning" title="Не удалось загрузить библиотеку" subTitle="Запустите экспорт: bun run export" />
      </div>
    );
  }
  if (!store) {
    return (
      <div className="app-center">
        <Spin size="large" />
        <div className="app-center__text">Загружаем библиотеку…</div>
      </div>
    );
  }

  const section = '/' + (location.pathname.split('/')[1] ?? '');
  const navKey = NAV.some((n) => n.key === section) ? section : '/';

  return (
    <StoreContext.Provider value={store}>
      <div className="app">
        <header className="topbar">
          <div className="topbar__inner">
            <Link to="/" className="topbar__brand">
              <span className="topbar__logo" aria-hidden>♫</span>
              <span className="topbar__name">{store.data.account.name ?? 'Spotify'}</span>
            </Link>
            <Menu
              mode="horizontal"
              items={NAV.map((n) => ({ key: n.key, label: <Link to={n.key}>{n.label}</Link> }))}
              selectedKeys={[navKey]}
              className="topbar__menu"
              disabledOverflow
            />
          </div>
        </header>

        <main className="shell">
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/songs" element={<SongsPage />} />
            <Route path="/liked" element={<Navigate to="/songs" replace />} />
            <Route path="/playlists" element={<PlaylistsPage />} />
            <Route path="/playlists/:id" element={<PlaylistPage />} />
            <Route path="/artists" element={<ArtistsPage />} />
            <Route path="/artists/:id" element={<ArtistPage />} />
            <Route path="/albums" element={<AlbumsPage />} />
            <Route path="/albums/:id" element={<AlbumPage />} />
            <Route path="/genres" element={<GenresPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>

        <footer className="footer-note">
          <span>{store.data.account.name ?? 'Spotify'} · личная коллекция</span>
          <span>Обновлено {fmtDate(store.data.meta.exportedAt)}</span>
        </footer>
      </div>
    </StoreContext.Provider>
  );
}

function Root() {
  return (
    <ConfigProvider theme={themeConfig}>
      <AntApp>
        <HashRouter>
          <CoverProvider>
            <AppShell />
          </CoverProvider>
        </HashRouter>
      </AntApp>
    </ConfigProvider>
  );
}

createRoot(document.getElementById('root')!).render(<Root />);
