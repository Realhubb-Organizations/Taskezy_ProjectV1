// Placeholder for menu pages not built in the app yet.
import React from "react";
import { Image, StyleSheet, Text, View } from "react-native";
import { NAV_ICONS, NavName, STATIC_NAV_ICONS } from "../nav";
import { colors } from "../theme";

export default function ComingSoonScreen({ name }: { name: NavName }) {
  return (
    <View style={styles.wrap}>
      {name === "Organization" || name === "Team Activity"
        ? React.createElement(STATIC_NAV_ICONS[name], { size: 32, color: colors.textFaint, style: styles.lucide })
        : name === "Sales PNL" ? null
        : <Image source={NAV_ICONS[name]} style={styles.icon} />}
      <Text style={styles.title}>{name} is coming to the app soon</Text>
      <Text style={styles.text}>For now, please open {name} on the website.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, alignItems: "center", justifyContent: "center", padding: 32, backgroundColor: colors.page, gap: 8 },
  icon: { width: 32, height: 32, tintColor: colors.textFaint, marginBottom: 8 },
  lucide: { marginBottom: 8 },
  title: { fontSize: 15, fontWeight: "700", color: colors.text, textAlign: "center" },
  text: { fontSize: 13, color: colors.textSoft, textAlign: "center" }
});
