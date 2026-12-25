// The shop: every price comes from its own rows, whatever is asked; an order is made once; and one
// company's products are never another's.
import { applyD1Migrations, createExecutionContext, env, reset } from "cloudflare:test";
import type { D1Migration } from "cloudflare:test";
import { formatPrice } from "@smartcog/shared/shopServiceContracts";
import type { CartLine, ShopServiceRpc } from "@smartcog/shared/shopServiceContracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ShopService } from "../src/index";
import type { Env } from "../src/types";

const { DB, TEST_MIGRATIONS } = env as unknown as Env & { TEST_MIGRATIONS: D1Migration[] };
let service: ShopServiceRpc;

const SIZE = JSON.stringify([{ id: "size", label: "Size", isRequired: true, choices: [
  { value: "s", label: "Small", extraMinor: 0, isAvailable: true, isDefault: false },
  { value: "xl", label: "Extra large", extraMinor: 300, isAvailable: true, isDefault: false },
  { value: "m", label: "Medium", extraMinor: 0, isAvailable: false, isDefault: false },
] }]);
const line = (productId: string, quantity: number, options: Record<string, string> = {}): CartLine => ({
  lineId: [productId, ...Object.values(options)].join("_"), productId, options, quantity,
});
const order = (lines: CartLine[], expectedTotalMinor: number, orderKey = "t:1") => ({ clientId: "c", threadId: "t", orderKey, lines, expectedTotalMinor });

beforeEach(async () => {
  await applyD1Migrations(DB, TEST_MIGRATIONS);
  service = new ShopService(createExecutionContext(), env as unknown as Env);
  await DB.batch([
    DB.prepare("INSERT INTO companies (id, name) VALUES ('acme', 'Acme'), ('rival', 'Rival')"),
    DB.prepare("INSERT INTO shops (company_id, currency, charges, order_prefix, receipt_note) VALUES ('acme', 'USD', ?, 'AC', 'Thank you!'), ('rival', 'EUR', '{}', 'RI', '')")
      .bind(JSON.stringify({ discountSteps: [{ fromMinor: 50_000, percent: 5 }, { fromMinor: 100_000, percent: 10 }], shippingMinor: 599, taxPercent: 8 })),
    DB.prepare("INSERT INTO products (company_id, id, kind, name, price_minor, options, is_available, position) VALUES ('acme', 'mug', 'product', 'Mug', 1250, '[]', 1, 2), ('acme', 'shirt', 'product', 'Shirt', 2000, ?, 1, 1), ('acme', 'show', 'ticket', 'Show', 7500, '[]', 1, 3), ('acme', 'gone', 'product', 'Gone', 100, '[]', 0, 4), ('rival', 'mug', 'product', 'Rival mug', 1, '[]', 1, 1)").bind(SIZE),
  ]);
});
afterEach(() => reset());

describe("products", () => {
  it("are the company's own, in the shop's order", async () => {
    expect((await service.findProducts("acme", null)).map((product) => product.id)).toEqual(["shirt", "mug", "show", "gone"]);
    expect(await service.findProducts("rival", ["mug", "shirt"])).toMatchObject([{ name: "Rival mug", priceMinor: 1, currency: "EUR" }]);
    await DB.prepare("UPDATE companies SET status = 'suspended'").run();
    expect(await service.findProducts("acme", null)).toEqual([]);
  });

  it("ask for a choice that is needed, and refuse one that isn't there", async () => {
    expect(await service.resolveLine("acme", "mug", { made: "up" })).toEqual({ ok: true, line: { lineId: "mug", productId: "mug", options: {} } });
    expect(await service.resolveLine("acme", "shirt", { size: "xl" })).toEqual({ ok: true, line: { lineId: "shirt_xl", productId: "shirt", options: { size: "xl" } } });
    expect(await service.resolveLine("acme", "shirt", {})).toEqual({ ok: false, code: "option", message: 'Ask which Size for Shirt. "size" can be: s, xl.' });
    expect(await service.resolveLine("acme", "shirt", { size: "m" })).toMatchObject({ code: "option" });
    expect(await service.resolveLine("acme", "gone", {})).toMatchObject({ code: "unavailable" });
    expect(await service.resolveLine("rival", "shirt", {})).toMatchObject({ code: "not_found" });
  });
});

describe("a cart", () => {
  it("is priced from the shop, with its options, discount, shipping and tax", async () => {
    const forged = { ...line("shirt", 2, { size: "xl" }), unitMinor: 1, name: "Free" } as CartLine;
    expect(await service.priceCart("acme", [forged, line("mug", 1)])).toMatchObject({
      lines: [{ name: "Shirt", unitMinor: 2300, totalMinor: 4600, optionLabels: { Size: "Extra large" } }, { unitMinor: 1250 }],
      itemCount: 3, subtotalMinor: 5850, discountMinor: 0, shippingMinor: 599, taxMinor: 468, totalMinor: 6917,
    });
    expect(await service.priceCart("acme", [line("show", 14)])).toMatchObject({ subtotalMinor: 105_000, discountMinor: 10_500, shippingMinor: 0, taxMinor: 7_560, totalMinor: 102_060 });
    expect(await service.priceCart("acme", [])).toMatchObject({ itemCount: 0, totalMinor: 0 });
  });

  it("names what can't be bought any more, and charges nothing for it", async () => {
    expect(await service.priceCart("acme", [line("gone", 1), line("shirt", 1, { size: "m" }), line("mug", 1)])).toMatchObject({ missing: ["gone", "shirt_m"], subtotalMinor: 1250 });
  });

  it("refuses a quantity that makes no sense", async () => {
    for (const quantity of [0, -1, 1.5, 100, Number.NaN]) await expect(service.priceCart("acme", [line("mug", quantity)])).rejects.toThrow();
  });
});

describe("an order", () => {
  const total = 1250 + 599 + 100;

  it("is made once, however often it is asked, even at the same time", async () => {
    const answers = await Promise.all([1, 2, 3].map(() => service.placeOrder("acme", order([line("mug", 1)], total))));
    const numbers = answers.map((answer) => (answer.ok ? answer.order.number : answer.code));
    expect(new Set(numbers).size).toBe(1);
    expect(numbers[0]).toMatch(/^AC-[2-9A-Z]{6}$/);
    expect(await DB.prepare("SELECT count(*) AS n FROM orders").first("n")).toBe(1);
    expect(await service.placeOrder("acme", order([line("mug", 1)], total, "t:2"))).toMatchObject({ ok: true });
    expect(await DB.prepare("SELECT count(*) AS n FROM orders").first("n")).toBe(2);
  });

  it("isn't placed at a total the visitor hasn't seen, empty, or with something gone", async () => {
    await DB.prepare("UPDATE products SET price_minor = 2000 WHERE id = 'mug'").run();
    expect(await service.placeOrder("acme", order([line("mug", 1)], total))).toMatchObject({ ok: false, code: "price_changed", cart: { subtotalMinor: 2000 } });
    expect(await service.placeOrder("acme", order([], 0))).toMatchObject({ code: "empty" });
    expect(await service.placeOrder("acme", order([line("mug", 1), line("gone", 1)], total))).toMatchObject({ code: "missing_items" });
    expect(await DB.prepare("SELECT count(*) AS n FROM orders").first("n")).toBe(0);
  });

  it("keeps the prices paid on its receipt", async () => {
    const answer = await service.placeOrder("acme", order([line("shirt", 2, { size: "xl" })], 4600 + 599 + 368));
    if (!answer.ok) throw new Error(answer.code);
    await DB.prepare("UPDATE products SET price_minor = 1").run();
    const receipt = (await service.getReceipt(answer.order.id))!;
    for (const words of ["Acme - receipt", answer.order.number, "Shirt (Extra large) x2 - $46.00", "Total: $55.67", "Thank you!"]) expect(receipt).toContain(words);
    expect(await service.getReceipt("nothing")).toBeNull();
  });
});

it("writes prices as the cards read them", () => {
  expect([formatPrice(129_900, "USD"), formatPrice(-500, "EUR"), formatPrice(5, "CHF")]).toEqual(["$1299.00", "-€5.00", "CHF 0.05"]);
});

it("prices a room by the night, and only with dates that can be booked", async () => {
  await DB.prepare("INSERT INTO products (company_id, id, kind, name, price_minor, details) VALUES ('acme', 'sea', 'room', 'Sea view', 90000, '[{\"label\":\"Size\",\"value\":\"28 m2\"}]')").run();
  const stay = { checkIn: "2099-06-01", checkOut: "2099-06-03" };
  expect(await service.resolveLine("acme", "sea", stay)).toEqual({ ok: true, line: { lineId: "sea", productId: "sea", options: stay } });
  for (const dates of [{ checkIn: "2099-06-03", checkOut: "2099-06-01" }, { checkIn: "2001-01-01", checkOut: "2001-01-02" }, { checkIn: "2099-06-31", checkOut: "2099-07-02" }, { checkIn: "2099-06-01" }]) {
    expect(await service.resolveLine("acme", "sea", dates as never)).toMatchObject({ code: "dates" });
  }
  const { lines: [priced] } = await service.priceCart("acme", [{ lineId: "sea", productId: "sea", options: stay, quantity: 1 }]);
  expect(priced).toMatchObject({ nights: 2, nightMinor: 90_000, totalMinor: 180_000, optionLabels: { Dates: "2099-06-01 to 2099-06-03" } });
  expect((await service.priceCart("acme", [{ lineId: "sea", productId: "sea", options: {}, quantity: 1 }])).lines[0]).toMatchObject({ nights: null, nightMinor: 90_000, totalMinor: 0 });
  expect((await service.findProducts("acme", ["sea"]))[0]!.details).toEqual([{ label: "Size", value: "28 m2" }]);
});
