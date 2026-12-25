# smartcog-horizon-functions

What SmartCog's assistants can do besides talk: sell, book, and the rest. One Cloudflare Worker with no public address
and a directory for each subject. Only our own Workers can call it.

| Directory | What it does | Who calls it |
|---|---|---|
| `shop/`, `rooms/` | Products, what a cart costs, orders, receipts, rooms and dates | The agent, through `ShopService` |
| `appointments/` | Free times and bookings in a company's Cal.com calendar | The agent, through `AppointmentService` |
| `questionnaire/`, `band/`, `reviews/` | Questions one at a time; concerts, music, videos, people; reviews | The agent, by name, through the default entrypoint |

## Add a function

1. Write it in its directory with `defineFunction`: its name, words for the model, inputs in zod, its card and its code.
2. Name it in `src/functions.ts`.

The dashboard asks this Worker for its list, so nothing changes anywhere else. What a function shows comes from the
company's rows in `collection_items`; what a visitor's thread must remember is handed in and given back.

```sh
pnpm install && pnpm check && pnpm test     # no login needed; no test reaches a calendar
```

Before the first deploy: the database's id in `wrangler.toml` (the same as in `smartcog-chat-back`), and the secret
`wrangler secret put CAL_EU_API_KEY`.
