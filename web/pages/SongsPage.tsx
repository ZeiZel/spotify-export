import { useSearchParams } from 'react-router-dom';
import { SongTable } from '../components/SongTable';
import { useStore } from '../lib/store';

export function SongsPage() {
  const { data } = useStore();
  const [params] = useSearchParams();
  const genre = params.get('genre') ?? '';
  return (
    <div>
      <div className="page-head">
        <h1 className="page-head__title">{genre ? `Жанр: ${genre}` : 'Все треки'}</h1>
        <div className="page-head__sub">{data.songs.length} треков в библиотеке · жанры из Spotify</div>
      </div>
      <SongTable
        key={genre || 'all'}
        songs={data.songs}
        showAdded
        showPlaylistFilter
        playsHint
        initialGenres={genre ? [genre] : []}
      />
    </div>
  );
}
