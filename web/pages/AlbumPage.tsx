import { Button, Empty, Result, Table, Tag } from 'antd';
import type { TableProps } from 'antd';
import { HeartFilled } from '@ant-design/icons';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { Cover } from '../lib/covers';
import { fmtDate, fmtDuration, fmtNum, fmtYear, tracksWord } from '../lib/format';
import { useStore } from '../lib/store';
import type { AlbumTrack } from '../lib/types';

const TYPE_LABEL: Record<string, string> = {
  ALBUM: 'Альбом',
  SINGLE: 'Сингл',
  EP: 'EP',
  COMPILATION: 'Сборник',
};

export function AlbumPage() {
  const { id } = useParams<{ id: string }>();
  const [params] = useSearchParams();
  const { albumById, songByUri, artistByUri, hasPlays } = useStore();
  const album = id ? albumById.get(id) : undefined;
  const discArtistId = params.get('artist');
  const discArtist = discArtistId ? artistByUri.get(discArtistId) : undefined;
  const discAlbum = !album && discArtist ? discArtist.albums.find((a) => a.id === id) : undefined;

  if (!album && !discAlbum) {
    return (
      <Result
        status="404"
        title="Альбом не найден"
        extra={<Link to="/albums"><Button type="primary">Все альбомы</Button></Link>}
      />
    );
  }

  if (!album && discAlbum) {
    const title = discAlbum.name ?? 'Релиз';
    return (
      <div>
        <div className="detail-head">
          <div className="detail-head__cover"><Cover url={discAlbum.cover} ownUri={discAlbum.uri} alt={title} /></div>
          <div className="detail-head__info">
            <div className="detail-head__type">{TYPE_LABEL[discAlbum.albumType ?? ''] ?? 'Релиз'}</div>
            <h1 className="detail-head__title">{title}</h1>
            <div className="detail-head__meta">
              {discArtist && <span>{discArtist.name}</span>}
              {discAlbum.releaseDate && <span>{fmtYear(discAlbum.releaseDate)}</span>}
            </div>
            <div className="detail-head__actions">
              <Button type="primary" href={discAlbum.externalUrl} target="_blank" rel="noreferrer">Открыть в Spotify ↗</Button>
              {discArtist && <Link to={`/artists/${discArtist.id}`}><Button>К исполнителю</Button></Link>}
            </div>
          </div>
        </div>
        <Empty className="empty-block" description="Треклист этого релиза не входит в библиотеку — откройте его в Spotify" />
      </div>
    );
  }

  if (!album) return null;

  const tracks: AlbumTrack[] = album.tracks?.length
    ? album.tracks
    : album.songs
        .map((uri) => songByUri.get(uri))
        .filter(Boolean)
        .map((s) => ({
          uri: s!.uri, name: s!.name, artists: s!.artists, artistUris: s!.artistUris,
          durationMs: s!.durationMs, trackNumber: null, discNumber: null,
          explicit: s!.explicit, inLibrary: true,
        }));
  const inLibraryCount = tracks.filter((t) => t.inLibrary || songByUri.has(t.uri)).length;
  const totalMs = tracks.reduce((sum, t) => sum + (t.durationMs ?? 0), 0);
  const multipleDiscs = new Set(tracks.map((t) => t.discNumber ?? 1)).size > 1;

  const columns: TableProps<AlbumTrack>['columns'] = [
    {
      title: '#',
      key: 'num',
      width: 54,
      align: 'right',
      render: (_v, t, index) => <span className="row-index">{multipleDiscs ? `${t.discNumber ?? 1}.${t.trackNumber ?? index + 1}` : (t.trackNumber ?? index + 1)}</span>,
    },
    {
      title: 'Трек',
      key: 'title',
      render: (_v, t) => {
        const song = songByUri.get(t.uri);
        return (
          <div className="album-track">
            <span className="album-track__name">
              {t.inLibrary || song ? <HeartFilled className="heart" title="Есть в вашей библиотеке" /> : null}
              <span>{t.name ?? 'Без названия'}</span>
              {t.explicit ? <span className="explicit" title="Explicit">E</span> : null}
            </span>
          </div>
        );
      },
    },
    {
      title: 'Исполнители',
      key: 'artists',
      render: (_v, t) => (
        <span className="album-track__artists">
          {t.artistUris.length
            ? t.artistUris.map((uri, i) => {
                const a = artistByUri.get(uri);
                const name = t.artists[i] ?? a?.name ?? '';
                return (
                  <span key={`${uri}-${i}`}>
                    {a ? <Link to={`/artists/${a.id}`}>{name}</Link> : name}
                    {i < t.artistUris.length - 1 ? ', ' : ''}
                  </span>
                );
              })
            : (t.artists.join(', ') || '—')}
        </span>
      ),
      responsive: ['md'],
    },
  ];

  if (hasPlays) {
    columns.push({
      title: 'Ваши прослушивания',
      key: 'plays',
      width: 150,
      align: 'right',
      render: (_v, t) => {
        const song = songByUri.get(t.uri);
        return song ? <span className="plays-count">{fmtNum(song.plays ?? 0)}</span> : <span className="row-index">—</span>;
      },
      responsive: ['lg'],
    });
  }

  columns.push(
    {
      title: 'Длительность',
      key: 'duration',
      width: 112,
      align: 'right',
      render: (_v, t) => <span className="row-index">{fmtDuration(t.durationMs)}</span>,
    },
    {
      title: '',
      key: 'open',
      width: 48,
      align: 'center',
      render: (_v, t) => (
        <a className="external-link" href={`https://open.spotify.com/track/${t.uri.split(':').pop()}`} target="_blank" rel="noreferrer" title="Открыть трек в Spotify">↗</a>
      ),
    },
  );

  return (
    <div>
      <div className="detail-head">
        <div className="detail-head__cover"><Cover url={album.cover} uris={album.artistUris} ownUri={album.uri} alt={album.name ?? ''} /></div>
        <div className="detail-head__info">
          <div className="detail-head__type">{TYPE_LABEL[album.albumType ?? ''] ?? 'Альбом'}</div>
          <h1 className="detail-head__title">{album.name}</h1>
          <div className="detail-head__artists">
            {album.artistUris.map((uri, i) => {
              const a = artistByUri.get(uri);
              const name = album.artists[i] ?? a?.name ?? '';
              return (
                <span key={`${uri}-${i}`}>
                  {a ? <Link to={`/artists/${a.id}`}>{name}</Link> : name}
                  {i < album.artistUris.length - 1 ? ', ' : ''}
                </span>
              );
            })}
          </div>
          {album.genres.length > 0 && (
            <div className="detail-head__genres">
              {album.genres.map((g) => (
                <Link key={g} to={`/songs?genre=${encodeURIComponent(g)}`}>
                  <Tag className="genre-tag genre-tag--lg" bordered={false}>{g}</Tag>
                </Link>
              ))}
            </div>
          )}
          <div className="detail-head__meta">
            {album.releaseDate && <span>{fmtDate(album.releaseDate)}</span>}
            <span>{tracksWord(tracks.length)}</span>
            {totalMs > 0 && <span>{fmtDuration(totalMs)}</span>}
            {inLibraryCount > 0 && <span>{fmtNum(inLibraryCount)} из них в вашей библиотеке</span>}
            {album.like && <span>есть любимые треки</span>}
          </div>
          <div className="detail-head__actions">
            <Button type="primary" href={album.externalUrl} target="_blank" rel="noreferrer">Открыть в Spotify ↗</Button>
            <Link to="/albums"><Button>Все альбомы</Button></Link>
          </div>
        </div>
      </div>

      <div className="section-head">
        <h2 className="section-head__title">Треки альбома<span className="section-head__count">{tracks.length}</span></h2>
      </div>
      <div className="song-table-wrap">
        <Table<AlbumTrack>
          rowKey="uri"
          columns={columns}
          dataSource={tracks}
          pagination={false}
          size="middle"
          className="song-table"
          scroll={{ x: 620 }}
          locale={{ emptyText: 'Нет треков' }}
        />
      </div>
    </div>
  );
}
