// src/shop/shopQueries.ts
// Reads a company's shop and products, and keeps its orders. Every read of products names the company.

export interface ShopRow {
  currency: string;
  charges: string;
  order_prefix: string;
  receipt_note: string;
  company_name: string;
}

export interface ProductRow {
  id: string;
  kind: string;
  name: string;
  description: string;
  price_minor: number;
  original_price_minor: number | null;
  image_url: string;
  brand: string;
  category: string;
  details: string;
  options: string;
  is_available: number;
}

export interface OrderRow {
  id: string;
  company_id: string;
  number: string;
  cart: string;
  created_at: string;
}

// The shop of a company in good standing, or null when it has none.
export async function getShop(database: D1Database, companyId: string): Promise<ShopRow | null> {
  return database
    .prepare(
      `SELECT s.currency, s.charges, s.order_prefix, s.receipt_note, co.name AS company_name
       FROM shops s JOIN companies co ON co.id = s.company_id AND co.status = 'active'
       WHERE s.company_id = ?`,
    )
    .bind(companyId)
    .first<ShopRow>();
}

// A company's products in the shop's order: these ones, or all of them.
export async function getProducts(database: D1Database, companyId: string, ids: string[] | null): Promise<ProductRow[]> {
  const { results } = await database
    .prepare(
      `SELECT id, kind, name, description, price_minor, original_price_minor, image_url, brand, category, details, options, is_available
       FROM products
       WHERE company_id = ?1 AND (?2 IS NULL OR id IN (SELECT value FROM json_each(?2)))
       ORDER BY position, id`,
    )
    .bind(companyId, ids === null ? null : JSON.stringify(ids))
    .all<ProductRow>();
  return results;
}

export async function getOrderByKey(database: D1Database, companyId: string, orderKey: string): Promise<OrderRow | null> {
  return database
    .prepare("SELECT id, company_id, number, cart, created_at FROM orders WHERE company_id = ? AND order_key = ?")
    .bind(companyId, orderKey)
    .first<OrderRow>();
}

export async function getOrderById(database: D1Database, orderId: string): Promise<OrderRow | null> {
  return database
    .prepare("SELECT id, company_id, number, cart, created_at FROM orders WHERE id = ?")
    .bind(orderId)
    .first<OrderRow>();
}

export interface NewOrder {
  id: string;
  companyId: string;
  clientId: string;
  threadId: string;
  orderKey: string;
  number: string;
  currency: string;
  totalMinor: number;
  cart: string;
}

// Saves an order. When its key is there already, that order stays and this one is dropped.
export async function createOrder(database: D1Database, order: NewOrder): Promise<void> {
  await database
    .prepare(
      `INSERT INTO orders (id, company_id, client_id, thread_id, order_key, number, currency, total_minor, cart)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (order_key) DO NOTHING`,
    )
    .bind(order.id, order.companyId, order.clientId, order.threadId, order.orderKey, order.number, order.currency, order.totalMinor, order.cart)
    .run();
}
