// Sticky card headings (website .sticky-card-head, Reports Bug 6): while you
// scroll through a card, its heading stays pinned at the top of the page; once
// the card has scrolled past, it lets go and the next card's heading takes over.
//
//   <StickyScrollView>            — the page's vertical ScrollView (drop-in)
//     <StickyCard head={<Title/>}> — a card whose head pins inside its own card
//
// The head is moved down with the scroll (translateY, native driver), clamped
// to its own card, so it never leaves the card it belongs to. Outside a
// StickyScrollView a StickyCard is just a plain card (head, then body).
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Animated, LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent, ScrollViewProps, StyleProp, View, ViewStyle } from "react-native";

interface StickyCtx {
  scrollY: Animated.Value;
  /** The scroll content view, measured against (read only in effects / layout callbacks). */
  getContent: () => React.ComponentRef<typeof View> | null;
  /** Bumped when the page's content changes size, so cards measure again. */
  layoutVersion: number;
}
const Ctx = createContext<StickyCtx | null>(null);

export const StickyScrollView = React.forwardRef<React.ComponentRef<typeof Animated.ScrollView>, ScrollViewProps & { children?: React.ReactNode }>(
  function StickyScrollView({ children, onScroll, onContentSizeChange, contentContainerStyle, ...rest }, ref) {
    const [scrollY] = useState(() => new Animated.Value(0));
    const contentRef = useRef<React.ComponentRef<typeof View>>(null);
    const [layoutVersion, setLayoutVersion] = useState(0);
    const handleScroll = useMemo(
      () => Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], {
        useNativeDriver: true,
        listener: onScroll ? (e: NativeSyntheticEvent<NativeScrollEvent>) => onScroll(e) : undefined
      }),
      [scrollY, onScroll]
    );
    const getContent = useCallback(() => contentRef.current, []);
    const ctx = useMemo(() => ({ scrollY, getContent, layoutVersion }), [scrollY, getContent, layoutVersion]);
    return (
      <Animated.ScrollView
        ref={ref}
        {...rest}
        scrollEventThrottle={16}
        onScroll={handleScroll}
        onContentSizeChange={(w, h) => { setLayoutVersion(v => v + 1); onContentSizeChange?.(w, h); }}
      >
        {/* The page's content style goes on this inner view, so its gap / padding still apply to the cards. */}
        <View ref={contentRef} collapsable={false} style={contentContainerStyle}>
          <Ctx.Provider value={ctx}>{children}</Ctx.Provider>
        </View>
      </Animated.ScrollView>
    );
  }
);

export function StickyCard({ head, children, style }: { head: React.ReactNode; children?: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const ctx = useContext(Ctx);
  const getContent = ctx?.getContent;
  const cardRef = useRef<React.ComponentRef<typeof View>>(null);
  const [cardY, setCardY] = useState<number | null>(null);
  const [cardH, setCardH] = useState(0);
  const [headH, setHeadH] = useState(0);

  const measure = useCallback(() => {
    const content = getContent?.();
    const card = cardRef.current;
    if (!content || !card) return;
    card.measureLayout(content, (_x: number, y: number, _w: number, h: number) => { setCardY(y); setCardH(h); }, () => {});
  }, [getContent]);
  useEffect(() => { measure(); }, [measure, ctx?.layoutVersion]);

  const translateY = useMemo(() => {
    if (!ctx || cardY == null || cardH <= headH) return null;
    const travel = cardH - headH;
    return ctx.scrollY.interpolate({ inputRange: [cardY, cardY + travel], outputRange: [0, travel], extrapolate: "clamp" });
  }, [ctx, cardY, cardH, headH]);

  if (head == null || head === false) return <View style={style}>{children}</View>;
  return (
    <View ref={cardRef} collapsable={false} style={style} onLayout={measure}>
      <Animated.View
        onLayout={(e: LayoutChangeEvent) => setHeadH(e.nativeEvent.layout.height)}
        style={translateY ? { zIndex: 20, backgroundColor: "#FFFFFF", transform: [{ translateY }] } : null}
      >
        {head}
      </Animated.View>
      {children}
    </View>
  );
}
