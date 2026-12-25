// The functions that describe themselves: what they say they take is what they check, their answers are what
// their cards are given, and one company's rows are never another's.
import { applyD1Migrations, createExecutionContext, env, reset } from "cloudflare:test";
import type { D1Migration } from "cloudflare:test";
import { CARD_PROPS } from "@smartcog/shared/cardProps";
import { constructZodSchema } from "@smartcog/shared/constructZodSchema";
import type { ParameterDefinition } from "@smartcog/shared/constructZodSchema";
import { FUNCTION_NAME } from "@smartcog/shared/functionsServiceContracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import FunctionsService from "../src/index";
import type { Env } from "../src/types";

const { DB, TEST_MIGRATIONS } = env as unknown as Env & { TEST_MIGRATIONS: D1Migration[] };
let service: FunctionsService;
let memory: Record<string, unknown> | null;

// Calls a function as a thread's agent does, keeping what it asks to have kept.
async function call(name: string, input: Record<string, unknown> = {}, companyId = "acme"): Promise<any> {
  const answer = await service.runFunction({ name, companyId, clientId: "c", threadId: "t", input, memory });
  if (answer.memory !== undefined) memory = answer.memory;
  return answer.output;
}

const put = (collection: string, id: string, data: unknown, companyId = "acme", position = 0) =>
  DB.prepare("INSERT INTO collection_items (company_id, collection, id, position, data) VALUES (?, ?, ?, ?, ?)").bind(companyId, collection, id, position, JSON.stringify(data)).run();

beforeEach(async () => {
  memory = null;
  await applyD1Migrations(DB, TEST_MIGRATIONS);
  service = new FunctionsService(createExecutionContext(), env as unknown as Env);
  await DB.prepare("INSERT INTO companies (id, name) VALUES ('acme', 'Acme'), ('rival', 'Rival')").run();
});
afterEach(() => reset());

describe("every function", () => {
  it("describes itself in a form a tool's row can keep", async () => {
    const functions = await service.listFunctions();
    expect(new Set(functions.map(({ name }) => name)).size).toBe(functions.length);
    for (const { name, label, description, parameters, card } of functions) {
      expect(name).toMatch(FUNCTION_NAME);
      expect([label, description].every((words) => words.length > 5)).toBe(true);
      expect(card === null || card in CARD_PROPS).toBe(true);
      expect(() => constructZodSchema(JSON.stringify(parameters) as unknown as ParameterDefinition), name).not.toThrow();
    }
    expect(functions.find(({ name }) => name === "reviews.show_reviews")!.parameters).toMatchObject({ properties: { order: { enum: ["newest", "best", "worst"] } } });
  });

  it("answers a wrong input, a wrong name and its own mistakes with { error }, and never throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await call("band.show_tours", { id: 7 })).toEqual({ error: expect.stringMatching(/^id: /) });
    expect(await call("band.sing")).toEqual({ error: expect.stringContaining("band.sing") });
    await DB.prepare("DROP TABLE collection_items").run();
    expect(await call("band.show_people")).toEqual({ error: expect.not.stringContaining("SQL") });
  });
});

describe("the questionnaire", () => {
  beforeEach(async () => {
    const questions: [string, object][] = [
      ["consent", { text: "May we write to you?", choices: ["Yes"] }],
      ["job", { text: "Employed or on your own?", choices: ["Employed", "On my own"], nextByAnswer: { "On my own": "opened" } }],
      ["married", { text: "Married?", choices: ["Yes", "No"], next: "since" }],
      ["opened", { text: "When did you open?", next: "since" }],
      ["since", { text: "Since when?", onlyIf: { id: "married", answer: "Yes" }, isOptional: true }],
      ["end", { text: "That is all.", isClosing: true }],
    ];
    for (const [position, [id, data]] of questions.entries()) await put("questionnaire.questions", id, data, "acme", position);
  });

  it("asks one question at a time, and goes where the answers lead", async () => {
    expect(await call("questionnaire.ask_question")).toMatchObject({ question: { id: "consent", choices: ["Yes"] }, step: 1, answers: [] });
    expect(await call("questionnaire.save_answer", { id: "consent", answer: "Yes" })).toMatchObject({ question: { id: "job" }, step: 2 });
    expect(await call("questionnaire.save_answer", { id: "job", answer: "On my own" })).toMatchObject({ question: { id: "opened" } });
    const last = await call("questionnaire.save_answer", { id: "opened", answer: "In May" });
    expect(last).toMatchObject({ question: null, hint: "Every question is answered. That is all.", answers: [{ id: "consent" }, { id: "job", answer: "On my own" }, { id: "opened", answer: "In May" }] });
    expect(CARD_PROPS.question.safeParse(last).success).toBe(true);
  });

  it("asks what one answer opens, and forgets nothing when an answer changes the way", async () => {
    for (const [id, answer] of [["consent", "Yes"], ["job", "Employed"], ["married", "Yes"]] as const) await call("questionnaire.save_answer", { id, answer });
    expect(await call("questionnaire.show_answers")).toMatchObject({ question: { id: "since" } });
    expect(await call("questionnaire.change_answers", { changes: [{ id: "job", answer: "On my own" }] })).toMatchObject({ question: { id: "opened" } });
    expect(await call("questionnaire.change_answers", { changes: [{ id: "job", answer: "Employed" }] })).toMatchObject({ question: { id: "since" } });
  });

  it("keeps only the answer to the question that is open", async () => {
    expect(await call("questionnaire.save_answer", { id: "married", answer: "Yes" })).toEqual({ error: "The open question is consent. Ask that one." });
    expect(await call("questionnaire.save_answer", { id: "consent", answer: "Maybe" })).toEqual({ error: "The answer to consent must be one of: Yes." });
    expect(memory).toBeNull();
    await call("questionnaire.save_answer", { id: "consent", answer: "Yes" });
    expect(await call("questionnaire.save_answer", { id: "consent", answer: "Yes" })).toMatchObject({ error: expect.stringContaining("answered already") });
    expect(await call("questionnaire.change_answers", { changes: [{ id: "job", answer: "Employed" }] })).toEqual({ error: "job has no answer yet." });
  });

  it("pauses and goes on where it was", async () => {
    await call("questionnaire.save_answer", { id: "consent", answer: "Yes" });
    expect(await call("questionnaire.pause")).toEqual({ status: "paused", answered: 1 });
    expect(await call("questionnaire.show_answers")).toMatchObject({ isPaused: true });
    expect(await call("questionnaire.ask_question")).toMatchObject({ isPaused: false, question: { id: "job" } });
  });

  it("is only the company's own, and starts over from a memory that makes no sense", async () => {
    expect(await call("questionnaire.ask_question", {}, "rival")).toEqual({ error: "This company has no questions to ask." });
    memory = { answers: 7 };
    expect(await call("questionnaire.ask_question")).toMatchObject({ question: { id: "consent" } });
  });
});

describe("the band", () => {
  const tour = (date: string, more: object = {}) => ({ name: "Night", date, time: "8:00 PM", venue: "The Hall", place: "Haifa", description: "", status: "available", ticketId: null, ...more });

  it("shows the concerts to come, at the shop's own prices", async () => {
    const options = JSON.stringify([{ id: "ticket_type", label: "Ticket", isRequired: true, choices: [
      { value: "ga", label: "Standing", extraMinor: 0, isAvailable: true, isDefault: true }, { value: "vip", label: "VIP", extraMinor: 17_500, isAvailable: true, isDefault: false },
    ] }]);
    await DB.batch([
      DB.prepare("INSERT INTO shops (company_id, currency, order_prefix) VALUES ('acme', 'USD', 'AC')"),
      DB.prepare("INSERT INTO products (company_id, id, kind, name, price_minor, options) VALUES ('acme', 'night', 'ticket', 'Night', 7500, ?)").bind(options),
    ]);
    await put("band.tours", "late", tour("2099-05-01"));
    await put("band.tours", "soon", tour("2099-01-01", { ticketId: "night" }));
    await put("band.tours", "gone", tour("2001-01-01"));

    const all = await call("band.show_tours");
    expect(all.events.map((event: any) => event.id)).toEqual(["soon", "late"]);
    expect(all.events[0]).toMatchObject({ priceFrom: "$75.00", ticketOption: "ticket_type", tickets: [{ value: "ga", price: "$75.00" }, { value: "vip", label: "VIP", price: "$250.00" }] });
    expect(all.events[1]).toMatchObject({ priceFrom: null, tickets: [] });
    expect(CARD_PROPS.tours.safeParse(all).success).toBe(true);
    expect((await call("band.show_tours", { id: "gone" })).events).toHaveLength(1);
    expect(await call("band.show_tours", { id: "soon" }, "rival")).toHaveProperty("error");
    expect(await call("band.show_tours", {}, "rival")).toMatchObject({ events: [], hint: expect.any(String) });
  });

  it("shows albums, and has a song ready without saying it plays", async () => {
    const song = (id: string) => ({ id, title: id, length: "3:10", audioUrl: null });
    await put("band.albums", "home", { name: "Home", artist: "We", year: "2025", coverUrl: "", songs: [song("a"), song("b")], featuredSongId: "b" });
    const albums = await call("band.show_albums");
    expect(CARD_PROPS.music.safeParse(albums).success).toBe(true);
    expect(JSON.stringify(albums)).not.toContain("featuredSongId");
    expect(await call("band.play_song")).toMatchObject({ playing: { id: "b", album: "Home" }, hint: expect.stringContaining("tap") });
    expect(await call("band.play_song", { id: "a" })).toMatchObject({ playing: { id: "a" } });
    expect(await call("band.play_song", { id: "zzz" })).toHaveProperty("error");
  });

  it("shows videos, pictures and people, and leaves out a row that is broken", async () => {
    const report = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await put("band.videos", "v", { title: "Live", thumbnailUrl: "", embedUrl: "https://www.youtube.com/embed/v", about: "" });
    await put("band.videos", "bad", { title: 7 });
    await put("band.photos", "p", { url: "https://a.example/p.jpg", alt: "On stage" });
    await put("band.people", "dana", { name: "Dana", role: "Drums", bio: "", imageUrl: "", facts: [], links: {} });
    expect((await call("band.show_videos")).videos).toHaveLength(1);
    expect(report.mock.calls.flat().join()).toContain("collection_item_invalid");
    expect(CARD_PROPS.videos.safeParse(await call("band.show_photos")).success).toBe(true);
    expect(CARD_PROPS.people.safeParse(await call("band.show_people", { id: "dana" })).success).toBe(true);
  });
});

it("shows reviews as they were written, in the order asked for", async () => {
  await put("reviews.summary", "summary", { name: "Acme", score: 4.6, scoreLabel: "Excellent", total: 3, url: "https://reviews.example", summary: "", spread: [2, 0, 0, 0, 1] });
  const review = (stars: number, date: string) => ({ author: "Kim", date, stars, title: "", words: "Fast", reply: null });
  await put("reviews.reviews", "a", review(5, "2026-01-01"));
  await put("reviews.reviews", "b", review(1, "2026-02-01"));
  await put("reviews.reviews", "c", review(5, "2026-03-01"));
  const ids = async (input: object) => (await call("reviews.show_reviews", input as never)).reviews.map((one: any) => one.id);
  expect(await ids({})).toEqual(["c", "b", "a"]);
  expect(await ids({ order: "worst" })).toEqual(["b", "c", "a"]);
  expect(await ids({ stars: 5, limit: 1 })).toEqual(["c"]);
  expect(CARD_PROPS.reviews.safeParse(await call("reviews.show_reviews")).success).toBe(true);
  expect(await call("reviews.show_reviews", {}, "rival")).toEqual({ error: "This company has no reviews to show." });
});
