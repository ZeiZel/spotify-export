import { Card, Tag } from 'antd';
import { useNavigate } from 'react-router-dom';
import { Cover } from '../lib/covers';
import { fmtNum, fmtYear, tracksWord } from '../lib/format';
import type { Album, ArtistAlbum, Author, Playlist } from '../lib/types';
import { useStore } from '../lib/store';

const pluralArtists = (n: number) => {
  const n10 = n % 10, n100 = n % 100;
  if (n10 === 1 && n100 !== 11) return `${fmtNum(n)} исполнитель`;
  if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return `${fmtNum(n)} исполнителя`;
  return `${fmtNum(n)} исполнителей`;
};

export function PlaylistCard({ playlist }: { playlist: Playlist }) {
  const navigate = useNavigate();
  const unavailable = !playlist.songCount && (playlist.name === playlist.id);
  const name = unavailable ? 'Недоступный плейлист' : (playlist.name ?? playlist.id);
  const sub = playlist.format === 'liked-songs'
    ? `${tracksWord(playlist.songCount)} · любимые`
    : playlist.songCount ? tracksWord(playlist.songCount) : 'Нет доступных треков';
  return (
    <Card
      hoverable
      className="media-card"
      onClick={() => navigate(`/playlists/${playlist.id}`)}
      cover={<div className="media-card__cover"><Cover url={playlist.cover} ownUri={playlist.uri} alt={name} /></div>}
    >
      <div className="media-card__title ellipsis" title={name}>{name}</div>
      <div className="media-card__sub ellipsis">{sub}</div>
    </Card>
  );
}

export function ArtistCard({ artist }: { artist: Author }) {
  const navigate = useNavigate();
  return (
    <Card
      hoverable
      className="media-card media-card--artist"
      onClick={() => navigate(`/artists/${artist.id}`)}
      cover={<div className="media-card__cover"><Cover url={artist.cover} ownUri={artist.uri} alt={artist.name ?? ''} rounded="round" /></div>}
    >
      <div className="media-card__title ellipsis" title={artist.name ?? ''}>{artist.name}</div>
      <div className="media-card__sub ellipsis">
        {artist.songCount ? `${tracksWord(artist.songCount)} в библиотеке` : 'Вы подписаны'}
      </div>
      <div className="media-card__tags">
        {artist.genres.slice(0, 2).map((g) => <Tag key={g} className="genre-tag" bordered={false}>{g}</Tag>)}
        {artist.genres.length > 2 && <span className="media-card__more">+{artist.genres.length - 2}</span>}
      </div>
    </Card>
  );
}

export function AlbumCard({ album }: { album: Album }) {
  const navigate = useNavigate();
  const type = album.albumType ? album.albumType.toLowerCase() : '';
  return (
    <Card
      hoverable
      className="media-card"
      onClick={() => navigate(`/albums/${album.id}`)}
      cover={<div className="media-card__cover"><Cover url={album.cover} uris={album.artistUris} ownUri={album.uri} alt={album.name ?? ''} /></div>}
    >
      <div className="media-card__title ellipsis" title={album.name ?? ''}>{album.name}</div>
      <div className="media-card__sub ellipsis" title={album.artists.join(', ')}>{album.artists.join(', ') || '—'}</div>
      <div className="media-card__sub ellipsis">
        {[fmtYear(album.releaseDate), type, tracksWord(album.songCount)].filter((x) => x && x !== '—').join(' · ')}
      </div>
    </Card>
  );
}

export function DiscographyCard({ album }: { album: ArtistAlbum }) {
  const navigate = useNavigate();
  const { albumById } = useStore();
  const inExport = albumById.has(album.id);
  const type = album.albumType ? album.albumType.toLowerCase() : '';
  return (
    <Card
      hoverable
      className="media-card"
      onClick={() => {
        if (inExport) navigate(`/albums/${album.id}`);
        else window.open(album.externalUrl, '_blank', 'noopener');
      }}
      cover={<div className="media-card__cover"><Cover url={album.cover} ownUri={album.uri} alt={album.name ?? ''} /></div>}
    >
      <div className="media-card__title ellipsis" title={album.name ?? ''}>{album.name}</div>
      <div className="media-card__sub ellipsis">
        {[fmtYear(album.releaseDate), type, inExport ? 'в библиотеке' : 'Spotify ↗'].filter((x) => x && x !== '—').join(' · ') || 'Релиз'}
      </div>
    </Card>
  );
}

export function artistSubtitle(artist: Author): string {
  const parts: string[] = [];
  if (artist.monthlyListeners) parts.push(`${fmtNum(artist.monthlyListeners)} слушателей в месяц`);
  else if (artist.followers) parts.push(`${pluralArtists(artist.followers)}`);
  return parts.join(' · ');
}
