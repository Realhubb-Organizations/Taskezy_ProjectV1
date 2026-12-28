// The website's own icons (frontend/public/nav-icons, icons/), tinted like
// the website draws them. Only used where the website shows an icon.
import React from "react";
import { Image, ImageStyle, StyleProp } from "react-native";
import { NAV_ICONS } from "../nav";

const NAVY = "#1E2A5A"; // website menu icon colour

const EXTRA = {
  agent: require("../../assets/icons/agent-avatar.png"),
  calendar: require("../../assets/nav/calendar.png"),
  notes: require("../../assets/icons/notes-add.png")
};

export type WebIconName = "agent" | "notes" | "properties" | "calendar" | "campaigns" | "calllog";

export default function WebIcon({ name, size = 14, color, style }: { name: WebIconName; size?: number; color?: string; style?: StyleProp<ImageStyle> }) {
  if (name === "agent") {
    // Shown as-is (grey), like the website's lead panel.
    return <Image source={EXTRA.agent} style={[{ width: size - 2, height: Math.round(size * 1.15) }, style]} resizeMode="contain" />;
  }
  const src = name === "notes" ? EXTRA.notes
    : name === "properties" ? NAV_ICONS.Properties
    : name === "calendar" ? EXTRA.calendar
    : name === "campaigns" ? NAV_ICONS.Campaigns
    : NAV_ICONS["Call Log"];
  return <Image source={src} style={[{ width: size, height: size, tintColor: color ?? NAVY }, style]} resizeMode="contain" />;
}
