import { Card, Col, Row, Statistic, Tag } from 'antd';
import { Link } from 'react-router-dom';
import { AlbumCard, ArtistCard, PlaylistCard } from '../components/cards';
import { SongTable } from '../components/SongTable';
import { SectionHead } from '../components/ui';
import { fmtDate, fmtLongDuration, fmtNum, tracksWord } from '../lib/format';
import { useStore } from '../lib/store';

export function HomePage() {
  const { data, hasPlays, genreStats, songByUri } = useStore();
  const liked = [...data.songs].sort((a, b) => (b.addedAt ?? '').localeCompare(a.addedAt ?? ''));
  const recent = liked.slice(0, 10);
  const artistsBySongs = [...data.savedList].sort(
    (a, b) => b.songCount - a.songCount || (b.monthlyListeners ?? 0) - (a.monthlyListeners ?? 0),
  );
  const followedPreview = artistsBySongs.slice(0, 8);
  const savedAlbums = [...data.albums].sort(
    (a, b) => (b.savedAt ?? '').localeCompare(a.savedAt ?? '') || (b.releaseDate ?? '').localeCompare(a.releaseDate ?? ''),
  );
  const plays = data.meta.plays;
  const topPlays = hasPlays
    ? [...data.catalog]
        .map((s) => songByUri.get(s.uri) ?? s)
        .filter((s) => (s.plays ?? 0) > 0)
        .sort((a, b) => (b.plays ?? 0) - (a.plays ?? 0))
        .slice(0, 10)
    : [];

  return (
    <div>
      <section className="hero-panel">
        <div className="hero-panel__eyebrow">Spotify · личная коллекция</div>
        <h1 className="hero-panel__title">{data.account.name ?? 'Моя музыка'}</h1>
        <div className="hero-panel__meta">
          <span>{tracksWord(data.songs.length)} в любимых</span>
          <span>{fmtNum(data.playlists.length)} плейлистов</span>
          <span>{fmtNum(data.savedList.length)} подписок</span>
          <span>{fmtNum(data.albums.length)} сохранённых альбомов</span>
          <span>Обновлено {fmtDate(data.meta.exportedAt)}</span>
        </div>
      </section>

      <Row gutter={[14, 14]} className="stats-row">
        <Col xs={12} sm={8} lg={4}><Card className="stat-card"><Statistic title="Любимые треки" value={data.songs.length} /></Card></Col>
        <Col xs={12} sm={8} lg={4}><Card className="stat-card"><Statistic title="Плейлисты" value={data.playlists.length} /></Card></Col>
        <Col xs={12} sm={8} lg={4}><Card className="stat-card"><Statistic title="Сохранённые альбомы" value={data.albums.length} /></Card></Col>
        <Col xs={12} sm={8} lg={4}><Card className="stat-card"><Statistic title="Подписки" value={data.savedList.length} /></Card></Col>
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

      <SectionHead title="Недавно добавленные в любимые" to="/songs" />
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

      <SectionHead title="Вы подписаны" to="/artists" count={data.savedList.length} />
      <div className="card-grid card-grid--artists">
        {followedPreview.map((a) => <ArtistCard key={a.uri} artist={a} />)}
      </div>

      <SectionHead title="Сохранённые альбомы" to="/albums" count={data.albums.length} />
      <div className="card-grid">
        {savedAlbums.slice(0, 6).map((a) => <AlbumCard key={a.id} album={a} />)}
      </div>
    </div>
  );
}
