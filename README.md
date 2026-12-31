# Spotify Export

Личный архив музыки из Spotify: экспорт библиотеки через авторизованную вкладку **Yab** (Bun + TypeScript) и сайт на **Bun + React + Ant Design** для удобного просмотра, поиска и фильтрации.

## Что собирается

`export.ts` открывает агент-вкладку в Yab на `open.spotify.com` (используется ваша авторизованная сессия) и собирает:

- **Аккаунт** — имя, e-mail
- **Liked Songs** — все треки с точной датой добавления
- **Плейлисты** — все плейлисты, их треки, даты добавления, описания, обложки
- **Треки** — название, исполнители, альбом, обложка, длительность, explicit, дата релиза, любимый ли
- **Настоящие жанры Spotify** — массивы `genres` из Web API (`/v1/artists`, например `metalcore`, `post-hardcore`, `phonk`, `hardstyle`, …); плюс `genre` — производное подмножество под ваш `enum Genre`
- **Исполнители** — аватары, жанры, подписчики, слушатели в месяц, биография, дискография
- **Альбомы** — полный треклист (не только сохранённые треки), тип, дата релиза

### Как это устроено

1. Данные библиотеки берутся из тех же эндпоинтов, что использует сам веб-плеер Spotify (`spclient.wg.spotify.com`, `api-partner.spotify.com/pathfinder`), с короткоживущим токеном плеера, полученным в памяти через TOTP.
2. Жанры, e-mail и популярность исполнителей — из официального Web API. Токен с пользовательскими scope'ами получается тем же PKCE-флоу, что использует веб-клиент Spotify: страница `accounts.spotify.com` открывается в агент-вкладке и использует уже выполненный вход.
3. Токены и cookie никогда не пишутся на диск и не попадают в логи.

## Личные прослушивания («сколько раз Я слушал трек»)

Spotify **не отдаёт** количество ваших личных прослушиваний через API — только глобальные прослушивания трека. Личные счётчики есть лишь в официальной выгрузке истории:

1. Запросите **Extended streaming history** на <https://www.spotify.com/account/privacy> (приходит письмом, обычно несколько дней).
2. Импортируйте архив (zip, папку или json):

```bash
bun run import:history -- ~/Downloads/my_spotify_data.zip
```

Скрипт считает прослушиванием запись, где трек играл не меньше 30 секунд (правило Spotify), сопоставляет треки по `spotify_track_uri` (старый формат — по названию и исполнителю) и пишет `data/plays.json`. Сайт подхватит его автоматически: появится колонка **«Ваши прослушивания»**, сортировка по ней, топ «Чаще всего вы слушали» и суммарные прослушивания/часы. Глобальные прослушивания нигде не показываются.

## Сайт

React + **Ant Design 6** (тёмная зелёно-голубая тема), собирается `Bun.build`, отдаётся `server.ts` (порт 4173). Без Vite/webpack.

Страницы (hash-роутинг):

- **Обзор** — статистика, плейлисты, недавно добавленные, жанры, исполнители, альбомы
- **Треки** — таблица всех треков: поиск, фильтр по жанрам Spotify (мультивыбор), фильтр по плейлистам, «только любимые», сортировка по столбцам, пагинация
- **Любимые** — Liked Songs
- **Плейлисты → страница плейлиста** — шапка и таблица треков с датами добавления
- **Исполнители → страница исполнителя** — жанры Spotify, статистика, биография, треки в библиотеке, альбомы, дискография
- **Альбомы → страница альбома** — полный треклист с отметкой треков из библиотеки
- **Жанры** — все жанры Spotify с количеством треков и топ-исполнителями; клик ведёт к отфильтрованному списку

Обложки один раз скачиваются и кэшируются локально (IndexedDB + Cache API, object URL). Если у сущности нет URL обложки, она подтягивается лениво: из кэша связанного URI, через `/api/oembed` или событийно, когда картинка прилетает по связанному ресурсу.

## Команды

```bash
bun install
bun run export            # полный экспорт -> data/spotify.json (5–10 мин)
bun run export:fast       # без дискографий и треклистов альбомов (быстрее)
bun run refreshAlbums.ts  # дозаполнить треклисты альбомов, если часть не успела
bun run import:history -- <zip|папка|json>   # личные прослушивания -> data/plays.json
bun run start             # сайт на http://localhost:4173
bun run dev               # то же с --hot
bun run build             # ручная сборка web/app.tsx -> web/dist
bun run typecheck
```

`export.ts` поддерживает `--tab <id>` (продолжить в уже открытой агент-вкладке Yab) и `--out <path>`.

## Формат данных (`data/spotify.json`)

```ts
interface Account { name: string | null; email: string | null; id: string; country: string | null; product: string | null }

interface Metadata { cover?: string | null; name: string | null }
interface Status { like?: boolean }
interface SongList { songs: string[] }

enum Genre { METAL, METALCORE, POSTHARDCORE, RAP, EDM, WITCHHOUSE }

interface Author extends Metadata {
  genre: Genre[];          // производное от genres
  genres: string[];        // настоящие жанры Spotify
  albums: Album[];         // дискография
  libraryAlbums: string[]; songs: string[]; songCount: number;
  followers: number | null; monthlyListeners: number | null; biography: string | null;
}

interface Album extends Metadata, Status, SongList {
  albumType: string | null; releaseDate: string | null; artists: string[]; artistUris: string[];
  tracks?: AlbumTrack[];   // полный треклист
  genres: string[]; genre: Genre[]; plays?: number;
}

interface Playlist extends Metadata, SongList {
  description: string | null; owner: string | null; createdAt: string | null;
  songItems?: { uri: string; addedAt: string | null; addedBy: string | null }[];
}

interface Song extends Metadata, Status {
  artists: string[]; albumId: string | null; albumName: string | null;
  addedAt: string | null; durationMs: number | null; explicit: boolean;
  genres: string[]; genre: Genre[];
  plays?: number | null;   // появляется после импорта истории
}

interface SpotifyExport {
  account: Account;
  meta: { exportedAt: string; counts: {...}; plays?: { totalPlays: number; totalMs: number; ... } };
  savedList: Author[]; playlists: Playlist[]; albums: Album[]; songs: Song[];
}
```
