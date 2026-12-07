// Wrapper for a page form (a ScrollView of inputs). With edge-to-edge Android
// the window doesn't shrink for the keyboard, so the lower boxes ended up
// under it. This measures how much of the page the keyboard covers and adds
// that much space at the bottom: the ScrollView shrinks to the visible part
// and Android scrolls the focused box into view. If the window did shrink
// (nothing covered), it adds nothing.
import React, { useEffect, useRef, useState } from "react";
import { Keyboard, Platform, StyleProp, View, ViewStyle } from "react-native";

export default function KeyboardPage({ style, children }: { style?: StyleProp<ViewStyle>; children: React.ReactNode }) {
  const ref = useRef<React.ComponentRef<typeof View>>(null);
  const [pad, setPad] = useState(0);
  useEffect(() => {
    const showEvt = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvt = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const a = Keyboard.addListener(showEvt, e => {
      const top = e.endCoordinates.screenY;
      // This view keeps its size (the space goes inside it), so its bottom is stable.
      ref.current?.measureInWindow((_x: number, y: number, _w: number, h: number) => setPad(Math.max(0, Math.round(y + h - top))));
    });
    const b = Keyboard.addListener(hideEvt, () => setPad(0));
    return () => { a.remove(); b.remove(); };
  }, []);
  return (
    <View ref={ref} style={[{ flex: 1 }, style]}>
      {children}
      {pad > 0 && <View style={{ height: pad }} />}
    </View>
  );
}
