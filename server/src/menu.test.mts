import assert from "node:assert/strict";
import { test } from "node:test";
import Fastify from "fastify";
import type { Pool } from "pg";

import { registerMenuRoutes } from "./menu.mts";

const burger = {
  id: 1, slug: "burger", name: "Burger", description: "Classic burger", imageUrl: null,
  priceCents: 8990, category: { id: 2, slug: "burgers", name: "Burgers" },
};
const detail = {
  ...burger,
  optionGroups: [{
    id: 3, name: "Choose a side", kind: "side", minSelections: 1, maxSelections: 1,
    options: [{ id: 4, name: "Fries", priceDeltaCents: 0 }],
  }],
};

function setup() {
  const app = Fastify();
  const calls: { sql: string; values: unknown[] }[] = [];
  const query = async (sql: string, values: unknown[] = []) => {
    calls.push({ sql, values });
    if (sql.includes('AS "optionGroups"')) return { rows: values[0] === 1 ? [detail] : [] };
    if (sql.includes("FROM public.menu_items")) {
      const [category, search] = values;
      const matches = (category === null || category === burger.category.id) &&
        (search === null || burger.name.toLowerCase().includes(String(search).toLowerCase()));
      return { rows: matches ? [burger] : [] };
    }
    return { rows: [{ ...burger.category, sortOrder: 10 }] };
  };
  registerMenuRoutes(app, { query } as unknown as Pick<Pool, "query">);
  return { app, calls };
}

test("guests can browse available categories and filter or search available items", async (t) => {
  const { app, calls } = setup();
  t.after(() => app.close());
  const categories = await app.inject("/api/menu/categories");
  assert.equal(categories.statusCode, 200);
  assert.deepEqual(categories.json(), { categories: [{ ...burger.category, sortOrder: 10 }] });
  assert.match(calls[0].sql, /WHERE is_available\s+ORDER BY sort_order, id/);

  for (const path of ["", "?categoryId=2", "?search=BURG", "?categoryId=2&search=burg"]) {
    const response = await app.inject("/api/menu/items" + path);
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { items: [burger] });
  }
  for (const path of ["?categoryId=9", "?search=pizza"]) {
    assert.deepEqual((await app.inject("/api/menu/items" + path)).json(), { items: [] });
  }
  assert.match(calls[1].sql, /i\.is_available AND c\.is_available/);
  assert.match(calls[1].sql, /i\.category_id = \$1/);
  assert.match(calls[1].sql, /strpos\(lower\(i\.name\), lower\(\$2\)\)/);
  assert.deepEqual(calls[4].values, [2, "burg"]);
});

test("item detail scopes options to available groups and returns 404 for absent rows", async (t) => {
  const { app, calls } = setup();
  t.after(() => app.close());
  const response = await app.inject("/api/menu/items/1");
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), detail);
  assert.deepEqual(calls[0].values, [1]);
  assert.match(calls[0].sql, /g\.menu_item_id = i\.id AND g\.is_available/);
  assert.match(calls[0].sql, /o\.option_group_id = g\.id AND o\.is_available/);
  assert.match(calls[0].sql, /i\.is_available AND c\.is_available\s+AND i\.id = \$1/);
  for (const id of [2, 999]) {
    const missing = await app.inject(`/api/menu/items/${id}`);
    assert.equal(missing.statusCode, 404);
    assert.deepEqual(missing.json(), { error: "menu_item_not_found" });
  }
});

test("menu rejects invalid inputs and binds hostile search text as a value", async (t) => {
  const { app, calls } = setup();
  t.after(() => app.close());
  for (const path of [
    "/api/menu/items/0", "/api/menu/items/abc", "/api/menu/items/2147483648",
    "/api/menu/items?categoryId=2&categoryId=3", "/api/menu/items?categoryId=-1",
    "/api/menu/items?search=%20", "/api/menu/items?unknown=true",
  ]) {
    assert.equal((await app.inject(path)).statusCode, 400);
  }
  assert.equal(calls.length, 0);
  const search = "%' OR 1=1 --";
  const response = await app.inject("/api/menu/items?search=" + encodeURIComponent(search));
  assert.equal(response.statusCode, 200);
  assert.deepEqual(calls[0].values, [null, search]);
  assert.equal(calls[0].sql.includes(search), false);
});
