import { createContext, useContext } from 'react';
import type { Album, Author, Playlist, Song, SpotifyExport } from './types';

export interface GenreStat {
  name: string;
  artists: number;
  songs: number;
}

export interface Store {
  data: SpotifyExport;
  songByUri: Map<string, Song>;
  artistByUri: Map<string, Author>;
  albumById: Map<string, Album>;
  playlistById: Map<string, Playlist>;
  hasPlays: boolean;
  genreStats: GenreStat[];
}

export const StoreContext = createContext<Store | null>(null);

export function useStore(): Store {
  const store = useContext(StoreContext);
  if (!store) throw new Error('Store is not ready');
  return store;
}
