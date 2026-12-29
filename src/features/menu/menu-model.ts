export type MenuCategory = { id: number; slug: string; name: string };
export type MenuItem = {
  id: number; slug: string; name: string; description: string;
  imageUrl: string | null; priceCents: number; category: MenuCategory;
};
export type MenuOption = { id: number; name: string; priceDeltaCents: number };
export type MenuGroup = {
  id: number; name: string; kind: "side" | "drink" | "extra" | "removal";
  minSelections: number; maxSelections: number; options: MenuOption[];
};
export type MenuDetail = MenuItem & { optionGroups: MenuGroup[] };
export type Choices = Record<number, number[]>;
export const maxQuantity = 99;

export function toggleOption(group: MenuGroup, selected: number[], optionId: number) {
  if (selected.includes(optionId)) return selected.filter((id) => id !== optionId);
  if (!group.options.some((option) => option.id === optionId)) return selected;
  if (group.maxSelections === 1) return [optionId];
  return selected.length < group.maxSelections ? [...selected, optionId] : selected;
}

export function mealSummary(item: MenuDetail, choices: Choices, quantity: number) {
  let extrasCents = 0;
  const validGroups = item.optionGroups.every((group) => {
    const ids = choices[group.id] ?? [];
    return ids.length >= group.minSelections && ids.length <= group.maxSelections &&
      new Set(ids).size === ids.length &&
      ids.every((id) => group.options.some((option) => option.id === id));
  });
  for (const group of item.optionGroups) {
    if (group.kind === "removal") continue;
    for (const option of group.options) {
      if (choices[group.id]?.includes(option.id)) extrasCents += option.priceDeltaCents;
    }
  }
  const unitCents = item.priceCents + extrasCents;
  return {
    extrasCents, unitCents, totalCents: unitCents * quantity,
    valid: validGroups && Number.isInteger(quantity) && quantity >= 1 && quantity <= maxQuantity &&
      Object.keys(choices).every((id) => item.optionGroups.some((group) => String(group.id) === id)),
  };
}

export function buildMealSelection(item: MenuDetail, choices: Choices, quantity: number) {
  const summary = mealSummary(item, choices, quantity);
  if (!summary.valid) return null;
  return { itemId: item.id, quantity, optionIds: Object.values(choices).flat() };
}

export function formatRand(cents: number) {
  return new Intl.NumberFormat("en-ZA", { style: "currency", currency: "ZAR" }).format(cents / 100);
}
