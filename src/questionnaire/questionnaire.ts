// src/questionnaire/questionnaire.ts
// Asks a company's questions one at a time, and finds the next one from the answers so far. The questions
// are the company's rows; the answers are kept by the visitor's thread and handed in with every call.

import type { CardProps } from "@smartcog/shared/cardProps";
import { z } from "zod";
import { readCollection } from "../kit/collections";
import { defineFunction } from "../kit/defineFunction";
import type { FunctionTools } from "../kit/defineFunction";

const questionSchema = z.object({
  text: z.string(),
  // Empty when any words will do
  choices: z.array(z.string()).default([]),
  isOptional: z.boolean().default(false),
  // Asked only when an earlier question got this answer
  onlyIf: z.object({ id: z.string(), answer: z.string() }).optional(),
  // Where each answer leads, and where all others do. Left out, the next one in order
  nextByAnswer: z.record(z.string(), z.string()).default({}),
  next: z.string().optional(),
  // The last line, said when there is nothing left to ask
  isClosing: z.boolean().default(false),
});
type Question = { id: string } & z.output<typeof questionSchema>;

// What the thread keeps between calls. Anything else in there counts as nothing. The empty one is made anew
// each time: this Worker serves many visitors at once, and a shared one would hand one's answers to another.
const memorySchema = z
  .object({ answers: z.record(z.string(), z.string()), isPaused: z.boolean() })
  .catch(() => ({ answers: {}, isPaused: false }));
type Memory = z.output<typeof memorySchema>;

const answerInput = {
  id: z.string().max(100).describe("The question's id"),
  answer: z.string().min(1).max(500).describe("The visitor's answer. When there are choices, exactly one of them"),
};

// Walks the questions the way these answers lead: the ones passed, and the one that is still open.
export function findPath(questions: Question[], answers: Record<string, string>): { passed: Question[]; open: Question | null } {
  const passed: Question[] = [];
  let index = 0;
  while (index < questions.length) {
    const question = questions[index]!;
    if (question.isClosing) return { passed, open: question };

    const isAsked = question.onlyIf === undefined || answers[question.onlyIf.id] === question.onlyIf.answer;
    const answer = answers[question.id];
    if (isAsked && answer === undefined) return { passed, open: question };
    if (isAsked) passed.push(question);

    const target = (answer === undefined ? undefined : question.nextByAnswer[answer]) ?? question.next;
    const next = target === undefined ? index + 1 : questions.findIndex((one) => one.id === target);
    // Only ever forward, so a mistake in the rows can't send anyone round in a circle
    index = Math.max(next, index + 1);
  }
  return { passed, open: null };
}

// What the card shows and the assistant reads.
function describeState(questions: Question[], { answers, isPaused }: Memory): CardProps<"question"> & { hint: string } {
  const { passed, open } = findPath(questions, answers);
  const isOver = open === null || open.isClosing;
  return {
    question: isOver ? null : { id: open.id, text: open.text, choices: open.choices },
    step: Math.min(passed.length + 1, passed.length + (isOver ? 0 : 1)),
    // How many there will be isn't known while an answer can still change the way
    total: Math.max(passed.length + (isOver ? 0 : 1), questions.filter((question) => !question.isClosing && question.onlyIf === undefined).length),
    isPaused,
    answers: passed.map((question) => ({ id: question.id, question: question.text, answer: answers[question.id]! })),
    hint: isOver
      ? `Every question is answered. ${open?.text ?? ""}`.trim()
      : `Ask only this question, in your own short words${open.isOptional ? ". It may stay unanswered: then save \"-\"" : ""}.`,
  };
}

const readQuestions = ({ database, companyId }: FunctionTools) => readCollection(database, companyId, "questionnaire.questions", questionSchema);
const NO_QUESTIONS = { output: { error: "This company has no questions to ask." } };

// Says why an answer can't be kept, or null when it can.
function findAnswerProblem(questions: Question[], id: string, answer: string): string | null {
  const question = questions.find((one) => one.id === id && !one.isClosing);
  if (question === undefined) return `There is no question with the id ${id}.`;
  if (question.choices.length > 0 && !question.choices.includes(answer)) return `The answer to ${id} must be one of: ${question.choices.join(" | ")}.`;
  return null;
}

export const askQuestion = defineFunction({
  name: "questionnaire.ask_question",
  group: "Questionnaire",
  label: "Ask the next question",
  description: "Shows the next question of the questionnaire. Call it to start, and to go on after a pause.",
  input: z.object({}),
  card: "question",
  run: async (_input, tools) => {
    const questions = await readQuestions(tools);
    if (questions.length === 0) return NO_QUESTIONS;
    const memory = { ...memorySchema.parse(tools.memory), isPaused: false };
    return { output: describeState(questions, memory), memory };
  },
});

export const saveAnswer = defineFunction({
  name: "questionnaire.save_answer",
  group: "Questionnaire",
  label: "Keep an answer",
  description: "Keeps the visitor's answer to the question that is open, and shows the next one.",
  input: z.object(answerInput),
  card: "question",
  run: async ({ id, answer }, tools) => {
    const questions = await readQuestions(tools);
    if (questions.length === 0) return NO_QUESTIONS;
    const memory = memorySchema.parse(tools.memory);

    // A model that guesses ahead would fill in what nobody said
    const { open, passed } = findPath(questions, memory.answers);
    if (open?.id !== id) {
      const isPassed = passed.some((question) => question.id === id);
      return { output: { error: isPassed ? `${id} is answered already. To change it, call the function that changes answers.` : `The open question is ${open?.id ?? "none"}. Ask that one.` } };
    }
    const problem = findAnswerProblem(questions, id, answer);
    if (problem !== null) return { output: { error: problem } };
    const next = { answers: { ...memory.answers, [id]: answer }, isPaused: false };
    return { output: describeState(questions, next), memory: next };
  },
});

export const changeAnswers = defineFunction({
  name: "questionnaire.change_answers",
  group: "Questionnaire",
  label: "Change answers",
  description: "Changes answers the visitor gave before. Give only the ones that change.",
  input: z.object({ changes: z.array(z.object(answerInput)).min(1).max(30) }),
  card: "question",
  run: async ({ changes }, tools) => {
    const questions = await readQuestions(tools);
    const memory = memorySchema.parse(tools.memory);
    for (const { id, answer } of changes) {
      if (memory.answers[id] === undefined) return { output: { error: `${id} has no answer yet.` } };
      const problem = findAnswerProblem(questions, id, answer);
      if (problem !== null) return { output: { error: problem } };
    }
    const next = { ...memory, answers: { ...memory.answers, ...Object.fromEntries(changes.map(({ id, answer }) => [id, answer])) } };
    return { output: describeState(questions, next), memory: next };
  },
});

export const showAnswers = defineFunction({
  name: "questionnaire.show_answers",
  group: "Questionnaire",
  label: "Show the answers",
  description: "Shows what the visitor has answered so far.",
  input: z.object({}),
  card: "question",
  run: async (_input, tools) => ({ output: describeState(await readQuestions(tools), memorySchema.parse(tools.memory)) }),
});

export const pauseQuestions = defineFunction({
  name: "questionnaire.pause",
  group: "Questionnaire",
  label: "Pause the questionnaire",
  description: "Puts the questionnaire aside when the visitor asks about something else. Their answers are kept.",
  input: z.object({}),
  card: null,
  run: async (_input, tools) => {
    const memory = { ...memorySchema.parse(tools.memory), isPaused: true };
    return { output: { status: "paused", answered: Object.keys(memory.answers).length }, memory };
  },
});
