import { Link } from 'react-router-dom';

export function SectionHead({ title, to, linkText = 'Смотреть все', count }: { title: string; to?: string; linkText?: string; count?: number }) {
  return (
    <div className="section-head">
      <h2 className="section-head__title">
        {title}
        {count != null && <span className="section-head__count">{count}</span>}
      </h2>
      {to && <Link to={to} className="section-head__link">{linkText} →</Link>}
    </div>
  );
}

export function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/\s+/g, ' ').trim();
}
