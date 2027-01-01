import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { Redirect, Stack, type Href } from "expo-router";

import { ThemedText } from "@/components/themed-text";
import { useAuthSession } from "@/hooks/use-auth-session";
import { useTheme } from "@/hooks/use-theme";

export default function AdminLayout() {
  const { user, isAuthenticated, isLoading, error, refreshSession } = useAuthSession();
  const theme = useTheme();

  if (isLoading) {
    return (
      <View style={styles.status}>
        <ActivityIndicator color={theme.primary} />
        <ThemedText type="small">Checking your session…</ThemedText>
      </View>
    );
  }

  if (error) {
    return (
      <View style={styles.status}>
        <ThemedText type="small">We could not verify your session.</ThemedText>
        <Pressable accessibilityRole="button" onPress={() => void refreshSession()}>
          <ThemedText type="linkPrimary">Try again</ThemedText>
        </Pressable>
      </View>
    );
  }

  if (!isAuthenticated) return <Redirect href={"/login" as Href} />;
  if (user?.role !== "admin") return <Redirect href="/home" />;

  return (
    <Stack>
      <Stack.Screen name="index" options={{ title: "Admin Dashboard" }} />
      <Stack.Screen name="restaurant" options={{ title: "Restaurant Information" }} />
      <Stack.Screen name="menu" options={{ title: "Food Management" }} />
      <Stack.Screen name="orders" options={{ title: "Order History" }} />
      <Stack.Screen name="analytics" options={{ title: "Analytics" }} />
    </Stack>
  );
}

const styles = StyleSheet.create({
  status: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12 },
});
