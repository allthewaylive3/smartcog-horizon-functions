// src/band/band.ts
// What a band shows its fans: where it plays, its records, its videos, its pictures and its people.
// Everything is the company's own rows; tickets are products of its shop, so their prices are too.

import { peopleProps, toursProps, videosProps } from "@smartcog/shared/cardProps";
import type { CardProps } from "@smartcog/shared/cardProps";
import { formatPrice } from "@smartcog/shared/shopServiceContracts";
import { z } from "zod";
import { readCollection } from "../kit/collections";
import { defineFunction } from "../kit/defineFunction";
import type { FunctionTools } from "../kit/defineFunction";
import { toProduct } from "../shop/pricing";
import { getProducts, getShop } from "../shop/shopQueries";

const GROUP = "Band";
const one = (what: string) => ({ id: z.string().max(100).optional().describe(`The id of one ${what}. Leave it out for all of them`) });

// ===== Concerts =====

const tourSchema = toursProps.shape.events.element.omit({ id: true, priceFrom: true, ticketOption: true, tickets: true });

export const showTours = defineFunction({
  name: "band.show_tours",
  group: GROUP,
  label: "Show the concerts",
  description: "Shows the coming concerts, or one of them with its tickets. Call it for tour dates, venues and ticket prices.",
  input: z.object(one("concert")),
  card: "tours",
  run: async ({ id }, tools) => {
    const today = new Date().toISOString().slice(0, 10);
    const tours = await readCollection(tools.database, tools.companyId, "band.tours", tourSchema);
    // A concert that is over is still shown to someone who asks for it by name
    const wanted = tours.filter((tour) => (id === undefined ? tour.date >= today : tour.id === id)).sort((first, second) => first.date.localeCompare(second.date));
    if (wanted.length === 0) return { output: id === undefined ? { events: [], hint: "There is no concert coming up. Say so, and offer the music or the videos." } : missing("concert", id) };

    const tickets = await readTickets(tools, wanted.flatMap((tour) => (tour.ticketId === null ? [] : [tour.ticketId])));
    const events = wanted.map((tour) => ({ ...tour, ...(tickets.get(tour.ticketId ?? "") ?? { priceFrom: null, ticketOption: null, tickets: [] }) }));
    return { output: { events } satisfies CardProps<"tours"> };
  },
});

// What the shop sells a ticket for, by the ticket's product.
async function readTickets({ database, companyId }: FunctionTools, ids: string[]) {
  const [shop, rows] = await Promise.all([getShop(database, companyId), ids.length === 0 ? [] : getProducts(database, companyId, ids)]);
  const tickets = new Map<string, Pick<CardProps<"tours">["events"][number], "priceFrom" | "ticketOption" | "tickets">>();
  if (shop === null) return tickets;
  for (const row of rows.filter((one) => one.is_available === 1)) {
    const product = toProduct(row, shop.currency);
    const write = (extraMinor: number): string => formatPrice(product.priceMinor + extraMinor, shop.currency);
    const option = product.options[0];
    const choices = option?.choices.filter((choice) => choice.isAvailable) ?? [];
    tickets.set(product.id, { priceFrom: write(0), ticketOption: option?.id ?? null, tickets: choices.map(({ value, label, extraMinor }) => ({ value, label, price: write(extraMinor) })) });
  }
  return tickets;
}

// ===== Music =====

const albumSchema = z.object({
  name: z.string(), artist: z.string(), year: z.string(), coverUrl: z.string(),
  songs: z.array(z.object({ id: z.string(), title: z.string(), length: z.string(), audioUrl: z.string().nullable(), links: z.record(z.string(), z.string()).default({}) })),
  // The song played when nobody asks for another
  featuredSongId: z.string().optional(),
});
const readAlbums = ({ database, companyId }: FunctionTools) => readCollection(database, companyId, "band.albums", albumSchema);
type Album = Awaited<ReturnType<typeof readAlbums>>[number];

const writeAlbum = ({ id, name, artist, year, coverUrl, songs }: Album) => ({ id, name, artist, year, coverUrl, songs });

export const showAlbums = defineFunction({
  name: "band.show_albums",
  group: GROUP,
  label: "Show the albums",
  description: "Shows the band's albums, or the songs of one of them.",
  input: z.object(one("album")),
  card: "music",
  run: async ({ id }, tools) => {
    const albums = (await readAlbums(tools)).filter((album) => id === undefined || album.id === id);
    if (albums.length === 0 && id !== undefined) return { output: missing("album", id) };
    return { output: { albums: albums.map(writeAlbum), playing: null } satisfies CardProps<"music"> };
  },
});

export const playSong = defineFunction({
  name: "band.play_song",
  group: GROUP,
  label: "Play a song",
  description: "Shows a song ready to play. Without an id it is the band's newest. Call it when someone wants to hear something.",
  input: z.object({ id: z.string().max(100).optional().describe("The song's id. Leave it out for the newest") }),
  card: "music",
  run: async ({ id }, tools) => {
    const albums = await readAlbums(tools);
    const wanted = id ?? albums.find((album) => album.featuredSongId !== undefined)?.featuredSongId;
    const album = albums.find((one) => one.songs.some((song) => song.id === wanted));
    if (album === undefined) return { output: missing("song", wanted ?? "") };
    const song = album.songs.find((one) => one.id === wanted)!;
    const playing = { ...song, album: album.name, artist: album.artist, coverUrl: album.coverUrl };
    // The model can't press play, and shouldn't say that it did
    return { output: { albums: [], playing, hint: "The song waits on the card; the visitor starts it with a tap." } satisfies CardProps<"music"> & { hint: string } };
  },
});

// ===== Videos, pictures and people =====

const videoSchema = videosProps.shape.videos.element.omit({ id: true });
const photoSchema = videosProps.shape.photos.element;
const personSchema = peopleProps.shape.people.element.omit({ id: true });

export const showVideos = defineFunction({
  name: "band.show_videos",
  group: GROUP,
  label: "Show the videos",
  description: "Shows the band's videos, or one of them ready to play.",
  input: z.object(one("video")),
  card: "videos",
  run: async ({ id }, tools) => {
    const videos = (await readCollection(tools.database, tools.companyId, "band.videos", videoSchema)).filter((video) => id === undefined || video.id === id);
    if (videos.length === 0 && id !== undefined) return { output: missing("video", id) };
    return { output: { videos, photos: [] } satisfies CardProps<"videos"> };
  },
});

export const showPhotos = defineFunction({
  name: "band.show_photos",
  group: GROUP,
  label: "Show the pictures",
  description: "Shows the band's pictures.",
  input: z.object({}),
  card: "videos",
  run: async (_input, tools) => {
    const photos = await readCollection(tools.database, tools.companyId, "band.photos", photoSchema);
    return { output: { videos: [], photos: photos.map(({ url, alt }) => ({ url, alt })) } satisfies CardProps<"videos"> };
  },
});

export const showPeople = defineFunction({
  name: "band.show_people",
  group: GROUP,
  label: "Show the people",
  description: "Shows who is in the band, or one of them with their story.",
  input: z.object(one("person")),
  card: "people",
  run: async ({ id }, tools) => {
    const people = (await readCollection(tools.database, tools.companyId, "band.people", personSchema)).filter((person) => id === undefined || person.id === id);
    if (people.length === 0 && id !== undefined) return { output: missing("person", id) };
    return { output: { people } satisfies CardProps<"people"> };
  },
});

const missing = (what: string, id: string) => ({ error: `There is no ${what} with the id ${id.slice(0, 100)}. Show them all to find the right one.` });
