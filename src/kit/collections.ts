// src/kit/collections.ts
// Reads what a company has to show: its tours, its albums, its reviews. Each collection's own schema says
// what an item holds, and every read names the company.

import type { z } from "zod";

// A company's items of one collection, in their order. An item that isn't what the schema says is left out
// and reported: one broken row must not empty the card.
export async function readCollection<Schema extends z.ZodType>(
  database: D1Database,
  companyId: string,
  collection: string,
  schema: Schema,
): Promise<({ id: string } & z.output<Schema>)[]> {
  const { results } = await database
    .prepare(
      `SELECT i.id, i.data FROM collection_items i
       JOIN companies co ON co.id = i.company_id AND co.status = 'active'
       WHERE i.company_id = ? AND i.collection = ? ORDER BY i.position, i.id`,
    )
    .bind(companyId, collection)
    .all<{ id: string; data: string }>();

  return results.flatMap(({ id, data }) => {
    const item = schema.safeParse(readJson(data));
    if (item.success) return [{ ...(item.data as object), id } as { id: string } & z.output<Schema>];
    console.error(JSON.stringify({ event: "collection_item_invalid", companyId, collection, id }));
    return [];
  });
}

// Reads JSON; anything else is undefined, which no schema takes.
function readJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // Reported by the caller, with the row's id
    return undefined;
  }
}
