import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "expo-router";
import { openAuthSessionAsync } from "expo-web-browser";
import { useEffect, useRef, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { ActivityIndicator, ScrollView, StyleSheet, View, type KeyboardTypeOptions } from "react-native";
import { useSelector, useStore } from "react-redux";
import { AppButton } from "@/components/common/app-button";
import { AppTextInput } from "@/components/common/app-text-input";
import { ThemedText } from "@/components/themed-text";
import { Spacing } from "@/constants/theme";
import { loadProfile } from "@/features/auth/profile.service";
import { cartLineTotalCents, clearConfirmedCart, selectCartLines, selectCartSubtotal } from "@/features/cart/cart.slice";
import { formatRand } from "@/features/menu/menu-model";
import { useTheme } from "@/hooks/use-theme";
import { deliverySchema, type DeliveryDetails, type OrderInput, type OrderSummary } from "@/schemas/order.schema";
import type { store as appStore } from "@/store/store";
import { CheckoutError, checkoutItems, paymentOutcome, prefillDelivery, prepareOrderRequest, runPaymentHandoff, unreadableCheckout,
  type PaymentOutcome } from "./checkout-model";
import { findPendingOrder, initializePayment, loadOrder, orderRecovery, paymentRecovery, placeOrder, verifyPayment } from "./order.service";

const fields: { name: keyof DeliveryDetails; label: string; keyboard?: KeyboardTypeOptions }[] = [
  { name: "firstName", label: "First name" },
  { name: "surname", label: "Surname" },
  { name: "email", label: "Contact email", keyboard: "email-address" },
  { name: "contactNumber", label: "Contact number", keyboard: "phone-pad" },
  { name: "deliveryAddress", label: "Delivery address" },
];
const useAppStore = useStore.withTypes<typeof appStore>();

export function CheckoutForm({ customerId }: { customerId: string }) {
  const router = useRouter();
  const theme = useTheme();
  const store = useAppStore();
  const lines = useSelector(selectCartLines);
  const subtotal = useSelector(selectCartSubtotal);
  const [attempt, setAttempt] = useState(0);
  const [profileResult, setProfileResult] = useState<{ attempt: number; loaded: boolean }>();
  const [order, setOrder] = useState<OrderSummary>();
  const [paymentOrderId, setPaymentOrderId] = useState<string | null>(null);
  const [paymentLoaded, setPaymentLoaded] = useState(false);
  const [paymentResult, setPaymentResult] = useState<PaymentOutcome>("pending");
  const [error, setError] = useState("");
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<OrderInput | "unreadable" | null>();
  const { control, handleSubmit, reset, formState: { isSubmitting } } = useForm<DeliveryDetails>({
    resolver: zodResolver(deliverySchema),
  });
  const hasItems = lines.length > 0;
  useEffect(() => {
    let active = true;
    async function recover() {
      try {
        const [savedOrder, savedPaymentId] = await Promise.all([
          orderRecovery.load(customerId).catch((failure: unknown) => {
            if (failure === unreadableCheckout) return "unreadable" as const;
            throw failure;
          }), paymentRecovery.load(customerId),
        ]);
        if (!active) return;
        setPending(savedOrder);
        if (savedPaymentId) {
          setPaymentOrderId(savedPaymentId);
          const existing = await loadOrder(savedPaymentId);
          if (!active) return;
          setOrder(existing);
          if (existing.paymentStatus === "paid") {
            setPaymentResult("paid");
            await paymentRecovery.clear(customerId);
            setPaymentOrderId(null);
          }
        }
      } catch {
        if (active) setError("Could not load the saved order or payment status.");
      } finally {
        if (active) setPaymentLoaded(true);
      }
    }
    void recover();
    return () => { active = false; };
  }, [customerId]);
  useEffect(() => {
    if (!hasItems) return;
    let active = true;
    loadProfile().then((profile) => {
      if (!active) return;
      reset(prefillDelivery(profile));
      setProfileResult({ attempt, loaded: true });
    }).catch(() => {
      if (active) setProfileResult({ attempt, loaded: false });
    });
    return () => { active = false; };
  }, [attempt, hasItems, reset]);
  async function resolveOrder(action: "submit" | "check" | "resume" | "reset", delivery?: DeliveryDetails) {
    const snapshot = store.getState().cart;
    if (submitting.current || snapshot.owner !== customerId || snapshot.lines !== lines) return;
    if (action === "submit" && (!hasItems || !delivery || pending !== null)) return;
    if (action === "reset" && pending !== "unreadable") return;
    const currentAccount = () => {
      const cart = store.getState().cart;
      return cart.owner === customerId && cart.generation === snapshot.generation;
    };
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const result = action === "reset" ? await orderRecovery.resetUnreadable(customerId)
        : action === "check"
        ? await orderRecovery.check(customerId, async (key) => {
          const existing = await findPendingOrder(key);
          if (existing) await paymentRecovery.save(customerId, existing.id);
          return existing;
        })
        : await orderRecovery.submit(customerId, delivery ? prepareOrderRequest(customerId, delivery, lines) : null, (input) => {
          if (!currentAccount()) throw new CheckoutError("Checkout account changed.");
          return placeOrder(input).then(async (created) => {
            await paymentRecovery.save(customerId, created.id);
            return created;
          });
        });
      if (currentAccount() && action === "reset") {
        setPending(null);
      } else if (currentAccount() && result) {
        if (JSON.stringify(checkoutItems(lines)) === JSON.stringify(result.input.items)) {
          store.dispatch(clearConfirmedCart(customerId, snapshot.generation, lines));
        }
        setOrder(result.result);
        try {
          await paymentRecovery.save(customerId, result.result.id);
          setPaymentOrderId(result.result.id);
          setPaymentResult("pending");
        } catch {
          setPaymentOrderId(result.result.id);
          setError("Your order was created, but payment recovery could not be saved. Keep this screen open and check your orders.");
        }
      } else if (currentAccount() && action === "check") {
        setError("No matching order was found yet. You can resume the original submission safely.");
      }
    } catch (failure) {
      if (currentAccount()) {
        setError(action === "reset" ? "Could not reset the saved checkout. Please try again."
          : failure instanceof CheckoutError ? failure.message : "The order attempt could not be checked safely.");
      }
    } finally {
      if (action !== "reset") try {
        const saved = await orderRecovery.load(customerId);
        if (currentAccount()) setPending(saved);
      } catch (failure) {
        if (currentAccount()) {
          setPending(failure === unreadableCheckout ? "unreadable" : undefined);
          setError("Could not read the saved checkout attempt.");
        }
      }
      submitting.current = false;
      setBusy(false);
    }
  }
  async function resolvePayment(action: "start" | "check") {
    if (!paymentOrderId || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const result = action === "check"
        ? paymentOutcome(await verifyPayment(paymentOrderId))
        : await runPaymentHandoff(paymentOrderId, {
          initialize: initializePayment,
          openCheckout: async (url) => {
            const browser = await openAuthSessionAsync(url, "reactnativerestaurantapp://payment-return");
            return browser.type !== "success";
          },
          verify: verifyPayment,
        });
      setPaymentResult(result);
      if (result === "paid") {
        setOrder((current) => current ? { ...current, paymentStatus: "paid" } : current);
        await paymentRecovery.clear(customerId).catch(() => undefined);
        setPaymentOrderId(null);
      }
    } catch {
      setPaymentResult("unknown");
      setError("Payment status could not be confirmed. Check it again before taking another action.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  if (!paymentLoaded) return (
    <View style={styles.content}><ActivityIndicator color={theme.primary} /><ThemedText>Checking your order…</ThemedText></View>
  );
  if (paymentOrderId) return (
    <View style={styles.content}>
      <ThemedText type="title">{paymentResult === "paid" ? "Payment confirmed" : "Order ready for payment"}</ThemedText>
      {order ? <>
        <ThemedText selectable>{order.reference}</ThemedText>
        <ThemedText>Total {formatRand(order.totalCents)}</ThemedText>
      </> : null}
      <ThemedText>Payment status: {paymentResult === "paid" ? "paid" : "unpaid"}</ThemedText>
      {paymentResult === "failed" ? <ThemedText>The payment was declined. You can check its status or continue checkout.</ThemedText> : null}
      {paymentResult === "cancelled" ? <ThemedText>Checkout was closed. The backend did not confirm payment.</ThemedText> : null}
      {paymentResult === "pending" ? <ThemedText>Payment is incomplete or awaiting confirmation.</ThemedText> : null}
      {paymentResult === "unknown" ? <ThemedText>Payment status is uncertain. Check it before continuing.</ThemedText> : null}
      {error ? <ThemedText accessibilityRole="alert">{error}</ThemedText> : null}
      {paymentResult !== "paid" ? <>
        <AppButton title="Continue to Paystack" loading={busy} disabled={busy}
          onPress={() => void resolvePayment("start")} />
        <AppButton title="Check payment status" variant="secondary" loading={busy} disabled={busy}
          onPress={() => void resolvePayment("check")} />
      </> : <AppButton title="View my orders" onPress={() => router.replace("/orders")} />}
    </View>
  );
  if (order) return (
    <View style={styles.content}>
      <ThemedText type="title">{order.paymentStatus === "paid" ? "Payment confirmed" : "Order placed"}</ThemedText>
      <ThemedText selectable>{order.reference}</ThemedText>
      <ThemedText>Confirmed total {formatRand(order.totalCents)}</ThemedText>
      <ThemedText>Payment status: {order.paymentStatus}</ThemedText>
      {order.paymentStatus === "unpaid" ? <ThemedText>
        Your order was created, but payment recovery could not be saved on this device.
      </ThemedText> : null}
      <AppButton title="View my orders" onPress={() => router.replace("/orders")} />
    </View>
  );
  if (pending === undefined || pending) return (
    <View style={styles.content}>
      <ThemedText type="title">{pending ? "Pending order" : "Checking checkout…"}</ThemedText>
      {pending === "unreadable" ? <>
        <ThemedText>The earlier order may already exist. Check order history before placing another order.</ThemedText>
        <AppButton title="View my orders" variant="secondary" disabled={busy} onPress={() => router.push("/orders")} />
        <AppButton title="Reset saved checkout" loading={busy} onPress={() => void resolveOrder("reset")} />
      </> : pending ? (
        <>
          <ThemedText>Check your orders for the original submission, or resume it with its original delivery details and prices.</ThemedText>
          <ThemedText>Original total {formatRand(pending.items.reduce((total, item) =>
            total + item.expectedUnitCents * item.quantity, 0))}</ThemedText>
          <AppButton title="Check for order" disabled={busy} onPress={() => void resolveOrder("check")} />
          <AppButton title="Resume original submission" disabled={busy} variant="secondary"
            onPress={() => void resolveOrder("resume")} />
          <AppButton title="View my orders" variant="secondary" disabled={busy} onPress={() => router.push("/orders")} />
        </>
      ) : error ? <AppButton title="Check again" disabled={busy} onPress={() => void resolveOrder("check")} />
        : <ActivityIndicator color={theme.primary} />}
      {busy ? <ActivityIndicator color={theme.primary} /> : null}
      {error ? <ThemedText accessibilityLiveRegion="polite">{error}</ThemedText> : null}
    </View>
  );
  if (!hasItems) return (
    <View style={styles.content}>
      <ThemedText type="title">Your cart is empty</ThemedText>
      <AppButton title="Browse menu" onPress={() => router.replace("/menu")} />
    </View>
  );
  if (profileResult?.attempt !== attempt) return <View style={styles.content}>
    <ActivityIndicator color={theme.primary} /><ThemedText>Loading your delivery details…</ThemedText>
  </View>;
  if (!profileResult.loaded) return (
    <View style={styles.content}>
      <ThemedText>Could not load your profile.</ThemedText>
      <AppButton title="Try again" onPress={() => setAttempt(attempt + 1)} />
    </View>
  );
  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <ThemedText type="title">Checkout</ThemedText>
      <ThemedText type="subtitle">Delivery details</ThemedText>
      {fields.map(({ name, label, keyboard }) => (
        <Controller key={name} name={name} control={control} render={({ field, fieldState }) => (
          <AppTextInput label={label} value={field.value ?? ""} onChangeText={field.onChange}
            keyboardType={keyboard} autoCapitalize={keyboard ? "none" : "sentences"}
            error={fieldState.error?.message} editable={!isSubmitting} />
        )} />
      ))}
      <ThemedText type="subtitle">Order summary</ThemedText>
      {lines.map((line) => (
        <View key={line.id} style={styles.line}>
          <ThemedText type="smallBold">{line.quantity} × {line.name} · {formatRand(cartLineTotalCents(line))}</ThemedText>
          <ThemedText type="small">{formatRand(line.unitPriceCents)} each</ThemedText>
          {line.options.map((option) => (
            <ThemedText key={option.id} type="small">
              {option.kind === "removal" ? "Remove: " : ""}{option.name}
              {option.priceDeltaCents > 0 ? ` (+${formatRand(option.priceDeltaCents)})` : ""}
            </ThemedText>
          ))}
        </View>
      ))}
      <ThemedText>Subtotal {formatRand(subtotal)}</ThemedText>
      <ThemedText>Delivery fee {formatRand(0)}</ThemedText>
      <ThemedText type="subtitle">Total {formatRand(subtotal)}</ThemedText>
      {error ? <ThemedText accessibilityLiveRegion="polite">{error}</ThemedText> : null}
      <AppButton title="Place order" loading={isSubmitting || busy}
        onPress={() => void handleSubmit((delivery) => resolveOrder("submit", delivery))()} />
    </ScrollView>
  );
}
const styles = StyleSheet.create({
  content: { padding: Spacing.four, gap: Spacing.three },
  line: { gap: Spacing.two },
});
