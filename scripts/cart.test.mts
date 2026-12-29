import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { configureStore } from "@reduxjs/toolkit";
import type { MenuDetail } from "../src/features/menu/menu-model.ts";

// Node's test runner needs an explicit extension for the import Metro resolves.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "../menu/menu-model" && context.parentURL?.endsWith("/cart/cart.slice.ts")) {
      return nextResolve(specifier + ".ts", context);
    }
    return nextResolve(specifier, context);
  },
});
const { addMealToCart, cartLineTotalCents, cartReducer, clearCart, removeCartLine,
  selectCanCheckout, selectCartLines, selectCartSubtotal, setCartQuantity, updateMealInCart } =
  await import("../src/features/cart/cart.slice.ts");

const meal: MenuDetail = {
  id: 1, slug: "burger", name: "Burger", description: "Burger", imageUrl: null,
  priceCents: 8990, category: { id: 1, slug: "burgers", name: "Burgers" },
  optionGroups: [
    { id: 1, name: "Side", kind: "side", minSelections: 1, maxSelections: 1,
      options: [{ id: 11, name: "Fries", priceDeltaCents: 0 }, { id: 12, name: "Rings", priceDeltaCents: 800 }] },
    { id: 2, name: "Ingredients", kind: "removal", minSelections: 0, maxSelections: 1,
      options: [{ id: 21, name: "No pickles", priceDeltaCents: 0 }] },
    { id: 3, name: "Drink", kind: "drink", minSelections: 0, maxSelections: 1,
      options: [{ id: 31, name: "Cola", priceDeltaCents: 1990 }] },
    { id: 4, name: "Extras", kind: "extra", minSelections: 0, maxSelections: 1,
      options: [{ id: 41, name: "Cheddar", priceDeltaCents: 1000 }] },
  ],
};
const makeStore = () => configureStore({ reducer: { cart: cartReducer } });

test("adds two different meals and keeps customized prices and removals", () => {
  const store = makeStore();
  assert.equal(store.dispatch(addMealToCart(meal, { 1: [12], 2: [21] }, 2)), true);
  const [line] = selectCartLines(store.getState());
  assert.equal(line.unitPriceCents, 9790);
  assert.equal(cartLineTotalCents(line), 19580);
  assert.deepEqual(line.options[1], { id: 21, kind: "removal", name: "No pickles", priceDeltaCents: 0 });
  assert.equal(store.dispatch(addMealToCart({ ...meal, id: 2, name: "Pizza", priceCents: 10000,
    optionGroups: [] }, {}, 1)), true);
  assert.equal(selectCartLines(store.getState()).length, 2);
  assert.equal(selectCartSubtotal(store.getState()), 29580);
});

test("merges identical combinations and keeps different options or removals separate", () => {
  const store = makeStore();
  store.dispatch(addMealToCart(meal, { 1: [11], 2: [21] }, 1));
  store.dispatch(addMealToCart(meal, { 2: [21], 1: [11] }, 2));
  store.dispatch(addMealToCart(meal, { 1: [11] }, 1));
  store.dispatch(addMealToCart(meal, { 1: [12] }, 1));
  assert.deepEqual(selectCartLines(store.getState()).map((line) => line.quantity), [3, 1, 1]);
  assert.equal(new Set(selectCartLines(store.getState()).map((line) => line.id)).size, 3);
});

test("enforces selection and quantity limits and gates checkout on nonempty carts", () => {
  const store = makeStore();
  assert.equal(selectCanCheckout(store.getState()), false);
  assert.equal(store.dispatch(addMealToCart(meal, {}, 1)), false);
  assert.equal(store.dispatch(addMealToCart(meal, { 1: [11, 12] }, 1)), false);
  assert.equal(store.dispatch(addMealToCart(meal, { 1: [11] }, 0)), false);
  store.dispatch(addMealToCart(meal, { 1: [11] }, 1));
  const [line] = selectCartLines(store.getState());
  assert.equal(selectCanCheckout(store.getState()), true);
  store.dispatch(setCartQuantity({ id: line.id, quantity: 3 }));
  assert.equal(selectCartSubtotal(store.getState()), 26970);
  store.dispatch(setCartQuantity({ id: line.id, quantity: 2 }));
  assert.equal(selectCartSubtotal(store.getState()), 17980);
  for (const quantity of [0, -1, 1.5, 100]) {
    store.dispatch(setCartQuantity({ id: line.id, quantity }));
    assert.equal(selectCartLines(store.getState())[0].quantity, 2);
  }
  assert.equal(store.dispatch(addMealToCart(meal, { 1: [11] }, 98)), false);
  store.dispatch(removeCartLine(line.id));
  assert.equal(selectCanCheckout(store.getState()), false);
  store.dispatch(addMealToCart(meal, { 1: [12] }, 1));
  store.dispatch(clearCart());
  assert.equal(selectCartSubtotal(store.getState()), 0);
  assert.equal(selectCanCheckout(store.getState()), false);
});

test("clear cart removes every item and remains safe when already empty", () => {
  const store = makeStore();
  store.dispatch(addMealToCart(meal, { 1: [11] }, 2));
  store.dispatch(addMealToCart({ ...meal, id: 2, name: "Pizza", optionGroups: [] }, {}, 1));
  assert.equal(selectCartLines(store.getState()).length, 2);
  assert.equal(selectCartLines(store.getState()).reduce((sum, line) => sum + line.quantity, 0), 3);
  store.dispatch(clearCart());
  assert.equal(selectCartLines(store.getState()).length, 0);
  assert.equal(selectCartLines(store.getState()).reduce((sum, line) => sum + line.quantity, 0), 0);
  assert.equal(selectCartSubtotal(store.getState()), 0);
  assert.equal(selectCanCheckout(store.getState()), false);
  assert.doesNotThrow(() => store.dispatch(clearCart()));
});

test("editing customisations updates the original cart line and recalculates its total", () => {
  const store = makeStore();
  store.dispatch(addMealToCart(meal, { 1: [11], 2: [21] }, 1));
  const original = selectCartLines(store.getState())[0];
  const choices = { 1: [12], 2: [21], 3: [31], 4: [41] };
  assert.equal(store.dispatch(updateMealInCart(original.id, meal, choices, 3)), true);
  const lines = selectCartLines(store.getState());
  assert.equal(lines.length, 1);
  assert.equal(lines[0].id, "1:12,21,31,41");
  assert.equal(lines[0].quantity, 3);
  assert.equal(lines[0].unitPriceCents, 12780);
  assert.deepEqual(lines[0].options.map((option) => option.id), [12, 21, 31, 41]);
  assert.equal(cartLineTotalCents(lines[0]), 38340);
  assert.equal(selectCartSubtotal(store.getState()), 38340);
  store.dispatch(addMealToCart(meal, choices, 1));
  assert.equal(selectCartLines(store.getState()).length, 1);
  assert.equal(selectCartLines(store.getState())[0].id, lines[0].id);
  assert.equal(selectCartLines(store.getState())[0].quantity, 4);
  assert.equal(store.dispatch(updateMealInCart("missing", meal, choices, 1)), false);
  assert.equal(selectCartLines(store.getState()).length, 1);
  assert.equal(store.dispatch(addMealToCart(meal, { 1: [11], 2: [21] }, 1)), true);
  assert.deepEqual(selectCartLines(store.getState()).map(({ id, quantity }) => [id, quantity]), [
    ["1:12,21,31,41", 4], [original.id, 1],
  ]);
});

test("adds and edits at the configuration quantity limit without a silent no-op", async () => {
  const { maxQuantity } = await import("../src/features/menu/menu-model.ts");
  const store = makeStore();
  const fries = { 1: [11] };
  const rings = { 1: [12] };
  assert.equal(store.dispatch(addMealToCart(meal, fries, maxQuantity)), true);
  assert.equal(store.dispatch(updateMealInCart("1:11", meal, rings, maxQuantity)), true);
  assert.equal(store.dispatch(addMealToCart(meal, fries, 1)), true);
  const full = selectCartLines(store.getState());
  assert.equal(store.dispatch(addMealToCart(meal, rings, 1)), false);
  assert.equal(store.dispatch(updateMealInCart("1:11", meal, rings, 1)), false);
  assert.equal(selectCartLines(store.getState()), full);
  assert.deepEqual(full.map(({ id, quantity }) => [id, quantity]), [["1:12", maxQuantity], ["1:11", 1]]);

  store.dispatch(setCartQuantity({ id: "1:12", quantity: maxQuantity - 2 }));
  assert.equal(store.dispatch(updateMealInCart("1:11", meal, rings, 1)), true);
  assert.equal(store.dispatch(addMealToCart(meal, rings, 1)), true);
  assert.deepEqual(selectCartLines(store.getState()).map(({ id, quantity }) => [id, quantity]), [
    ["1:12", maxQuantity],
  ]);
});
