import { useMemo, useState } from 'react';
import { Flex, Input, Select } from 'antd';
import { SearchOutlined } from '@ant-design/icons';
import { AlbumCard } from '../components/cards';
import { useStore } from '../lib/store';

export function AlbumsPage() {
  const { data } = useStore();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<'date' | 'name' | 'songs' | 'plays'>('date');

  const albums = useMemo(() => {
    const q = query.trim().toLowerCase();
    return data.albums
      .filter((a) => !q || [a.name, ...a.artists, ...a.genres].filter(Boolean).join(' ').toLowerCase().includes(q))
      .sort((a, b) => {
        if (sort === 'name') return (a.name ?? '').localeCompare(b.name ?? '', 'ru');
        if (sort === 'songs') return b.songCount - a.songCount;
        if (sort === 'plays') return (b.plays ?? 0) - (a.plays ?? 0) || b.songCount - a.songCount;
        return (b.releaseDate ?? '').localeCompare(a.releaseDate ?? '');
      });
  }, [data.albums, query, sort]);

  return (
    <div>
      <div className="page-head">
        <h1 className="page-head__title">Альбомы</h1>
        <div className="page-head__sub">{data.albums.length} альбомов и синглов с треками из вашей библиотеки</div>
      </div>
      <Flex wrap gap={12} className="table-toolbar">
        <Input
          allowClear
          prefix={<SearchOutlined />}
          placeholder="Поиск альбома или исполнителя…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="toolbar-search"
        />
        <Select
          value={sort}
          onChange={setSort}
          className="toolbar-playlists"
          options={[
            { value: 'date', label: 'Сначала новые релизы' },
            { value: 'name', label: 'По названию' },
            { value: 'songs', label: 'Сначала больше треков' },
            ...(data.meta.plays ? [{ value: 'plays', label: 'Сначала больше прослушиваний' }] : []),
          ]}
        />
      </Flex>
      <div className="table-summary">Найдено: {albums.length}</div>
      <div className="card-grid">
        {albums.map((a) => <AlbumCard key={a.id} album={a} />)}
      </div>
    </div>
  );
}
