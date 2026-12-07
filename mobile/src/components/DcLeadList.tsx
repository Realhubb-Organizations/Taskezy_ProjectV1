// The leads behind a Data Calling number (a tile, or a Performance number):
// Name, Phone, Call Result, Assigned To — the website's drill-down table, with
// the same "Search name, phone, agent..." box and the Call Result column filter.
// Deleted leads are listed (counted) but can't be opened.
import React, { useDeferredValue, useMemo, useRef, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from "react-native";
import { Search, X } from "lucide-react-native";
import { callResultLabel, callResultOptionsOf, DcLead } from "../dataCalling";
import { displayPhone, SessionUser } from "../helpers";
import { SearchMultiSelect } from "./SearchSelect";
import WebTable, { CellText, WebColumn } from "./WebTable";
import { BackButton, LeadNameCell } from "./TableCard";
import Pager, { DEFAULT_PAGE_SIZE, usePagination } from "./Pager";
import { colors } from "../theme";
import { useBackHandler } from "../backStack";

export default function DcLeadList({ title, backLabel, leads, user, loading, refreshing, onRefresh, onBack, onOpenLead }: {
  title: string;
  backLabel: string;
  leads: DcLead[];
  user: SessionUser;
  loading: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  onBack: () => void;
  onOpenLead?: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<string[]>([]);

  // Android back closes this list first.
  useBackHandler(true, onBack);

  const options = useMemo(() => callResultOptionsOf(leads), [leads]);
  // Typing stays smooth on long lists: results catch up a moment later (same results).
  const deferredQuery = useDeferredValue(query);
  const shown = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    return leads.filter(l =>
      (!q || l.name.toLowerCase().includes(q) || l.phone.includes(q) || (l.assignedAgent || "").toLowerCase().includes(q)) &&
      (results.length === 0 || results.includes(callResultLabel(l)))
    );
  }, [leads, deferredQuery, results]);

  // Starts at 5 rows (user's choice); options keep the website drill-down's 8.
  const listRef = useRef<FlatList<DcLead>>(null);
  const headerH = useRef(0);
  const pg = usePagination(shown, DEFAULT_PAGE_SIZE, `${query}|${results.join(",")}`);
  const toRows = () => listRef.current?.scrollToOffset({ offset: headerH.current, animated: false });
  const pageRows = pg.pageRows;

  const columns: WebColumn<DcLead>[] = [
    {
      key: "name", header: "Name", width: 150,
      render: l => (
        <View>
          {!l.deletedFromDataCalling && onOpenLead
            ? <LeadNameCell name={l.name} onOpen={() => onOpenLead(l.id)} />
            : <LeadNameCell name={l.name} />}
          {l.deletedFromDataCalling && <Text style={styles.deleted}>Deleted</Text>}
        </View>
      )
    },
    { key: "phone", header: "Phone", width: 130, render: l => <Text style={styles.mono} numberOfLines={1}>{l.phone ? displayPhone(l.phone, user) : "—"}</Text> },
    {
      key: "result", width: 140,
      header: <SearchMultiSelect variant="header" label="Call Result" options={options} selected={results} onChange={setResults} />,
      render: l => <CellText>{callResultLabel(l)}</CellText>
    },
    { key: "agent", header: "Assigned To", width: 140, render: l => <CellText>{l.assignedAgent || "—"}</CellText> }
  ];

  // Website drill-down card: title (with its count) and ✕, the search box, then the table.
  const toolbar = (
    <>
      <View style={styles.head}>
        <Text style={styles.title} numberOfLines={2}>{title}<Text style={styles.count}>  ({shown.length})</Text></Text>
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
      ref={listRef}
      style={styles.list}
      contentContainerStyle={styles.content}
      data={[] as DcLead[]}
      renderItem={() => null}
      keyboardShouldPersistTaps="handled"
      refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} /> : undefined}
      ListHeaderComponent={
        <>
          <View style={styles.above} onLayout={e => { headerH.current = e.nativeEvent.layout.height; }}>
            <BackButton label={`Back to ${backLabel}`} onPress={onBack} />
          </View>
          <WebTable
            columns={columns}
            rows={pageRows}
            rowKey={l => l.id}
            stickyFirst
            onRowPress={l => { if (!l.deletedFromDataCalling && onOpenLead) onOpenLead(l.id); }}
            loading={loading && pageRows.length === 0}
            toolbar={toolbar}
            empty={<Text style={styles.empty}>No leads found for this category.</Text>}
            footer={
              <Pager
                {...pg.pagerProps}
                layout="table"
                onPage={p => { toRows(); pg.setPage(p); }}
                onPageSize={n => { toRows(); pg.setPageSize(n); }}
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
