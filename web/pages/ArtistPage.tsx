import { useMemo } from 'react';
import { Button, Empty, Result, Tag, Typography } from 'antd';
import { Link, useParams } from 'react-router-dom';
import { AlbumCard } from '../components/cards';
import { SongTable } from '../components/SongTable';
import { SectionHead, stripHtml } from '../components/ui';
import { Cover } from '../lib/covers';
import { fmtNum } from '../lib/format';
import { useStore } from '../lib/store';
import type { Album, Song } from '../lib/types';

const { Paragraph } = Typography;

export function ArtistPage() {
  const { id } = useParams<{ id: string }>();
  const { artistByUri, albumById, data, hasPlays } = useStore();
  const artistUri = id ? `spotify:artist:${id}` : '';
  const artist = id ? artistByUri.get(artistUri) : undefined;

  const songs = useMemo(
    () => data.songs.filter((s) => s.artistUris.includes(artistUri)),
    [data.songs, artistUri],
  );
  const savedAlbums = useMemo(
    () => (artist?.libraryAlbums ?? []).map((aid) => albumById.get(aid)).filter((a): a is Album => Boolean(a)),
    [artist, albumById],
  );

  if (!artist) {
    return (
      <Result
        status="404"
        title="Исполнитель не найден"
        subTitle="В ваших подписках нет исполнителя с таким id"
        extra={<Link to="/artists"><Button type="primary">К подпискам</Button></Link>}
      />
    );
  }

  const bio = artist.biography ? stripHtml(artist.biography) : '';
  const totalPlays = songs.reduce((sum, s) => sum + (s.plays ?? 0), 0);
  const hasAnything = songs.length > 0 || savedAlbums.length > 0;

  return (
    <div>
      <div className="detail-head">
        <div className="detail-head__cover detail-head__cover--round">
          <Cover url={artist.cover} ownUri={artist.uri} alt={artist.name ?? ''} rounded="round" />
        </div>
        <div className="detail-head__info">
          <div className="detail-head__type">Вы подписаны</div>
          <h1 className="detail-head__title">{artist.name}</h1>

          {artist.genres.length > 0 && (
            <div className="detail-head__genres">
              {artist.genres.map((g) => (
                <Link key={g} to={`/songs?genre=${encodeURIComponent(g)}`}>
                  <Tag className="genre-tag genre-tag--lg" bordered={false}>{g}</Tag>
                </Link>
              ))}
            </div>
          )}

          <div className="detail-head__meta">
            {songs.length > 0 && <span>{fmtNum(songs.length)} любимых треков</span>}
            {savedAlbums.length > 0 && <span>{fmtNum(savedAlbums.length)} сохранённых альбомов</span>}
            {artist.followers != null && <span>{fmtNum(artist.followers)} подписчиков</span>}
            {artist.monthlyListeners != null && <span>{fmtNum(artist.monthlyListeners)} слушателей в месяц</span>}
            {hasPlays && totalPlays > 0 && <span>{fmtNum(totalPlays)} ваших прослушиваний</span>}
          </div>

          {bio && (
            <Paragraph className="detail-head__bio" ellipsis={{ rows: 4, expandable: true, symbol: 'ещё' }}>
              {bio}
            </Paragraph>
          )}

          <div className="detail-head__actions">
            <Button type="primary" href={artist.externalUrl} target="_blank" rel="noreferrer">Открыть в Spotify ↗</Button>
            <Link to="/artists"><Button>К подпискам</Button></Link>
          </div>
        </div>
      </div>

      {songs.length > 0 && (
        <>
          <SectionHead title="Любимые треки этого исполнителя" count={songs.length} />
          <SongTable songs={songs} showAdded showGenres={false} showPlaylistFilter />
        </>
      )}

      {savedAlbums.length > 0 && (
        <>
          <SectionHead title="Сохранённые альбомы" count={savedAlbums.length} />
          <div className="card-grid">
            {savedAlbums.map((a) => <AlbumCard key={a.id} album={a} />)}
          </div>
        </>
      )}

      {!hasAnything && (
        <Empty className="empty-block" description="Вы подписаны на этого исполнителя, но у вас нет его любимых треков или сохранённых альбомов">
          <Button href={artist.externalUrl} target="_blank" rel="noreferrer" type="primary">Открыть в Spotify ↗</Button>
        </Empty>
      )}
    </div>
  );
}
