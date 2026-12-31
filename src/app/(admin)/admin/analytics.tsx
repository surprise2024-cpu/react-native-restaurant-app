import { Stack, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, View } from "react-native";

import { AppButton } from "@/components/common/app-button";
import { ThemedText } from "@/components/themed-text";
import { MaxContentWidth, Radius, Spacing } from "@/constants/theme";
import { loadAdminAnalytics } from "@/features/admin/analytics.service";
import { formatRand } from "@/features/menu/menu-model";
import { useTheme } from "@/hooks/use-theme";

type AnalyticsDays = Awaited<ReturnType<typeof loadAdminAnalytics>>["days"];
type AnalyticsState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; days: AnalyticsDays };

type BarChartProps = {
  title: string;
  days: AnalyticsDays;
  metric: "orderCount" | "paidTotalCents";
  formatValue: (value: number) => string;
};

function BarChart({ title, days, metric, formatValue }: BarChartProps) {
  const theme = useTheme();
  const maximum = Math.max(0, ...days.map((day) => day[metric]));

  return (
    <View style={[styles.chart, { backgroundColor: theme.surface }]}>
      <ThemedText type="subtitle" accessibilityRole="header">{title}</ThemedText>
      {days.map((day) => {
        const value = day[metric];
        const width = maximum === 0 ? 0 : (value / maximum) * 100;
        return (
          <View key={day.date} style={styles.row}>
            <ThemedText type="small">{day.date}</ThemedText>
            <View style={[styles.track, { backgroundColor: theme.beige }]}>
              <View style={[styles.bar, { width: `${width}%`, backgroundColor: theme.primary }]} />
            </View>
            <ThemedText type="smallBold" style={styles.value}>{formatValue(value)}</ThemedText>
          </View>
        );
      })}
    </View>
  );
}

export default function AdminAnalyticsScreen() {
  const router = useRouter();
  const theme = useTheme();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<AnalyticsState>({ status: "loading" });

  useEffect(() => {
    let active = true;

    async function load() {
      try {
        const { days } = await loadAdminAnalytics();
        if (active) setState({ status: "ready", days });
      } catch (error) {
        if (active) {
          setState({
            status: "error",
            message: error instanceof Error ? error.message : "Analytics is temporarily unavailable.",
          });
        }
      }
    }

    void load();
    return () => { active = false; };
  }, [attempt]);

  function retry() {
    setState({ status: "loading" });
    setAttempt((previous) => previous + 1);
  }

  return (
    <ScrollView style={{ backgroundColor: theme.background }} contentContainerStyle={styles.content}>
      <Stack.Screen options={{ title: "Analytics" }} />
      <AppButton title="Back to dashboard" variant="secondary" onPress={() => router.navigate("/admin")} />
      {state.status === "loading" && (
        <View style={styles.loading}>
          <ActivityIndicator color={theme.primary} />
          <ThemedText accessibilityLiveRegion="polite">Loading analytics…</ThemedText>
        </View>
      )}
      {state.status === "error" && (
        <View style={styles.status}>
          <ThemedText themeColor="error" accessibilityRole="alert">{state.message}</ThemedText>
          <AppButton title="Retry" onPress={retry} />
        </View>
      )}
      {state.status === "ready" && (
        <>
          {state.days.every((day) => day.orderCount === 0) && (
            <ThemedText>No orders in this period</ThemedText>
          )}
          <BarChart title="Daily orders" days={state.days} metric="orderCount" formatValue={String} />
          <BarChart title="Paid order value" days={state.days} metric="paidTotalCents" formatValue={formatRand} />
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    width: "100%",
    maxWidth: MaxContentWidth,
    alignSelf: "center",
    padding: Spacing.three,
    gap: Spacing.three,
  },
  loading: { alignItems: "center", gap: Spacing.two },
  status: { gap: Spacing.two },
  chart: { borderRadius: Radius.medium, padding: Spacing.compact, gap: Spacing.two },
  row: { flexDirection: "row", alignItems: "center", gap: Spacing.two },
  track: { flex: 1, maxWidth: 180, height: 10, borderRadius: Radius.pill, overflow: "hidden" },
  bar: { height: "100%", borderRadius: Radius.pill },
  value: { flexShrink: 1, textAlign: "right" },
});
