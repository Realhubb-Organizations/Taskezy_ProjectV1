// Page-by-page loading for lists the server pages (page/pageSize params),
// replacing endless scrolling. Same behaviour as the website's tables:
// filters/search going back to page 1, Rows per page, and the list jumping
// back to its first row when the page changes.
import { useCallback, useEffect, useRef, useState } from "react";
import type { FlatList, LayoutChangeEvent } from "react-native";
import { DEFAULT_PAGE_SIZE } from "./Pager";

export interface PageResult<T> { rows: T[]; totalCount: number }

export function useServerPages<T>(
  fetchPage: (page: number, pageSize: number) => Promise<PageResult<T>>,
  /** Anything that should send the list back to page 1 (filters, search). */
  resetKey: unknown,
  /** Bump to reload the current page quietly (a lead changed elsewhere). */
  refreshKey?: unknown,
  initialPageSize = DEFAULT_PAGE_SIZE,
  errorText = "Could not load the list."
) {
  const [rows, setRows] = useState<T[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSizeState] = useState(initialPageSize);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const requestId = useRef(0);
  const pageRef = useRef(1);
  const sizeRef = useRef(initialPageSize);
  const fetchRef = useRef(fetchPage);
  fetchRef.current = fetchPage;

  // FlatList whose header sits above the rows: page changes scroll to the
  // first row (just under the header), like the website scrolls to its table.
  const listRef = useRef<FlatList<T>>(null);
  const headerHeight = useRef(0);
  const onHeaderLayout = useCallback((e: LayoutChangeEvent) => { headerHeight.current = e.nativeEvent.layout.height; }, []);
  const scrollToRows = useCallback(() => {
    listRef.current?.scrollToOffset({ offset: headerHeight.current, animated: false });
  }, []);

  const load = useCallback(async (nextPage: number, quiet = false) => {
    const id = ++requestId.current;
    setLoading(true);
    setError("");
    setPage(nextPage);
    pageRef.current = nextPage;
    if (!quiet) setRows([]);
    try {
      const r = await fetchRef.current(nextPage, sizeRef.current);
      if (id !== requestId.current) return; // a newer page/filter already started
      // The list shrank under us (rows deleted / moved): this page no longer
      // exists, so go to the new last page instead of showing an empty one.
      const lastPage = Math.max(1, Math.ceil(r.totalCount / sizeRef.current));
      if (nextPage > lastPage && r.rows.length === 0) {
        setTotalCount(r.totalCount);
        loadRef.current(lastPage, true);
        return;
      }
      setRows(r.rows);
      setTotalCount(r.totalCount);
    } catch (err) {
      if (id === requestId.current) setError(err instanceof Error ? err.message : errorText);
    } finally {
      if (id === requestId.current) { setLoading(false); setRefreshing(false); }
    }
  }, [errorText]);

  const loadRef = useRef(load);
  useEffect(() => { loadRef.current = load; }, [load]);

  const key = typeof resetKey === "string" ? resetKey : JSON.stringify(resetKey ?? null);
  useEffect(() => { load(1); }, [key, load]);

  const firstRefresh = useRef(true);
  const refreshStr = JSON.stringify(refreshKey ?? null);
  useEffect(() => {
    if (firstRefresh.current) { firstRefresh.current = false; return; }
    load(pageRef.current, true);
  }, [refreshStr, load]);

  const goPage = useCallback((p: number) => {
    if (p === pageRef.current) return;
    scrollToRows();
    load(p);
  }, [load, scrollToRows]);

  const setPageSize = useCallback((n: number) => {
    sizeRef.current = n;
    setPageSizeState(n);
    scrollToRows();
    load(1);
  }, [load, scrollToRows]);

  /** Pull-to-refresh: reload the current page, keeping rows on screen. */
  const refresh = useCallback(() => { setRefreshing(true); load(pageRef.current, true); }, [load]);

  return {
    rows,
    setRows,
    page,
    pageSize,
    totalCount,
    loading,
    refreshing,
    error,
    goPage,
    setPageSize,
    refresh,
    reload: () => load(pageRef.current, true),
    listRef,
    onHeaderLayout,
    /** Spread onto <Pager /> (Pager's own onPage(1) after a size change is a no-op here). */
    pagerProps: { page, pageSize, total: totalCount, onPage: goPage, onPageSize: setPageSize }
  };
}
