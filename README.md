<p align="center">
  <img src="docs/images/banner.png" alt="Bridgarr" width="100%">
</p>

<p align="center">
  <a href="https://github.com/schwaby412/bridgarr/releases/latest"><img src="https://img.shields.io/github/v/release/schwaby412/bridgarr?label=release&color=f2b450" alt="Latest release"></a>
  <a href="https://github.com/schwaby412/bridgarr/actions/workflows/ci.yml"><img src="https://github.com/schwaby412/bridgarr/actions/workflows/ci.yml/badge.svg" alt="Tests"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/schwaby412/bridgarr?color=5cc8e0" alt="MIT license"></a>
  <a href="https://github.com/schwaby412/bridgarr/pkgs/container/bridgarr"><img src="https://img.shields.io/badge/docker-ghcr.io%2Fschwaby412%2Fbridgarr-2b2c32?logo=docker&logoColor=white" alt="Docker image"></a>
</p>

<p align="center">
  <a href="#quick-start"><b>Quick start</b></a> &nbsp;·&nbsp;
  <a href="docs/remote-access.md"><b>Reach it from anywhere</b></a> &nbsp;·&nbsp;
  <a href="CHANGELOG.md"><b>Changelog</b></a>
</p>

Bridgarr is one web app in front of your Plex media server and the apps behind it: **Overseerr, Radarr, Sonarr, Prowlarr, Bazarr and Lidarr**, plus **Tautulli** for watch history. Your apps keep doing the work. Bridgarr gives you and the people you share with one place to browse, request and keep track of things, and gives you what those apps don't have together: **one set of accounts**, **invite links that add friends to your Plex server**, and **one place for notifications**.

It runs as a single Docker container with no database, and sets itself up from the browser.

![Explore: a trending title with its artwork filling the screen](docs/images/explore.jpg)

<sub>Screenshots use demo data with placeholder art. With your own server connected, you see your real posters, and the interface takes its color from them.</sub>

## Highlights

### Browse and request

Streaming-style rows, trailers, cast, collections and "you might also like". Request a movie, a whole collection or just some seasons. Requests go through Overseerr under each person's own account, so your approval rules and quotas still apply.

<table>
  <tr>
    <td width="50%"><img src="docs/images/title.jpg" alt="Title page"></td>
    <td width="50%"><img src="docs/images/title-light.jpg" alt="Title page in the light theme"></td>
  </tr>
</table>

### Invite friends to your Plex server

Like Wizarr, built in. Create a link with the libraries you choose, a use limit and an expiry, and optionally timed access, downloads, Live TV and a content rating limit. Your friend opens it, signs in with Plex (or makes a free account), and they're on your server with a Bridgarr account and a short welcome walkthrough. When timed access runs out, Bridgarr removes their Plex share.

<table>
  <tr>
    <td width="50%"><img src="docs/images/invite-link.jpg" alt="A new invite link"></td>
    <td width="50%"><img src="docs/images/join.jpg" alt="The page a friend sees when they open the link"></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/welcome.jpg" alt="Welcome walkthrough: what you can watch"></td>
    <td width="50%"><img src="docs/images/welcome-devices.jpg" alt="Welcome walkthrough: getting Plex on your devices"></td>
  </tr>
</table>

### Run your apps from one place

The library, download queue, calendar, requests and every app's health checks, without opening five tabs. Notifications for requests, downloads, outages, low disk space and stalled downloads go to Discord, ntfy, Pushover, Telegram, Gotify, webhooks or Apprise, and to a bell in the app.

<table>
  <tr>
    <td width="50%"><img src="docs/images/dashboard.jpg" alt="Dashboard"></td>
    <td width="50%"><img src="docs/images/library.jpg" alt="Library"></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/requests.jpg" alt="Requests"></td>
    <td width="50%"><img src="docs/images/health.jpg" alt="Health"></td>
  </tr>
</table>

### Set up in the browser

No config file. Enter the one-time code from the log, sign in with Plex, and connect each app with a Test button that tells you what's wrong when it doesn't work.

<table>
  <tr>
    <td width="50%"><img src="docs/images/setup-code.jpg" alt="Setup: the one-time code"></td>
    <td width="50%"><img src="docs/images/setup-apps.jpg" alt="Setup: connecting your apps"></td>
  </tr>
</table>

### On your phone

Everything works at phone size, including the invite and welcome screens.

![Bridgarr on three phones: Explore, a title page and the welcome walkthrough](docs/images/phones.jpg)

## Quick start

```yaml
services:
  bridgarr:
    image: ghcr.io/schwaby412/bridgarr:latest
    container_name: bridgarr
    restart: unless-stopped
    ports:
      - "5150:5150"
    volumes:
      - ./config:/config
    environment:
      - TZ=America/New_York
```

```bash
docker compose up -d
docker logs bridgarr      # shows the one-time setup code
```

Open `http://<your server>:5150`, enter the code, sign in with Plex and connect your apps. The full [install guide](#install) covers updating, backups, Linux permissions and running without Docker.

Adding Bridgarr to a dashboard like Homepage, Homarr or Unraid? Use [`docs/images/icon.png`](docs/images/icon.png) (512×512) or [`icon.svg`](docs/images/icon.svg).

## Every page

| Page | What it does | Who sees it |
|---|---|---|
| Dashboard | Service status, pending requests, health issue count, missing subs, lowest disk, downloads, this week's releases | Everyone (summary stats: admins) |
| Explore | Streaming-style rows: trending, popular, upcoming, by genre, New & Popular. Request from any card; hide titles you don't want to see | Everyone |
| Title pages | Overview, rating, trailer, cast, "you might also like", a whole movie collection with *Request the N missing*, seasons, 4K requests, *Report a problem*. Admins also get interactive search | Everyone |
| Person pages | Biography and filmography, filtered to what's *not in your library*, with request buttons and **Follow** | Everyone |
| Search | Movies, TV and people via Overseerr; **Music** tab searches Lidarr | Everyone |
| Requests | Movie/TV requests (approve some seasons, **edit pending ones**: requester, seasons, server, quality profile, folder, standard or 4K; decline with a reason, retry, delete) and music requests | Users see only their own; admins act on all |
| Reports | Problem reports (Overseerr issues): bad audio, missing subtitles, wrong file. Conversation thread, resolve/reopen | Users see their own; admins see all |
| Library | Movies, series and music. Poster/rows/overview views (remembered per user), stats, bulk select (monitor, profile, search, delete), detail with interactive search, rename preview, subtitles | Everyone (actions: admins) |
| Activity | Combined download queue (refreshes every 10 s) with remove / blocklist; combined history | Queue: everyone; actions and history: admins |
| Calendar | Upcoming episodes, movie releases and albums, two weeks at a time | Everyone |
| Stats | With Tautulli: your plays and hours, most watched movies and shows, most active people, and **Not watched lately** (titles nobody has played in months, with their size) | Everyone (people and cleanup: admins) |
| Health | Health checks from every app, jobs running and coming up, available updates, disk space, indexer back-offs, Bazarr wanted lists, Tautulli's Plex connection, **security check** | Admins |
| Settings | Searchable. Users, **Invites**, **Apps**, Notifications, Indexers, Quality profiles, Download clients, Root folders, Subtitles, **About & backup** (version, updates, backup, restore, server messages), links to native settings | Admins |
| Account | Profile, following, hidden titles, your own notification channels and what to be told about, sign out everywhere | Everyone |
| 🔔 Bell | In-app alerts with pop-ups: everything for admins, your own requests/reports/follows for users | Everyone |

## Look and feel

"Ambient light": the interface has no fixed brand color. It takes its glow from the poster or backdrop on screen, and falls back to a "house lights" color each person picks. Dark and light themes (or follow your system), saved per user so they follow you between devices. Everything is responsive down to phone width.

**Trailers.** Explore opens with a full-width billboard of trending titles and title pages use the same treatment: the backdrop art fades into the title's trailer, playing muted in the background, with a sound toggle and a **Play trailer** button for the full player. Hover any poster for a quick ▶ trailer. Trailers come from YouTube via Overseerr and use `youtube-nocookie.com`. Background playback can be turned off per user (Account → Appearance) and never starts when the device asks for reduced motion or data saving.

## How it works

- A small Node server (no npm packages at runtime) holds the API keys and proxies calls to each service. **API keys never reach the browser.**
- Each service can live on a different host. You give Bridgarr each service's internal URL.
- Non-admins go through an allowlist (`server/policy.js`). They can read the library, calendar, queue and their own requests, and make new requests, nothing else. New requests are tagged with the signed-in user's Overseerr account, so Overseerr's approval rules and quotas still apply.
- Users, app connections, channels, rules and settings are kept in `config/bridgarr-data.json` (written atomically, file mode 600). Back it up with the rest of your config.

## Accounts

Sign-in is **Plex** (the same PIN flow Overseerr uses), with an optional local admin password for when plex.tv is down.

**Roles:** owner (the person who set Bridgarr up), `admin`, `user`, `pending` (signed in, waiting for approval) and `disabled`.

**Who gets in the first time:**
- The owner, who claimed Bridgarr on the setup screen.
- Anyone in `auth.admins` in `config.json`. They always come in as admin, and their role can't be changed in the UI, so you can't lock yourself out.
- Anyone in `auth.users`, or anyone with access to your Plex server (when `allowServerUsers` is on and either `plex.serverId` is set or Plex is connected under Settings → Invites).
- Anyone who opens an **invite link** (see below).
- Anyone you **pre-approve** by Plex username or email on Settings → Users.
- Everyone with an **Overseerr** account, when *Pre-approve Overseerr users* is on (Settings → Users). Bridgarr syncs the list every hour, when someone new signs in, and on *Sync now*. It approves people waiting for approval, never changes admins or disabled accounts, and never makes anyone an admin.

Under Settings → Users → *New accounts* you choose whether newcomers come straight in as users or wait for your approval.

**Sessions:** the login cookie only identifies the account, and Bridgarr checks the account's role on every request. Changing someone's role takes effect on their next click. Disabling an account, deleting it, or pressing **Sign out** ends all of that person's sessions at once. Anyone can also use **Sign out everywhere** on their own Account page.

For requests to work, a person's Plex account also has to exist in Overseerr (*Users → Import Plex Users*).

## Invite links (like Wizarr)

Settings → **Invites**:

1. **Connect Plex** with the account that owns your server. Bridgarr keeps that token in `bridgarr-data.json` and never sends it to a browser. (You can put `plex.token` and `plex.serverId` in `config.json` instead.)
2. **Create an invite link.** Pick the libraries, how many people can use it, when the link stops working, how long their access lasts, downloads, Live TV and a content limit.
3. Send the link. The person signs in with Plex (or creates a free account), and Bridgarr shares the server with them, accepts the Plex invite for them, creates their Bridgarr account and shows a short **welcome walkthrough**: their libraries, how to get Plex on their TV or phone, how to request things, and your house rules.

**Timed access:** when it runs out, Bridgarr removes their Plex share, signs them out and notifies you. They get a heads-up 3 days before. Use **Restore** or **Change end date** on Settings → Users to give more time. The link that gave timed access can't be reused to start it again.

Kids, Family and Teens content limits are sent to Plex as rating filters, so they apply in the Plex apps too. Deleting an account can also remove their Plex access. Set **Invite links start with** to the address your friends use to reach Bridgarr.

The Plex sharing calls are the same ones Plex Web and Wizarr use. If Plex changes them, the error appears on the join page and nothing is half-created.

## Notifications

Bridgarr is the hub. The apps send events to it, Bridgarr checks the services itself, and rules decide which channels hear about what.

**Where events come from**

| Source | How | Events |
|---|---|---|
| Radarr, Sonarr, Lidarr | Webhook (Settings → Connect → Webhook) | Grabbed, imported, upgraded, added, needs manual attention |
| Overseerr | Webhook (Settings → Notifications → Webhook) | New request, approved, declined (with your reason), available, failed; problem reported, replied to, resolved |
| Bazarr | Its Apprise notifications, pointed at Bridgarr with a `json://` URL | Subtitles downloaded |
| Bridgarr's own monitor | Polls every 60 s (adjustable) | Service down / back up, new or resolved health issues (all apps), disk below a threshold, stalled downloads, new titles from people you follow |

Settings → Notifications lists the exact URL to paste into each app. Every URL carries a secret token, which you can regenerate. Prowlarr needs no webhook because the monitor watches its health. The monitor only alerts on *changes*. The first check after install records a baseline, so existing problems aren't all announced at once, and a service only counts as down after two failed checks in a row.

**Where they can go:** Discord, ntfy, Pushover, Telegram, Gotify, any JSON webhook (Home Assistant, n8n, etc.), and **Apprise**, which covers email, Slack, Teams, Signal, Matrix and about 100 more. Bridgarr sends to the first six directly. For Apprise, run the `caronc/apprise` container (commented out in `docker-compose.yml`) and set its URL under *Monitoring & delivery*.

**Routing:**
- **Shared channels + rules (admins).** Each rule sends the events you tick to the channels you pick, for example "Problems → Pushover + Discord" and "Activity → Discord". When several rules match, each channel still gets the event only once. With no rules yet, *Create starter rules* sets up those two.
- **Personal channels (everyone).** On the Account page, each person can add their own channels and choose which updates about *their own* requests they want: approved, declined, available, failed. Bridgarr matches the Overseerr requester to their Bridgarr account by email or username.

Every channel has a **Test** button. *Recent notifications* shows the last 100 notifications and where each one did or didn't get delivered. Secrets such as tokens and webhook URLs are hidden after saving; leave the masked value alone to keep it.

## More features

**Interactive search.** On a title page or a library item (admins), see every release Radarr/Sonarr found in the order the app prefers them, with quality, custom-format score, size, age, peers and the exact reasons any release was rejected. The top acceptable one is marked as what an automatic search would grab. Grab any release, including a rejected one if you want to override.

**Stalled downloads.** Settings → Notifications → *Monitoring & delivery*. When a Radarr, Sonarr or Lidarr download makes no progress for the time you set, Bridgarr removes it from the client, blocklists that release and lets the app search for another. Or choose "just tell me". It gives up after 3 swaps of the same title in 24 hours and alerts you instead.

**Follow people.** Follow an actor, director or writer from their page. Every 6 hours Bridgarr checks their credits and alerts you (bell + your channels) when a new title appears. The first check only records what exists.

**Content limits.** On Settings → Users, give any non-admin a maximum rating: Kids (G/TV-G), Family (PG/TV-PG), Teens (PG-13/TV-14) or Adults (R/TV-MA). Titles above it — and titles with no US rating — disappear from Explore, search, title pages, collections, library, calendar and queue for that person, and they can't request them. This filters Bridgarr only; set Plex's own restrictions for playback.

**Watch status (Tautulli).** Add Tautulli in Settings → Apps (address on port 8181; API key under Tautulli *Settings → Web Interface → API*, with *Enable API* ticked). Title pages, the library and the Requests page then show what's been watched, and the Stats page appears. People see only their own history; admins see everyone's. Bridgarr matches Plex items to titles through Overseerr, so Overseerr needs to be connected too.

**Music (Lidarr).** Add Lidarr to the config and you get a Music tab in Library, albums in the calendar, music in the queue, Lidarr health and webhooks, and music requests: users request an artist, admins approve, Bridgarr adds it to Lidarr (first quality profile, metadata profile and root folder) and starts the album search. Admins' own requests are added straight away.

**Backup and restore.** Settings → *About & backup*. See [Backup and restore](#backup-and-restore).

**Single sign-on and trusted networks** (config only, off by default):
- `trustedHeader` / `trustedEmailHeader` + `trustedProxies`: behind Authentik, Authelia or similar, Bridgarr trusts e.g. `Remote-User` / `Remote-Email` — but only from the proxy IPs/CIDRs you list. Unknown people get an account using the *New accounts* rule; config admins are admins.
- `trustedNetworks` + `trustedNetworkUser` (also needs `allowedHosts`): requests from these CIDRs (e.g. `192.168.1.0/24`) are signed in as that existing account without a login. `X-Forwarded-For` is only believed from `trustedProxies`. Neither method sets a cookie; it's checked on every request. Only use this on a network you trust completely.

## Security

- **API keys stay on the server.** The browser only talks to Bridgarr; Bridgarr holds every app's key.
- **Sessions:** signed, HttpOnly, SameSite=Lax cookies. Role and revocation are checked on every request. The cookie is marked Secure automatically when the request arrived over HTTPS (directly or via a `trustedProxies` proxy that sets `X-Forwarded-Proto`).
- **Cross-site request forgery:** every change (POST/PUT/PATCH/DELETE) must come from Bridgarr's own origin. Requests from other sites — including other apps on the same server at a different port — are refused.
- **Plex sign-in** is bound to the browser that started it, so a sign-in link someone else completes can't be redeemed elsewhere.
- **Local admin password:** 5 wrong attempts per IP locks it for 15 minutes.
- **Regular users** go through an allowlist (`server/policy.js`); advanced request options (server, profile, root folder, tags) are stripped; they only see their own requests and reports.
- **Personal notification channels** can't point at private/LAN addresses (checked when saved and again when sending) and can't use Apprise, so users can't make Bridgarr probe your network.
- **Headers:** strict Content-Security-Policy, no framing (clickjacking), no-sniff, `no-store` on API responses.
- **`allowedHosts`:** set this to the names you reach Bridgarr by (e.g. `["bridgarr.lan", "bridgarr.example.com"]`). It blocks DNS-rebinding, and is **required** before `trustedNetworks` will work.
- **First-run setup** needs a one-time code from the server's log, so a stranger who finds a fresh install can't claim it. The owner can't be demoted or deleted by other admins.
- **Health → Security check** looks at how you're reaching Bridgarr right now and tells you exactly what to change (HTTPS, trusted proxy, allowed hosts, weak secrets).
- **No runtime dependencies,** the app runs as an unprivileged user (PUID/PGID), data file is mode 600.

Things to know: the config file and `bridgarr-data.json` contain secrets (API keys, channel tokens) — keep the config folder private and back it up securely. "Sign out" ends that browser's session; use "Sign out everywhere" if a device is lost.

## Install

You need Docker (Docker Desktop on Windows or macOS is fine). Bridgarr itself needs no database and no config file.

1. Make a folder for Bridgarr and save this as `docker-compose.yml` in it:

   ```yaml
   services:
     bridgarr:
       image: ghcr.io/schwaby412/bridgarr:latest
       container_name: bridgarr
       restart: unless-stopped
       ports:
         - "5150:5150"
       volumes:
         - ./config:/config
       environment:
         - TZ=America/New_York   # your time zone
         # On Linux, match the owner of ./config (run `id`):
         # - PUID=1000
         # - PGID=1000
   ```

2. Start it: `docker compose up -d`
3. Open `http://<that computer's address>:5150`. The **setup screen** asks for a one-time setup code. Find it with `docker logs bridgarr`, or in `config/setup-code.txt`.
4. **Sign in with Plex.** That account becomes Bridgarr's owner; use the one that owns your Plex server.
5. **Connect your apps.** For each app, paste its address (as Bridgarr's container reaches it, e.g. `http://192.168.1.20:7878`) and its API key, and press *Test*. API keys are under *Settings → General* in each app (Bazarr: *Settings → General → Security*).
6. Your Plex server is connected automatically if your account owns exactly one; otherwise pick it.

Then, under **Settings → Notifications**, add a channel and paste the webhook URLs into your apps, and under **Settings → Invites**, start inviting people. To let friends in from outside your home, follow **[Reaching Bridgarr from outside your home](docs/remote-access.md)**.

### Updating

```bash
docker compose pull
docker compose up -d
```

Your accounts and settings carry over. When a release changes the data format, Bridgarr upgrades `bridgarr-data.json` on start and keeps the old one as `bridgarr-data.json.v<N>.bak`. Settings → *About & backup* tells you when a new version is out (it checks GitHub twice a day; you can turn that off).

### Backup and restore

Settings → *About & backup* → **Download backup** makes one zip with fresh backups from Radarr, Sonarr, Lidarr and Prowlarr plus Bridgarr's own data. **Restore from a backup** takes that zip back; Bridgarr saves a copy of its current data first. Restore the *arr backups inside each app (*System → Backup*). Overseerr and Bazarr have no backup API; back up their config folders.

### Optional: config.json and environment variables

Everything on the setup screen can instead come from `config/config.json` (see `config/config.example.json`) or environment variables, which suits Unraid templates and infrastructure-as-code. Apps set this way show as *Set in config.json* in Settings and can't be changed from the UI.

`PORT`, `SESSION_SECRET`, `SECURE_COOKIES`, `ALLOWED_HOSTS`, `ALLOWED_ORIGINS`, `<SERVICE>_URL`, `<SERVICE>_API_KEY`, `<SERVICE>_PUBLIC_URL` (service = `OVERSEERR`, `RADARR`, `SONARR`, `LIDARR`, `PROWLARR`, `BAZARR`, `TAUTULLI`), `PLEX_SERVER_ID`, `PLEX_TOKEN`, `BRIDGARR_ADMINS`, `BRIDGARR_USERS` (comma-separated), `ALLOW_SERVER_USERS`, `LOCAL_ADMIN_PASSWORD`, `TRUSTED_HEADER`, `TRUSTED_EMAIL_HEADER`, `TRUSTED_PROXIES`, `TRUSTED_NETWORKS`, `TRUSTED_NETWORK_USER`, `BRIDGARR_CONFIG` (path to config file), `BRIDGARR_DATA` (path to the data file; defaults to `bridgarr-data.json` next to the config), `PUID`, `PGID`.

If you list admins in `auth.admins` or set `localAdminPassword`, the setup screen is skipped.

### Without Docker

Node 20 or newer:

```bash
npm install
npm run build
npm start          # serves on :5150, data in config/
```

### Troubleshooting

- **Can't find the setup code:** `docker logs bridgarr`. It changes each time Bridgarr restarts, until setup is done.
- **"Couldn't reach Radarr":** inside Docker, `localhost` means Bridgarr's own container. Use the computer's address, or the app's container name if they share a Docker network.
- **Something else:** Settings → *About & backup* → *Recent server messages* → **Copy for a bug report**, and include that when you open an issue.

## Development

```bash
npm install
npm run watch                                # rebuilds the front end on change
node --watch server/index.js                 # setup screen on first run, data in config/
```

### Tests

```bash
npm test          # API, security, invites, setup and restore suites (Node only, about a minute)
npm run test:ui   # browser tests too: npm i -D playwright && npx playwright install chromium
```

Each suite starts fake versions of Overseerr, the *arr apps, plex.tv and TMDB (`tests/mock.mjs`, `tests/harness.mjs`), so nothing real is touched. GitHub Actions runs them on every push (`.github/workflows/ci.yml`).

### Releasing

1. Set `"version"` in `package.json` and add a `## <version>` section to `CHANGELOG.md`.
2. `git tag v1.2.3 && git push origin v1.2.3`

`.github/workflows/release.yml` runs the tests, publishes `ghcr.io/<owner>/bridgarr` for amd64 and arm64 (tags `1.2.3`, `1.2`, `1` and `latest`), and creates the GitHub release from the changelog. Data format changes go in `server/store.js` (`DATA_VERSION` and `MIGRATIONS`).

Layout:

```
server/
  index.js        routes + API proxy
  setup.js        first-run setup, app connections
  invites.js      invite links, Plex sharing, welcome, timed access
  plex.js         plex.tv sign-in and sharing calls
  users.js        accounts, roles, session checks
  store.js        JSON data file and its migrations
  policy.js       what non-admins may call through the proxy
  content.js      content limits (rating filters)
  music.js        music requests -> Lidarr
  watch.js        watch status and stats from Tautulli
  backup.js       backup-everything zip
  ip.js           CIDR matching for trusted proxies/networks
  security.js     CSRF/origin + Host checks, security headers, rate limits, SSRF guard, security check
  logbuf.js       recent log lines for Settings
  notify/
    catalog.js    event list and channel types (add a channel type here + a sender)
    senders.js    Discord, ntfy, Pushover, Telegram, Gotify, webhook, Apprise
    notifier.js   channels, rules, personal prefs, dispatch, delivery log
    hooks.js      turns each app's webhook payload into events
    monitor.js    polling: outages, health, disk space, stalled downloads, follows
web/src/          App.jsx, pages/*.jsx, pages/settings/*.jsx, components/*.jsx
tests/            run.mjs (runner), *.test.mjs, ui/*.cjs, fake services
docs/             remote-access.md
```

## License

MIT. See [LICENSE](LICENSE).
