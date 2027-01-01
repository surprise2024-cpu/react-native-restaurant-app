import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, View } from "react-native";

import { AppButton } from "@/components/common/app-button";
import { ThemedText } from "@/components/themed-text";
import { MaxContentWidth, Radius, Spacing } from "@/constants/theme";
import {
  loadAdminOrder, loadAdminOrders, type AdminOrderDetail, type AdminOrderSummary,
} from "@/features/admin/orders.service";
import { formatRand } from "@/features/menu/menu-model";
import { useTheme } from "@/hooks/use-theme";

const orderDate = new Intl.DateTimeFormat("en-ZA", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Johannesburg",
});

function LoadingOrders({ message }: { message: string }) {
  const theme = useTheme();
  return (
    <View style={styles.loading}>
      <ActivityIndicator color={theme.primary} />
      <ThemedText accessibilityLiveRegion="polite">{message}</ThemedText>
    </View>
  );
}

function OrderOverview({ order }: { order: AdminOrderSummary }) {
  return (
    <>
      <ThemedText type="smallBold" accessibilityRole="header">{order.reference}</ThemedText>
      <ThemedText>{order.customer.name} · {order.customer.email}</ThemedText>
      <ThemedText>{orderDate.format(new Date(order.createdAt))}</ThemedText>
      <ThemedText>Total: {formatRand(order.totalCents)}</ThemedText>
      <ThemedText>Payment: {order.paymentStatus === "paid" ? "Paid" : "Unpaid"}</ThemedText>
      <ThemedText>Fulfillment: Placed</ThemedText>
    </>
  );
}

function OrderDetails({ id, onBack }: { id: string; onBack: () => void }) {
  const theme = useTheme();
  const [order, setOrder] = useState<AdminOrderDetail | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const request = new AbortController();

    async function load() {
      try {
        const details = await loadAdminOrder(id, request.signal);
        if (!request.signal.aborted) setOrder(details);
      } catch (error) {
        if (!request.signal.aborted) {
          setError(error instanceof Error ? error.message : "Could not load the order details.");
        }
      }
    }

    void load();
    return () => request.abort();
  }, [id, attempt]);

  return (
    <>
      <AppButton title="Back to order list" variant="secondary" onPress={onBack} />
      {error ? (
        <>
          <ThemedText themeColor="error" accessibilityRole="alert">{error}</ThemedText>
          <AppButton title="Retry order details" onPress={() => {
            setError("");
            setAttempt((previous) => previous + 1);
          }} />
        </>
      ) : !order ? (
        <LoadingOrders message="Loading order details…" />
      ) : (
        <>
          <View style={[styles.card, { backgroundColor: theme.surface }]}>
            <OrderOverview order={order} />
            <ThemedText>Subtotal: {formatRand(order.subtotalCents)}</ThemedText>
            <ThemedText>Delivery fee: {formatRand(order.deliveryFeeCents)}</ThemedText>
          </View>
          <View style={[styles.card, { backgroundColor: theme.surface }]}>
            <ThemedText type="smallBold" accessibilityRole="header">Saved delivery details</ThemedText>
            <ThemedText>{order.delivery.firstName} {order.delivery.surname}</ThemedText>
            <ThemedText>{order.delivery.email}</ThemedText>
            <ThemedText>{order.delivery.contactNumber}</ThemedText>
            <ThemedText>{order.delivery.deliveryAddress}</ThemedText>
          </View>
          <ThemedText type="subtitle" accessibilityRole="header">Order items</ThemedText>
          {order.items.length === 0 && <ThemedText>No saved items for this order.</ThemedText>}
          {order.items.map((item, index) => (
            <View key={index} style={[styles.card, { backgroundColor: theme.surface }]}>
              <ThemedText type="smallBold">{item.name} × {item.quantity}</ThemedText>
              <ThemedText>Base price: {formatRand(item.basePriceCents)}</ThemedText>
              <ThemedText>Unit price: {formatRand(item.unitPriceCents)}</ThemedText>
              <ThemedText>Line total: {formatRand(item.lineTotalCents)}</ThemedText>
              <ThemedText type="smallBold">Saved customisations</ThemedText>
              {item.options.length === 0 && <ThemedText>None</ThemedText>}
              {item.options.map((option) => (
                <ThemedText key={option.id} type="small">
                  {option.name} ({option.kind}) · {formatRand(option.priceDeltaCents)}
                </ThemedText>
              ))}
            </View>
          ))}
        </>
      )}
    </>
  );
}

export default function AdminOrdersScreen() {
  const theme = useTheme();
  const router = useRouter();
  const [orders, setOrders] = useState<AdminOrderSummary[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const request = new AbortController();

    async function load() {
      try {
        const result = await loadAdminOrders(request.signal);
        if (!request.signal.aborted) setOrders(result);
      } catch (error) {
        if (!request.signal.aborted) {
          setError(error instanceof Error ? error.message : "Could not load order history.");
        }
      }
    }

    void load();
    return () => request.abort();
  }, [attempt]);

  return (
    <ScrollView
      key={selectedId ?? "list"}
      style={{ backgroundColor: theme.background }}
      contentContainerStyle={styles.content}
    >
      {selectedId ? (
        <OrderDetails id={selectedId} onBack={() => setSelectedId(null)} />
      ) : (
        <>
          <AppButton title="Back to dashboard" variant="secondary" onPress={() => router.navigate("/admin")} />
          {error ? (
            <>
              <ThemedText themeColor="error" accessibilityRole="alert">{error}</ThemedText>
              <AppButton title="Retry order history" onPress={() => {
                setError("");
                setAttempt((previous) => previous + 1);
              }} />
            </>
          ) : !orders ? (
            <LoadingOrders message="Loading order history…" />
          ) : orders.length === 0 ? (
            <ThemedText>No orders yet.</ThemedText>
          ) : (
            orders.map((order) => (
              <View key={order.id} style={[styles.card, { backgroundColor: theme.surface }]}>
                <OrderOverview order={order} />
                <AppButton
                  title="View order"
                  accessibilityLabel={`View order ${order.reference}`}
                  variant="secondary"
                  onPress={() => setSelectedId(order.id)}
                />
              </View>
            ))
          )}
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
  card: { borderRadius: Radius.medium, padding: Spacing.three, gap: Spacing.two },
  loading: { alignItems: "center", gap: Spacing.two },
});
