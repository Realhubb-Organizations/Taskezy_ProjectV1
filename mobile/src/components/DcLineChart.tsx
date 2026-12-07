// "Performance Line Graph" — one point per day with a dashed average line,
// like the website's recharts LineChart on the Data Calling Analytics tab.
import React, { useState } from "react";
import { LayoutChangeEvent, StyleSheet, Text, View } from "react-native";
import Svg, { Circle, Line, Polyline, Text as SvgText } from "react-native-svg";
import { colors } from "../theme";

const LINE = "#6366F1"; // the website chart's colour
const H = 170;
const PAD_LEFT = 26;
const PAD_RIGHT = 8;
const PAD_TOP = 10;
const PAD_BOTTOM = 22;

export default function DcLineChart({ data }: { data: { label: string; short: string; value: number }[] }) {
  const [width, setWidth] = useState(0);
  const onLayout = (e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width);

  if (data.length === 0) return <Text style={styles.empty}>No data yet.</Text>;

  const max = Math.max(1, ...data.map(d => d.value));
  const top = Math.ceil(max / 4) * 4 || 4; // whole-number gridlines
  const avg = data.reduce((s, d) => s + d.value, 0) / data.length;
  const plotW = Math.max(0, width - PAD_LEFT - PAD_RIGHT);
  const plotH = H - PAD_TOP - PAD_BOTTOM;
  const x = (i: number) => PAD_LEFT + (data.length === 1 ? plotW / 2 : (i * plotW) / (data.length - 1));
  const y = (v: number) => PAD_TOP + plotH - (v / top) * plotH;
  const ticks = [0, top / 2, top];
  // Keep the date labels readable: at most ~6 shown.
  const every = Math.max(1, Math.ceil(data.length / 6));

  return (
    <View onLayout={onLayout} style={styles.wrap}>
      {width > 0 && (
        <Svg width={width} height={H}>
          {ticks.map(t => (
            <React.Fragment key={t}>
              <Line x1={PAD_LEFT} x2={width - PAD_RIGHT} y1={y(t)} y2={y(t)} stroke={t === 0 ? colors.border : "#EEF2F7"} strokeWidth={1} />
              <SvgText x={PAD_LEFT - 6} y={y(t) + 3} fontSize={10} fill={colors.textFaint} textAnchor="end">{String(Math.round(t))}</SvgText>
            </React.Fragment>
          ))}
          <Line x1={PAD_LEFT} x2={width - PAD_RIGHT} y1={y(avg)} y2={y(avg)} stroke={LINE} strokeDasharray="4 4" strokeWidth={1} opacity={0.6} />
          <Polyline points={data.map((d, i) => `${x(i)},${y(d.value)}`).join(" ")} fill="none" stroke={LINE} strokeWidth={2} />
          {data.map((d, i) => <Circle key={d.label} cx={x(i)} cy={y(d.value)} r={3} fill={colors.white} stroke={LINE} strokeWidth={2} />)}
          {data.map((d, i) => i % every === 0 && (
            <SvgText key={`l-${d.label}`} x={x(i)} y={H - 6} fontSize={10} fill={colors.textFaint} textAnchor="middle">{d.short}</SvgText>
          ))}
        </Svg>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { height: H, width: "100%" },
  empty: { height: H, textAlign: "center", textAlignVertical: "center", fontSize: 12, color: colors.textFaint, fontStyle: "italic" }
});
