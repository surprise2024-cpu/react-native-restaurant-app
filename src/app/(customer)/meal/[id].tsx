import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { useDispatch, useSelector, useStore } from "react-redux";
import { ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { AppButton } from "@/components/common/app-button";
import { ThemedText } from "@/components/themed-text";
import { Spacing } from "@/constants/theme";
import { addMealToCart, selectCartLines, updateMealInCart, type CartLine } from "@/features/cart/cart.slice";
import { buildMealSelection, formatRand, maxQuantity, mealSummary, toggleOption,
  type Choices, type MenuDetail } from "@/features/menu/menu-model";
import { loadMeal } from "@/features/menu/menu.service";
import { MealImage, MenuStatus } from "@/features/menu/menu-ui";
import { useMenuRequest } from "@/features/menu/use-menu-request";
import { useTheme } from "@/hooks/use-theme";
import type { AppDispatch, RootState } from "@/store/store";

const kindLabels = { side: "Side", drink: "Drink", extra: "Extras", removal: "Ingredient removals" };

function MealForm({ item, editLine }: { item: MenuDetail; editLine?: CartLine }) {
  const [choices, setChoices] = useState<Choices>(() => editLine ? Object.fromEntries(item.optionGroups.map((group) => [
    group.id, group.options.filter((option) => editLine.options.some((selected) => selected.id === option.id))
      .map((option) => option.id),
  ])) : {});
  const [quantity, setQuantity] = useState(editLine?.quantity ?? 1);
  const [feedback, setFeedback] = useState<"added" | "limit" | "full" | null>(null);
  const dispatch = useDispatch<AppDispatch>();
  const store = useStore<RootState>();
  const summary = mealSummary(item, choices, quantity);

  function changeQuantity(delta: number) {
    setFeedback(null);
    setQuantity((current) => Math.max(1, Math.min(maxQuantity, current + delta)));
  }

  return <>
    <ThemedText type="title">{item.name}</ThemedText>
    <MealImage url={item.imageUrl} name={item.name} slug={item.slug} />
    <ThemedText>{item.description}</ThemedText>
    <ThemedText>Base price {formatRand(item.priceCents)}</ThemedText>
    {item.optionGroups.map((group) => {
      const selected = choices[group.id] ?? [];
      return <View key={group.id} style={styles.group}>
        <ThemedText type="subtitle">{group.name}</ThemedText>
        <ThemedText type="small">
          {kindLabels[group.kind]} · {group.minSelections > 0 ? "Required" : "Optional"} · Choose {group.minSelections}–{group.maxSelections} · {selected.length} selected
        </ThemedText>
        {group.options.length === 0 ? <ThemedText>No options available.</ThemedText> : null}
        {group.options.map((option) => {
          const active = selected.includes(option.id);
          const price = group.kind !== "removal" && option.priceDeltaCents > 0
            ? ` (+${formatRand(option.priceDeltaCents)})` : "";
          return <AppButton key={option.id} title={`${active ? "Selected: " : ""}${option.name}${price}`}
            variant={active ? "primary" : "secondary"}
            selected={active}
            disabled={!active && group.maxSelections > 1 && selected.length >= group.maxSelections}
            onPress={() => {
              setFeedback(null);
              setChoices((current) => ({
                ...current, [group.id]: toggleOption(group, current[group.id] ?? [], option.id),
              }));
            }} />;
        })}
      </View>;
    })}
    <View style={styles.quantity}>
      <AppButton title="−" accessibilityLabel="Decrease quantity" variant="secondary"
        disabled={quantity === 1} onPress={() => changeQuantity(-1)} />
      <ThemedText accessibilityLiveRegion="polite">Quantity {quantity}</ThemedText>
      <AppButton title="+" accessibilityLabel="Increase quantity" variant="secondary"
        disabled={quantity === maxQuantity} onPress={() => changeQuantity(1)} />
    </View>
    <ThemedText>Options {formatRand(summary.extrasCents)} · Unit price {formatRand(summary.unitCents)}</ThemedText>
    <ThemedText type="subtitle">Total {formatRand(summary.totalCents)}</ThemedText>
    {!summary.valid ? <ThemedText>Complete the required selections to continue.</ThemedText> : null}
    <AppButton title={editLine ? "Save changes" : "Add to cart"} disabled={!summary.valid} onPress={() => {
      const saved = editLine
        ? dispatch(updateMealInCart(editLine.id, item, choices, quantity))
        : dispatch(addMealToCart(item, choices, quantity));
      if (saved) {
        if (editLine) router.replace("/cart");
        else setFeedback("added");
        return;
      }

      const selection = editLine ? null : buildMealSelection(item, choices, quantity);
      if (selection) {
        const lines = selectCartLines(store.getState());
        // Match the cart reducer's configuration identity when explaining a rejected add.
        const id = `${selection.itemId}:${selection.optionIds.sort((a, b) => a - b).join(",")}`;
        if (lines.length >= 100 && !lines.some((line) => line.id === id)) {
          setFeedback("full");
          return;
        }
      }
      setFeedback("limit");
    }} />
    {feedback === "added" ? <>
      <ThemedText accessibilityLiveRegion="polite">Meal added to cart.</ThemedText>
      <AppButton title="View cart" onPress={() => router.replace("/cart")} />
      <AppButton title="Continue browsing" variant="secondary" onPress={() => router.replace("/menu")} />
    </> : feedback === "full" ? (
      <ThemedText accessibilityRole="alert">
        Your cart is full. Remove an existing meal configuration before adding another.
      </ThemedText>
    ) : feedback === "limit" ? (
      <ThemedText accessibilityRole="alert">This cart line can contain at most {maxQuantity} meals.</ThemedText>
    ) : null}
  </>;
}

export default function MealScreen() {
  const { id, editCartItemId } = useLocalSearchParams<{ id: string; editCartItemId?: string }>();
  const cartLines = useSelector(selectCartLines);
  const editLine = editCartItemId ? cartLines.find((line) => line.id === editCartItemId && line.itemId === Number(id)) : undefined;
  const theme = useTheme();
  const fetchMeal = useCallback((signal: AbortSignal) => loadMeal(id ?? "", signal), [id]);
  const meal = useMenuRequest(fetchMeal);
  return <SafeAreaView style={[styles.screen, { backgroundColor: theme.background }]}>
    <ScrollView contentContainerStyle={styles.content}>
      <AppButton title={editCartItemId ? "Cancel editing" : "Back to menu"} variant="secondary"
        onPress={() => editCartItemId ? router.replace("/cart") : router.canGoBack() ? router.back() : router.replace("/menu")} />
      {editCartItemId && !editLine ? <ThemedText accessibilityRole="alert">This cart item could not be found.</ThemedText> : null}
      <MenuStatus {...meal} />
      {meal.data && (!editCartItemId || editLine) ?
        <MealForm key={`${meal.data.id}:${editLine?.id ?? "new"}`} item={meal.data} editLine={editLine} /> : null}
    </ScrollView>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: Spacing.three, gap: Spacing.three },
  group: { gap: Spacing.two },
  quantity: { flexDirection: "row", alignItems: "center", gap: Spacing.two },
});
