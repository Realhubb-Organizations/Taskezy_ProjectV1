// Android back button, one place. App's single hardwareBackPress listener
// asks this registry first: the newest registered handler wins (a drill-down
// list, select mode, a details view), and only when none is registered does
// App close the inner screen / go back to the Dashboard. Sheets in a Modal
// get back from the Modal itself (onRequestClose), so they don't need this.
//
// Main pages stay mounted (hidden) under inner screens, so a handler only
// counts while its page is on screen: App wraps each page in
// <BackScope.Provider value={visible}> and useBackHandler only registers while
// that is true.
import { createContext, useContext, useEffect, useRef } from "react";

type Handler = () => boolean | void;
const stack: Handler[] = [];

export function pushBackHandler(handler: Handler): () => void {
  stack.push(handler);
  return () => popBackHandler(handler);
}

export function popBackHandler(handler: Handler): void {
  const i = stack.lastIndexOf(handler);
  if (i >= 0) stack.splice(i, 1);
}

/** Runs the newest handler; true when one took the press (returning false passes it on). */
export function runBackHandlers(): boolean {
  for (let i = stack.length - 1; i >= 0; i--) {
    if (stack[i]() !== false) return true;
  }
  return false;
}

/** Is this part of the app on screen? (false for a page hidden under an inner screen) */
export const BackScope = createContext(true);

/** While `enabled` (and the page is on screen), Android back calls `handler` instead of App's. */
export function useBackHandler(enabled: boolean, handler: () => void): void {
  const visible = useContext(BackScope);
  const ref = useRef(handler);
  useEffect(() => { ref.current = handler; });
  useEffect(() => {
    if (!enabled || !visible) return;
    return pushBackHandler(() => { ref.current(); return true; });
  }, [enabled, visible]);
}
