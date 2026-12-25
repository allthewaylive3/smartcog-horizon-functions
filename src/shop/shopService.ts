// src/shop/shopService.ts
// ENTRY: the shops, for the agents Worker. It checks what it is given; the logic is beside it.

import { WorkerEntrypoint } from "cloudflare:workers";
import { MAX_CART_LINES, MAX_QUANTITY } from "@smartcog/shared/shopServiceContracts";
import type {
  CartLine, LineAnswer, OrderAnswer, OrderRequest, PricedCart, Product, ShopServiceRpc,
} from "@smartcog/shared/shopServiceContracts";
import { z } from "zod";
import { companyIdSchema } from "../kit/checks";
import type { Env } from "../types";
import { placeOrder, readReceipt } from "./orders";
import { priceCart, resolveLine, toProduct } from "./pricing";
import { getProducts, getShop } from "./shopQueries";

const linesSchema = z
  .array(z.object({
    lineId: z.string().min(1).max(300),
    productId: z.string().min(1).max(100),
    options: z.record(z.string().max(64), z.string().max(100)),
    quantity: z.number().int().min(1).max(MAX_QUANTITY),
  }))
  .max(MAX_CART_LINES);

// ============================================================================================
// ShopService: products, carts, orders and receipts.
// Why a class: a service binding calls its methods. Cloudflare makes one per call.
// ============================================================================================
export class ShopService extends WorkerEntrypoint<Env> implements ShopServiceRpc {
  // Nobody browses here
  override async fetch(): Promise<Response> {
    return new Response("not found", { status: 404 });
  }

  async findProducts(companyId: string, ids: string[] | null): Promise<Product[]> {
    const shop = await getShop(this.env.DB, companyIdSchema.parse(companyId));
    if (shop === null) return [];
    const rows = await getProducts(this.env.DB, companyId, ids);
    return rows.map((row) => toProduct(row, shop.currency));
  }

  async resolveLine(companyId: string, productId: string, options: Record<string, string>): Promise<LineAnswer> {
    const [row] = await getProducts(this.env.DB, companyIdSchema.parse(companyId), [productId]);
    return resolveLine(row ?? null, productId, options);
  }

  async priceCart(companyId: string, lines: CartLine[]): Promise<PricedCart> {
    return priceCart(this.env.DB, companyIdSchema.parse(companyId), linesSchema.parse(lines));
  }

  async placeOrder(companyId: string, request: OrderRequest): Promise<OrderAnswer> {
    return placeOrder(this.env.DB, companyIdSchema.parse(companyId), { ...request, lines: linesSchema.parse(request.lines) });
  }

  async getReceipt(orderId: string): Promise<string | null> {
    return readReceipt(this.env.DB, orderId);
  }
}
