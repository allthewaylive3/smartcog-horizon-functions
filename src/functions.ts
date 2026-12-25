// src/functions.ts
// Every function that describes itself. A new one is written in its directory and named here; the
// dashboard's list, a tool's inputs and its card follow from it.

import type { FunctionAnswer, FunctionCall, FunctionDescription } from "@smartcog/shared/functionsServiceContracts";
import { playSong, showAlbums, showPeople, showPhotos, showTours, showVideos } from "./band/band";
import type { FunctionDefinition } from "./kit/defineFunction";
import { askQuestion, changeAnswers, pauseQuestions, saveAnswer, showAnswers } from "./questionnaire/questionnaire";
import { showReviews } from "./reviews/reviews";

const DEFINITIONS: FunctionDefinition[] = [
  askQuestion, saveAnswer, changeAnswers, showAnswers, pauseQuestions,
  showTours, showAlbums, playSong, showVideos, showPhotos, showPeople,
  showReviews,
];

const FUNCTIONS = new Map(DEFINITIONS.map((definition) => [definition.describe().name, definition]));

export function listFunctions(): FunctionDescription[] {
  return DEFINITIONS.map((definition) => definition.describe());
}

// Runs one function. Whatever goes wrong in it, the assistant gets an { error } and carries on.
export async function runFunction(database: D1Database, { name, companyId, input, memory }: FunctionCall): Promise<FunctionAnswer> {
  const definition = FUNCTIONS.get(name);
  if (definition === undefined) return { output: { error: `There is no function called ${name}.` } };
  try {
    return await definition.run(input, { database, companyId, memory });
  } catch (error) {
    console.error(JSON.stringify({ event: "function_failed", name, companyId, error: String(error) }));
    return { output: { error: "That didn't work. Try something else, or tell the visitor." } };
  }
}
