const nf = new Intl.NumberFormat('ru-RU');

export const fmtNum = (n: number | null | undefined): string => (n == null ? '—' : nf.format(n));

export const fmtDate = (iso: string | null | undefined): string =>
  iso ? new Date(iso).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

export const fmtYear = (iso: string | null | undefined): string =>
  iso ? new Date(iso).getFullYear().toString() : '—';

export const fmtDuration = (ms: number | null | undefined): string => {
  if (ms == null) return '—';
  const total = Math.round(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
};

export const fmtLongDuration = (ms: number | null | undefined): string => {
  if (ms == null) return '—';
  const totalMin = Math.round(ms / 60000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${nf.format(h)} ч ${m} мин` : `${m} мин`;
};

export const plural = (n: number, one: string, few: string, many: string): string => {
  const n10 = n % 10;
  const n100 = n % 100;
  if (n10 === 1 && n100 !== 11) return one;
  if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return few;
  return many;
};

export const tracksWord = (n: number) => `${nf.format(n)} ${plural(n, 'трек', 'трека', 'треков')}`;
