// src/kit/defineFunction.ts
// How a function is written: its words, what it takes, its card and its code, all in one place. Everything
// else, from the dashboard's list to the check of its inputs, is worked out from this.

import type { CardName } from "@smartcog/shared/cardProps";
import type { FunctionAnswer, FunctionDescription } from "@smartcog/shared/functionsServiceContracts";
import { z } from "zod";

// What a function may use besides its inputs.
export interface FunctionTools {
  database: D1Database;
  companyId: string;
  // What this directory's functions kept for the thread the last time, or null
  memory: Record<string, unknown> | null;
}

export interface FunctionDefinition {
  describe(): FunctionDescription;
  // Checks the inputs and runs the code. A wrong input is an { error } the model can put right
  run(input: unknown, tools: FunctionTools): Promise<FunctionAnswer>;
}

interface FunctionSetup<Input extends z.ZodObject> {
  // directory.name, as in band.show_tours
  name: string;
  group: string;
  label: string;
  description: string;
  input: Input;
  card: CardName | null;
  run(input: z.output<Input>, tools: FunctionTools): Promise<FunctionAnswer> | FunctionAnswer;
}

export function defineFunction<Input extends z.ZodObject>({ input, run, ...words }: FunctionSetup<Input>): FunctionDefinition {
  return {
    describe: () => ({ ...words, parameters: describeInput(input) }),
    run: async (value, tools) => {
      const checked = input.safeParse(value);
      if (checked.success) return run(checked.data, tools);
      const [problem] = checked.error.issues;
      return { output: { error: `${problem!.path.join(".") || "The input"}: ${problem!.message}` } };
    },
  };
}

// The inputs as a tool's row keeps them: plain JSON schema, without what only a validator reads.
function describeInput(input: z.ZodObject): Record<string, unknown> {
  const { $schema: _schema, additionalProperties: _additional, ...definition } = z.toJSONSchema(input, { io: "input" });
  return definition;
}
