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

## Races and traffic (version 4, game 3.2 and later)
- Two players of the same room: invitation (30 s), grid, 5 s countdown on the server's clock, race, result. Drag Race: empty road. Traffic Race: the traffic follows from a seed and the clock, so it is the same in both games without being sent.
- The server decides who wins: it refuses movement before the start, more distance than a car can cover since the start, jumps and impossible times. Before the start a lost player ends the race without a winner, afterwards the other one wins.
- Racers see only each other; the others do not see them meanwhile.
- On the public servers the traffic is what most players choose; in a room its owner decides.
- No message of this server gives anybody coins or points. Games older than 3.2 (version 3) are told to update.
- Settings for tests: `ASK` `GRID` `GONE` `REST` `CALM` in milliseconds.
