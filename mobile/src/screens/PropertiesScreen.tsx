// Phone version of the website's Properties page (app/(app)/dashboard/properties/page.tsx).
// Same server list (search, Property Type, Date sort, Leads / Data Calling
// lists), same "Assigned To" label per role, same row actions. Add / Edit /
// Delete are Admin-only, like the website and the server.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, FlatList, Image, Linking, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { ArrowUpDown, Check, Copy, Download, EllipsisVertical, Pencil, Search, Trash2, X } from "lucide-react-native";
import { downloadPropertyBrochure, sharePropertyOnWhatsApp } from "../propertyBrochure";
import { AdPlatform, clearPropertyPlatformsCache, loadPropertyPlatforms } from "../apiPropertyLinks";
import { isAdmin, SessionUser } from "../helpers";
import { refreshDirectory, useDirectory } from "../directory";
import {
  apiDeleteProperty, apiListPropertiesPage, priceOf, PropertyKind, PropertyRow, propertyShareText,
  splitPropertyTypes, teamLabelForProperty
} from "../apiProperties";
import MultiSelect from "../components/MultiSelect";
import Pager, { DEFAULT_PAGE_SIZE } from "../components/Pager";
import { useServerPages } from "../components/useServerPages";
import { Sheet } from "../components/LeadActionSheets";
import WebIcon from "../components/WebIcon";
import { colors } from "../theme";

export const WHATSAPP_ICON = require("../../assets/icons/whatsapp.png");
// Same Meta / Google icons the website's Campaigns column uses (ContactIcons.tsx).
const PLATFORM_ICON: Record<AdPlatform, { uri: string }> = {
  Meta: { uri: "https://img.icons8.com/?size=100&id=wA5rN96FVDtq&format=png&color=000000" },
  Google: { uri: "https://img.icons8.com/?size=100&id=4hR4Ih04Je2t&format=png&color=000000" }
};

const fmtAdded = (iso: string) => {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "—" : d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};

/** Website "Share on WhatsApp" (laptop path): WhatsApp opens with the message, you pick the chat. */
export function shareOnWhatsApp(p: PropertyRow) {
  Linking.openURL(`https://wa.me/?text=${encodeURIComponent(propertyShareText(p))}`).catch(() => {
    Alert.alert("Couldn't open WhatsApp", "Please try again.");
  });
}

export default function PropertiesScreen({
  user,
  onOpenProperty,
  onAddProperty,
  onEditProperty,
  refreshKey,
  message
}: {
  user: SessionUser;
  onOpenProperty: (id: string) => void;
  /** Admin only — opens Add Property for the list being shown. */
  onAddProperty: (kind: PropertyKind) => void;
  /** Admin only. */
  onEditProperty: (id: string) => void;
  refreshKey: number; // bumps after a property is added, edited or deleted
  message?: string; // e.g. "Successfully created property: X"
}) {
  const { users, properties } = useDirectory();
  const admin = isAdmin(user);

  const [listKind, setListKind] = useState<PropertyKind>("LEADS");
  const isDataCallingList = listKind === "DATA_CALLING";
  const [searchText, setSearchText] = useState("");
  const [search, setSearch] = useState("");
  const [selectedTypes, setSelectedTypes] = useState<string[]>([]);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [menuFor, setMenuFor] = useState<PropertyRow | null>(null);
  const [notice, setNotice] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Same 350 ms pause as the website before searching.
  useEffect(() => {
    const t = setTimeout(() => setSearch(searchText.trim()), 350);
    return () => clearTimeout(t);
  }, [searchText]);

  useEffect(() => { if (message) setNotice(message); }, [message]);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(""), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  // Website: type options come from the main (Leads) property list.
  const types = useMemo(() => Array.from(new Set(properties.flatMap(p => splitPropertyTypes(p.property_type || "")))), [properties]);

  const filters = useMemo(() => ({
    search: search || undefined,
    propertyType: selectedTypes.length ? selectedTypes : undefined,
    sortDir,
    kind: listKind
  }), [search, selectedTypes, sortDir, listKind]);

  const [localVersion, setLocalVersion] = useState(0);
  const list = useServerPages<PropertyRow>(
    (p, size) => apiListPropertiesPage(p, size, filters).catch(() => { throw new Error("Couldn't load properties."); }),
    filters, [refreshKey, localVersion], DEFAULT_PAGE_SIZE, "Couldn't load properties."
  );
  const { rows, setRows, loading, refreshing, error } = list;

  // Website Campaigns column (Admin, Leads list only): which ad platforms
  // actually sent leads for each property.
  const showCampaigns = admin && !isDataCallingList;
  const [platforms, setPlatforms] = useState<Map<string, AdPlatform[]>>(new Map());
  const [platformsNonce, setPlatformsNonce] = useState(0);
  const platformsVersion = useRef(`${refreshKey}:${localVersion}`);
  useEffect(() => {
    if (!showCampaigns) return;
    let active = true;
    // Uses the few-minute cache; reloads only after a property change here.
    const version = `${refreshKey}:${localVersion}`;
    const force = version !== platformsVersion.current;
    platformsVersion.current = version;
    loadPropertyPlatforms(force).then(m => { if (active) setPlatforms(m); }).catch(() => {});
    return () => { active = false; };
  }, [showCampaigns, refreshKey, localVersion, platformsNonce]);
  // Pull-to-refresh also reads the leads behind the Campaigns column again.
  const pullRefresh = () => { clearPropertyPlatformsCache(); setPlatformsNonce(n => n + 1); refreshDirectory(); list.refresh(); };

  const switchList = (kind: PropertyKind) => {
    if (kind === listKind) return;
    setListKind(kind);
    setSelectedTypes([]);
    setRows([]);
  };

  const copyDetails = async (p: PropertyRow) => {
    try {
      await Clipboard.setStringAsync(propertyShareText(p));
      setCopiedId(p.id);
      setNotice("Copied");
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      setNotice("Couldn't copy. Please try again.");
    }
  };

  const deleteProperty = (p: PropertyRow) => {
    Alert.alert("Delete property?", `Are you sure you want to delete "${p.name}"?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete", style: "destructive", onPress: async () => {
          try {
            await apiDeleteProperty(p.id);
            setNotice("Property deleted successfully.");
            setLocalVersion(v => v + 1);
            refreshDirectory();
          } catch (err) {
            Alert.alert("Couldn't delete", err instanceof Error ? err.message : "Please try again.");
          }
        }
      }
    ]);
  };

  const header = (
    <View style={styles.header} onLayout={list.onHeaderLayout}>
      <View style={styles.topRow}>
        <View style={styles.segment}>
          {([["LEADS", "Leads Properties"], ["DATA_CALLING", "Data Calling"]] as const).map(([kind, label]) => (
            <Pressable key={kind} onPress={() => switchList(kind)} style={[styles.segBtn, listKind === kind && styles.segOn]}>
              <Text style={[styles.segText, listKind === kind && styles.segTextOn]} numberOfLines={1}>{label}</Text>
            </Pressable>
          ))}
        </View>
        {admin && (
          <Pressable onPress={() => onAddProperty(listKind)} style={styles.addBtn} accessibilityLabel="Add Property">
            <Text style={styles.addText}>+ Add</Text>
          </Pressable>
        )}
      </View>

      {!!notice && <View style={styles.banner}><Check size={15} color="#047857" /><Text style={styles.bannerText}>{notice}</Text></View>}

      <View style={styles.searchRow}>
        <View style={styles.search}>
          <Search size={17} color={colors.textSoft} />
          <TextInput
            value={searchText}
            onChangeText={setSearchText}
            placeholder="Search name, builder or location"
            placeholderTextColor={colors.textFaint}
            style={styles.searchInput}
            returnKeyType="search"
          />
          {!!searchText && <Pressable onPress={() => setSearchText("")} hitSlop={8}><X size={16} color={colors.textFaint} /></Pressable>}
        </View>
      </View>

      <View style={styles.toolsRow}>
        <MultiSelect label="Property Type" options={types} selected={selectedTypes} onChange={setSelectedTypes} />
        <Pressable onPress={() => setSortDir(d => (d === "asc" ? "desc" : "asc"))} style={styles.sort} hitSlop={6}>
          <Text style={styles.sortText}>{sortDir === "asc" ? "Oldest first" : "Newest first"}</Text>
          <ArrowUpDown size={12} color={colors.textSoft} />
        </Pressable>
      </View>
    </View>
  );

  const renderItem = ({ item: p }: { item: PropertyRow }) => {
    const team = isDataCallingList ? "" : teamLabelForProperty(p, user, users);
    const price = priceOf(p);
    return (
      <Pressable onPress={() => onOpenProperty(p.id)} style={styles.card}>
        <View style={styles.cardTop}>
          <View style={styles.flex}>
            <Text style={styles.name}>{p.name}</Text>
            <Text style={styles.sub}>{[p.developer, p.location].filter(Boolean).join(" · ") || "—"}</Text>
          </View>
          <Pressable onPress={() => setMenuFor(p)} hitSlop={10} style={styles.more} accessibilityLabel="More actions">
            <EllipsisVertical size={18} color={colors.textSoft} />
          </Pressable>
        </View>
        <View style={styles.grid}>
          <View style={styles.cell}><WebIcon name="properties" size={14} /><Text style={styles.cellText} numberOfLines={2}>{p.property_type || "—"}</Text></View>
          <View style={styles.cell}><WebIcon name="calendar" size={14} /><Text style={styles.cellText} numberOfLines={1}>Added {fmtAdded(p.created_at)}</Text></View>
          {!!team && <View style={styles.cell}><WebIcon name="agent" size={14} /><Text style={styles.cellText} numberOfLines={1}>{team}</Text></View>}
          {showCampaigns && !!platforms.get(p.name)?.length && (
            <View style={styles.cell} accessibilityLabel={`Campaigns: ${platforms.get(p.name)!.join(" & ")}`}>
              {platforms.get(p.name)!.map(pl => <Image key={pl} source={PLATFORM_ICON[pl]} style={styles.platformIcon} />)}
            </View>
          )}
        </View>
        <View style={styles.cardFoot}>
          {p.property_status ? <View style={styles.chip}><Text style={styles.chipText}>{p.property_status}</Text></View> : <View />}
          <Text style={styles.price}>{price ? `${price}*` : "—"}</Text>
        </View>
      </Pressable>
    );
  };

  const m = menuFor;
  return (
    <>
      <FlatList
        ref={list.listRef}
        style={styles.list}
        contentContainerStyle={styles.content}
        data={rows}
        keyExtractor={p => p.id}
        ListHeaderComponent={header}
        renderItem={renderItem}
        ItemSeparatorComponent={() => <View style={styles.gap} />}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={pullRefresh} />}
        ListEmptyComponent={loading ? undefined : error ? (
          <View style={styles.errorBox}>
            <Text style={styles.empty}>{error}</Text>
            <Pressable onPress={list.reload} style={styles.retry}><Text style={styles.retryText}>Retry</Text></Pressable>
          </View>
        ) : <Text style={styles.empty}>No properties match the current filters.</Text>}
        ListFooterComponent={loading && !refreshing ? <ActivityIndicator style={styles.loader} /> : <View style={styles.pager}><Pager {...list.pagerProps} rowLabel="Property" /></View>}
        keyboardShouldPersistTaps="handled"
      />

      {/* Row "⋯" menu — same items as the website. */}
      <Sheet open={!!m} title={m?.name ?? ""} onClose={() => setMenuFor(null)}>
        {m && (
          <View style={styles.menu}>
            <MenuItem icon={<Image source={WHATSAPP_ICON} style={styles.waIcon} />} label="Share on WhatsApp" onPress={() => { setMenuFor(null); sharePropertyOnWhatsApp(m); }} />
            {admin && <MenuItem icon={<Pencil size={18} color={colors.textSoft} />} label="Edit" onPress={() => { setMenuFor(null); onEditProperty(m.id); }} />}
            <MenuItem icon={copiedId === m.id ? <Check size={18} color="#059669" /> : <Copy size={18} color={colors.textSoft} />} label="Copy details" onPress={() => { setMenuFor(null); copyDetails(m); }} />
            <MenuItem icon={<Download size={18} color={colors.textSoft} />} label="Download brochure" onPress={() => { setMenuFor(null); downloadPropertyBrochure(m); }} />
            {admin && (
              <>
                <View style={styles.menuLine} />
                <MenuItem icon={<Trash2 size={18} color={colors.error} />} label="Delete" danger onPress={() => { setMenuFor(null); deleteProperty(m); }} />
              </>
            )}
          </View>
        )}
      </Sheet>
    </>
  );
}

function MenuItem({ icon, label, onPress, danger }: { icon: React.ReactNode; label: string; onPress: () => void; danger?: boolean }) {
  return (
    <Pressable onPress={onPress} style={styles.menuItem}>
      {icon}
      <Text style={[styles.menuText, danger && styles.menuDanger]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  list: { flex: 1, backgroundColor: colors.page },
  content: { padding: 16, paddingBottom: 32 },
  header: { gap: 12, marginBottom: 12 },
  gap: { height: 10 },
  topRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  segment: { flex: 1, flexDirection: "row", backgroundColor: "#F1F3F6", borderRadius: 11, padding: 3 },
  segBtn: { flex: 1, height: 38, borderRadius: 9, alignItems: "center", justifyContent: "center", paddingHorizontal: 4 },
  segOn: { backgroundColor: colors.white, elevation: 1 },
  segText: { fontSize: 13, fontWeight: "600", color: colors.textSoft },
  segTextOn: { color: colors.navy, fontWeight: "700" },
  addBtn: { height: 44, paddingHorizontal: 14, borderRadius: 11, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  addText: { color: colors.white, fontSize: 13.5, fontWeight: "600" },
  banner: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: "#ECFDF5", borderWidth: 1, borderColor: "#D1FAE5", borderRadius: 12, padding: 10 },
  bannerText: { flex: 1, fontSize: 13, fontWeight: "600", color: "#047857" },
  searchRow: { flexDirection: "row", gap: 8 },
  search: { flex: 1, height: 44, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white, flexDirection: "row", alignItems: "center", paddingHorizontal: 12, gap: 8 },
  searchInput: { flex: 1, fontSize: 14, color: colors.text, paddingVertical: 0 },
  toolsRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  sort: { flexDirection: "row", alignItems: "center", gap: 4 },
  sortText: { fontSize: 12.5, color: colors.textSoft },
  card: { backgroundColor: colors.white, borderWidth: 1, borderColor: "#EDEFF3", borderRadius: 16, padding: 14, gap: 10 },
  cardTop: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  name: { fontSize: 15, fontWeight: "700", color: colors.text },
  sub: { fontSize: 12.5, color: colors.textSoft, marginTop: 3, lineHeight: 17 },
  more: { paddingTop: 2 },
  grid: { flexDirection: "row", flexWrap: "wrap", rowGap: 8 },
  cell: { width: "50%", flexDirection: "row", alignItems: "center", gap: 7, paddingRight: 8 },
  cellText: { flexShrink: 1, fontSize: 12.5, color: colors.textMid },
  cardFoot: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  chip: { height: 24, paddingHorizontal: 10, borderRadius: 12, backgroundColor: "#F1F5F9", justifyContent: "center" },
  chipText: { fontSize: 11.5, fontWeight: "700", color: colors.textMid },
  price: { fontSize: 14, fontWeight: "700", color: colors.text },
  empty: { textAlign: "center", color: colors.textFaint, fontStyle: "italic", paddingVertical: 32, fontSize: 13 },
  errorBox: { alignItems: "center", gap: 4 },
  retry: { height: 40, paddingHorizontal: 18, borderRadius: 10, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center", marginTop: -16 },
  retryText: { color: colors.white, fontSize: 13.5, fontWeight: "600" },
  loader: { paddingVertical: 16 },
  pager: { marginTop: 14 },
  menu: { paddingHorizontal: 12, paddingBottom: 4 },
  menuItem: { minHeight: 50, flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 8 },
  menuText: { fontSize: 15, color: colors.text },
  menuDanger: { color: colors.error },
  waIcon: { width: 18, height: 18 },
  platformIcon: { width: 16, height: 16 },
  menuLine: { height: 1, backgroundColor: "#F1F5F9", marginVertical: 4 }
});
