// src/reviews/reviews.ts
// What customers said, and how it adds up. The words are copied from a review site into the company's rows;
// nothing here is ever written by a model.

import { reviewsProps } from "@smartcog/shared/cardProps";
import type { CardProps } from "@smartcog/shared/cardProps";
import { z } from "zod";
import { readCollection } from "../kit/collections";
import { defineFunction } from "../kit/defineFunction";

const summarySchema = reviewsProps.omit({ reviews: true });
const reviewSchema = reviewsProps.shape.reviews.element.omit({ id: true });

export const showReviews = defineFunction({
  name: "reviews.show_reviews",
  group: "Reviews",
  label: "Show the reviews",
  description: "Shows what customers say: the score, how it adds up, and their own words. Call it when someone asks whether to trust the company.",
  input: z.object({
    stars: z.number().int().min(1).max(5).optional().describe("Only reviews with this many stars"),
    order: z.enum(["newest", "best", "worst"]).optional().describe("Newest first unless asked otherwise"),
    limit: z.number().int().min(1).max(20).optional().describe("How many. 6 when left out"),
  }),
  card: "reviews",
  run: async ({ stars, order = "newest", limit = 6 }, { database, companyId }) => {
    const [[summary], reviews] = await Promise.all([
      readCollection(database, companyId, "reviews.summary", summarySchema),
      readCollection(database, companyId, "reviews.reviews", reviewSchema),
    ]);
    if (summary === undefined) return { output: { error: "This company has no reviews to show." } };

    const newestFirst = (first: { date: string }, second: { date: string }): number => second.date.localeCompare(first.date);
    const sorted = reviews
      .filter((review) => stars === undefined || review.stars === stars)
      .sort((first, second) => (order === "newest" ? 0 : order === "best" ? second.stars - first.stars : first.stars - second.stars) || newestFirst(first, second));
    const { id: _id, ...score } = summary;
    return { output: { ...score, reviews: sorted.slice(0, limit) } satisfies CardProps<"reviews"> };
  },
});
