// src/shop/orders.ts
// Placing an order: priced again at that moment, saved once however often it is asked, and never at a
// total the visitor hasn't seen. No payment is taken.

import { formatPrice } from "@smartcog/shared/shopServiceContracts";
import type { OrderAnswer, OrderRequest, PlacedOrder, PricedCart } from "@smartcog/shared/shopServiceContracts";
import { createOrder, getOrderById, getOrderByKey, getShop } from "./shopQueries";
import type { OrderRow } from "./shopQueries";
import { priceCart } from "./pricing";

export async function placeOrder(database: D1Database, companyId: string, request: OrderRequest): Promise<OrderAnswer> {
  const { orderKey, lines, expectedTotalMinor, clientId, threadId } = request;

  // Asked twice: the order that is there is the answer
  const existing = await getOrderByKey(database, companyId, orderKey);
  if (existing !== null) return { ok: true, order: readOrder(existing) };

  const [shop, cart] = await Promise.all([getShop(database, companyId), priceCart(database, companyId, lines)]);
  if (cart.missing.length > 0) return { ok: false, code: "missing_items", cart };
  if (shop === null || cart.lines.length === 0) return { ok: false, code: "empty", cart };
  if (cart.lines.some((line) => line.kind === "room" && line.nights === null)) return { ok: false, code: "missing_dates", cart };
  if (cart.totalMinor !== expectedTotalMinor) return { ok: false, code: "price_changed", cart };

  await createOrder(database, {
    id: crypto.randomUUID(), companyId, clientId, threadId, orderKey,
    number: `${shop.order_prefix}-${createOrderCode()}`,
    currency: cart.currency, totalMinor: cart.totalMinor, cart: JSON.stringify(cart),
  });

  // Read back, because another click may have been first
  return { ok: true, order: readOrder((await getOrderByKey(database, companyId, orderKey))!) };
}

const readOrder = (row: OrderRow): PlacedOrder => ({ id: row.id, number: row.number, placedAt: row.created_at, cart: JSON.parse(row.cart) as PricedCart });

// Six letters and digits that nobody mistakes for one another.
function createOrderCode(): string {
  const letters = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  return [...crypto.getRandomValues(new Uint8Array(6))].map((byte) => letters[byte % letters.length]).join("");
}

// Writes an order's receipt, as plain text. The prices are the ones paid.
export async function readReceipt(database: D1Database, orderId: string): Promise<string | null> {
  const row = await getOrderById(database, orderId);
  if (row === null) return null;

  const shop = await getShop(database, row.company_id);
  const { cart } = readOrder(row);
  const price = (minor: number): string => formatPrice(minor, cart.currency);
  const line = "=================================";
  return [
    `${shop?.company_name ?? ""} - receipt`.replace(/^ - /, ""),
    `Order: ${row.number}`,
    `Date: ${row.created_at.slice(0, 10)}`,
    line,
    ...cart.lines.map((item) => {
      const chosen = Object.values(item.optionLabels).join(", ");
      return `${item.name}${chosen === "" ? "" : ` (${chosen})`} x${item.quantity} - ${price(item.totalMinor)}`;
    }),
    line,
    `Subtotal: ${price(cart.subtotalMinor)}`,
    ...(cart.discountMinor === 0 ? [] : [`Discount: ${price(-cart.discountMinor)}`]),
    ...(cart.shippingMinor === 0 ? [] : [`Shipping: ${price(cart.shippingMinor)}`]),
    ...(cart.taxMinor === 0 ? [] : [`Tax: ${price(cart.taxMinor)}`]),
    `Total: ${price(cart.totalMinor)}`,
    ...(shop === null || shop.receipt_note === "" ? [] : ["", shop.receipt_note]),
    "",
  ].join("\n");
}
