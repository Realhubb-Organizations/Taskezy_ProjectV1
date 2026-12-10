// Sales PNL → Bookings (website components/finance/BookingsTab.tsx): every
// booking, search, Payment Status column filter, tick rows → Delete (n).
import React, { useState } from "react";
import { Text, View } from "react-native";
import { ChevronRight } from "lucide-react-native";
import { apiStDeleteBookings, apiStListBookings, StBooking, StBookingStage } from "../apiSalesTracker";
import { FilterState, Lookups, STAGE_LABEL, amt, dateTimeParts, pctText, toApiFilters, useDebounced, usePaged, useRowSelection } from "../salesTracker";
import WebTable, { WebColumn } from "../components/WebTable";
import Pager from "../components/Pager";
import { SearchMultiSelect } from "../components/SearchSelect";
import { SelectButton } from "../components/BulkActionBar";
import { ConfirmRequest, DeleteButton, Empty, HeaderFilters, ListError, SearchBox, StageBadge, stStyles } from "../components/SalesTrackerParts";
import { colors } from "../theme";

// The website's three — cancelled bookings still show in the list, just not as a filter option.
const STAGES: StBookingStage[] = ["IN_PROGRESS", "CLOSED", "PENDING"];
const PAGE_SIZES = [5, 10, 25, 50];

const missingTypes = (b: StBooking) => (b.is_cancelled ? [] : b.brokerage_type.filter(t => !b.brokerages.some(x => x.type === t)));

export default function SalesTrackerBookings({ filters, onFiltersChange, lookups, refreshSignal, onExplore, onDataChanged, confirm, toast }: {
  filters: FilterState;
  onFiltersChange: (f: FilterState) => void;
  lookups: Lookups;
  refreshSignal: number;
  onExplore: (bookingId: string) => void;
  onDataChanged: () => void;
  confirm: (r: ConfirmRequest) => void;
  toast: (text: string, kind?: "success" | "error") => void;
}) {
  const search = useDebounced(filters.search);
  const apiFilters = toApiFilters({ ...filters, search });
  const list = usePaged<StBooking>((p, s) => apiStListBookings(apiFilters, p, s), JSON.stringify(apiFilters), refreshSignal);
  const sel = useRowSelection(list.rows, b => b.booking_id);
  const [deleting, setDeleting] = useState(false);

  const deleteSelected = () => {
    const ids = Array.from(sel.ids);
    const n = ids.length;
    confirm({
      title: n === 1 ? "Delete booking?" : `Delete ${n} bookings?`,
      message: `${n === 1 ? "This booking" : `These ${n} bookings`} will be permanently deleted, along with all their brokerage details and payments. This cannot be undone.`,
      confirmLabel: "Delete",
      danger: true,
      onConfirm: async () => {
        setDeleting(true);
        try {
          const { deleted } = await apiStDeleteBookings(ids);
          toast(`${deleted} booking${deleted === 1 ? "" : "s"} deleted.`);
          sel.exit();
          onDataChanged();
        } catch (err) {
          toast(err instanceof Error ? err.message : "Couldn't delete the bookings.", "error");
        } finally {
          setDeleting(false);
        }
      }
    });
  };

  const columns: WebColumn<StBooking>[] = [
    {
      key: "lead", header: "Lead Name", width: 150, render: b => (
        <View>
          <Text style={stStyles.cellStrong} numberOfLines={2}>{b.lead_name}</Text>
          {missingTypes(b).length > 0 && <Text style={[stStyles.cellSub, { color: colors.error, fontWeight: "700" }]}>Brokerage not added</Text>}
        </View>
      )
    },
    { key: "property", header: "Property", width: 150, render: b => <Text style={stStyles.cell} numberOfLines={2}>{b.property_name}</Text> },
    { key: "shared", header: "Shared With", width: 130, render: b => <Text style={stStyles.cell} numberOfLines={2}>{b.shared_with_name || "—"}</Text> },
    { key: "agreement", header: "Agreement Value", width: 140, render: b => <Text style={stStyles.cell}>{amt(b.agreement_value)}</Text> },
    {
      key: "stage", width: 150,
      header: (
        <SearchMultiSelect
          variant="header"
          label="Payment Status"
          options={STAGES.map(s => ({ value: s, label: STAGE_LABEL[s] }))}
          selected={filters.status}
          onChange={v => onFiltersChange({ ...filters, status: v })}
        />
      ),
      render: b => <StageBadge stage={b.stage} />
    },
    {
      key: "brokerage", header: "Brokerage", width: 100, render: b => {
        const basic = b.brokerages.find(x => x.type === "BASIC");
        return <Text style={stStyles.cell}>{basic ? pctText(basic.percentage) : "—"}</Text>;
      }
    },
    { key: "date", header: "Booking Date", width: 120, render: b => <Text style={stStyles.cell}>{b.booking_date}</Text> },
    {
      key: "updated", header: "Last Updated", width: 110, render: b => {
        const u = dateTimeParts(b.updated_at);
        return <View><Text style={stStyles.cell}>{u.date}</Text><Text style={stStyles.cellSub}>{u.time}</Text></View>;
      }
    },
    { key: "go", header: "", width: 36, render: () => <ChevronRight size={15} color={colors.textFaint} /> }
  ];

  return (
    <View style={{ gap: 14 }}>
      <HeaderFilters value={filters} onChange={onFiltersChange} lookups={lookups} />
      <WebTable
        columns={columns}
        rows={list.rows}
        rowKey={b => b.booking_id}
        stickyFirst
        loading={list.loading}
        selection={sel.table}
        onRowPress={b => onExplore(b.booking_id)}
        onRowLongPress={b => sel.start(b)}
        rowBackground={b => (missingTypes(b).length ? "#FEF2F2" : undefined)}
        toolbar={
          <View style={{ gap: 10 }}>
            <View style={stStyles.tableHead}>
              <Text style={stStyles.tableTitle}>All Bookings</Text>
              {sel.selecting && sel.count > 0 && <DeleteButton count={sel.count} busy={deleting} onPress={deleteSelected} />}
              <SelectButton selecting={sel.selecting} onStart={() => sel.start()} onExit={sel.exit} />
            </View>
            <View style={{ flexDirection: "row", paddingHorizontal: 14, paddingBottom: 6 }}>
              <SearchBox value={filters.search} onChange={v => onFiltersChange({ ...filters, search: v })} placeholder="Search lead, phone, unit..." />
            </View>
          </View>
        }
        empty={list.error ? <ListError text="Couldn't load bookings." onRetry={list.retry} /> : <Empty text="No bookings found." />}
        footer={<Pager layout="table" page={list.page} pageSize={list.size} total={list.total} onPage={list.setPage} onPageSize={list.setSize} pageSizeOptions={PAGE_SIZES} rowLabel="Booking" />}
      />
    </View>
  );
}
