import { useMemo, useState } from 'react';
import { Button, Empty, Result, Tag, Typography } from 'antd';
import { Link, useParams } from 'react-router-dom';
import { AlbumCard, DiscographyCard } from '../components/cards';
import { SongTable } from '../components/SongTable';
import { SectionHead, stripHtml } from '../components/ui';
import { Cover } from '../lib/covers';
import { fmtNum } from '../lib/format';
import { useStore } from '../lib/store';
import type { Album, Song } from '../lib/types';

const { Paragraph } = Typography;

export function ArtistPage() {
  const { id } = useParams<{ id: string }>();
  const { artistByUri, songByUri, albumById, hasPlays } = useStore();
  const [showAllReleases, setShowAllReleases] = useState(false);
  const artist = id ? artistByUri.get(`spotify:artist:${id}`) : undefined;

  const songs = useMemo(
    () => (artist?.songs ?? []).map((uri) => songByUri.get(uri)).filter((s): s is Song => Boolean(s)),
    [artist, songByUri],
  );
  const libraryAlbums = useMemo(
    () => (artist?.libraryAlbums ?? []).map((aid) => albumById.get(aid)).filter((a): a is Album => Boolean(a)),
    [artist, albumById],
  );

  if (!artist) {
    return (
      <Result
        status="404"
        title="Исполнитель не найден"
        extra={<Link to="/artists"><Button type="primary">Все исполнители</Button></Link>}
      />
    );
  }

  const bio = artist.biography ? stripHtml(artist.biography) : '';
  const releases = artist.albums ?? [];
  const visibleReleases = showAllReleases ? releases : releases.slice(0, 12);
  const totalPlays = songs.reduce((sum, s) => sum + (s.plays ?? 0), 0);

  return (
    <div>
      <div className="detail-head">
        <div className="detail-head__cover detail-head__cover--round">
          <Cover url={artist.cover} ownUri={artist.uri} alt={artist.name ?? ''} rounded="round" />
        </div>
        <div className="detail-head__info">
          <div className="detail-head__type">Исполнитель</div>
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
            {artist.songCount > 0 && <span>{fmtNum(artist.songCount)} треков в библиотеке</span>}
            {libraryAlbums.length > 0 && <span>{fmtNum(libraryAlbums.length)} альбомов</span>}
            {artist.followers != null && <span>{fmtNum(artist.followers)} подписчиков</span>}
            {artist.monthlyListeners != null && <span>{fmtNum(artist.monthlyListeners)} слушателей в месяц</span>}
            {hasPlays && totalPlays > 0 && <span>{fmtNum(totalPlays)} ваших прослушиваний</span>}
            <span>{artist.saved ? 'вы подписаны' : 'есть в вашей библиотеке'}</span>
          </div>

          {bio && (
            <Paragraph className="detail-head__bio" ellipsis={{ rows: 4, expandable: true, symbol: 'ещё' }}>
              {bio}
            </Paragraph>
          )}

          <div className="detail-head__actions">
            <Button type="primary" href={artist.externalUrl} target="_blank" rel="noreferrer">Открыть в Spotify ↗</Button>
            <Link to="/artists"><Button>К исполнителям</Button></Link>
          </div>
        </div>
      </div>

      <SectionHead title="Треки в вашей библиотеке" count={songs.length} />
      {songs.length ? (
        <SongTable songs={songs} showAdded showGenres={false} />
      ) : (
        <Empty className="empty-block" description="В библиотеке пока нет треков этого исполнителя — вы просто подписаны">
          <Button href={artist.externalUrl} target="_blank" rel="noreferrer" type="primary">Слушать в Spotify ↗</Button>
        </Empty>
      )}

      {libraryAlbums.length > 0 && (
        <>
          <SectionHead title="Альбомы в библиотеке" count={libraryAlbums.length} />
          <div className="card-grid">
            {libraryAlbums.map((a) => <AlbumCard key={a.id} album={a} />)}
          </div>
        </>
      )}

      {releases.length > 0 && (
        <>
          <SectionHead title="Дискография в Spotify" count={releases.length} />
          <div className="card-grid">
            {visibleReleases.map((r) => <DiscographyCard key={r.uri} album={r} />)}
          </div>
          {releases.length > 12 && (
            <div className="more-row">
              <Button onClick={() => setShowAllReleases((v) => !v)}>
                {showAllReleases ? 'Свернуть' : `Показать все релизы (${releases.length})`}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
