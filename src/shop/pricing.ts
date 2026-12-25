// src/shop/pricing.ts
// What a cart costs. It starts from ids and quantities only: names, prices and totals all come from the
// shop's own rows, at the moment they are asked for.

import type { CartLine, LineAnswer, PricedCart, PricedLine, Product, ProductOption } from "@smartcog/shared/shopServiceContracts";
import { chargesSchema, optionsSchema, productDetailsSchema } from "@smartcog/shared/shopRows";
import type { Charges } from "@smartcog/shared/shopRows";
import { priceStay, resolveRoom } from "../rooms/rooms";
import { getProducts, getShop } from "./shopQueries";
import type { ProductRow } from "./shopQueries";

const readOptions = (row: ProductRow): ProductOption[] => optionsSchema.parse(JSON.parse(row.options));

export function toProduct(row: ProductRow, currency: string): Product {
  return {
    id: row.id, kind: row.kind, name: row.name, description: row.description, priceMinor: row.price_minor,
    originalPriceMinor: row.original_price_minor, currency, imageUrl: row.image_url, brand: row.brand, category: row.category,
    details: productDetailsSchema.parse(JSON.parse(row.details)), options: readOptions(row), isAvailable: row.is_available === 1,
  };
}

// Settles which exact thing is meant: every option chosen, or its usual choice taken.
export function resolveLine(row: ProductRow | null, productId: string, asked: Record<string, string>): LineAnswer {
  if (row === null) return { ok: false, code: "not_found", message: `There is no product with the id ${productId.slice(0, 100)}.` };
  if (row.is_available !== 1) return { ok: false, code: "unavailable", message: `${row.name} is sold out.` };

  if (row.kind === "room") return resolveRoom(row, asked);

  const options: Record<string, string> = {};
  for (const option of readOptions(row)) {
    const value = asked[option.id];
    const usual = option.choices.find((choice) => choice.isDefault && choice.isAvailable);
    const choice = value === undefined ? usual : option.choices.find((one) => one.value === value);

    if (choice === undefined && value === undefined && !option.isRequired) continue;
    if (choice === undefined || !choice.isAvailable) {
      const open = option.choices.filter((one) => one.isAvailable).map((one) => one.value);
      return { ok: false, code: "option", message: `Ask which ${option.label} for ${row.name}. "${option.id}" can be: ${open.join(", ")}.` };
    }
    options[option.id] = choice.value;
  }
  return { ok: true, line: { lineId: buildLineId(row.id, options), productId: row.id, options } };
}

// The same product with the same options is the same line.
function buildLineId(productId: string, options: Record<string, string>): string {
  const chosen = Object.keys(options).sort().map((id) => options[id]);
  return [productId, ...chosen].join("_");
}

// Prices a cart from the shop's rows. A line whose product or choice is gone is named, and costs nothing.
export async function priceCart(database: D1Database, companyId: string, lines: CartLine[]): Promise<PricedCart> {
  const shop = await getShop(database, companyId);
  const charges = chargesSchema.parse(shop === null ? {} : JSON.parse(shop.charges));
  const rows = lines.length === 0 || shop === null ? [] : await getProducts(database, companyId, [...new Set(lines.map((line) => line.productId))]);

  const priced: PricedLine[] = [];
  const missing: string[] = [];
  for (const line of lines) {
    const row = rows.find((one) => one.id === line.productId);
    const result = row === undefined ? null : priceLine(row, line);
    if (result === null) missing.push(line.lineId);
    else priced.push(result);
  }
  return { ...addUp(priced, charges), lines: priced, missing, currency: shop?.currency ?? "USD" };
}

function priceLine(row: ProductRow, line: CartLine): PricedLine | null {
  if (row.is_available !== 1) return null;

  if (row.kind === "room") return { ...describe(row, line), ...priceStay(row, line) };

  let unitMinor = row.price_minor;
  const optionLabels: Record<string, string> = {};
  for (const option of readOptions(row)) {
    const value = line.options[option.id];
    if (value === undefined) {
      if (option.isRequired) return null;
      continue;
    }
    const choice = option.choices.find((one) => one.value === value && one.isAvailable);
    if (choice === undefined) return null;
    unitMinor += choice.extraMinor;
    optionLabels[option.label] = choice.label;
  }
  return {
    ...describe(row, line), nights: null, nightMinor: 0, optionLabels, unitMinor, totalMinor: unitMinor * line.quantity,
  };
}

// Only the fields a line has: anything else sent with it stays behind.
function describe(row: ProductRow, line: CartLine) {
  const { lineId, productId, options, quantity } = line;
  return { lineId, productId, options, quantity, kind: row.kind, name: row.name, description: row.description, imageUrl: row.image_url };
}

// From the lines to the total: what is taken off, then shipping, then tax on what the goods came to.
export function addUp(lines: PricedLine[], charges: Charges): Omit<PricedCart, "lines" | "missing" | "currency"> {
  const subtotalMinor = lines.reduce((sum, line) => sum + line.totalMinor, 0);
  if (lines.length === 0) return { itemCount: 0, subtotalMinor: 0, discountMinor: 0, shippingMinor: 0, taxMinor: 0, totalMinor: 0 };

  const step = charges.discountSteps.filter((one) => subtotalMinor >= one.fromMinor).sort((first, second) => second.fromMinor - first.fromMinor)[0];
  const discountMinor = Math.min(subtotalMinor, charges.discountMinor + takePercent(subtotalMinor, step?.percent ?? 0));
  const shippingMinor = lines.some((line) => line.kind === "product") ? charges.shippingMinor : 0;
  const taxMinor = charges.taxMinor + takePercent(subtotalMinor - discountMinor, charges.taxPercent);
  return {
    itemCount: lines.reduce((sum, line) => sum + line.quantity, 0),
    subtotalMinor, discountMinor, shippingMinor, taxMinor,
    totalMinor: subtotalMinor - discountMinor + shippingMinor + taxMinor,
  };
}

const takePercent = (amount: number, percent: number): number => Math.round((amount * percent) / 100);
