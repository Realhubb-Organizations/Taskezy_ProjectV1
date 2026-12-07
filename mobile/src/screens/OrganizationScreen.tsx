// Phone version of the website's Organization page
// (frontend/src/app/(app)/dashboard/organization/page.tsx): company header
// with Total Users / Active Leads / Properties, then the "Organization
// Details" and "Billing History" tabs. Same wording; the company details are
// fixed text on the website too.
import React, { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { CheckCircle } from "lucide-react-native";
import { apiCountLeads, apiCountProperties, apiCountUsers } from "../apiOrg";
import { colors } from "../theme";

type Tab = "Organization Details" | "Billing History";
const TABS: Tab[] = ["Organization Details", "Billing History"];

// Website: no billing/receipts data exists yet, so this is honestly empty.
const BILLING_HISTORY: { date: string; description: string; status: string; amount: string }[] = [];
const TOTAL_RECEIPTS = BILLING_HISTORY.reduce((sum, b) => sum + Number(b.amount.replace(/[^0-9.]/g, "")), 0);

// undefined = loading, null = couldn't load.
type Count = number | null | undefined;

export default function OrganizationScreen() {
  const [tab, setTab] = useState<Tab>("Organization Details");
  const [users, setUsers] = useState<Count>(undefined);
  const [leads, setLeads] = useState<Count>(undefined);
  const [properties, setProperties] = useState<Count>(undefined);

  useEffect(() => {
    apiCountUsers().then(setUsers).catch(() => setUsers(null));
    apiCountLeads().then(setLeads).catch(() => setLeads(null));
    apiCountProperties().then(setProperties).catch(() => setProperties(null));
  }, []);

  const stat = (label: string, value: Count, last?: boolean) => (
    <View style={[styles.stat, !last && styles.statDivider]}>
      <Text style={styles.statLabel}>{label}</Text>
      {value === undefined ? <ActivityIndicator size="small" color={colors.textFaint} style={styles.statLoader} /> : <Text style={styles.statValue}>{value ?? "—"}</Text>}
    </View>
  );

  const field = (label: string, value: string, empty?: boolean) => (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <Text style={empty ? styles.fieldEmpty : styles.fieldValue}>{value}</Text>
    </View>
  );

  return (
    <ScrollView style={styles.flex} contentContainerStyle={styles.content}>
      <View style={styles.card}>
        <View style={styles.companyRow}>
          <View style={styles.badge}><Text style={styles.badgeText}>RV</Text></View>
          <View style={styles.companyText}>
            <View style={styles.nameRow}>
              <Text style={styles.companyName}>Realhubb Ventures Private Limited</Text>
              <View style={styles.active}><Text style={styles.activeText}>Active</Text></View>
            </View>
            <Text style={styles.domain}>Domain: realhubb</Text>
          </View>
        </View>
        <View style={styles.stats}>
          {stat("Total Users", users)}
          {stat("Active Leads", leads)}
          {stat("Properties", properties, true)}
        </View>
      </View>

      <View style={styles.tabs}>
        {TABS.map(t => (
          <Pressable key={t} onPress={() => setTab(t)} style={[styles.tab, tab === t && styles.tabOn]}>
            <Text style={[styles.tabText, tab === t && styles.tabTextOn]}>{t}</Text>
          </Pressable>
        ))}
      </View>

      {tab === "Organization Details" && (
        <>
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Company Registry Parameters</Text>
            {field("Registered Company Name", "Realhubb Ventures Private Limited")}
            {field("Company contact Number", "Not configured", true)}
            {field("Contact Email ID", "Not configured", true)}
            {field("RERA Registry Number", "Not available", true)}
            <View style={styles.fieldTop}>{field("Registered HQ Address", "Not configured", true)}</View>
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>SaaS Subscription Ledger</Text>
            <View style={styles.ledger}>
              <View style={styles.ledgerRow}>
                <Text style={styles.ledgerLabel}>Receipt payments till date</Text>
                <Text style={styles.ledgerValue}>₹{TOTAL_RECEIPTS.toLocaleString("en-IN")}</Text>
              </View>
              <View style={styles.ledgerRow}>
                <View style={styles.billed}><CheckCircle size={14} color="#059669" /><Text style={styles.billedText}>Tenant Billed</Text></View>
                <Text style={styles.billedText}>Active subscription</Text>
              </View>
            </View>
          </View>
        </>
      )}

      {tab === "Billing History" && (
        <View style={styles.card}>
          {BILLING_HISTORY.length === 0 ? (
            <Text style={styles.empty}>No billing history yet.</Text>
          ) : (
            BILLING_HISTORY.map((item, i) => (
              <View key={i} style={[styles.billRow, i > 0 && styles.billDivider]}>
                <View style={styles.billMain}>
                  <Text style={styles.fieldValue}>{item.date}</Text>
                  <Text style={styles.fieldLabel}>{item.description}</Text>
                </View>
                <View style={styles.billSide}>
                  <Text style={styles.amount}>{item.amount}</Text>
                  <View style={styles.active}><Text style={styles.activeText}>{item.status}</Text></View>
                </View>
              </View>
            ))
          )}
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.page },
  content: { padding: 16, paddingBottom: 32, gap: 12 },
  card: { backgroundColor: colors.white, borderWidth: 1, borderColor: "#EDEFF3", borderRadius: 16, padding: 14, gap: 12 },
  companyRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  badge: { width: 44, height: 44, borderRadius: 12, borderWidth: 1, borderColor: colors.tintBorder, backgroundColor: colors.tint, alignItems: "center", justifyContent: "center" },
  badgeText: { fontSize: 13, fontWeight: "800", color: colors.navy },
  companyText: { flex: 1, minWidth: 0, gap: 2 },
  nameRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 },
  companyName: { flexShrink: 1, fontSize: 15, fontWeight: "700", color: colors.text },
  active: { paddingHorizontal: 8, height: 20, borderRadius: 6, backgroundColor: "#ECFDF5", borderWidth: 1, borderColor: "#D1FAE5", justifyContent: "center" },
  activeText: { fontSize: 10.5, fontWeight: "700", color: "#047857" },
  domain: { fontSize: 12, color: colors.textSoft },
  stats: { flexDirection: "row", borderTopWidth: 1, borderTopColor: "#F1F5F9", paddingTop: 12 },
  stat: { flex: 1, alignItems: "center", gap: 4 },
  statDivider: { borderRightWidth: 1, borderRightColor: colors.border },
  statLabel: { fontSize: 10.5, fontWeight: "700", color: colors.textFaint, textTransform: "uppercase" },
  statValue: { fontSize: 17, fontWeight: "800", color: colors.text },
  statLoader: { height: 22 },
  tabs: { flexDirection: "row", gap: 8 },
  tab: { height: 36, paddingHorizontal: 14, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white, justifyContent: "center" },
  tabOn: { backgroundColor: colors.navy, borderColor: colors.navy },
  tabText: { fontSize: 13, fontWeight: "600", color: colors.textMid },
  tabTextOn: { color: colors.white },
  cardTitle: { fontSize: 15, fontWeight: "700", color: colors.text },
  field: { gap: 3 },
  fieldTop: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 12 },
  fieldLabel: { fontSize: 12, fontWeight: "600", color: colors.textSoft },
  fieldValue: { fontSize: 13.5, fontWeight: "700", color: colors.text },
  fieldEmpty: { fontSize: 13.5, fontStyle: "italic", color: colors.textSoft },
  ledger: { borderWidth: 1, borderColor: colors.border, backgroundColor: "#F8FAFC", borderRadius: 12, padding: 12, gap: 10 },
  ledgerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  ledgerLabel: { flexShrink: 1, fontSize: 13, color: colors.textSoft },
  ledgerValue: { fontSize: 13.5, fontWeight: "700", color: colors.text },
  billed: { flexDirection: "row", alignItems: "center", gap: 4 },
  billedText: { fontSize: 11.5, fontWeight: "700", color: "#059669" },
  empty: { textAlign: "center", color: colors.textFaint, fontStyle: "italic", fontWeight: "600", paddingVertical: 20, fontSize: 13 },
  billRow: { flexDirection: "row", justifyContent: "space-between", gap: 10, paddingVertical: 10 },
  billDivider: { borderTopWidth: 1, borderTopColor: "#F1F5F9" },
  billMain: { flex: 1, gap: 2 },
  billSide: { alignItems: "flex-end", gap: 4 },
  amount: { fontSize: 13.5, fontWeight: "700", color: colors.navy }
});
