// Finance → Sales PNL (website app/(app)/dashboard/finance/page.tsx):
// tabs Overview / Bookings / Payments & Invoices / Booking Approval, each with
// its own filters, and Add Booking (Create Payment on the Payments tab).
import React, { useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { Plus } from "lucide-react-native";
import { StPaymentRow } from "../apiSalesTracker";
import { EMPTY_FILTERS, FilterState, useLookups } from "../salesTracker";
import { StickyScrollView } from "../components/StickyCards";
import { ConfirmDialog, ConfirmRequest, Toast, useToast } from "../components/SalesTrackerParts";
import SalesTrackerOverview from "./SalesTrackerOverview";
import SalesTrackerBookings from "./SalesTrackerBookings";
import SalesTrackerPayments from "./SalesTrackerPayments";
import SalesTrackerApproval from "./SalesTrackerApproval";
import { colors } from "../theme";

export type TrackerTab = "overview" | "bookings" | "payments" | "approval";
const TABS: { key: TrackerTab; label: string }[] = [
  { key: "overview", label: "Overview" },
  { key: "bookings", label: "Bookings" },
  { key: "payments", label: "Payments & Invoices" },
  { key: "approval", label: "Booking Approval" }
];

export default function SalesTrackerScreen({ refreshSignal, message, onDataChanged, onOpenBooking, onOpenPayment, onAddBooking, onAddPayment }: {
  /** Bumped after any change (here or on a booking / payment page). */
  refreshSignal: number;
  /** A saved / deleted note from a page closed on top of this one. */
  message: { id: number; text: string } | null;
  onDataChanged: () => void;
  onOpenBooking: (bookingId: string) => void;
  onOpenPayment: (p: StPaymentRow) => void;
  onAddBooking: () => void;
  onAddPayment: () => void;
}) {
  const lookups = useLookups();
  const [tab, setTab] = useState<TrackerTab>("overview");
  // Each tab keeps its own filters (website: separate state per tab).
  const [filters, setFilters] = useState<Record<TrackerTab, FilterState>>({
    overview: EMPTY_FILTERS, bookings: EMPTY_FILTERS, payments: EMPTY_FILTERS, approval: EMPTY_FILTERS
  });
  const [pull, setPull] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [confirmReq, setConfirmReq] = useState<ConfirmRequest | null>(null);
  const toast = useToast();

  // A note handed back from a closed page shows once.
  const [shownMessage, setShownMessage] = useState<number | null>(null);
  if (message && message.id !== shownMessage) {
    setShownMessage(message.id);
    toast.show(message.text);
  }

  const signal = refreshSignal + pull;
  const common = {
    filters: filters[tab],
    onFiltersChange: (f: FilterState) => setFilters(prev => ({ ...prev, [tab]: f })),
    lookups,
    refreshSignal: signal
  };
  const shared = { onDataChanged, confirm: setConfirmReq, toast: toast.show };
  const pickTab = (t: TrackerTab) => setTab(t);

  const action = tab === "payments"
    ? { label: "Create Payment", onPress: onAddPayment }
    : tab === "approval" ? null : { label: "Add Booking", onPress: onAddBooking };

  return (
    <View style={styles.page}>
      <View style={styles.head}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabs}>
          {TABS.map(t => {
            const on = t.key === tab;
            return (
              <Pressable key={t.key} onPress={() => pickTab(t.key)} style={[styles.tab, on && styles.tabOn]}>
                <Text style={[styles.tabText, on && styles.tabTextOn]}>{t.label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
        {action && (
          <View style={styles.actionRow}>
            <Pressable onPress={action.onPress} style={({ pressed }) => [styles.action, pressed && { opacity: 0.85 }]}>
              <Plus size={16} color={colors.white} />
              <Text style={styles.actionText}>{action.label}</Text>
            </Pressable>
          </View>
        )}
      </View>

      {/* One scroll view per tab (key): a tab starts at the top with its own
          scroll position, so sticky headings never use another tab's offset. */}
      <StickyScrollView
        key={tab}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); setPull(n => n + 1); setTimeout(() => setRefreshing(false), 600); }} />}
      >
        {tab === "overview" && <SalesTrackerOverview {...common} onExplore={onOpenBooking} />}
        {tab === "bookings" && <SalesTrackerBookings {...common} {...shared} onExplore={onOpenBooking} />}
        {tab === "payments" && <SalesTrackerPayments {...common} {...shared} onOpenPayment={onOpenPayment} />}
        {tab === "approval" && <SalesTrackerApproval {...common} {...shared} />}
      </StickyScrollView>

      <ConfirmDialog request={confirmReq} onClose={() => setConfirmReq(null)} />
      <Toast toast={toast.toast} onDone={toast.clear} />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.page },
  head: { backgroundColor: colors.white, borderBottomWidth: 1, borderBottomColor: colors.border },
  tabs: { paddingHorizontal: 12, gap: 4 },
  tab: { paddingHorizontal: 12, paddingTop: 14, paddingBottom: 12, borderBottomWidth: 2.5, borderBottomColor: "transparent" },
  tabOn: { borderBottomColor: colors.navy },
  tabText: { fontSize: 13.5, fontWeight: "600", color: colors.textSoft },
  tabTextOn: { color: colors.navy, fontWeight: "700" },
  actionRow: { flexDirection: "row", justifyContent: "flex-end", paddingHorizontal: 14, paddingVertical: 10, borderTopWidth: 1, borderTopColor: "#F1F5F9" },
  action: { flexDirection: "row", alignItems: "center", gap: 6, height: 38, paddingHorizontal: 16, borderRadius: 10, backgroundColor: colors.primary },
  actionText: { fontSize: 13.5, fontWeight: "600", color: colors.white },
  content: { padding: 14, gap: 14, paddingBottom: 40 }
});
