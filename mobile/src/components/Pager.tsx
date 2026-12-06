// The website's TablePagination, phone-sized:
//   1-25 of 240 Leads                     Rows per page: 25 ▾
//              ‹  1  …  4  5  6  …  10  ›
// Controlled — the screen keeps page/pageSize. Pass onPageSize to show the
// rows-per-page picker (as the website does on that table). usePagination
// below does the page state + slicing for lists loaded fully on the phone.
import React, { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react-native";
import { colors } from "../theme";
import { SearchSelect } from "./SearchSelect";

// Every list starts at 5 rows (user's choice: start small, users pick more).
export const DEFAULT_PAGE_SIZE = 5;
export const DEFAULT_PAGE_SIZE_OPTIONS = [5, 10, 25, 50, 100];

const pluralize = (word: string) => (/[^aeiou]y$/i.test(word) ? `${word.slice(0, -1)}ies` : `${word}s`);

// Always first/last, the current page ±1, gaps as "…" (same as the website).
const pageItems = (current: number, total: number): (number | "gap")[] => {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const pages = new Set([1, total, current - 1, current, current + 1]);
  const sorted = Array.from(pages).filter(p => p >= 1 && p <= total).sort((a, b) => a - b);
  const out: (number | "gap")[] = [];
  sorted.forEach((p, i) => {
    if (i > 0 && p - sorted[i - 1] > 1) out.push("gap");
    out.push(p);
  });
  return out;
};

export default function Pager({ page, pageSize, total, onPage, onPageSize, pageSizeOptions = DEFAULT_PAGE_SIZE_OPTIONS, rowLabel, layout = "default", countSuffix }: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (p: number) => void;
  /** Omit to hide the Rows per page picker. */
  onPageSize?: (n: number) => void;
  pageSizeOptions?: number[];
  /** Singular noun after the count, e.g. "Lead" → "1-25 of 240 Leads". */
  rowLabel?: string;
  /**
   * "table": the website's TablePagination footer inside a table card —
   *   "240 Leads (All Time)"  Rows per page: 5 ▾   1-5 of 240   « ‹ 1 2 … › »
   */
  layout?: "default" | "table";
  /** table layout: shown in brackets after the count, e.g. the date range. */
  countSuffix?: string;
}) {
  if (layout === "table") {
    return <TableFooter {...{ page, pageSize, total, onPage, onPageSize, pageSizeOptions, rowLabel: rowLabel ?? "Row", countSuffix }} />;
  }
  if (total === 0) return null;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(Math.max(1, page), pages);
  const start = (current - 1) * pageSize + 1;
  const end = Math.min(current * pageSize, total);
  const go = (p: number) => onPage(Math.min(Math.max(1, p), pages));
  const canBack = current > 1;
  const canNext = current < pages;
  const noun = rowLabel ? ` ${total === 1 ? rowLabel : pluralize(rowLabel)}` : "";

  return (
    <View style={styles.wrap}>
      <View style={styles.top}>
        <Text style={styles.range}>{start}-{end} of {total}{noun}</Text>
        {onPageSize && (
          <View style={styles.size}>
            <SearchSelect
              label="Rows per page"
              options={pageSizeOptions.map(String)}
              value={String(pageSize)}
              onChange={v => { if (v) { onPageSize(Number(v)); onPage(1); } }}
              clearable={false}
              searchable={false}
            />
          </View>
        )}
      </View>
      {pages > 1 && (
        <View style={styles.btns}>
          <Pressable disabled={!canBack} onPress={() => go(current - 1)} style={[styles.btn, !canBack && styles.off]} accessibilityLabel="Previous page" hitSlop={4}>
            <ChevronLeft size={16} color={colors.textMid} />
          </Pressable>
          {pageItems(current, pages).map((p, i) => p === "gap" ? (
            <Text key={`gap-${i}`} style={styles.gap}>…</Text>
          ) : (
            <Pressable key={p} onPress={() => go(p)} style={[styles.btn, p === current && styles.btnOn]} accessibilityLabel={`Page ${p}`}>
              <Text style={[styles.num, p === current && styles.numOn]}>{p}</Text>
            </Pressable>
          ))}
          <Pressable disabled={!canNext} onPress={() => go(current + 1)} style={[styles.btn, !canNext && styles.off]} accessibilityLabel="Next page" hitSlop={4}>
            <ChevronRight size={16} color={colors.textMid} />
          </Pressable>
        </View>
      )}
    </View>
  );
}

function TableFooter({ page, pageSize, total, onPage, onPageSize, pageSizeOptions, rowLabel, countSuffix }: {
  page: number; pageSize: number; total: number; onPage: (p: number) => void; onPageSize?: (n: number) => void;
  pageSizeOptions: number[]; rowLabel: string; countSuffix?: string;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(Math.max(1, page), pages);
  const start = total === 0 ? 0 : (current - 1) * pageSize + 1;
  const end = Math.min(current * pageSize, total);
  const go = (p: number) => onPage(Math.min(Math.max(1, p), pages));
  const canBack = current > 1;
  const canNext = current < pages;
  return (
    <View style={styles.tf}>
      <Text style={styles.tfCount}>
        {total} {total === 1 ? rowLabel : pluralize(rowLabel)}
        {!!countSuffix && <Text style={styles.tfSuffix}> ({countSuffix})</Text>}
      </Text>
      <View style={styles.tfRight}>
        {onPageSize && (
          <SearchSelect
            label="Rows per page"
            options={pageSizeOptions.map(String)}
            value={String(pageSize)}
            onChange={v => { if (v) { onPageSize(Number(v)); onPage(1); } }}
            clearable={false}
            searchable={false}
          />
        )}
        <Text style={styles.tfRange}>{start}-{end} of {total}</Text>
      </View>
      <View style={styles.btns}>
        <Pressable disabled={!canBack} onPress={() => go(1)} style={[styles.btn, !canBack && styles.off]} accessibilityLabel="First page" hitSlop={2}>
          <ChevronsLeft size={15} color={colors.textMid} />
        </Pressable>
        <Pressable disabled={!canBack} onPress={() => go(current - 1)} style={[styles.btn, !canBack && styles.off]} accessibilityLabel="Previous page" hitSlop={2}>
          <ChevronLeft size={15} color={colors.textMid} />
        </Pressable>
        {pageItems(current, pages).map((p, i) => p === "gap" ? (
          <Text key={`gap-${i}`} style={styles.gap}>…</Text>
        ) : (
          <Pressable key={p} onPress={() => go(p)} style={[styles.btn, p === current && styles.btnOn]} accessibilityLabel={`Page ${p}`}>
            <Text style={[styles.num, p === current && styles.numOn]}>{p}</Text>
          </Pressable>
        ))}
        <Pressable disabled={!canNext} onPress={() => go(current + 1)} style={[styles.btn, !canNext && styles.off]} accessibilityLabel="Next page" hitSlop={2}>
          <ChevronRight size={15} color={colors.textMid} />
        </Pressable>
        <Pressable disabled={!canNext} onPress={() => go(pages)} style={[styles.btn, !canNext && styles.off]} accessibilityLabel="Last page" hitSlop={2}>
          <ChevronsRight size={15} color={colors.textMid} />
        </Pressable>
      </View>
    </View>
  );
}

/**
 * Page state + the current page's slice for a list loaded in full on the
 * phone. Goes back to page 1 when `resetKey` changes (pass the filters and
 * search), and clamps the page when the list shrinks.
 */
export function usePagination<T>(items: T[], initialPageSize = DEFAULT_PAGE_SIZE, resetKey?: unknown) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(initialPageSize);
  const key = typeof resetKey === "string" ? resetKey : JSON.stringify(resetKey ?? null);
  useEffect(() => { setPage(1); }, [key]);
  const pages = Math.max(1, Math.ceil(items.length / pageSize));
  const current = Math.min(page, pages);
  const pageRows = useMemo(() => items.slice((current - 1) * pageSize, current * pageSize), [items, current, pageSize]);
  return {
    pageRows,
    page: current,
    setPage,
    pageSize,
    setPageSize,
    /** Spread onto <Pager />. */
    pagerProps: { page: current, pageSize, total: items.length, onPage: setPage, onPageSize: setPageSize }
  };
}

const styles = StyleSheet.create({
  wrap: { gap: 10, paddingVertical: 4 },
  top: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" },
  range: { fontSize: 12.5, color: colors.textMid, fontWeight: "600" },
  size: { flexShrink: 1 },
  btns: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 2 },
  btn: { minWidth: 30, height: 32, paddingHorizontal: 4, borderRadius: 7, alignItems: "center", justifyContent: "center" },
  btnOn: { backgroundColor: colors.navy },
  off: { opacity: 0.3 },
  num: { fontSize: 13, color: colors.textMid, fontWeight: "500" },
  numOn: { color: colors.white, fontWeight: "700" },
  gap: { fontSize: 13, color: colors.textFaint, paddingHorizontal: 2 },
  // table layout (website TablePagination: 11px slate-500, count bold slate-800)
  tf: { borderTopWidth: 1, borderTopColor: "#F1F5F9", paddingHorizontal: 14, paddingVertical: 12, gap: 10 },
  tfCount: { fontSize: 12.5, fontWeight: "700", color: "#1E293B" },
  tfSuffix: { fontWeight: "500", color: colors.textSoft },
  tfRight: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" },
  tfRange: { fontSize: 12.5, fontWeight: "600", color: colors.textSoft }
});
