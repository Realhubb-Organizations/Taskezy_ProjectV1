// Admin-only part of the property pop-up, phone version of the website's
// MetaCampaignLinker, GoogleCampaignLinker, SheetSourceLinker,
// RefreshCampaignsButton and WaitingLeadsPanel (components/properties/), plus
// the pop-up's Save button (handleSavePopup / autoAssignWaitingLeads).
//   - Add / remove only change the list on screen; Save sends every changed
//     list (one PUT each). After links are saved, waiting leads are
//     auto-assigned (POST waiting-leads/auto-assign) and the panel re-checks.
//   - Same wording as the website. Website toasts show as a message line.
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { Plus, RefreshCw, X } from "lucide-react-native";
import { SearchSelect } from "./SearchSelect";
import { validateText } from "../apiProperties";
import {
  apiAssignLeadsWaitingForProperty, apiAutoAssignLeadsWaitingForProperty, apiGetLeadsWaitingForProperty,
  apiGetLinkSuggestions, apiGetPropertyLinks, apiRefreshCampaignLists, apiSetPropertyLinks, ApiWaitingLead, LinkKind
} from "../apiPropertyLinks";
import { colors } from "../theme";

const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

const COPY: Record<LinkKind, {
  title: string; desc: string; loading: string; loadError: string; none: string; noSuggestions: string;
  pick: string; searchLabel: string; customPlaceholder: string; customToggle: string; customLabel: string;
}> = {
  meta: {
    title: "Connected Meta Campaigns",
    desc: "New Meta leads whose ad campaign name matches one below are filed under this property automatically.",
    loading: "Loading connected campaigns…",
    loadError: "Could not load connected campaigns.",
    none: "No campaigns connected yet.",
    noSuggestions: "No active Meta campaigns yet",
    pick: "Select a Meta campaign…",
    searchLabel: "Meta campaign",
    customPlaceholder: "Exact campaign name from Meta Ads Manager",
    customToggle: "Type a campaign name that isn't listed yet",
    customLabel: "Campaign name"
  },
  google: {
    title: "Connected Google Campaigns",
    desc: "New Google sheet leads whose campaign name matches one below are filed under this property and go to its team. Ad spend from these campaigns is counted here too.",
    loading: "Loading connected campaigns…",
    loadError: "Could not load connected campaigns.",
    none: "No campaigns connected yet.",
    noSuggestions: "No synced campaigns yet",
    pick: "Select a synced campaign…",
    searchLabel: "Google campaign",
    customPlaceholder: "Exact campaign name from Google Ads",
    customToggle: "Add a campaign that hasn't synced yet",
    customLabel: "Campaign name"
  },
  sheet: {
    title: "Connected Lead-Form Sheets",
    desc: "A lead imported from a Google Ads sheet whose per-project tab name matches one below is assigned to this property's sales team automatically.",
    loading: "Loading connected lead-form sheets…",
    loadError: "Could not load connected lead-form sheets.",
    none: "No lead-form sheets connected yet.",
    noSuggestions: "No unlinked sheet sources yet",
    pick: "Select a sheet source…",
    searchLabel: "Sheet source",
    customPlaceholder: "Exact sheet tab name, e.g. Neopolis",
    customToggle: "Add a sheet source that hasn't sent a lead yet",
    customLabel: "Sheet source name"
  }
};

const KINDS: LinkKind[] = ["meta", "google", "sheet"];

interface LinkState { list: string[]; saved: string[]; suggestions: string[]; loading: boolean; error: string }
const emptyState: LinkState = { list: [], saved: [], suggestions: [], loading: true, error: "" };

export default function PropertyLinksSection({ propertyId, propertyName }: { propertyId: string; propertyName: string }) {
  const [links, setLinks] = useState<Record<LinkKind, LinkState>>({ meta: emptyState, google: emptyState, sheet: emptyState });
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const [waitingReloadKey, setWaitingReloadKey] = useState(0);

  const patch = useCallback((kind: LinkKind, next: Partial<LinkState>) => {
    setLinks(prev => ({ ...prev, [kind]: { ...prev[kind], ...next } }));
  }, []);

  useEffect(() => {
    let cancelled = false;
    KINDS.forEach(kind => {
      patch(kind, { ...emptyState });
      Promise.all([apiGetPropertyLinks(kind, propertyId), apiGetLinkSuggestions(kind)])
        .then(([linked, suggested]) => { if (!cancelled) patch(kind, { list: linked, saved: linked, suggestions: suggested }); })
        .catch(() => { if (!cancelled) patch(kind, { error: COPY[kind].loadError }); })
        .finally(() => { if (!cancelled) patch(kind, { loading: false }); });
    });
    return () => { cancelled = true; };
  }, [propertyId, patch]);

  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(null), 5000);
    return () => clearTimeout(t);
  }, [message]);

  const dirtyKinds = KINDS.filter(k => !sameList(links[k].list, links[k].saved));
  const dirty = dirtyKinds.length > 0;

  // Website handleSavePopup → saveLinkers + autoAssignWaitingLeads.
  const save = async () => {
    setSaving(true);
    const results = await Promise.all(dirtyKinds.map(async kind => {
      patch(kind, { error: "" });
      try {
        const confirmed = await apiSetPropertyLinks(kind, propertyId, links[kind].list);
        patch(kind, { list: confirmed, saved: confirmed });
        return true;
      } catch (err) {
        patch(kind, { error: err instanceof Error ? err.message : "Could not save — please try again." });
        return false;
      }
    }));
    setSaving(false);
    setWaitingReloadKey(k => k + 1);
    if (!results.every(Boolean)) {
      setMessage({ text: "Some changes couldn't be saved. Please check and try again.", ok: false });
      return;
    }
    const notes = ["Changes saved."];
    let ok = true;
    try {
      const { assigned, skipped, noTeam } = await apiAutoAssignLeadsWaitingForProperty(propertyId);
      if (assigned > 0) notes.push(`${assigned} waiting lead${assigned === 1 ? "" : "s"} assigned to ${propertyName}'s team.`);
      if (noTeam) { ok = false; notes.push(`${skipped} lead${skipped === 1 ? " is" : "s are"} waiting for ${propertyName}, but it has no active sales team yet.`); }
    } catch {
      ok = false;
      notes.push("Links saved, but waiting leads couldn't be assigned. Use \"Leads waiting for this property\" to assign them.");
    } finally {
      setWaitingReloadKey(k => k + 1);
    }
    setMessage({ text: notes.join(" "), ok });
  };

  return (
    <>
      {KINDS.map(kind => (
        <View key={kind} style={styles.card}>
          <Linker
            kind={kind}
            state={links[kind]}
            disabled={saving}
            onChange={list => patch(kind, { list })}
            onSuggestions={suggestions => patch(kind, { suggestions })}
          />
        </View>
      ))}

      <WaitingLeadsPanel propertyId={propertyId} propertyName={propertyName} reloadKey={waitingReloadKey} />

      <View style={styles.saveBox}>
        {!!message && <Text style={[styles.message, message.ok ? styles.messageOk : styles.messageBad]}>{message.text}</Text>}
        <Pressable onPress={save} disabled={!dirty || saving} style={[styles.secondary, (!dirty || saving) && styles.dim]}>
          <Text style={styles.secondaryText}>{saving ? "Saving..." : "Save"}</Text>
        </Pressable>
      </View>
    </>
  );
}

function Linker({ kind, state, disabled, onChange, onSuggestions }: {
  kind: LinkKind;
  state: LinkState;
  disabled: boolean;
  onChange: (list: string[]) => void;
  onSuggestions: (list: string[]) => void;
}) {
  const copy = COPY[kind];
  const [selected, setSelected] = useState("");
  const [customOpen, setCustomOpen] = useState(false);
  const [custom, setCustom] = useState("");
  const [customError, setCustomError] = useState("");
  const available = useMemo(() => state.suggestions.filter(s => !state.list.includes(s)), [state.suggestions, state.list]);
  const dirty = !sameList(state.list, state.saved);

  if (state.loading) {
    return <View style={styles.row}><ActivityIndicator size="small" color={colors.textFaint} /><Text style={styles.faint}>{copy.loading}</Text></View>;
  }

  const addSelected = () => {
    const name = selected.trim();
    setSelected("");
    if (!name || state.list.includes(name)) return;
    onChange([...state.list, name]);
  };

  const addCustom = () => {
    const name = custom.trim();
    const err = validateText(name, { label: copy.customLabel });
    if (err) { setCustomError(err); return; }
    setCustom("");
    setCustomError("");
    if (state.list.includes(name)) return;
    setCustomOpen(false);
    onChange([...state.list, name]);
  };

  return (
    <View style={styles.linker}>
      <Text style={styles.title}>{copy.title}</Text>
      <Text style={styles.desc}>{copy.desc}</Text>

      {state.list.length > 0 && (
        <View style={styles.chips}>
          {state.list.map(name => (
            <View key={name} style={styles.chip}>
              <Text style={styles.chipText}>{name}</Text>
              <Pressable onPress={() => onChange(state.list.filter(c => c !== name))} disabled={disabled} hitSlop={8} accessibilityLabel={`Remove ${name}`}>
                <X size={12} color={colors.navy} />
              </Pressable>
            </View>
          ))}
        </View>
      )}

      <View style={styles.row}>
        <View style={styles.flex}>
          <SearchSelect
            label={copy.searchLabel}
            options={available}
            value={selected}
            onChange={setSelected}
            placeholder={available.length === 0 ? copy.noSuggestions : copy.pick}
            variant="field"
            clearable={false}
            disabled={disabled}
          />
        </View>
        <Pressable onPress={addSelected} disabled={disabled || !selected} style={[styles.addBtn, (disabled || !selected) && styles.addBtnOff]}>
          <Text style={styles.addText}>Add</Text>
        </Pressable>
      </View>

      {kind !== "sheet" && <RefreshCampaigns disabled={disabled} onRefreshed={async () => onSuggestions(await apiGetLinkSuggestions(kind))} />}

      {customOpen ? (
        <View style={styles.customBox}>
          <View style={styles.row}>
            <TextInput
              value={custom}
              onChangeText={v => { setCustom(v); setCustomError(""); }}
              onSubmitEditing={addCustom}
              editable={!disabled}
              autoFocus
              maxLength={200}
              placeholder={copy.customPlaceholder}
              placeholderTextColor={colors.textFaint}
              style={[styles.input, !!customError && styles.inputError]}
            />
            <Pressable onPress={addCustom} disabled={disabled} style={[styles.addBtn, disabled && styles.dim]}>
              <Text style={styles.addText}>Add</Text>
            </Pressable>
          </View>
          {!!customError && <Text style={styles.fieldError}>{customError}</Text>}
        </View>
      ) : (
        <Pressable onPress={() => setCustomOpen(true)} style={styles.linkBtn} hitSlop={6}>
          <Plus size={13} color={colors.textSoft} />
          <Text style={styles.linkBtnText}>{copy.customToggle}</Text>
        </Pressable>
      )}

      {dirty && !state.error && <Text style={styles.unsaved}>Unsaved changes — click Save to apply.</Text>}
      {!!state.error && <Text style={styles.fieldError}>{state.error}</Text>}
    </View>
  );
}

// Website RefreshCampaignsButton.
function RefreshCampaigns({ onRefreshed, disabled }: { onRefreshed: () => Promise<void>; disabled: boolean }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const run = async () => {
    setBusy(true);
    setMessage("");
    try {
      const result = await apiRefreshCampaignLists();
      if (!result.refreshed) setMessage(result.reason === "cooldown" ? "Just refreshed. Try again in a minute." : "A refresh is already running.");
      await onRefreshed();
      if (result.refreshed) setMessage("Campaign list updated.");
    } catch {
      setMessage("Couldn't refresh campaigns. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={styles.row}>
      <Pressable onPress={run} disabled={busy || disabled} style={[styles.linkBtn, (busy || disabled) && styles.dim]} hitSlop={6}>
        <RefreshCw size={13} color={colors.textSoft} />
        <Text style={styles.linkBtnText}>{busy ? "Refreshing…" : "Refresh campaigns"}</Text>
      </Pressable>
      {!!message && <Text style={styles.faint}>{message}</Text>}
    </View>
  );
}

const formatArrived = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

// Website WaitingLeadsPanel: hidden when there's nothing waiting.
function WaitingLeadsPanel({ propertyId, propertyName, reloadKey }: { propertyId: string; propertyName: string; reloadKey: number }) {
  const [leads, setLeads] = useState<ApiWaitingLead[]>([]);
  const [canAssign, setCanAssign] = useState(false);
  const [loading, setLoading] = useState(true);
  const [assigning, setAssigning] = useState(false);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await apiGetLeadsWaitingForProperty(propertyId);
      setLeads(r.leads);
      setCanAssign(r.canAssign);
    } catch {
      setLeads([]);
    } finally {
      setLoading(false);
    }
  }, [propertyId]);

  useEffect(() => { load(); }, [load, reloadKey]);

  const assign = () => {
    const count = leads.length;
    Alert.alert(
      `Assign ${count} waiting lead${count === 1 ? "" : "s"}?`,
      `They'll be shared out to ${propertyName}'s sales team using the property's own assignment rule. Each agent gets a notification, and each lead keeps its history.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: `Assign ${count} lead${count === 1 ? "" : "s"}`,
          onPress: async () => {
            setAssigning(true);
            try {
              const { assigned, skipped } = await apiAssignLeadsWaitingForProperty(propertyId, leads.map(l => l.id));
              setMessage({
                text: skipped > 0
                  ? `${assigned} lead${assigned === 1 ? "" : "s"} assigned. ${skipped} left waiting (changed since you opened this, or no eligible agent).`
                  : `${assigned} lead${assigned === 1 ? "" : "s"} assigned to ${propertyName}'s team.`,
                ok: assigned > 0
              });
            } catch (err) {
              setMessage({ text: err instanceof Error ? err.message : "Couldn't assign the waiting leads. Try again.", ok: false });
            } finally {
              setAssigning(false);
              load();
            }
          }
        }
      ]
    );
  };

  if (loading || leads.length === 0) {
    return message ? <View style={styles.card}><Text style={[styles.message, message.ok ? styles.messageOk : styles.messageBad]}>{message.text}</Text></View> : null;
  }

  return (
    <View style={styles.card}>
      <View style={styles.linker}>
        <Text style={styles.title}>Leads waiting for this property ({leads.length})</Text>
        <Text style={styles.desc}>
          {"These arrived before their campaign or sheet was linked here, so they're still Unassigned on an admin. Only leads nobody has worked yet, from the last 30 days, are listed."}
        </Text>
        {!!message && <Text style={[styles.message, message.ok ? styles.messageOk : styles.messageBad]}>{message.text}</Text>}
        <View style={styles.waitList}>
          {leads.map((lead, i) => (
            <View key={lead.id} style={[styles.waitRow, i < leads.length - 1 && styles.waitLine]}>
              <View style={styles.waitTop}>
                <Text style={styles.waitName} numberOfLines={1}>{lead.name}</Text>
                <Text style={styles.waitPhone}>{lead.phone}</Text>
              </View>
              <Text style={styles.waitMeta} numberOfLines={2}>
                {lead.from_sheet ? "Google sheet" : "Meta"}: {lead.campaign || "no campaign name"} · arrived {formatArrived(lead.created_at)} · on {lead.held_by}
              </Text>
            </View>
          ))}
        </View>
        {canAssign ? (
          <Pressable onPress={assign} disabled={assigning} style={[styles.primary, assigning && styles.dim]}>
            <Text style={styles.primaryText}>{assigning ? "Assigning…" : `Assign ${leads.length} lead${leads.length === 1 ? "" : "s"} to this property's team`}</Text>
          </Pressable>
        ) : (
          <Text style={styles.warn}>Add an active sales team to this property before these leads can be assigned.</Text>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  card: { marginHorizontal: 16, backgroundColor: colors.white, borderWidth: 1, borderColor: "#EDEFF3", borderRadius: 16, padding: 14 },
  linker: { gap: 10 },
  title: { fontSize: 15, fontWeight: "700", color: colors.text },
  desc: { fontSize: 12.5, lineHeight: 18, color: colors.textSoft, marginTop: -4 },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  faint: { fontSize: 12.5, color: colors.textSoft, flexShrink: 1 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: colors.tint, borderWidth: 1, borderColor: colors.tintBorder, borderRadius: 8, paddingHorizontal: 9, paddingVertical: 5 },
  chipText: { fontSize: 12, fontWeight: "700", color: colors.navy },
  addBtnOff: { backgroundColor: "#9CA3AF" },
  addBtn: { height: 44, paddingHorizontal: 16, borderRadius: 11, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  addText: { color: colors.white, fontSize: 14, fontWeight: "600" },
  linkBtn: { flexDirection: "row", alignItems: "center", gap: 5, alignSelf: "flex-start" },
  linkBtnText: { fontSize: 12.5, fontWeight: "700", color: colors.textSoft },
  customBox: { gap: 6 },
  input: { flex: 1, height: 44, borderWidth: 1, borderColor: colors.border, borderRadius: 11, paddingHorizontal: 12, fontSize: 14, color: colors.text, backgroundColor: colors.white },
  inputError: { borderColor: "#FCA5A5" },
  fieldError: { fontSize: 12, fontWeight: "600", color: colors.error },
  unsaved: { fontSize: 12, fontWeight: "600", color: "#D97706" },
  saveBox: { marginHorizontal: 16, gap: 8 },
  secondary: { height: 48, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white, alignItems: "center", justifyContent: "center" },
  secondaryText: { color: colors.text, fontSize: 15, fontWeight: "600" },
  primary: { minHeight: 48, borderRadius: 12, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center", paddingHorizontal: 12 },
  primaryText: { color: colors.white, fontSize: 14, fontWeight: "600", textAlign: "center" },
  dim: { opacity: 0.45 },
  message: { fontSize: 12.5, fontWeight: "600", borderRadius: 10, borderWidth: 1, padding: 10 },
  messageOk: { color: "#047857", backgroundColor: "#ECFDF5", borderColor: "#D1FAE5" },
  messageBad: { color: "#B91C1C", backgroundColor: "#FEF2F2", borderColor: "#FECACA" },
  waitList: { borderWidth: 1, borderColor: colors.border, borderRadius: 10 },
  waitRow: { paddingHorizontal: 12, paddingVertical: 9, gap: 3 },
  waitLine: { borderBottomWidth: 1, borderBottomColor: "#F1F5F9" },
  waitTop: { flexDirection: "row", justifyContent: "space-between", gap: 10 },
  waitName: { flex: 1, fontSize: 13, fontWeight: "600", color: colors.text },
  waitPhone: { fontSize: 12.5, color: colors.textSoft },
  waitMeta: { fontSize: 12, color: colors.textSoft },
  warn: { fontSize: 12, fontWeight: "600", color: "#B45309" }
});
