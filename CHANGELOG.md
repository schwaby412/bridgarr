# Changelog

All notable changes to Bridgarr. Versions follow [semantic versioning](https://semver.org): 1.x updates never need you to change your setup.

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
