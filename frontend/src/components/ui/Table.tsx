import type { ReactNode } from "react";

export interface Column<T> { key: string; header: string; render: (row: T) => ReactNode; align?: "right" | undefined }
interface Props<T> { columns: Column<T>[]; rows: T[]; rowKey: (row: T) => string; caption: string; empty?: string | undefined }

/** Horizontally scrollable on small screens; the scroll region is keyboard focusable. */
export function Table<T>({ columns, rows, rowKey, caption, empty = "Nothing to show yet." }: Props<T>) {
  if (rows.length === 0) return <div className="glass p-6 text-center text-sm text-dim">{empty}</div>;
  return (
    <div className="glass overflow-x-auto" role="region" aria-label={caption} tabIndex={0}>
      <table className="w-full min-w-[640px] text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="border-b border-white/10 text-xs uppercase tracking-wider text-dim">
          <tr>{columns.map((c) => <th key={c.key} scope="col" className={`px-4 py-3 font-medium ${c.align === "right" ? "text-right" : ""}`}>{c.header}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={rowKey(r)} className="border-b border-white/5 last:border-0 hover:bg-white/[.03]">
              {columns.map((c) => <td key={c.key} className={`px-4 py-3 align-middle ${c.align === "right" ? "text-right" : ""}`}>{c.render(r)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
