import { PlaylistCard } from '../components/cards';
import { useStore } from '../lib/store';

export function PlaylistsPage() {
  const { data } = useStore();
  return (
    <div>
      <div className="page-head">
        <h1 className="page-head__title">Плейлисты</h1>
        <div className="page-head__sub">{data.playlists.length} плейлистов, включая «Любимые треки»</div>
      </div>
      <div className="card-grid">
        {data.playlists.map((p) => <PlaylistCard key={p.id} playlist={p} />)}
      </div>
    </div>
  );
}
