"use client";

import { useEffect, useState } from "react";
import { apiListLeadsPage, LeadListFilters } from "./apiClient";
import { Lead, mapApiLeadToFrontendLead } from "@/context/AppContext";
import { DEFAULT_ROWS_PER_PAGE_OPTIONS } from "@/components/ui/TablePagination";
import { useLiveRefresh } from "./useLiveRefresh";

/**
 * Real server-side pagination + debounced search for a filtered lead list
 * — replaces "receive a full pre-filtered Lead[] array, slice/search it
 * client-side" wherever a drill-down table's row count needs to genuinely
 * match its own headline number (a single capped fetch would silently
 * undercount any category/agent with more real rows than the server's
 * page-size cap). Built on the same GET /leads apiListLeadsPage already
 * uses for LeadDashboard.tsx's main table.
 */
export function useServerLeadList(
  filters: LeadListFilters,
  initialRowsPerPage = DEFAULT_ROWS_PER_PAGE_OPTIONS[0],
  /** False skips the fetch entirely (e.g. a lazily-opened KPI popup whose tab isn't the current one) — rows/totalCount just stay empty, no request fires. */
  enabled = true,
  /** Change it to ask again at once (after this person's own delete, upload or bulk change). */
  refreshKey = 0
) {
  const [page, setPage] = useState(1);
  const [rowsPerPage, setRowsPerPage] = useState(initialRowsPerPage);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  // Date column sort (DateSortButton); undefined = the server's normal order.
  const [sortDir, setSortDir] = useState<"asc" | "desc" | undefined>(undefined);
  const [rows, setRows] = useState<Lead[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(false);
  // No answer yet since it was switched on: still loading, so an empty list never flashes "no leads".
  const [answered, setAnswered] = useState(false);
  // The filters the rows on screen answer (rows still from other filters are `stale`).
  const [rowsFilters, setRowsFilters] = useState<string | null>(null);

  // 350ms debounce — same convention LeadDashboard.tsx's admin Leads tab
  // search already uses.
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 350);
    return () => clearTimeout(t);
  }, [search]);

  const filtersKey = JSON.stringify(filters);
  // Any filter or search change starts back at page 1.
  useEffect(() => { setPage(1); }, [filtersKey, debouncedSearch, sortDir]);

  // Refetch quietly (no loading state) when leads change anywhere.
  const { liveVersion, isBackground } = useLiveRefresh("leads");
  useEffect(() => {
    const background = isBackground();
    if (!enabled) { setRows([]); setTotalCount(0); setLoading(false); setAnswered(false); return; }
    let cancelled = false;
    if (!background) setLoading(true);
    apiListLeadsPage(page, rowsPerPage, { ...filters, search: debouncedSearch || undefined, sortDir }, true)
      .then(result => {
        if (cancelled) return;
        setRows(result.rows.map(mapApiLeadToFrontendLead));
        setTotalCount(result.totalCount);
        setRowsFilters(filtersKey);
      })
      .catch(() => { if (!cancelled) { setRows([]); setTotalCount(0); } })
      .finally(() => { if (!cancelled) { setLoading(false); setAnswered(true); } });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtersKey, debouncedSearch, sortDir, page, rowsPerPage, enabled, liveVersion, refreshKey]);

  return {
    rows,
    totalCount,
    loading: loading || (enabled && !answered),
    /** The rows are still from other filters (an answer for the new ones is on its way). */
    stale: answered && rowsFilters !== filtersKey,
    /** The search the rows were asked with (search, after the typing pause). */
    debouncedSearch,
    page,
    setPage,
    rowsPerPage,
    setRowsPerPage,
    search,
    setSearch,
    sortDir,
    setSortDir,
    /** Spread onto <TablePagination />. */
    paginationProps: {
      totalRows: totalCount,
      page,
      rowsPerPage,
      onPageChange: setPage,
      onRowsPerPageChange: setRowsPerPage
    }
  };
}
