import type { ReactNode } from "react";
import type { UseQueryResult } from "@tanstack/react-query";

interface Props<T> {
  query: UseQueryResult<T, Error>;
  children: (data: T) => ReactNode;
  isEmpty?: ((data: T) => boolean) | undefined;
  emptyMessage?: string | undefined;
}
/** Standard loading / error / empty handling for any query. */
export function QueryState<T>({ query, children, isEmpty, emptyMessage = "Nothing to show yet." }: Props<T>) {
  if (query.isLoading) return <div className="glass h-32 animate-pulse" aria-busy="true" aria-label="Loading" />;
  if (query.isError) return (
    <div role="alert" className="glass p-5 text-sm">
      {query.error.message || "Something went wrong."}{" "}
      <button className="text-accent underline" onClick={() => void query.refetch()}>Retry</button>
    </div>
  );
  if (query.data === undefined) return null;
  if (isEmpty?.(query.data)) return <div className="glass p-6 text-center text-sm text-dim">{emptyMessage}</div>;
  return <>{children(query.data)}</>;
}
