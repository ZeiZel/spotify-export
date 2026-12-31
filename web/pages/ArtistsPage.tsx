import { useMemo, useState } from 'react';
import { Flex, Input, Select } from 'antd';
import { SearchOutlined } from '@ant-design/icons';
import { ArtistCard } from '../components/cards';
import { useStore } from '../lib/store';

export function ArtistsPage() {
  const { data } = useStore();
  const [query, setQuery] = useState('');
  const [genre, setGenre] = useState<string | undefined>();
  const [sort, setSort] = useState<'songs' | 'listeners' | 'name'>('songs');

  const genreOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const a of data.savedList) for (const g of a.genres) counts.set(g, (counts.get(g) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([g, n]) => ({ value: g, label: `${g} (${n})` }));
  }, [data.savedList]);

  const artists = useMemo(() => {
    const q = query.trim().toLowerCase();
    return data.savedList
      .filter((a) => {
        if (genre && !a.genres.includes(genre)) return false;
        if (!q) return true;
        return [a.name, ...a.genres].filter(Boolean).join(' ').toLowerCase().includes(q);
      })
      .sort((a, b) => {
        if (sort === 'name') return (a.name ?? '').localeCompare(b.name ?? '', 'ru');
        if (sort === 'listeners') return (b.monthlyListeners ?? 0) - (a.monthlyListeners ?? 0) || b.songCount - a.songCount;
        return b.songCount - a.songCount || (b.monthlyListeners ?? 0) - (a.monthlyListeners ?? 0);
      });
  }, [data.savedList, query, genre, sort]);

  return (
    <div>
      <div className="page-head">
        <h1 className="page-head__title">Подписки на исполнителей</h1>
        <div className="page-head__sub">{data.savedList.length} исполнителей, на которых вы подписаны в Spotify</div>
      </div>
      <Flex wrap gap={12} className="table-toolbar">
        <Input
          allowClear
          prefix={<SearchOutlined />}
          placeholder="Поиск исполнителя или жанра…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="toolbar-search"
        />
        <Select
          allowClear
          showSearch
          placeholder="Жанр Spotify"
          value={genre}
          onChange={setGenre}
          options={genreOptions}
          optionFilterProp="label"
          className="toolbar-genres"
        />
        <Select
          value={sort}
          onChange={setSort}
          className="toolbar-playlists"
          options={[
            { value: 'songs', label: 'Сначала больше треков' },
            { value: 'listeners', label: 'Сначала популярные' },
            { value: 'name', label: 'По алфавиту' },
          ]}
        />
      </Flex>
      <div className="table-summary">Найдено: {artists.length}</div>
      <div className="card-grid card-grid--artists">
        {artists.map((a) => <ArtistCard key={a.uri} artist={a} />)}
      </div>
    </div>
  );
}
