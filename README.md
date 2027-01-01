# Quiet Racers: the driving server

This small program connects players who drive together: positions, rooms, traffic, chat. Accounts, friends, coins and cars are in the database, not here. It needs no secret key and stores nothing.

`core.mjs` is the server itself. `worker.mjs` runs it on Cloudflare, `index.mjs` on any computer or host with Node.

## Cloudflare (free plan, no card)
Dashboard: **Workers & Pages > Create > Import a repository**, choose this repository, press **Deploy**. `wrangler.jsonc` holds all settings. Or from a computer: `npx wrangler deploy`.
The address is `https://quiet-racers.YOUR-NAME.workers.dev`. With `/health` at the end it answers `{"ok":true,...}`.

Free limits for a day: 100,000 requests, where 20 messages of a player count as one. A player sends about 10 messages a second, so this is about 50 hours of driving a day, all players together. After that the server answers again on the next day (midnight UTC).

## Any other host
Node 20 or newer: `npm ci --omit=dev`, then `SUPABASE_URL=... SUPABASE_KEY=... node index.mjs`. There is a `Dockerfile` too. Run one instance only, the rooms are in its memory.

## Tell the game
`insert into private.servers (id,url,region) values (1,'wss://ADDRESS','Asia');` in the database. No new version of the game is needed.

## Settings
`REGION`, `MAX_CONN` (200), `PER_IP`, `PUBLIC=0` for no public servers, `SUPABASE_URL` and `SUPABASE_KEY` (the **publishable** key). `TEST` switches cheat checks off and is for tests on your own computer only.

## Tests
`node test.mjs <url> <anon key> <control url>` against a local copy of the database. With `WRANGLER=/path/to/wrangler` in front, the same tests run against the Cloudflare version.
