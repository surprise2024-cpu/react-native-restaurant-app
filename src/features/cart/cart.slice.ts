import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import { buildMealSelection, maxQuantity, mealSummary,
  type Choices, type MenuDetail, type MenuGroup, type MenuOption } from "../menu/menu-model";
import type { AppDispatch, RootState } from "../../store/store";

export type CartOption = MenuOption & { kind: MenuGroup["kind"] };
export type CartLine = {
  id: string;
  itemId: number;
  name: string;
  imageUrl: string | null;
  basePriceCents: number;
  unitPriceCents: number;
  options: CartOption[];
  quantity: number;
};

const initialState: { lines: CartLine[]; owner: string | null; generation: number } = {
  lines: [], owner: null, generation: 0,
};
const validQuantity = (quantity: number) =>
  Number.isInteger(quantity) && quantity >= 1 && quantity <= maxQuantity;

const slice = createSlice({
  name: "cart",
  initialState,
  reducers: {
    addLine(state, { payload }: PayloadAction<CartLine>) {
      const existing = state.lines.find((line) => line.id === payload.id);
      if (!validQuantity(payload.quantity)) return;
      if (!existing) state.lines.push(payload);
      else if (validQuantity(existing.quantity + payload.quantity)) existing.quantity += payload.quantity;
    },
    updateLine(state, { payload }: PayloadAction<CartLine>) {
      const index = state.lines.findIndex((line) => line.id === payload.id);
      if (index >= 0 && validQuantity(payload.quantity)) state.lines[index] = payload;
    },
    setCartQuantity(state, { payload }: PayloadAction<{ id: string; quantity: number }>) {
      const line = state.lines.find((item) => item.id === payload.id);
      if (line && validQuantity(payload.quantity)) line.quantity = payload.quantity;
    },
    removeCartLine(state, { payload }: PayloadAction<string>) {
      state.lines = state.lines.filter((line) => line.id !== payload);
    },
    clearCart(state) {
      state.lines = [];
    },
    invalidateCartCallbacks(state) {
      state.generation += 1;
    },
    setCartOwner(state, { payload }: PayloadAction<string | null>) {
      if (state.owner === payload) return;
      if (state.owner !== null) state.lines = [];
      state.owner = payload;
      state.generation += 1;
    },
  },
});

export function addMealToCart(item: MenuDetail, choices: Choices, quantity: number) {
  return (dispatch: AppDispatch, getState: () => RootState) => {
    const selection = buildMealSelection(item, choices, quantity);
    if (!selection) return false;
    const optionIds = [...selection.optionIds].sort((a, b) => a - b);
    const id = `${item.id}:${optionIds.join(",")}`;
    const existing = getState().cart.lines.find((line) => line.itemId === item.id &&
      line.options.map((option) => option.id).sort((a, b) => a - b).join(",") === optionIds.join(","));
    if (!validQuantity((existing?.quantity ?? 0) + quantity)) return false;

    const options = selectedCartOptions(item, choices);
    dispatch(slice.actions.addLine({
      id: existing?.id ?? id, itemId: item.id, name: item.name, imageUrl: item.imageUrl,
      basePriceCents: item.priceCents, unitPriceCents: mealSummary(item, choices, quantity).unitCents,
      options, quantity,
    }));
    return true;
  };
}

export function updateMealInCart(id: string, item: MenuDetail, choices: Choices, quantity: number) {
  return (dispatch: AppDispatch, getState: () => RootState) => {
    const current = getState().cart.lines.find((line) => line.id === id);
    const selection = buildMealSelection(item, choices, quantity);
    if (!current || current.itemId !== item.id || !selection) return false;
    dispatch(slice.actions.updateLine({
      id: current.id, itemId: item.id, name: item.name, imageUrl: item.imageUrl,
      basePriceCents: item.priceCents, unitPriceCents: mealSummary(item, choices, quantity).unitCents,
      options: selectedCartOptions(item, choices), quantity,
    }));
    return true;
  };
}

function selectedCartOptions(item: MenuDetail, choices: Choices): CartOption[] {
  return item.optionGroups.flatMap((group) => group.options
    .filter((option) => choices[group.id]?.includes(option.id))
    .map((option) => ({ ...option, kind: group.kind,
      priceDeltaCents: group.kind === "removal" ? 0 : option.priceDeltaCents })));
}

export const cartLineTotalCents = (line: CartLine) => line.unitPriceCents * line.quantity;
export const selectCartLines = (state: RootState) => state.cart.lines;
export const selectCartSubtotal = (state: RootState) =>
  selectCartLines(state).reduce((total, line) => total + cartLineTotalCents(line), 0);
export const selectCanCheckout = (state: RootState) => selectCartLines(state).length > 0;
export const { setCartQuantity, removeCartLine, clearCart, setCartOwner, invalidateCartCallbacks } = slice.actions;
export const cartReducer = slice.reducer;

export function clearConfirmedCart(account: string, generation: number, submittedLines: CartLine[]) {
  return (dispatch: AppDispatch, getState: () => RootState) => {
    const { owner, generation: current, lines } = getState().cart;
    if (account === owner && generation === current && submittedLines === lines) dispatch(clearCart());
  };
}
