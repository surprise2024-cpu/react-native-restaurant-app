import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { Redirect, type Href, useLocalSearchParams } from "expo-router";

import { ThemedText } from "@/components/themed-text";
import { CheckoutForm } from "@/features/orders/checkout-form";
import { Spacing } from "@/constants/theme";
import { useAuthSession } from "@/hooks/use-auth-session";
import { useTheme } from "@/hooks/use-theme";

const customerBackRoutes = ["/home", "/menu", "/cart", "/orders", "/profile"] as const;

export default function CheckoutScreen() {
  const { user, isAuthenticated, isLoading, error, refreshSession } = useAuthSession();
  const { backTo } = useLocalSearchParams<{ backTo?: string }>();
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

  if (!isAuthenticated || !user) {
    const loginRoute = {
      pathname: "/login",
      params: {
        returnTo: "/checkout",
        ...(customerBackRoutes.includes(backTo as (typeof customerBackRoutes)[number])
          ? { backTo }
          : {}),
      },
    } as Href;
    return <Redirect href={loginRoute} />;
  }

  return <CheckoutForm key={user.id} customerId={user.id} />;
}

const styles = StyleSheet.create({
  status: { flex: 1, alignItems: "center", justifyContent: "center", gap: Spacing.three },
});
