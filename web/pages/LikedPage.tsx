import { SongTable } from '../components/SongTable';
import { useStore } from '../lib/store';

export function LikedPage() {
  const { data } = useStore();
  const liked = data.songs.filter((s) => s.like);
  return (
    <div>
      <div className="page-head">
        <h1 className="page-head__title">Любимые треки</h1>
        <div className="page-head__sub">{liked.length} треков, которые вам нравятся</div>
      </div>
      <SongTable songs={liked} showAdded playsHint />
    </div>
  );
}
