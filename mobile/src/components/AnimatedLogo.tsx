// The website's animated TASKEZY logo (components/LogoLottie.tsx): the logo
// wipes in from the left, lifts gently, then wipes out — a 4.5 s loop — with
// a soft light sweep passing across it every 2.2 s.
import React, { useEffect, useRef } from "react";
import { Animated, Easing, Image, StyleSheet, View } from "react-native";

// Same logo at 1186 × 314 (shown at most ~180 dp wide): a third of the memory of the 1779 px original.
const LOGO = require("../../assets/taskezy-logo-1186.png");
const RATIO = 1779 / 471; // logo image width / height

export default function AnimatedLogo({ height = 48 }: { height?: number }) {
  const width = Math.round(height * RATIO);
  const reveal = useRef(new Animated.Value(0)).current; // 0..1 over 4.5 s
  const sweep = useRef(new Animated.Value(0)).current; // 0..1 over 2.2 s

  useEffect(() => {
    const loop = Animated.loop(Animated.timing(reveal, { toValue: 1, duration: 4500, easing: Easing.linear, useNativeDriver: false }));
    const shine = Animated.loop(Animated.timing(sweep, { toValue: 1, duration: 2200, easing: Easing.bezier(0.4, 0, 0.2, 1), useNativeDriver: true }));
    loop.start();
    shine.start();
    return () => { loop.stop(); shine.stop(); };
  }, [reveal, sweep]);

  // Same keyframes as the website: 0% hidden → 15% shown → 45% lifted → 60% settled → 85% shown → 95% hidden.
  const clipWidth = reveal.interpolate({ inputRange: [0, 0.15, 0.85, 0.95, 1], outputRange: [0, width, width, 0, 0] });
  const opacity = reveal.interpolate({ inputRange: [0, 0.15, 0.85, 0.95, 1], outputRange: [0, 1, 1, 0, 0] });
  const translateX = reveal.interpolate({ inputRange: [0, 0.15, 0.85, 0.95, 1], outputRange: [-20, 0, 0, 10, -20] });
  const translateY = reveal.interpolate({ inputRange: [0, 0.15, 0.45, 0.6, 1], outputRange: [0, 0, -2, 0, 0] });
  const scale = reveal.interpolate({ inputRange: [0, 0.15, 0.45, 0.6, 0.85, 0.95, 1], outputRange: [0.96, 1, 1.02, 1, 1, 0.98, 0.96] });
  // Light sweep: crosses in the first 40% of its cycle, then rests off-screen.
  const sweepX = sweep.interpolate({ inputRange: [0, 0.4, 1], outputRange: [-width * 0.7, width * 1.2, width * 1.2] });

  return (
    <View style={{ width, height }} accessibilityRole="image" accessibilityLabel="TASKEZY">
      <Animated.View style={{ width, height, opacity, transform: [{ translateX }, { translateY }, { scale }] }}>
        <Animated.View style={[styles.clip, { width: clipWidth, height }]}>
          <Image source={LOGO} style={{ width, height }} resizeMode="contain" />
          <Animated.View pointerEvents="none" style={[styles.shine, { height: height * 1.6, top: -height * 0.3, width: width * 0.25, transform: [{ translateX: sweepX }, { skewX: "-20deg" }] }]} />
        </Animated.View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  clip: { overflow: "hidden" },
  shine: { position: "absolute", left: 0, backgroundColor: "rgba(255,255,255,0.45)" }
});
