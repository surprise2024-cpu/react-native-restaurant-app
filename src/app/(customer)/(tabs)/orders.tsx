import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, View } from "react-native";

import { AppButton } from "@/components/common/app-button";
import { ThemedText } from "@/components/themed-text";
import { Spacing } from "@/constants/theme";
import { formatRand } from "@/features/menu/menu-model";
import { loadOrder, loadOrders, orderRecovery } from "@/features/orders/order.service";
import { useAuthSession } from "@/hooks/use-auth-session";
import { useTheme } from "@/hooks/use-theme";

function useOrdersResource<T>(load: () => Promise<T>) {
  const [result, setResult] = useState<{ attempt: number } & ({ data: T } | { error: true })>();
  const [attempt, setAttempt] = useState(0);
  useFocusEffect(useCallback(() => {
    let active = true;
    setResult(undefined);
    load().then((data) => {
      if (active) setResult({ attempt, data });
    }).catch(() => {
      if (active) setResult({ attempt, error: true });
    });
    return () => { active = false; };
  }, [load, attempt]));
  return { result: result?.attempt === attempt ? result : undefined, retry: () => setAttempt(attempt + 1) };
}

function OrdersLoading() {
  const theme = useTheme();
  return <ActivityIndicator accessibilityLabel="Loading orders" color={theme.primary} />;
}

function OrderDetails({ id, back }: { id: string; back: () => void }) {
  const load = useCallback(() => loadOrder(id), [id]);
  const { result, retry } = useOrdersResource(load);
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <AppButton title="Back to orders" onPress={back} variant="secondary" />
      {!result ? <OrdersLoading /> : "error" in result ? (
        <>
          <ThemedText>Could not load this order.</ThemedText>
          <AppButton title="Try again" onPress={retry} />
        </>
      ) : (
        <>
          <ThemedText type="subtitle">Order {result.data.reference}</ThemedText>
          <ThemedText>{result.data.fulfillmentStatus} · {result.data.paymentStatus}</ThemedText>
          <ThemedText>{result.data.delivery.firstName} {result.data.delivery.surname}</ThemedText>
          <ThemedText>{result.data.delivery.deliveryAddress}</ThemedText>
          <ThemedText>{result.data.delivery.contactNumber} · {result.data.delivery.email}</ThemedText>
          {result.data.items.map((item, index) => (
            <View key={index} style={styles.line}>
              <ThemedText type="smallBold">{item.quantity} × {item.name} · {formatRand(item.lineTotalCents)}</ThemedText>
              <ThemedText type="small">{formatRand(item.unitPriceCents)} each</ThemedText>
              {item.options.map((option) => (
                <ThemedText type="small" key={option.id}>
                  {option.kind === "removal" ? "Remove: " : ""}{option.name}
                  {option.priceDeltaCents > 0 ? ` (+${formatRand(option.priceDeltaCents)})` : ""}
                </ThemedText>
              ))}
            </View>
          ))}
          <ThemedText>Subtotal {formatRand(result.data.subtotalCents)}</ThemedText>
          <ThemedText>Delivery fee {formatRand(result.data.deliveryFeeCents)}</ThemedText>
          <ThemedText type="subtitle">Total {formatRand(result.data.totalCents)}</ThemedText>
        </>
      )}
    </ScrollView>
  );
}

function OrderHistory({ customerId }: { customerId: string }) {
  const router = useRouter();
  const { result, retry } = useOrdersResource(loadOrders);
  const loadPending = useCallback(() => orderRecovery.load(customerId), [customerId]);
  const { result: pending, retry: retryPending } = useOrdersResource(loadPending);
  const [selected, setSelected] = useState<string>();
  const theme = useTheme();
  if (selected) return <OrderDetails key={selected} id={selected} back={() => setSelected(undefined)} />;
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <ThemedText type="title">Orders</ThemedText>
      {!pending ? (
        <View style={styles.pendingState}>
          <ActivityIndicator accessibilityLabel="Checking for a pending order" color={theme.primary} />
          <ThemedText type="small">Checking for a pending order…</ThemedText>
        </View>
      ) : "error" in pending ? (
        <View style={styles.pendingState}>
          <ThemedText>Could not check for a pending order.</ThemedText>
          <AppButton title="Retry pending order check" variant="secondary" onPress={retryPending} />
        </View>
      ) : pending.data ? (
        <AppButton title="Resolve pending order" variant="secondary" onPress={() => router.push("/checkout")} />
      ) : null}
      {!result ? <OrdersLoading /> : "error" in result ? (
        <>
          <ThemedText>Could not load your orders.</ThemedText>
          <AppButton title="Try again" onPress={retry} />
        </>
      ) : !result.data.orders.length ? <ThemedText>You have no orders yet.</ThemedText> : (
        result.data.orders.map((order) => (
          <View key={order.id} style={styles.line}>
            <ThemedText type="smallBold">{order.reference}</ThemedText>
            <ThemedText>{new Date(order.createdAt).toLocaleDateString()} · {formatRand(order.totalCents)}</ThemedText>
            <ThemedText>{order.fulfillmentStatus} · {order.paymentStatus}</ThemedText>
            <AppButton
              title="View order"
              accessibilityLabel={`View order ${order.reference}`}
              variant="secondary"
              onPress={() => setSelected(order.id)}
            />
          </View>
        ))
      )}
    </ScrollView>
  );
}

export default function OrdersScreen() {
  const router = useRouter();
  const session = useAuthSession();
  if (session.user && session.isAuthenticated && !session.error && !session.isLoading) {
    return <OrderHistory key={session.user.id} customerId={session.user.id} />;
  }
  return (
    <View style={styles.content}>
      <ThemedText type="title">Orders</ThemedText>
      {session.isLoading ? <OrdersLoading /> : session.error ? (
        <>
          <ThemedText>Could not verify your session.</ThemedText>
          <AppButton title="Try again" onPress={() => void session.refreshSession()} />
        </>
      ) : (
        <>
          <ThemedText>Sign in to view your orders.</ThemedText>
          <AppButton title="Sign in" onPress={() => router.push("/login")} />
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: Spacing.four, gap: Spacing.three },
  line: { gap: Spacing.two, paddingBottom: Spacing.three },
  pendingState: { gap: Spacing.two },
});
