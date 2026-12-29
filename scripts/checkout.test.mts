import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { configureStore } from "@reduxjs/toolkit";
import { orderInputSchema } from "../src/schemas/order.schema.ts";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "../menu/menu-model" && context.parentURL?.endsWith("/cart/cart.slice.ts")) {
      return nextResolve(specifier + ".ts", context);
    }
    if (specifier === "../../schemas/order.schema" && context.parentURL?.endsWith("/orders/checkout-model.ts")) {
      return nextResolve(specifier + ".ts", context);
    }
    return nextResolve(specifier, context);
  },
});
const { createOrderRecovery, DefinitiveOrderFailure, prefillDelivery, prepareOrderRequest, unreadableCheckout } =
  await import("../src/features/orders/checkout-model.ts");
const { addMealToCart, cartReducer, clearConfirmedCart, invalidateCartCallbacks,
  setCartOwner, setCartQuantity, selectCartLines } =
  await import("../src/features/cart/cart.slice.ts");

const delivery = { firstName: "Test", surname: "Customer", email: "test@example.test",
  contactNumber: "0123456789", deliveryAddress: "123 Test Street" };
const cart = [{ id: "1:2", itemId: 1, name: "Burger", imageUrl: null,
  basePriceCents: 4000, unitPriceCents: 4000, quantity: 2,
  options: [{ id: 2, name: "Onions", kind: "removal" as const, priceDeltaCents: 0 }] }];

test("profile prefill uses saved details and leaves missing fields editable", () => {
  assert.deepEqual(prefillDelivery(delivery), delivery);
  const missing = prefillDelivery({ ...delivery, firstName: null, deliveryAddress: null });
  assert.equal(missing.firstName, "");
  assert.equal(missing.deliveryAddress, "");
  assert.equal(missing.email, delivery.email);
});

test("checkout validation rejects missing delivery fields, bad email and empty carts", () => {
  assert.equal(orderInputSchema.safeParse(prepareOrderRequest("user", delivery, cart)).success, true);
  assert.equal(orderInputSchema.safeParse(prepareOrderRequest("user", { ...delivery, email: "bad" }, cart)).success, false);
  const input = prepareOrderRequest("user", delivery, cart);
  for (const field of Object.keys(delivery)) {
    const incomplete = Object.fromEntries(Object.entries(delivery).filter(([key]) => key !== field));
    assert.equal(orderInputSchema.safeParse({ ...input, delivery: incomplete }).success, false, field);
  }
  assert.equal(orderInputSchema.safeParse({ ...input, delivery: { ...delivery, deliveryAddress: "" } }).success, false);
  assert.equal(orderInputSchema.safeParse(prepareOrderRequest("user", delivery, [])).success, false);
});

test("checkout validation enforces quantity and cart line boundaries", () => {
  for (const [quantity, valid] of [[0, false], [99, true], [100, false]] as const) {
    const input = prepareOrderRequest("user", delivery, [{ ...cart[0], quantity }]);
    assert.equal(orderInputSchema.safeParse(input).success, valid, `quantity ${quantity}`);
  }
  for (const count of [100, 101]) {
    const lines = Array.from({ length: count }, (_, index) => ({
      ...cart[0], id: `${index + 1}:2`, itemId: index + 1,
    }));
    assert.equal(orderInputSchema.safeParse(prepareOrderRequest("user", delivery, lines)).success,
      count === 100, `${count} cart lines`);
  }
});

test("checkout maps selected options, quantity and customised unit price into the request", () => {
  const line = { ...cart[0], unitPriceCents: 4500, options: [
    { id: 9, name: "Cheese", kind: "extra" as const, priceDeltaCents: 500 },
    ...cart[0].options,
  ] };
  const input = prepareOrderRequest("user", delivery, [line]);
  assert.deepEqual(input.items, [{ itemId: 1, optionIds: [2, 9], quantity: 2, expectedUnitCents: 4500 }]);
});

function recoverySetup(beforeRemove?: () => void) {
  const records = new Map<string, string>();
  const storage = {
    getItem: async (key: string) => records.get(key) ?? null,
    setItem: async (key: string, value: string) => { records.set(key, value); },
    removeItem: async (key: string) => { beforeRemove?.(); records.delete(key); },
  };
  return () => createOrderRecovery(storage, "test-server");
}

test("restart recovers a committed order without submitting again or exposing it to another account", async () => {
  const restart = recoverySetup();
  const input = prepareOrderRequest("user", delivery, cart);
  const committed = new Map<string, string>();
  await assert.rejects(restart().submit("user", input, async (sent) => {
    committed.set(sent.requestKey, "RA-test");
    throw new Error("Response lost");
  }), /Response lost/);
  const recovery = restart();
  assert.deepEqual(await recovery.load("user"), input);
  assert.equal(await recovery.load("other"), null);
  assert.equal(await recovery.check("other", async () => { throw new Error("unexpected lookup"); }), null);
  assert.equal(await recovery.check("user", async () => null), null);
  assert.deepEqual(await recovery.load("user"), input);
  assert.deepEqual(await recovery.check("user", async (key) => committed.get(key) ?? null), { result: "RA-test", input });
  assert.equal(await recovery.load("user"), null);
  assert.equal(committed.size, 1);
});

test("changed details are blocked while unresolved and explicit retry sends the original key and payload", async () => {
  const restart = recoverySetup();
  const input = prepareOrderRequest("user", delivery, cart);
  await assert.rejects(restart().submit("user", input, async () => { throw new Error("Offline"); }), /Offline/);
  const changed = prepareOrderRequest("user", { ...delivery, firstName: "Changed" }, [{ ...cart[0], quantity: 3 }]);
  const recovery = restart();
  await assert.rejects(recovery.submit("user", changed, async () => { throw new Error("unexpected send"); }), /Resolve the pending/);
  await assert.rejects(recovery.submit("other", input, async () => { throw new Error("unexpected send"); }), /account changed/);
  await recovery.submit("user", null, async (sent) => { assert.deepEqual(sent, input); return "RA-test"; });
  assert.equal(await recovery.load("user"), null);
});

test("a confirmed rejection releases the pending attempt for correction and retry", async () => {
  const recovery = recoverySetup()();
  const input = prepareOrderRequest("user", delivery, cart);
  await assert.rejects(recovery.submit("user", input, async () => {
    throw new DefinitiveOrderFailure("Unavailable");
  }), /Unavailable/);
  assert.equal(await recovery.load("user"), null);
  const replacement = prepareOrderRequest("user", delivery, cart);
  assert.notEqual(replacement.requestKey, input.requestKey);
  assert.equal((await recovery.submit("user", replacement, async () => "RA-test")).result, "RA-test");
});

test("a rejected recovery lookup preserves the original request for a later check", async () => {
  const recovery = recoverySetup()();
  const input = prepareOrderRequest("user", delivery, cart);
  await assert.rejects(recovery.submit("user", input, async () => {
    throw new Error("Response lost");
  }), /Response lost/);
  await assert.rejects(recovery.check("user", async (key) => {
    assert.equal(key, input.requestKey);
    throw new Error("Lookup unavailable");
  }), /Lookup unavailable/);
  assert.deepEqual(await recovery.load("user"), input);
  assert.deepEqual(await recovery.check("user", async (key) => {
    assert.equal(key, input.requestKey);
    return "RA-test";
  }), { result: "RA-test", input });
  assert.equal(await recovery.load("user"), null);
});

test("unreadable checkout records are preserved until an explicit account-scoped reset", async () => {
  const aliceKey = "pending-order:test-server:alice";
  const bobKey = "pending-order:test-server:bob";
  const records = new Map([[aliceKey, "{broken"], [bobKey, "{}"]]);
  let readFails = false;
  const recovery = createOrderRecovery({
    getItem: async (key) => {
      if (readFails) throw new Error("Storage unavailable");
      return records.get(key) ?? null;
    },
    setItem: async (key, value) => { records.set(key, value); },
    removeItem: async (key) => { records.delete(key); },
  }, "test-server");
  const unreadable = (error: unknown) => error === unreadableCheckout;
  await assert.rejects(recovery.load("alice"), unreadable);
  await assert.rejects(recovery.check("alice", async () => assert.fail("unexpected lookup")), unreadable);
  await assert.rejects(recovery.submit("alice", null, async () => assert.fail("unexpected submission")), unreadable);
  assert.equal(records.get(aliceKey), "{broken");
  readFails = true;
  await assert.rejects(recovery.resetUnreadable("alice"), /Storage unavailable/);
  assert.equal(records.get(aliceKey), "{broken");
  readFails = false;
  await recovery.resetUnreadable("alice");
  assert.equal(await recovery.load("alice"), null);
  assert.equal(records.get(bobKey), "{}");
  await assert.rejects(recovery.load("bob"), unreadable);
});

test("reset refuses a valid pending order and keeps its original request", async () => {
  const recovery = recoverySetup()();
  const input = prepareOrderRequest("user", delivery, cart);
  await assert.rejects(recovery.submit("user", input, async () => { throw new Error("Offline"); }), /Offline/);
  await assert.rejects(recovery.resetUnreadable("user"), /Only unreadable/);
  assert.deepEqual(await recovery.load("user"), input);
});

test("failed storage cleanup after commit preserves recovery without sending a second order", async () => {
  let failCleanup = true;
  const restart = recoverySetup(() => {
    if (failCleanup) throw new Error("Storage cleanup failed");
  });
  const input = prepareOrderRequest("user", delivery, cart);
  const commits = new Map<string, string>();
  await assert.rejects(restart().submit("user", input, async (sent) => {
    assert.deepEqual(sent, input);
    commits.set(sent.requestKey, "RA-test");
    return "RA-test";
  }), /Storage cleanup failed/);
  const recovery = restart();
  assert.deepEqual(await recovery.load("user"), input);
  failCleanup = false;
  assert.deepEqual(await recovery.check("user", async (key) => commits.get(key) ?? null),
    { result: "RA-test", input });
  assert.equal(await recovery.load("user"), null);
  assert.equal(commits.size, 1);
});

test("a second submission cannot start while the first request is in flight", { timeout: 5000 }, async ({ signal }) => {
  const recovery = recoverySetup()();
  let sends = 0;
  let release!: () => void;
  const paused = new Promise<void>((resolve) => { release = resolve; });
  let signalStarted!: () => void;
  const started = new Promise<void>((resolve) => { signalStarted = resolve; });
  const send = async () => {
    sends += 1;
    if (sends > 1) throw new Error("unexpected second request");
    signalStarted();
    await paused;
    return "RA-test";
  };
  const result = recovery.submit("user", prepareOrderRequest("user", delivery, cart), send);
  const timedOut = new Promise<never>((_, reject) => {
    signal.addEventListener("abort", () => reject(new Error("Concurrent checkout timed out")), { once: true });
  });
  try {
    await Promise.race([started, result, timedOut]);
    await Promise.race([assert.rejects(recovery.submit("user", null, send), /already in progress/), timedOut]);
    assert.equal(sends, 1);
  } finally {
    release();
    await Promise.race([result.catch(() => undefined), timedOut]);
  }
  assert.equal((await result).result, "RA-test");
});

test("guest cart survives sign-in and late checkout callbacks cannot clear a new account's cart", async () => {
  const store = configureStore({ reducer: { cart: cartReducer },
    preloadedState: { cart: { lines: cart, owner: null, generation: 0 } } });
  store.dispatch(setCartOwner("alice"));
  const original = store.getState().cart;
  assert.deepEqual(original.lines, cart);
  let finish!: () => void;
  const response = new Promise<void>((resolve) => { finish = resolve; });
  const lateSuccess = response.then(() =>
    store.dispatch(clearConfirmedCart("alice", original.generation, original.lines)));
  try {
    store.dispatch(setCartOwner("bob"));
    assert.equal(store.dispatch(addMealToCart({
      id: 2, slug: "fries", name: "Fries", description: "Fries", imageUrl: null, priceCents: 1500,
      category: { id: 1, slug: "sides", name: "Sides" }, optionGroups: [],
    }, {}, 1)), true);
    const bob = store.getState().cart;
    finish();
    await lateSuccess;
    assert.equal(store.getState().cart, bob);
  } finally {
    finish();
    await lateSuccess;
  }
  store.dispatch(setCartOwner(null));
  assert.deepEqual(selectCartLines(store.getState()), []);
});

test("checkout completion requires the same account, generation and cart snapshot independently", () => {
  const store = configureStore({ reducer: { cart: cartReducer },
    preloadedState: { cart: { lines: cart, owner: "bob", generation: 1 } } });
  const original = store.getState().cart;
  store.dispatch(clearConfirmedCart("alice", original.generation, original.lines));
  assert.equal(store.getState().cart, original, "wrong account");

  store.dispatch(invalidateCartCallbacks());
  const current = store.getState().cart;
  store.dispatch(clearConfirmedCart("bob", original.generation, current.lines));
  assert.equal(store.getState().cart, current, "stale generation");

  store.dispatch(setCartQuantity({ id: cart[0].id, quantity: 3 }));
  const changed = store.getState().cart;
  assert.equal(changed.generation, current.generation);
  store.dispatch(clearConfirmedCart("bob", changed.generation, current.lines));
  assert.equal(store.getState().cart, changed, "different cart snapshot");

  store.dispatch(clearConfirmedCart("bob", changed.generation, changed.lines));
  assert.deepEqual(selectCartLines(store.getState()), []);
});
