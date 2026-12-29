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
const maxCartLines = 100;
const validQuantity = (quantity: number) =>
  Number.isInteger(quantity) && quantity >= 1 && quantity <= maxQuantity;

function cartLineId(itemId: number, optionIds: readonly number[]) {
  return `${itemId}:${[...optionIds].sort((a, b) => a - b).join(",")}`;
}

const slice = createSlice({
  name: "cart",
  initialState,
  reducers: {
    addLine(state, { payload }: PayloadAction<CartLine>) {
      const existing = state.lines.find((line) => line.id === payload.id);
      if (!validQuantity(payload.quantity)) return;
      if (!existing) {
        if (state.lines.length < maxCartLines) state.lines.push(payload);
      } else if (validQuantity(existing.quantity + payload.quantity)) {
        existing.quantity += payload.quantity;
      }
    },
    updateLine(state, { payload }: PayloadAction<{ previousId: string; line: CartLine }>) {
      const { previousId, line } = payload;
      const index = state.lines.findIndex((entry) => entry.id === previousId);
      const match = state.lines.findIndex((entry) => entry.id === line.id && entry.id !== previousId);
      const quantity = line.quantity + (state.lines[match]?.quantity ?? 0);
      if (index < 0 || !validQuantity(quantity)) return;
      state.lines[index] = { ...line, quantity };
      if (match >= 0) state.lines.splice(match, 1);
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
    const id = cartLineId(item.id, selection.optionIds);
    const { lines } = getState().cart;
    const existing = lines.find((line) => line.id === id);
    if (!existing && lines.length >= maxCartLines) return false;
    if (!validQuantity((existing?.quantity ?? 0) + quantity)) return false;

    const options = selectedCartOptions(item, choices);
    dispatch(slice.actions.addLine({
      id, itemId: item.id, name: item.name, imageUrl: item.imageUrl,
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
    const nextId = cartLineId(item.id, selection.optionIds);
    const matching = getState().cart.lines.find((line) => line.id === nextId && line.id !== id);
    if (!validQuantity(quantity + (matching?.quantity ?? 0))) return false;
    dispatch(slice.actions.updateLine({ previousId: id, line: {
      id: nextId, itemId: item.id, name: item.name, imageUrl: item.imageUrl,
      basePriceCents: item.priceCents, unitPriceCents: mealSummary(item, choices, quantity).unitCents,
      options: selectedCartOptions(item, choices), quantity,
    } }));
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
