import { useState } from 'react';

// Keep decisions and selections on the full list; only mount the current page.
export function usePage<T>(rows: T[], label: string, size = 100, reset = '') {
  const [cursor, set] = useState({ reset, index: 0 });
  const pages = Math.ceil(rows.length / size);
  if (cursor.reset !== reset) set({ reset, index: 0 });
  const index = Math.max(0, Math.min(cursor.reset === reset ? cursor.index : 0, pages - 1));
  const offset = index * size;
  const page = rows.slice(offset, offset + size);
  const nav = pages <= 1 ? null : (
    <nav className="list-pager" aria-label={label}>
      <span aria-live="polite">{offset + 1}–{offset + page.length} of {rows.length.toLocaleString()} {label}</span>
      <button className="button button--tiny button--secondary" type="button" disabled={!index} onClick={() => set({ reset, index: index - 1 })}>Previous</button>
      <button className="button button--tiny button--secondary" type="button" disabled={index + 1 >= pages} onClick={() => set({ reset, index: index + 1 })}>Next</button>
    </nav>
  );
  return { page, offset, nav };
}
