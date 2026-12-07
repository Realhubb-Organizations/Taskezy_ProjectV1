// Opened from the Campaigns page: the real leads behind a tile (Total Leads,
// Qualified Leads, Site Visits, Follow Ups, Call Backs) or behind a Deep Dive
// campaign's Qualified Leads number. Same filters as the website's drill-downs
// (campaignLeadsOnly, qualifiedOnly), with search; one page at a time.
// Website tables (campaigns/page.tsx):
//   tile drill-down  → Name · Phone · Status · Campaign
//   Qualified Leads  → Lead Name · Email · Status · Assigned To · Date (sort) ·
//                      Notes · Next Call Date · Campaign, with Download CSV
// Every row opens its lead; the status is read-only here, as on the website.
import React, { useEffect, useState } from "react";
import { FlatList, RefreshControl, StyleSheet, Text, View } from "react-native";
import type { ApiLeadRow } from "../api";
import { apiListCampaignLeadsPage } from "../apiCampaigns";
import { displayEmail, displayPhone, SessionUser } from "../helpers";
import { statusOf } from "../leadStatus";
import { nextCallFor } from "../dataCalling";
import Pager, { DEFAULT_PAGE_SIZE } from "../components/Pager";
import { useServerPages } from "../components/useServerPages";
import LoadError from "../components/LoadError";
import WebTable, { CellText, DateTimeCell, NextCallCell, SortHeader, WebColumn } from "../components/WebTable";
import { CardHead, LeadNameCell, tableStyles } from "../components/TableCard";
import type { CampaignLeadsParams } from "./CampaignsScreen";
import { SearchBox } from "./campaignsUi";
import { colors } from "../theme";
import DownloadButton from "../components/DownloadButton";
import { downloadQualifiedLeads, latestLogMessage } from "../campaignDownloads";

const PAGE_SIZE_OPTIONS = [5, 8, 10, 25, 50, 100]; // app starts at 5 (user's choice); keeps the website drill-downs' 8

type SortDir = "asc" | "desc";

export default function CampaignLeadsScreen({ params, user, onOpenLead, onClose }: {
  params: CampaignLeadsParams;
  user: SessionUser;
  onOpenLead: (id: string) => void;
  /** The card's ✕ — back to Campaigns. */
  onClose?: () => void;
}) {
  const [searchText, setSearchText] = useState("");
  const [search, setSearch] = useState("");

  useEffect(() => {
    const t = setTimeout(() => setSearch(searchText.trim()), 350);
    return () => clearTimeout(t);
  }, [searchText]);

  // Date sort (website DateSortButton: none → newest → oldest → none) — Qualified Leads list.
  const qualified = !!params.qualifiedLeadsCsv;
  const [sortDir, setSortDir] = useState<SortDir | undefined>(undefined);

  const list = useServerPages<ApiLeadRow>(
    (p, size) => apiListCampaignLeadsPage(p, size, { ...params.filters, search: search || undefined, sortDir }),
    [params.filters, search, sortDir], undefined, DEFAULT_PAGE_SIZE, "Could not load leads."
  );
  const { rows, loading, refreshing, error } = list;

  const open = (l: ApiLeadRow) => () => onOpenLead(l.id);
  const campaignCol: WebColumn<ApiLeadRow> = { key: "campaign", header: "Campaign", width: 160, render: l => <CellText>{l.campaign || l.source || "—"}</CellText> };
  const statusCol: WebColumn<ApiLeadRow> = { key: "status", header: "Status", width: 130, render: l => <CellText>{statusOf(l.status_code)}</CellText> };

  const columns: WebColumn<ApiLeadRow>[] = qualified ? [
    { key: "name", header: "Lead Name", width: 150, render: l => <LeadNameCell name={l.name} onOpen={open(l)} /> },
    { key: "email", header: "Email", width: 180, render: l => <CellText>{l.email ? displayEmail(l.email, user) : "—"}</CellText> },
    statusCol,
    { key: "assignedTo", header: "Assigned To", width: 140, render: l => <CellText>{l.assigned_agent_name || "—"}</CellText> },
    { key: "date", header: <SortHeader dir={sortDir} onChange={setSortDir} />, width: 120, render: l => <DateTimeCell iso={l.created_at} /> },
    { key: "notes", header: "Notes", width: 200, render: l => <CellText lines={3}>{latestLogMessage(l)}</CellText> },
    { key: "nextCall", header: "Next Call Date", width: 130, render: l => <NextCallCell next={nextCallFor(l.task_due_at ?? undefined)} /> },
    campaignCol
  ] : [
    { key: "name", header: "Name", width: 150, render: l => <LeadNameCell name={l.name} onOpen={open(l)} /> },
    { key: "phone", header: "Phone", width: 130, render: l => <Text style={styles.mono} numberOfLines={1}>{displayPhone(l.phone, user)}</Text> },
    statusCol,
    campaignCol
  ];

  const toolbar = (
    <>
      <CardHead title={params.title} desc={params.subtitle} onClose={onClose} />
      <View style={styles.tools}>
        <View style={styles.searchWrap}><SearchBox value={searchText} onChange={setSearchText} placeholder={params.searchPlaceholder} /></View>
        {qualified && <DownloadButton onDownload={() => downloadQualifiedLeads(params.filters, search, user, sortDir)} />}
      </View>
    </>
  );

  return (
    <FlatList
      ref={list.listRef}
      style={styles.list}
      contentContainerStyle={styles.content}
      data={[] as ApiLeadRow[]}
      renderItem={() => null}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={list.refresh} />}
      ListHeaderComponent={
        <>
          <View onLayout={list.onHeaderLayout} />
          <WebTable
            columns={columns}
            rows={error ? [] : rows}
            rowKey={l => l.id}
            stickyFirst
            onRowPress={l => onOpenLead(l.id)}
            loading={loading && !refreshing && rows.length === 0 && !error}
            toolbar={toolbar}
            empty={error ? <LoadError message={error} onRetry={list.reload} /> : <Text style={tableStyles.empty}>{params.emptyText}</Text>}
            footer={<Pager {...list.pagerProps} layout="table" pageSizeOptions={PAGE_SIZE_OPTIONS} rowLabel="Lead" />}
          />
        </>
      }
    />
  );
}

const styles = StyleSheet.create({
  list: { flex: 1, backgroundColor: colors.page },
  content: { padding: 16, paddingBottom: 32 },
  tools: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: "#F1F5F9" },
  searchWrap: { flex: 1 },
  mono: { fontSize: 12.5, color: "#334155", fontFamily: "monospace" }
});
