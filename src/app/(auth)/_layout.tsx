import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { Redirect, Stack, type Href, useLocalSearchParams } from "expo-router";

import { ThemedText } from "@/components/themed-text";
import { useAuthSession } from "@/hooks/use-auth-session";
import { useTheme } from "@/hooks/use-theme";

export default function AuthLayout() {
  const { isAuthenticated, isLoading, error, refreshSession } = useAuthSession();
  const { returnTo } = useLocalSearchParams<{ returnTo?: string }>();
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

  if (isAuthenticated) {
    const destination = returnTo === "/checkout" ? "/checkout" : "/home";
    return <Redirect href={destination as Href} />;
  }

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        animation: "slide_from_right",
      }}
    />
  );
}

const styles = StyleSheet.create({
  status: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12 },
});
