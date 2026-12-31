import { Card, Col, Row, Statistic, Tag } from 'antd';
import { Link } from 'react-router-dom';
import { AlbumCard, ArtistCard, PlaylistCard } from '../components/cards';
import { SongTable } from '../components/SongTable';
import { SectionHead } from '../components/ui';
import { fmtDate, fmtLongDuration, fmtNum, tracksWord } from '../lib/format';
import { useStore } from '../lib/store';
import type { Song } from '../lib/types';

export function HomePage() {
  const { data, hasPlays, genreStats } = useStore();
  const liked = data.songs
    .filter((s) => s.like)
    .sort((a, b) => (b.addedAt ?? '').localeCompare(a.addedAt ?? ''));
  const recent = liked.slice(0, 10);
  const topArtists = [...data.savedList]
    .filter((a) => a.songCount > 0)
    .sort((a, b) => b.songCount - a.songCount || (b.monthlyListeners ?? 0) - (a.monthlyListeners ?? 0))
    .slice(0, 8);
  const topAlbums = [...data.albums]
    .sort((a, b) => (b.like ? 1 : 0) - (a.like ? 1 : 0) || (b.releaseDate ?? '').localeCompare(a.releaseDate ?? ''))
    .slice(0, 6);
  const plays = data.meta.plays;
  const topPlays = hasPlays
    ? ([...data.songs].sort((a, b) => (b.plays ?? 0) - (a.plays ?? 0)).slice(0, 10) as Song[])
    : [];

  return (
    <div>
      <section className="hero-panel">
        <div className="hero-panel__eyebrow">Spotify · личная коллекция</div>
        <h1 className="hero-panel__title">{data.account.name ?? 'Моя музыка'}</h1>
        <div className="hero-panel__meta">
          <span>{tracksWord(data.songs.length)}</span>
          <span>{data.playlists.length} плейлистов</span>
          <span>{fmtNum(data.savedList.length)} исполнителей</span>
          <span>Обновлено {fmtDate(data.meta.exportedAt)}</span>
        </div>
      </section>

      <Row gutter={[14, 14]} className="stats-row">
        <Col xs={12} sm={8} lg={4}><Card className="stat-card"><Statistic title="Треки" value={data.songs.length} /></Card></Col>
        <Col xs={12} sm={8} lg={4}><Card className="stat-card"><Statistic title="Любимые" value={data.meta.counts.likedSongs} /></Card></Col>
        <Col xs={12} sm={8} lg={4}><Card className="stat-card"><Statistic title="Плейлисты" value={data.playlists.length} /></Card></Col>
        <Col xs={12} sm={8} lg={4}><Card className="stat-card"><Statistic title="Исполнители" value={data.savedList.length} /></Card></Col>
        <Col xs={12} sm={8} lg={4}><Card className="stat-card"><Statistic title="Альбомы" value={data.albums.length} /></Card></Col>
        {plays ? (
          <>
            <Col xs={12} sm={8} lg={4}><Card className="stat-card"><Statistic title="Ваши прослушивания" value={plays.totalPlays} /></Card></Col>
            <Col xs={12} sm={8} lg={4}><Card className="stat-card"><Statistic title="Время в музыке" value={fmtLongDuration(plays.totalMs)} /></Card></Col>
          </>
        ) : (
          <Col xs={12} sm={8} lg={4}><Card className="stat-card"><Statistic title="Жанры Spotify" value={genreStats.length} /></Card></Col>
        )}
      </Row>

      <SectionHead title="Плейлисты" to="/playlists" count={data.playlists.length} />
      <div className="card-grid">
        {data.playlists.map((p) => <PlaylistCard key={p.id} playlist={p} />)}
      </div>

      {hasPlays && topPlays.length > 0 && (
        <>
          <SectionHead title="Чаще всего вы слушали" to="/songs" />
          <SongTable songs={topPlays} showToolbar={false} showPagination={false} showAlbum={false} showGenres={false} showAdded={false} />
        </>
      )}

      <SectionHead title="Недавно добавленные в любимые" to="/liked" />
      <SongTable songs={recent} showToolbar={false} showPagination={false} showGenres={false} />

      {genreStats.length > 0 && (
        <>
          <SectionHead title="Жанры Spotify" to="/genres" />
          <Card className="genre-cloud">
            {genreStats.slice(0, 36).map((g) => (
              <Link key={g.name} to={`/songs?genre=${encodeURIComponent(g.name)}`}>
                <Tag className="genre-cloud__tag">{g.name}<span className="genre-cloud__count">{g.songs}</span></Tag>
              </Link>
            ))}
          </Card>
        </>
      )}

      <SectionHead title="Любимые исполнители" to="/artists" />
      <div className="card-grid card-grid--artists">
        {topArtists.map((a) => <ArtistCard key={a.uri} artist={a} />)}
      </div>

      <SectionHead title="Альбомы" to="/albums" />
      <div className="card-grid">
        {topAlbums.map((a) => <AlbumCard key={a.id} album={a} />)}
      </div>
    </div>
  );
}
