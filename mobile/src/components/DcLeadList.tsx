// The leads behind a Data Calling number (a tile, or a Performance number):
// Name, Phone, Call Result, Assigned To — the website's drill-down table, with
// the same "Search name, phone, agent..." box and the Call Result column filter.
// A page at a time from the server (search after the website's 350 ms pause).
// Deleted leads are listed (counted) but can't be opened.
import React, { useEffect, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from "react-native";
import { Search, X } from "lucide-react-native";
import { displayPhone, SessionUser } from "../helpers";
import { SearchMultiSelect } from "./SearchSelect";
import WebTable, { CellText, WebColumn } from "./WebTable";
import { BackButton, LeadNameCell } from "./TableCard";
import Pager, { DEFAULT_PAGE_SIZE } from "./Pager";
import LoadError from "./LoadError";
import { useServerPages } from "./useServerPages";
import { colors } from "../theme";
import { useBackHandler } from "../backStack";

/** One row of the list. `result`: "Connected · Qualified", "RNR", "—". */
export interface DcListRow {
  id: string;
  name: string;
  phone: string;
  result: string;
  agent?: string;
  /** Deleted lead (Analytics only): listed, can't be opened. */
  deleted?: boolean;
}

export interface DcListPage {
  rows: DcListRow[];
  totalCount: number;
  /** The Call Results in the whole list, when the server sends them with each page. */
  callResultOptions?: string[];
}

export default function DcLeadList({ title, backLabel, fetchPage, listKey, resultOptions, refreshKey, user, onRefresh, onBack, onOpenLead }: {
  title: string;
  backLabel: string;
  /** One page of the list with the box's search and the Call Result picks. */
  fetchPage: (page: number, pageSize: number, search: string, callResults: string[]) => Promise<DcListPage>;
  /** Which list this is (its card / number and scope) — a change starts again at page 1. */
  listKey: string;
  /** The Call Result filter's choices, when not sent with each page. */
  resultOptions?: string[] | null;
  /** Change to reload the current page quietly (a lead changed). */
  refreshKey?: unknown;
  user: SessionUser;
  /** Pull to refresh: reloads this page, then calls this (the screen's own refresh). */
  onRefresh?: () => void;
  onBack: () => void;
  onOpenLead?: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<string[]>([]);
  const [pageOptions, setPageOptions] = useState<string[]>([]);

  // Android back closes this list first.
  useBackHandler(true, onBack);

  // Same 350 ms pause as the website before searching.
  useEffect(() => {
    const t = setTimeout(() => setSearch(query.trim()), 350);
    return () => clearTimeout(t);
  }, [query]);

  // Starts at 5 rows (user's choice); options keep the website drill-down's 8.
  const list = useServerPages<DcListRow>(
    (p, size) => fetchPage(p, size, search, results).then(r => {
      if (r.callResultOptions) setPageOptions(r.callResultOptions);
      return r;
    }),
    [listKey, search, results],
    refreshKey,
    DEFAULT_PAGE_SIZE,
    "Could not load these leads."
  );
  const options = resultOptions ?? pageOptions;
  const pageRows = list.error ? [] : list.rows;

  const columns: WebColumn<DcListRow>[] = [
    {
      key: "name", header: "Name", width: 150,
      render: l => (
        <View>
          {!l.deleted && onOpenLead
            ? <LeadNameCell name={l.name} onOpen={() => onOpenLead(l.id)} />
            : <LeadNameCell name={l.name} />}
          {l.deleted && <Text style={styles.deleted}>Deleted</Text>}
        </View>
      )
    },
    { key: "phone", header: "Phone", width: 130, render: l => <Text style={styles.mono} numberOfLines={1}>{l.phone ? displayPhone(l.phone, user) : "—"}</Text> },
    {
      key: "result", width: 140,
      header: <SearchMultiSelect variant="header" label="Call Result" options={options} selected={results} onChange={setResults} />,
      render: l => <CellText>{l.result}</CellText>
    },
    { key: "agent", header: "Assigned To", width: 140, render: l => <CellText>{l.agent || "—"}</CellText> }
  ];

  // Website drill-down card: title (with its count) and ✕, the search box, then the table.
  const toolbar = (
    <>
      <View style={styles.head}>
        <Text style={styles.title} numberOfLines={2}>{title}<Text style={styles.count}>  ({list.totalCount})</Text></Text>
        <Pressable onPress={onBack} hitSlop={10} accessibilityLabel="Close"><X size={18} color={colors.textFaint} /></Pressable>
      </View>
      <View style={styles.tools}>
        <View style={styles.search}>
          <Search size={15} color={colors.textSoft} />
          <TextInput value={query} onChangeText={setQuery} placeholder="Search name, phone, agent..." placeholderTextColor={colors.textFaint} style={styles.searchInput} />
          {!!query && <Pressable onPress={() => setQuery("")} hitSlop={8}><X size={15} color={colors.textFaint} /></Pressable>}
        </View>
      </View>
    </>
  );

  return (
    <FlatList
      ref={list.listRef}
      style={styles.list}
      contentContainerStyle={styles.content}
      data={[] as DcListRow[]}
      renderItem={() => null}
      keyboardShouldPersistTaps="handled"
      refreshControl={onRefresh ? <RefreshControl refreshing={list.refreshing} onRefresh={() => { list.refresh(); onRefresh(); }} /> : undefined}
      ListHeaderComponent={
        <>
          <View style={styles.above} onLayout={list.onHeaderLayout}>
            <BackButton label={`Back to ${backLabel}`} onPress={onBack} />
          </View>
          <WebTable
            columns={columns}
            rows={pageRows}
            rowKey={l => l.id}
            stickyFirst
            onRowPress={l => { if (!l.deleted && onOpenLead) onOpenLead(l.id); }}
            loading={list.loading && !list.refreshing && pageRows.length === 0 && !list.error}
            toolbar={toolbar}
            empty={list.error ? <LoadError message={list.error} onRetry={list.reload} /> : <Text style={styles.empty}>No leads found for this category.</Text>}
            footer={
              <Pager
                {...list.pagerProps}
                layout="table"
                pageSizeOptions={[5, 8, 10, 25, 50, 100]}
                rowLabel="Lead"
              />
            }
          />
        </>
      }
    />
  );
}

const styles = StyleSheet.create({
  list: { flex: 1, backgroundColor: colors.page },
  content: { padding: 16, paddingBottom: 32 },
  above: { marginBottom: 12 },
  head: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: "#F1F5F9" },
  title: { flex: 1, fontSize: 15, fontWeight: "700", color: colors.text },
  count: { color: colors.textFaint, fontWeight: "500" },
  tools: { paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: "#F1F5F9" },
  search: { height: 40, borderRadius: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: "#F8FAFC", flexDirection: "row", alignItems: "center", paddingHorizontal: 10, gap: 8 },
  searchInput: { flex: 1, fontSize: 13.5, color: colors.text, paddingVertical: 0 },
  deleted: { fontSize: 10.5, fontWeight: "500", color: colors.textFaint, marginTop: 2 },
  mono: { fontSize: 12.5, color: "#334155", fontFamily: "monospace" },
  empty: { textAlign: "center", color: colors.textFaint, fontStyle: "italic", fontSize: 12.5 }
});
