// Sales PNL → Payments & Invoices (website components/finance/PaymentsTab.tsx):
// every payment, search, Payment Status column filter, status change from
// the badge, tick rows → Delete (n).
import React, { useState } from "react";
import { Text, View } from "react-native";
import { ChevronRight } from "lucide-react-native";
import { apiStDeletePayments, apiStListPayments, StPaymentRow, StPaymentStatus } from "../apiSalesTracker";
import {
  FilterState, Lookups, PAYMENT_FILTER_STATUSES, PAYMENT_STATUS_LABEL, dateTimeParts, inr, pctText, toApiFilters, typeLabel,
  useDebounced, usePaged, useRowSelection
} from "../salesTracker";
import WebTable, { WebColumn } from "../components/WebTable";
import Pager from "../components/Pager";
import { SearchMultiSelect } from "../components/SearchSelect";
import { SelectButton } from "../components/BulkActionBar";
import { ConfirmRequest, DeleteButton, Empty, HeaderFilters, ListError, SearchBox, stStyles } from "../components/SalesTrackerParts";
import { AdvancePaymentDialog, StatusMenu, StatusTrigger } from "../components/SalesTrackerPaymentDialogs";
import { afterDialogCloses } from "../components/CenterDialog";
import { colors } from "../theme";

const PAGE_SIZES = [5, 10, 25, 50];

export default function SalesTrackerPayments({ filters, onFiltersChange, lookups, refreshSignal, onDataChanged, onOpenPayment, confirm, toast }: {
  filters: FilterState;
  onFiltersChange: (f: FilterState) => void;
  lookups: Lookups;
  refreshSignal: number;
  onDataChanged: () => void;
  onOpenPayment: (p: StPaymentRow) => void;
  confirm: (r: ConfirmRequest) => void;
  toast: (text: string, kind?: "success" | "error") => void;
}) {
  const search = useDebounced(filters.search);
  const apiFilters = toApiFilters({ ...filters, search });
  const list = usePaged<StPaymentRow>((p, s) => apiStListPayments(apiFilters, p, s), JSON.stringify(apiFilters), refreshSignal);
  const sel = useRowSelection(list.rows, p => p.payment_id);
  const [deleting, setDeleting] = useState(false);
  const [menuFor, setMenuFor] = useState<StPaymentRow | null>(null);
  const [advancing, setAdvancing] = useState<{ payment: StPaymentRow; target: StPaymentStatus } | null>(null);

  const deleteSelected = () => {
    const ids = Array.from(sel.ids);
    const n = ids.length;
    confirm({
      title: n === 1 ? "Delete payment?" : `Delete ${n} payments?`,
      message: `${n === 1 ? "This payment" : `These ${n} payments`} will be permanently deleted, and the brokerage and booking statuses will be updated. This cannot be undone.`,
      confirmLabel: "Delete",
      danger: true,
      onConfirm: async () => {
        setDeleting(true);
        try {
          const { deleted } = await apiStDeletePayments(ids);
          toast(`${deleted} payment${deleted === 1 ? "" : "s"} deleted.`);
          sel.exit();
          onDataChanged();
        } catch (err) {
          toast(err instanceof Error ? err.message : "Couldn't delete the payments.", "error");
        } finally {
          setDeleting(false);
        }
      }
    });
  };

  const columns: WebColumn<StPaymentRow>[] = [
    { key: "invoice", header: "Invoice Number", width: 140, render: p => <Text style={stStyles.cellStrong} numberOfLines={2}>{p.invoice_number || "-"}</Text> },
    { key: "property", header: "Property", width: 150, render: p => <Text style={stStyles.cell} numberOfLines={2}>{p.property_name}</Text> },
    { key: "amount", header: "Invoice Amount", width: 140, render: p => <Text style={stStyles.cell}>{inr(p.brokerage_value)}</Text> },
    {
      key: "status", width: 160,
      header: (
        <SearchMultiSelect
          variant="header"
          label="Payment Status"
          options={PAYMENT_FILTER_STATUSES.map(s => ({ value: s, label: PAYMENT_STATUS_LABEL[s] }))}
          selected={filters.status}
          onChange={v => onFiltersChange({ ...filters, status: v })}
        />
      ),
      render: p => <StatusTrigger status={p.payment_status} onPress={() => setMenuFor(p)} />
    },
    { key: "pct", header: "Brokerage %", width: 110, render: p => <Text style={stStyles.cell}>{pctText(p.brokerage_percentage)}</Text> },
    { key: "type", header: "Brokerage Type", width: 120, render: p => <Text style={stStyles.cell}>{typeLabel(p.brokerage_type)}</Text> },
    {
      key: "created", header: "Created Date", width: 110, render: p => {
        const c = dateTimeParts(p.created_at);
        return <View><Text style={stStyles.cell}>{c.date}</Text><Text style={stStyles.cellSub}>{c.time}</Text></View>;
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
        rowKey={p => p.payment_id}
        stickyFirst
        loading={list.loading}
        selection={sel.table}
        onRowPress={onOpenPayment}
        onRowLongPress={p => sel.start(p)}
        toolbar={
          <View style={{ gap: 10 }}>
            <View style={stStyles.tableHead}>
              <Text style={stStyles.tableTitle}>Payments & Invoices</Text>
              {sel.selecting && sel.count > 0 && <DeleteButton count={sel.count} busy={deleting} onPress={deleteSelected} />}
              <SelectButton selecting={sel.selecting} onStart={() => sel.start()} onExit={sel.exit} />
            </View>
            <View style={{ flexDirection: "row", paddingHorizontal: 14, paddingBottom: 6 }}>
              <SearchBox value={filters.search} onChange={v => onFiltersChange({ ...filters, search: v })} placeholder="Search invoice, lead, property..." />
            </View>
          </View>
        }
        empty={list.error ? <ListError text="Couldn't load payments." onRetry={list.retry} /> : <Empty text="No payments found." />}
        footer={<Pager layout="table" page={list.page} pageSize={list.size} total={list.total} onPage={list.setPage} onPageSize={list.setSize} pageSizeOptions={PAGE_SIZES} rowLabel="Payment" />}
      />

      <StatusMenu
        payment={menuFor}
        onClose={() => setMenuFor(null)}
        onPick={target => { const p = menuFor; setMenuFor(null); if (p) afterDialogCloses(() => setAdvancing({ payment: p, target })); }}
      />
      <AdvancePaymentDialog
        payment={advancing?.payment ?? null}
        target={advancing?.target}
        onClose={() => setAdvancing(null)}
        onSaved={done => { setAdvancing(null); toast(`Payment marked ${PAYMENT_STATUS_LABEL[done]}.`); onDataChanged(); }}
      />
    </View>
  );
}
