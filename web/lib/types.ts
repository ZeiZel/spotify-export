export interface Account {
  name: string | null;
  email: string | null;
  id?: string | null;
  country?: string | null;
  product?: string | null;
}

/** Canonical genre enum from the original brief; derived from Spotify genres. */
export enum Genre {
  METAL = 'METAL',
  METALCORE = 'METALCORE',
  POSTHARDCORE = 'POSTHARDCORE',
  RAP = 'RAP',
  EDM = 'EDM',
  WITCHHOUSE = 'WITCHHOUSE',
}

export interface Metadata {
  cover?: string | null;
  name: string | null;
}

export interface Status {
  like?: boolean;
}

export interface SongList {
  songs: string[];
}

export interface Song extends Metadata, Status {
  kind: 'Song';
  id: string;
  uri: string;
  addedAt: string | null;
  addedBy: string | null;
  playlists: string[];
  durationMs: number | null;
  explicit: boolean;
  artists: string[];
  artistUris: string[];
  albumId: string | null;
  albumUri: string | null;
  albumName: string | null;
  releaseDate: string | null;
  externalUrl: string;
  /** Real genres from Spotify Web API (artist genres, deduplicated). */
  genres: string[];
  /** Derived subset mapped to the Genre enum. */
  genre: Genre[];
  /** Personal plays, merged from an imported Spotify streaming history. */
  plays?: number | null;
  msPlayed?: number | null;
  lastPlayed?: string | null;
}

export interface AlbumTrack {
  uri: string;
  name: string | null;
  artists: string[];
  artistUris: string[];
  durationMs: number | null;
  trackNumber: number | null;
  discNumber: number | null;
  explicit: boolean;
  inLibrary?: boolean;
}

export interface Album extends Metadata, Status {
  kind: 'Album';
  id: string;
  uri: string;
  releaseDate: string | null;
  albumType: string | null;
  /** When the album was saved to the library (ISO date). */
  savedAt?: string | null;
  artists: string[];
  artistUris: string[];
  songs: string[];
  tracks?: AlbumTrack[];
  songCount: number;
  librarySongCount?: number;
  externalUrl: string;
  genres: string[];
  genre: Genre[];
  plays?: number;
}

export interface ArtistAlbum {
  kind: 'Album';
  id: string;
  uri: string;
  name: string | null;
  cover?: string | null;
  releaseDate: string | null;
  albumType?: string | null;
  like?: boolean;
  songs: string[];
  songCount: number;
  externalUrl: string;
}

export interface Author extends Metadata {
  kind: 'Author';
  id: string;
  uri: string;
  genres: string[];
  genre: Genre[];
  saved: boolean;
  followers: number | null;
  monthlyListeners: number | null;
  popularity: number | null;
  biography: string | null;
  albums: ArtistAlbum[];
  libraryAlbums: string[];
  songs: string[];
  songCount: number;
  externalUrl: string;
  plays?: number;
}

export interface Playlist extends Metadata {
  kind: 'Playlist';
  id: string;
  uri: string;
  description: string | null;
  format: string | null;
  owner: string | null;
  public: boolean | null;
  createdAt: string | null;
  songs: string[];
  songItems?: { uri: string; addedAt: string | null; addedBy: string | null }[];
  songCount: number;
  externalUrl: string;
}

export interface PlaysMeta {
  totalPlays: number;
  totalMs: number;
  firstPlayed?: string | null;
  lastPlayed?: string | null;
  importedAt?: string;
}

export interface SpotifyExport {
  account: Account;
  meta: {
    exportedAt: string;
    genresSource?: string;
    counts: {
      songs: number;
      albums: number;
      artists: number;
      playlists: number;
      likedSongs: number;
      catalogTracks?: number;
      artistsWithSpotifyGenres?: number;
    };
    plays?: PlaysMeta;
  };
  /** Artists the user follows. */
  savedList: Author[];
  /** The user's own playlists (Liked Songs is not duplicated here). */
  playlists: Playlist[];
  /** Albums saved (liked) in the library. */
  albums: Album[];
  /** Saved tracks — Liked Songs only. */
  songs: Song[];
  /** Track metadata for every track referenced by playlists (lookup only). */
  catalog: Song[];
}

export const GENRE_LABELS: Record<Genre, string> = {
  [Genre.METAL]: 'Metal',
  [Genre.METALCORE]: 'Metalcore',
  [Genre.POSTHARDCORE]: 'Post-hardcore',
  [Genre.RAP]: 'Rap',
  [Genre.EDM]: 'EDM',
  [Genre.WITCHHOUSE]: 'Witchhouse',
};
