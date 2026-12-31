import { useEffect, useMemo, useState } from 'react';
import { Alert, Flex, Input, Select, Switch, Table, Tag, Typography } from 'antd';
import type { TableProps } from 'antd';
import { HeartFilled, SearchOutlined } from '@ant-design/icons';
import { Link } from 'react-router-dom';
import { Cover } from '../lib/covers';
import { fmtDate, fmtDuration, fmtNum, tracksWord } from '../lib/format';
import { useStore } from '../lib/store';
import type { Song } from '../lib/types';

const { Text } = Typography;

export interface SongTableProps {
  songs: Song[];
  addedAtByUri?: Map<string, string | null>;
  showAlbum?: boolean;
  showGenres?: boolean;
  showAdded?: boolean;
  defaultAddedSort?: 'ascend' | 'descend' | null;
  showToolbar?: boolean;
  showPagination?: boolean;
  showPlaylistFilter?: boolean;
  playsHint?: boolean;
  initialGenres?: string[];
  initialQuery?: string;
  pageSize?: number;
}

function TrackTitle({ song }: { song: Song }) {
  const { artistByUri } = useStore();
  return (
    <div className="track-cell">
      <Cover
        url={song.cover}
        uris={[song.albumUri, ...song.artistUris]}
        ownUri={song.uri}
        alt={song.name ?? ''}
        className="cover--mini"
      />
      <div className="track-cell__text">
        <div className="track-cell__name">
          {song.like ? <HeartFilled className="heart" title="В любимых" /> : null}
          <span className="ellipsis" title={song.name ?? ''}>{song.name ?? 'Без названия'}</span>
          {song.explicit ? <span className="explicit" title="Explicit">E</span> : null}
        </div>
        <div className="track-cell__artists ellipsis">
          {song.artistUris.length
            ? song.artistUris.map((uri, i) => {
                const artist = artistByUri.get(uri);
                const name = song.artists[i] ?? artist?.name ?? '';
                return (
                  <span key={`${uri}-${i}`}>
                    {artist ? <Link to={`/artists/${artist.id}`}>{name}</Link> : name}
                    {i < song.artistUris.length - 1 ? ', ' : ''}
                  </span>
                );
              })
            : '—'}
        </div>
      </div>
    </div>
  );
}

export function SongTable({
  songs,
  addedAtByUri,
  showAlbum = true,
  showGenres = true,
  showAdded = true,
  defaultAddedSort = null,
  showToolbar = true,
  showPagination = true,
  showPlaylistFilter = false,
  playsHint = false,
  initialGenres,
  initialQuery = '',
  pageSize: initialPageSize = 50,
}: SongTableProps) {
  const { hasPlays, albumById } = useStore();
  const [query, setQuery] = useState(initialQuery);
  const [genres, setGenres] = useState<string[]>(initialGenres ?? []);
  const [playlists, setPlaylists] = useState<string[]>([]);
  const [likedOnly, setLikedOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(initialPageSize);
  const [alertClosed, setAlertClosed] = useState(() => localStorage.getItem('plays-hint-closed') === '1');

  useEffect(() => {
    setGenres(initialGenres ?? []);
    setQuery(initialQuery);
    setPage(1);
  }, [initialQuery, (initialGenres ?? []).join('|')]);

  const genreOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of songs) for (const g of s.genres) counts.set(g, (counts.get(g) ?? 0) + 1);
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([g, n]) => ({ value: g, label: `${g} (${n})` }));
  }, [songs]);

  const playlistOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of songs) for (const p of s.playlists ?? []) counts.set(p, (counts.get(p) ?? 0) + 1);
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([p, n]) => ({ value: p, label: `${p} (${n})` }));
  }, [songs]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return songs.filter((s) => {
      if (likedOnly && !s.like) return false;
      if (genres.length && !s.genres.some((g) => genres.includes(g))) return false;
      if (playlists.length && !(s.playlists ?? []).some((p) => playlists.includes(p))) return false;
      if (!q) return true;
      const hay = [s.name, ...s.artists, s.albumName, ...s.genres].filter(Boolean).join(' ').toLowerCase();
      return hay.includes(q);
    });
  }, [songs, query, genres, playlists, likedOnly]);

  const totalMs = useMemo(() => filtered.reduce((sum, s) => sum + (s.durationMs ?? 0), 0), [filtered]);

  const addedOf = (s: Song) => addedAtByUri?.get(s.uri) ?? s.addedAt;

  const columns: TableProps<Song>['columns'] = [
    {
      title: '#',
      key: 'index',
      width: 54,
      align: 'right',
      render: (_v, _r, index) => (
        <span className="row-index">{showPagination ? (page - 1) * pageSize + index + 1 : index + 1}</span>
      ),
    },
    {
      title: 'Трек',
      key: 'title',
      render: (_v, s) => <TrackTitle song={s} />,
      sorter: (a, b) => (a.name ?? '').localeCompare(b.name ?? '', 'ru'),
      width: '34%',
    },
  ];

  if (showAlbum) {
    columns.push({
      title: 'Альбом',
      key: 'album',
      render: (_v, s) => {
        if (!s.albumName) return '—';
        return s.albumId && albumById.has(s.albumId)
          ? <Link to={`/albums/${s.albumId}`} className="link-soft ellipsis-block" title={s.albumName}>{s.albumName}</Link>
          : <span className="ellipsis-block">{s.albumName}</span>;
      },
      sorter: (a, b) => (a.albumName ?? '').localeCompare(b.albumName ?? '', 'ru'),
      responsive: ['lg'],
    });
  }

  if (showGenres) {
    columns.push({
      title: 'Жанры',
      key: 'genres',
      width: 210,
      render: (_v, s) => (
        <div className="genre-cell">
          {s.genres.slice(0, 2).map((g) => (
            <Link key={g} to={`/songs?genre=${encodeURIComponent(g)}`} onClick={(e) => e.stopPropagation()}>
              <Tag className="genre-tag" bordered={false}>{g}</Tag>
            </Link>
          ))}
          {s.genres.length > 2 && (
            <Text type="secondary" className="genre-more" title={s.genres.slice(2).join(', ')}>+{s.genres.length - 2}</Text>
          )}
          {!s.genres.length && <span className="row-index">—</span>}
        </div>
      ),
      responsive: ['xl'],
    });
  }

  if (showAdded) {
    columns.push({
      title: 'Добавлен',
      key: 'added',
      width: 128,
      render: (_v, s) => <span className="row-date">{fmtDate(addedOf(s))}</span>,
      sorter: (a, b) => (addedOf(a) ?? '').localeCompare(addedOf(b) ?? ''),
      defaultSortOrder: defaultAddedSort ?? undefined,
      responsive: ['md'],
    });
  }

  if (hasPlays) {
    columns.push({
      title: 'Ваши прослушивания',
      key: 'plays',
      width: 150,
      align: 'right',
      render: (_v, s) => <span className="plays-count">{fmtNum(s.plays ?? 0)}</span>,
      sorter: (a, b) => (a.plays ?? 0) - (b.plays ?? 0),
      responsive: ['md'],
    });
  }

  columns.push(
    {
      title: 'Длительность',
      key: 'duration',
      width: 112,
      align: 'right',
      render: (_v, s) => <span className="row-index">{fmtDuration(s.durationMs)}</span>,
      sorter: (a, b) => (a.durationMs ?? 0) - (b.durationMs ?? 0),
      responsive: ['sm'],
    },
    {
      title: '',
      key: 'open',
      width: 48,
      align: 'center',
      render: (_v, s) => (
        <a className="external-link" href={s.externalUrl} target="_blank" rel="noreferrer" title="Открыть в Spotify" onClick={(e) => e.stopPropagation()}>
          ↗
        </a>
      ),
    },
  );

  const pagination = showPagination
    ? {
        current: page,
        pageSize,
        showSizeChanger: true,
        pageSizeOptions: [25, 50, 100, 200],
        showTotal: (total: number) => `${total} ${total === 1 ? 'трек' : 'треков'}`,
        onChange: (p: number, ps: number) => {
          setPage(ps !== pageSize ? 1 : p);
          setPageSize(ps);
        },
      }
    : false;

  return (
    <div className="song-table-wrap">
      {showToolbar && (
        <Flex wrap gap={12} align="center" className="table-toolbar">
          <Input
            allowClear
            prefix={<SearchOutlined />}
            placeholder="Поиск: трек, исполнитель, альбом, жанр…"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setPage(1); }}
            className="toolbar-search"
          />
          <Select
            mode="multiple"
            allowClear
            maxTagCount="responsive"
            placeholder="Жанры Spotify"
            value={genres}
            onChange={(v) => { setGenres(v); setPage(1); }}
            options={genreOptions}
            optionFilterProp="label"
            className="toolbar-genres"
            suffixIcon={null}
          />
          {showPlaylistFilter && (
            <Select
              mode="multiple"
              allowClear
              maxTagCount="responsive"
              placeholder="Плейлисты"
              value={playlists}
              onChange={(v) => { setPlaylists(v); setPage(1); }}
              options={playlistOptions}
              optionFilterProp="label"
              className="toolbar-playlists"
              suffixIcon={null}
            />
          )}
          <label className="liked-switch">
            <Switch size="small" checked={likedOnly} onChange={(v) => { setLikedOnly(v); setPage(1); }} />
            <span>Только любимые</span>
          </label>
        </Flex>
      )}

      {showToolbar && (
        <div className="table-summary">
          <Text type="secondary">
            Найдено: {tracksWord(filtered.length)} · {fmtDuration(totalMs)}
          </Text>
        </div>
      )}

      {!hasPlays && playsHint && !alertClosed && (
        <Alert
          type="info"
          showIcon
          closable
          className="plays-hint"
          onClose={() => { localStorage.setItem('plays-hint-closed', '1'); setAlertClosed(true); }}
          title="Сколько раз вы слушали каждый трек"
          description={
            <>
              Spotify отдаёт личные прослушивания только в выгрузке истории. Запросите её на{' '}
              <a href="https://www.spotify.com/account/privacy/" target="_blank" rel="noreferrer">spotify.com/account/privacy</a>{' '}
              («Extended streaming history»), затем выполните <code>bun run import:history -- путь/к/архиву.zip</code> — счётчики появятся здесь.
            </>
          }
        />
      )}

      <Table<Song>
        rowKey="uri"
        columns={columns}
        dataSource={filtered}
        pagination={pagination}
        size="middle"
        className="song-table"
        scroll={{ x: 760 }}
        locale={{ emptyText: 'Ничего не найдено' }}
      />
    </div>
  );
}
