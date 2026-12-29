import { router } from "expo-router";
import { FlatList, StyleSheet, View } from "react-native";
import { useDispatch, useSelector } from "react-redux";

import { AppButton } from "@/components/common/app-button";
import { ThemedText } from "@/components/themed-text";
import { Radius, Spacing } from "@/constants/theme";
import { cartLineTotalCents, clearCart, removeCartLine, selectCanCheckout, selectCartLines,
  selectCartSubtotal, setCartQuantity, type CartLine } from "@/features/cart/cart.slice";
import { formatRand, maxQuantity } from "@/features/menu/menu-model";
import { MealImage } from "@/features/menu/menu-ui";
import { useTheme } from "@/hooks/use-theme";
import type { AppDispatch } from "@/store/store";

const optionLabels = { side: "Side", drink: "Drink", extra: "Extra", removal: "Remove" };

function CartLineCard({ line }: { line: CartLine }) {
  const dispatch = useDispatch<AppDispatch>();
  const theme = useTheme();

  return (
    <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      <MealImage url={line.imageUrl} name={line.name} />
      <ThemedText type="subtitle">{line.name}</ThemedText>
      {line.options.map((option) => (
        <ThemedText key={option.id} type="small">
          {optionLabels[option.kind]}: {option.name}
          {option.priceDeltaCents > 0 ? ` (+${formatRand(option.priceDeltaCents)})` : ""}
        </ThemedText>
      ))}
      <ThemedText>Unit price {formatRand(line.unitPriceCents)}</ThemedText>
      <View style={styles.quantity}>
        <AppButton title={`Decrease quantity of ${line.name}`} variant="secondary" disabled={line.quantity <= 1}
          onPress={() => dispatch(setCartQuantity({ id: line.id, quantity: line.quantity - 1 }))} />
        <ThemedText accessibilityLiveRegion="polite">Qty {line.quantity}</ThemedText>
        <AppButton title={`Increase quantity of ${line.name}`} variant="secondary" disabled={line.quantity >= maxQuantity}
          onPress={() => dispatch(setCartQuantity({ id: line.id, quantity: line.quantity + 1 }))} />
      </View>
      <ThemedText type="smallBold">Line total {formatRand(cartLineTotalCents(line))}</ThemedText>
      <AppButton title={`Edit customisations for ${line.name}`} variant="secondary" onPress={() => router.push({
        pathname: "/meal/[id]", params: { id: String(line.itemId), editCartItemId: line.id },
      })} />
      <AppButton title={`Remove ${line.name} from cart`} variant="secondary" onPress={() => dispatch(removeCartLine(line.id))} />
    </View>
  );
}

export default function CartScreen() {
  const dispatch = useDispatch<AppDispatch>();
  const lines = useSelector(selectCartLines);
  const subtotal = useSelector(selectCartSubtotal);
  const canCheckout = useSelector(selectCanCheckout);
  const itemCount = lines.reduce((count, line) => count + line.quantity, 0);
  const theme = useTheme();

  return (
    <FlatList
      style={{ backgroundColor: theme.background }}
      contentContainerStyle={styles.container}
      data={lines}
      keyExtractor={(line) => line.id}
      ListHeaderComponent={canCheckout ? <ThemedText type="subtitle">Cart · {itemCount} items</ThemedText> : undefined}
      renderItem={({ item }) => <CartLineCard line={item} />}
      ListEmptyComponent={<View style={styles.summary}>
        <ThemedText>Your cart is empty.</ThemedText>
        <AppButton title="Browse menu" onPress={() => router.navigate("/menu")} />
      </View>}
      ListFooterComponent={canCheckout ? <View style={styles.summary}>
        <ThemedText type="subtitle">Subtotal {formatRand(subtotal)}</ThemedText>
        <AppButton title="Clear cart" variant="secondary" onPress={() => dispatch(clearCart())} />
        <AppButton title="Continue to checkout" onPress={() => {
          if (canCheckout) router.push({ pathname: "/checkout", params: { backTo: "/cart" } });
        }} />
      </View> : undefined}
    />
  );
}

const styles = StyleSheet.create({
  container: { padding: Spacing.three, gap: Spacing.four },
  card: { borderWidth: 1, borderRadius: Radius.large, padding: Spacing.three, gap: Spacing.two },
  quantity: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: Spacing.two },
  summary: { gap: Spacing.three },
});
