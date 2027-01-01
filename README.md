# Quiet Racers: the driving server

This small program connects players who drive together: positions, rooms, traffic, chat. Accounts, friends, coins and cars are in the database, not here. It needs no secret key and stores nothing.

## Put it on the internet (Render, free plan)
1. Make a free account at github.com. Make a new repository, for example `quiet-racers-server`.
2. In the repository press **Add file > Upload files** and upload the files of this folder (not the folder itself): `index.mjs`, `cars.json`, `package.json`, `package-lock.json`, `Dockerfile`, `render.yaml`. Press **Commit changes**.
3. Make a free account at render.com with "Sign in with GitHub".
4. Press **New > Web Service**, choose the repository. Language: **Docker**. Region: **Singapore**. Instance type: **Free**. Press **Deploy**.
5. Wait until it says "Live". Open the address it shows, with `/health` at the end. A line that begins with `{"ok":true` means that it works.
6. Enter the address in the database, table `private.servers`: `insert into private.servers (id,url,region) values (1,'wss://YOUR-NAME.onrender.com','Singapore');` The game finds it by itself, no new version is needed.

The free plan goes to sleep when nobody is there. The first player then waits up to a minute. A paid plan stays awake. Prices are on the page of the provider.
Run only one instance: the rooms are in the memory of the program.

## Settings (all optional)
`REGION` name shown in the list; `MAX_CONN` most connections, 200; `PUBLIC` number of public servers; `PER_IP` connections from one address; `SUPABASE_URL`, `SUPABASE_KEY` project address and **publishable** key, for another project.
`TEST` switches the checks off that catch cheating. It is for tests on your own computer. Never set it on the real server.

## Tests
`node test.mjs <url> <anon key> <control url>` checks everything with real connections against a local copy of the database, `load` as a fourth word measures 16 to 64 players.
