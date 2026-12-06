// Height of the on-screen keyboard (0 when hidden). Modals opened with
// statusBarTranslucent don't resize for the keyboard on Android (edge-to-edge),
// so sheets add this as bottom padding to keep the focused box and the Save
// button above it. Pass `active` = the sheet is open, so closed sheets don't
// listen.
import { RefObject, useEffect, useRef, useState } from "react";
import { Keyboard, Platform, ScrollViewInstance } from "react-native";

export function useKeyboardHeight(active = true): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    if (!active) return;
    const showEvt = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvt = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const a = Keyboard.addListener(showEvt, e => setHeight(e.endCoordinates.height));
    const b = Keyboard.addListener(hideEvt, () => setHeight(0));
    return () => { a.remove(); b.remove(); setHeight(0); };
  }, [active]);
  return height;
}

/**
 * For a sheet whose ScrollView ends with the note box and Save: when the
 * keyboard opens, scroll to the end so both stay in view. Put the returned
 * ref on that ScrollView.
 */
export function useScrollToEndOnKeyboard(active = true): RefObject<ScrollViewInstance | null> {
  const ref = useRef<ScrollViewInstance | null>(null);
  useEffect(() => {
    if (!active) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const sub = Keyboard.addListener("keyboardDidShow", () => {
      // After the sheet has been lifted and the list has shrunk.
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => ref.current?.scrollToEnd({ animated: true }), 80);
    });
    return () => { sub.remove(); if (timer) clearTimeout(timer); };
  }, [active]);
  return ref;
}
