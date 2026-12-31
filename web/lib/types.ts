export interface Account {
  name: string | null;
  email: string | null;
  id?: string | null;
  country?: string | null;
  product?: string | null;
}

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
  playcount: number | null;
  popularity: number | null;
  durationMs: number | null;
  trackNumber: number | null;
  explicit: boolean | null;
  releaseDate: string | null;
  artists: string[];
  artistUris: string[];
  albumId: string | null;
  albumName: string | null;
  externalUrl: string;
  genre: Genre[];
  rawGenres: string[];
  genreSource: 'spotify' | 'heuristic' | 'unknown';
}

export interface Album extends Metadata, SongList, Status {
  kind: 'Album';
  id: string;
  uri: string;
  releaseDate: string | null;
  artists: string[];
  artistUris: string[];
  songCount: number;
  externalUrl: string;
  genre: Genre[];
  rawGenres: string[];
  genreSource: 'spotify' | 'heuristic' | 'unknown';
}

export interface Playlist extends Metadata, SongList {
  kind: 'Playlist';
  id: string;
  uri: string;
  description: string | null;
  format: string | null;
  owner: string | null;
  public: boolean | null;
  createdAt: string | null;
  songItems?: { uri: string; addedAt: string | null; addedBy: string | null }[];
  songCount: number;
  externalUrl: string;
}

export interface Author extends Metadata {
  kind: 'Author';
  id: string;
  uri: string;
  genre: Genre[];
  rawGenres: string[];
  genreSource: 'spotify' | 'heuristic' | 'unknown';
  albums: Album[];
  libraryAlbums: string[];
  saved: boolean;
  followers: number | null;
  monthlyListeners: number | null;
  biography: string | null;
  songs: string[];
  songCount: number;
  externalUrl: string;
}

/** Shape from the user's specification. */
export interface Spotify extends Account {
  savedList: Author[];
  playlists: Playlist[];
}

/** Shape written by export.ts to data/spotify.json. */
export interface SpotifyExport {
  account: Account;
  meta: {
    exportedAt: string;
    source: string;
    api: string;
    genreSource: string;
    counts: {
      songs: number;
      albums: number;
      artists: number;
      playlists: number;
      likedSongs: number;
    };
  };
  savedList: Author[];
  playlists: Playlist[];
  albums: Album[];
  songs: Song[];
}

export const GENRE_LABELS: Record<Genre, string> = {
  [Genre.METAL]: 'Metal',
  [Genre.METALCORE]: 'Metalcore',
  [Genre.POSTHARDCORE]: 'Post-hardcore',
  [Genre.RAP]: 'Rap',
  [Genre.EDM]: 'EDM',
  [Genre.WITCHHOUSE]: 'Witchhouse',
};

export const GENRE_COLORS: Record<Genre, string> = {
  [Genre.METAL]: '#4be3b5',
  [Genre.METALCORE]: '#39c8f0',
  [Genre.POSTHARDCORE]: '#7ce7ff',
  [Genre.RAP]: '#a6f4c5',
  [Genre.EDM]: '#38bdf8',
  [Genre.WITCHHOUSE]: '#6dd5ed',
};
