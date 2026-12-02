# Changelog

All notable changes to Bridgarr. Versions follow [semantic versioning](https://semver.org): 1.x updates never need you to change your setup.

## 1.2.4

**New**
- Bazarr on the Health page's Updates card: its version and whether a newer release is out. Betas are only offered if you're already running one.

## 1.2.3

**Fixed**
- After an update, browsers and Cloudflare could keep showing the old pages for up to an hour (Ctrl+F5 didn't help behind Cloudflare). Bridgarr now adds the file's version to the address of its scripts and styles, so the new version loads straight away.

## 1.2.2

**New**
- Settings → Users → **Pre-approve Overseerr users**: everyone with an Overseerr account gets in the first time they sign in with Plex, without waiting for approval. Bridgarr syncs Overseerr's user list every hour, when someone new signs in, and when you press *Sync now*. People waiting for approval who are in Overseerr are approved. Admins and disabled accounts are never changed, nobody is made an admin, and pre-approvals for people removed from Overseerr before they signed in are removed.

## 1.2.1

**New**
- Tautulli on the Health page: its version and whether an update is out, on the Updates card.
- A health issue, plus a notification, when Tautulli loses its connection to your Plex server and stops recording watch history.

## 1.2.0

**New: Tautulli (optional)**
- Connect Tautulli in Settings → Apps to see watch status across Bridgarr. Everyone sees only their own history; admins see everyone's.
- Title pages say whether you've watched it, how far you got through a show, and (admins) who else has.
- Library marks what you've watched and how far into a show you are, with Watched, Unwatched and In progress filters.
- Requests show whether the person who asked for something has watched it yet.
- New Stats page: your plays and hours, the most watched movies and shows for a week, month, 3 months or year, and (admins) the most active people.
- Not watched lately (admins, on Stats): movies or shows nobody has played in 3, 6, 12 or 24 months, with their size, so you can decide what to delete. Titles added recently are left out.

## 1.1.0

**New**
- Edit pending requests from the Requests page (admins): change who requested it, the seasons, the Radarr or Sonarr server, quality profile, root folder and language profile, or move it between standard and 4K. Overseerr can't switch an existing request to or from 4K, so Bridgarr makes the new request first and then removes the old one.

**Fixed**
- Trailers failed with YouTube error 153. The trailer player now tells YouTube which site it's on; nothing else about Bridgarr's privacy settings changed.
- Saving an Overseerr API key on the setup screen or in Settings → Apps was refused because of the characters Overseerr keys use.

**Docs**
- README with a banner, screenshots and a quick start; app icon in `docs/images` for dashboards.

## 1.0.0

The first public release.

**Setting up**
- Setup screen on first start: enter the code from the log, sign in with Plex to become the owner, connect your apps with a Test button for each. No config file needed.
- Settings → Apps to add, test and change app connections later. Apps in config.json still work and are shown as locked.
- Runs as PUID/PGID (default 1000) and fixes the config folder's permissions on start.

**Invites (like Wizarr)**
- Invite links that add people to your Plex server with the libraries you choose, plus limits on uses, link expiry, downloads, Live TV and content rating.
- Welcome walkthrough for new people: their libraries, getting Plex on their devices, requesting, house rules.
- Timed access: Plex share and Bridgarr access end automatically, with a reminder 3 days before.

**Everything else**
- One place to browse, request and manage Overseerr, Radarr, Sonarr, Prowlarr, Bazarr and Lidarr.
- Explore with trailers, title and person pages, library, calendar, activity, health.
- Accounts with Plex sign-in, roles, approvals, content limits and single sign-on.
- Notifications to Discord, ntfy, Pushover, Telegram, Gotify, webhooks and Apprise, plus an in-app bell.
- Backup and restore from Settings → About & backup.
- Update check (twice a day, can be turned off) and a notice when a new version is out.
- "Ambient light" design: the interface takes its color from the artwork on screen. Dark and light themes.
