import { useMemo } from 'react';
import { Card, Tag } from 'antd';
import { Link } from 'react-router-dom';
import { fmtNum } from '../lib/format';
import { useStore } from '../lib/store';

export function GenresPage() {
  const { data, genreStats } = useStore();
  const topArtistsByGenre = useMemo(() => {
    const map = new Map<string, { name: string; id: string; songCount: number }[]>();
    for (const a of data.savedList) {
      for (const g of a.genres) {
        const list = map.get(g) ?? [];
        list.push({ name: a.name ?? '', id: a.id, songCount: a.songCount });
        map.set(g, list);
      }
    }
    for (const list of map.values()) list.sort((a, b) => b.songCount - a.songCount);
    return map;
  }, [data.savedList]);

  const pluralTracks = (n: number) => {
    const n10 = n % 10, n100 = n % 100;
    if (n10 === 1 && n100 !== 11) return `${fmtNum(n)} трек`;
    if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return `${fmtNum(n)} трека`;
    return `${fmtNum(n)} треков`;
  };

  return (
    <div>
      <div className="page-head">
        <h1 className="page-head__title">Жанры Spotify</h1>
        <div className="page-head__sub">
          {genreStats.length} жанров, которые Spotify назначает исполнителям вашей библиотеки
        </div>
      </div>

      {genreStats.length === 0 ? (
        <Card>Жанры не найдены — перезапустите экспорт.</Card>
      ) : (
        <div className="genre-grid">
          {genreStats.map((g) => {
            const artists = (topArtistsByGenre.get(g.name) ?? []).slice(0, 3);
            return (
              <Link key={g.name} to={`/songs?genre=${encodeURIComponent(g.name)}`} className="genre-card-link">
                <Card hoverable className="genre-card">
                  <div className="genre-card__head">
                    <span className="genre-card__name">{g.name}</span>
                    <Tag className="genre-tag" bordered={false}>{pluralTracks(g.songs)}</Tag>
                  </div>
                  <div className="genre-card__artists">
                    {artists.map((a) => a.name).join(' · ')}
                    {g.artists > artists.length ? ` и ещё ${g.artists - artists.length}` : ''}
                  </div>
                </Card>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
