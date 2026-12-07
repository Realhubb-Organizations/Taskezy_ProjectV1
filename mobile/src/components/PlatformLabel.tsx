// A lead's source / campaign with its platform logo — the website's
// PlatformLabel (components/icons/ContactIcons.tsx): Meta / Google logos from
// the same icons8 images, the Data icon for Data Calling ("Data", "Bulk
// Upload") leads, plain text for anything else.
import React from "react";
import { Image, StyleSheet, Text, View } from "react-native";
import { colors } from "../theme";

const LOGOS = {
  Meta: require("../../assets/platform/meta.png"),
  Google: require("../../assets/platform/google.png"),
  Excel: require("../../assets/platform/data.png")
};

/** Same classification as the website's platformFromText. */
export function platformFromText(text: string | undefined | null): keyof typeof LOGOS | null {
  if (!text) return null;
  if (/meta|facebook|instagram/i.test(text)) return "Meta";
  if (/google/i.test(text)) return "Google";
  if (/^(data|bulk upload)$/i.test(text.trim())) return "Excel";
  return null;
}

export default function PlatformLabel({ text, classifyBy, iconOnly = false, size = 16, color = colors.textMid, fontSize = 13.5 }: {
  text: string;
  /** What decides the logo, when it differs from the shown text (website's classifyBy). */
  classifyBy?: string | null;
  /** Just the logo for a recognised platform (website iconOnly); text otherwise. */
  iconOnly?: boolean;
  size?: number;
  color?: string;
  fontSize?: number;
}) {
  const platform = platformFromText(classifyBy ?? text);
  const logo = platform ? <Image source={LOGOS[platform]} style={{ width: size, height: size }} accessibilityLabel={text} /> : null;
  if (iconOnly && logo) return logo;
  return (
    <View style={styles.row}>
      {logo}
      <Text style={[styles.text, { color, fontSize }]} numberOfLines={1}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0, flexShrink: 1 },
  text: { flexShrink: 1 }
});
