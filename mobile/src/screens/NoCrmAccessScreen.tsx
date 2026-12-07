// Shown instead of the CRM Dashboard to users outside SALES who aren't Admin
// (TECH / MARKETING / FINANCE). Same wording as the website's access screen
// in app/(app)/layout.tsx; Logout stays in the ☰ menu.
import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { SessionUser } from "../helpers";
import { colors } from "../theme";

export default function NoCrmAccessScreen({ user }: { user: SessionUser }) {
  return (
    <View style={styles.wrap}>
      <Text style={styles.title}>Security Access Gated</Text>
      <Text style={styles.text}>
        Your profile ({user.email}) in the {user.department || "unassigned"} department is unauthorized to access CRM.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, alignItems: "center", justifyContent: "center", padding: 32, backgroundColor: colors.page, gap: 8 },
  title: { fontSize: 15, fontWeight: "700", color: colors.text, textAlign: "center" },
  text: { fontSize: 13, color: colors.textSoft, textAlign: "center", lineHeight: 19 }
});
