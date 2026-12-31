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
        <h1 className="page-head__title">{genre ? `Жанр: ${genre}` : 'Сохранённые треки'}</h1>
        <div className="page-head__sub">
          {genre
            ? `Треки из ваших любимых с жанром Spotify «${genre}»`
            : `${data.songs.length} треков в «Мне нравится» · жанры из Spotify`}
        </div>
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
