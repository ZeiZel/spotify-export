import { Button, Empty, Result } from 'antd';
import { Link, useParams } from 'react-router-dom';
import { Cover } from '../lib/covers';
import { fmtDate, fmtDuration, tracksWord } from '../lib/format';
import { useStore } from '../lib/store';
import type { Song } from '../lib/types';
import { SongTable } from '../components/SongTable';

export function PlaylistPage() {
  const { id } = useParams<{ id: string }>();
  const { playlistById, songByUri } = useStore();
  const playlist = id ? playlistById.get(id) : undefined;

  if (!playlist) {
    return (
      <Result
        status="404"
        title="Плейлист не найден"
        extra={<Link to="/playlists"><Button type="primary">Все плейлисты</Button></Link>}
      />
    );
  }

  const songs = playlist.songs
    .map((uri) => songByUri.get(uri))
    .filter((s): s is Song => Boolean(s));
  const addedAt = new Map<string, string | null>();
  for (const item of playlist.songItems ?? []) addedAt.set(item.uri, item.addedAt);
  const unavailable = playlist.name === playlist.id;
  const isLiked = playlist.format === 'liked-songs';
  const totalMs = songs.reduce((sum, s) => sum + (s.durationMs ?? 0), 0);
  const title = unavailable ? 'Недоступный плейлист' : (playlist.name ?? 'Плейлист');

  return (
    <div>
      <div className="detail-head">
        <div className="detail-head__cover">
          <Cover url={playlist.cover} ownUri={playlist.uri} alt={title} />
        </div>
        <div className="detail-head__info">
          <div className="detail-head__type">{isLiked ? 'Любимые треки' : 'Плейлист'}{playlist.public === false ? ' · приватный' : ''}</div>
          <h1 className="detail-head__title">{title}</h1>
          {playlist.description && <p className="detail-head__desc">{playlist.description}</p>}
          <div className="detail-head__meta">
            {playlist.owner && <span>{playlist.owner}</span>}
            {!unavailable && <span>{tracksWord(songs.length)}</span>}
            {!unavailable && songs.length > 0 && <span>{fmtDuration(totalMs)}</span>}
            {playlist.createdAt && <span>создан {fmtDate(playlist.createdAt)}</span>}
          </div>
          <div className="detail-head__actions">
            <Button type="primary" href={playlist.externalUrl} target="_blank" rel="noreferrer">Открыть в Spotify ↗</Button>
            <Link to="/playlists"><Button>Все плейлисты</Button></Link>
          </div>
        </div>
      </div>

      {songs.length === 0 ? (
        <Empty
          className="empty-block"
          description={unavailable ? 'Этот плейлист пуст или недоступен в вашем аккаунте' : 'В этом плейлисте пока нет треков из библиотеки'}
        >
          <Link to="/playlists"><Button type="primary">Вернуться к плейлистам</Button></Link>
        </Empty>
      ) : (
        <SongTable songs={songs} addedAtByUri={addedAt} showAdded showGenres />
      )}
    </div>
  );
}
