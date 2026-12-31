# Spotify Export

Личный архив музыки из Spotify: экспорт библиотеки через авторизованную вкладку **Yab** (Bun + TypeScript) и сайт на **Bun + React + Ant Design** для просмотра, поиска и фильтрации.

## Что собирается

Экспортируется **только то, что сохранено в профиле**:

- **Сохранённые треки** — «Мне нравится» (Liked Songs): 442 трека с датой добавления
- **Сохранённые (лайкнутые) альбомы** — 208 альбомов из библиотеки с полным треклистом и датой сохранения
- **Подписки** — 77 исполнителей, на которых вы подписаны (аватар, жанры Spotify, подписчики, слушатели в месяц, биография)
- **Плейлисты** — 13 ваших плейлистов с треками и датами добавления

Дискографии исполнителей, чужие альбомы и треки, которых нет у вас в библиотеке, **не собираются**. Для отображения треков внутри плейлистов в данных есть технический `catalog` (метаданные всех 1437 треков, встречающихся в любимых треках и плейлистах) — на сайте он используется только для рендера страниц плейлистов; коллекция `songs` — это только Liked Songs.

### Жанры Spotify

Жанры берутся из официального Web API (`/v1/artists`, например `metalcore`, `deathcore`, `phonk`, `post-hardcore`, `hardstyle`…) и кэшируются в `data/genres-cache.json` (сейчас 984 артиста, у 662 есть жанры). Web API имеет квоту (может отвечать `429 QUOTA_EXCEEDED`); при исчерпании квоты экспорт не падает, а использует накопленный кэш, а новые артисты добираются при следующем удачном запросе. Дополнительно у каждого артиста есть `genre` — подмножество под ваш `enum Genre`.

### Как это устроено

1. Данные библиотеки берутся из тех же эндпоинтов, что использует веб-плеер Spotify (`spclient.wg.spotify.com`, `api-partner.spotify.com/pathfinder`: `libraryV3`, `getAlbum`, `fetchPlaylist`, `decorateContextTracks`, `queryArtistOverview`), с короткоживущим токеном плеера в памяти (TOTP).
2. Web API (жанры, e-mail) — через PKCE-флоу веб-клиента Spotify: страница `accounts.spotify.com` открывается в агент-вкладке и использует уже выполненный вход.
3. Токены и cookie не пишутся на диск и не попадают в логи.

## Личные прослушивания («сколько раз Я слушал трек»)

Spotify **не отдаёт** личные прослушивания через API — только глобальные по треку. Личные счётчики есть в официальной выгрузке истории:

1. Запросите **Extended streaming history** на <https://www.spotify.com/account/privacy> (приходит письмом).
2. Импортируйте архив:

```bash
bun run import:history -- ~/Downloads/my_spotify_data.zip
```

Прослушиванием считается запись, где трек играл ≥ 30 секунд (правило Spotify); треки сопоставляются по `spotify_track_uri` (старый формат — по названию и исполнителю). Результат — `data/plays.json`. Сайт подхватит его сам: появится колонка **«Ваши прослушивания»**, сортировка по ней, топ «Чаще всего вы слышали» и суммарные прослушивания/часы. Глобальные прослушивания нигде не показываются.

## Сайт

React + **Ant Design 6** (тёмная зелёно-голубая тема), `Bun.build`, сервер `server.ts` на порту 4173. Без Vite/webpack.

Страницы (hash-роутинг):

- **Обзор** — статистика, плейлисты, недавно добавленные в любимые, жанры, подписки, сохранённые альбомы
- **Треки** — таблица сохранённых треков: поиск, фильтр по жанрам Spotify, фильтр по плейлистам, сортировка по столбцам, пагинация
- **Плейлисты → страница плейлиста** — шапка и таблица треков с датами добавления
- **Исполнители (подписки) → страница исполнителя** — жанры, статистика, биография, любимые треки этого артиста и его сохранённые альбомы
- **Альбомы (сохранённые) → страница альбома** — полный треклист с отметкой треков, которые есть в любимых
- **Жанры** — жанры Spotify у любимых треков и подписок; клик ведёт к отфильтрованному списку

Обложки один раз скачиваются и кэшируются локально (IndexedDB + Cache API). Если URL обложки нет, она подтягивается лениво: из кэша связанного URI, через `/api/oembed` или когда картинка прилетает по связанному ресурсу.

## Команды

```bash
bun install
bun run export            # полный экспорт -> data/spotify.json (~3–5 мин)
bun run export:fast       # без биографий артистов
bun run import:history -- <zip|папка|json>   # личные прослушивания -> data/plays.json
bun run start             # сайт на http://localhost:4173
bun run dev               # то же с --hot
bun run build             # сборка web/app.tsx -> web/dist
bun run typecheck
```

`export.ts` поддерживает `--tab <id>` и `--out <path>`.

## Формат данных (`data/spotify.json`)

```ts
interface Account { name: string | null; email: string | null; id: string; country: string | null; product: string | null }

interface Metadata { cover?: string | null; name: string | null }
interface Status { like?: boolean }
interface SongList { songs: string[] }

enum Genre { METAL, METALCORE, POSTHARDCORE, RAP, EDM, WITCHHOUSE }

interface Author extends Metadata {        // только подписки (followed artists)
  genre: Genre[]; genres: string[];        // genres — настоящие жанры Spotify
  albums: Album[];                         // сохранённые альбомы этого артиста (кратко)
  libraryAlbums: string[]; songs: string[]; songCount: number;
  followers: number | null; monthlyListeners: number | null; biography: string | null;
}

interface Album extends Metadata, Status, SongList {   // только сохранённые альбомы
  albumType: string | null; releaseDate: string | null; savedAt?: string | null;
  artists: string[]; artistUris: string[];
  tracks?: AlbumTrack[];                   // полный треклист (inLibrary — есть в любимых)
  genres: string[]; genre: Genre[]; plays?: number;
}

interface Playlist extends Metadata, SongList {        // только ваши плейлисты
  description: string | null; owner: string | null; createdAt: string | null;
  songItems?: { uri: string; addedAt: string | null; addedBy: string | null }[];
}

interface Song extends Metadata, Status {              // только Liked Songs
  artists: string[]; albumId: string | null; albumName: string | null;
  addedAt: string | null; durationMs: number | null; explicit: boolean;
  genres: string[]; genre: Genre[];
  plays?: number | null;   // появляется после импорта истории
}

interface SpotifyExport {
  account: Account;
  meta: { exportedAt: string; counts: {...}; plays?: { totalPlays: number; totalMs: number; ... } };
  savedList: Author[];     // подписки
  playlists: Playlist[];
  albums: Album[];         // сохранённые альбомы
  songs: Song[];           // Liked Songs
  catalog: Song[];         // метаданные треков из плейлистов (только для рендера плейлистов)
}
```
