# Reaching Bridgarr from outside your home

Invite links only work if your friends can open Bridgarr from wherever they are. That means Bridgarr needs an **HTTPS address on the internet**, like `https://bridgarr.example.com`.

This guide covers three ways to do that. If you're not sure, use **Cloudflare Tunnel**: no ports to open on your router, free HTTPS, and nothing about your home network is exposed.

| | Cloudflare Tunnel | Reverse proxy + domain | Tailscale |
|---|---|---|---|
| Open ports on your router | None | 80 and 443 | None |
| You need | A domain on Cloudflare (free plan) | A domain or dynamic DNS name | A Tailscale account |
| Friends need | Just the link | Just the link | Tailscale installed, unless you use Funnel |
| Best for | Most people | People who already run Caddy, Nginx Proxy Manager or Traefik | Small, private groups |

Only Bridgarr goes through this. **Don't route Plex video through Cloudflare** (it's against their terms, and slow). Plex has its own remote access under *Plex → Settings → Remote Access*. Keep Radarr, Sonarr and the other apps private, too; Bridgarr talks to them on your home network.

---

## Option 1: Cloudflare Tunnel (recommended)

You need a domain whose DNS is on Cloudflare. If you don't have one, buy one through Cloudflare (about $10 a year) or move an existing domain's DNS there.

1. In the Cloudflare dashboard, open **Zero Trust → Networks → Tunnels → Create a tunnel**. Choose **Cloudflared**, name it `bridgarr`, and copy the token from the install command (the long string after `--token`).
2. Add `cloudflared` next to Bridgarr in your `docker-compose.yml`, on a private network with a fixed address range:

   ```yaml
   services:
     bridgarr:
       image: ghcr.io/schwaby412/bridgarr:latest
       container_name: bridgarr
       restart: unless-stopped
       ports:
         - "5150:5150"            # keep for use at home; remove to allow access only through the tunnel
       volumes:
         - ./config:/config
       environment:
         - TRUSTED_PROXIES=172.30.0.2
         - ALLOWED_HOSTS=bridgarr.example.com,192.168.1.10:5150,localhost:5150
       networks: [bridgarr-net]

     cloudflared:
       image: cloudflare/cloudflared:latest
       container_name: cloudflared
       restart: unless-stopped
       command: tunnel --no-autoupdate run
       environment:
         - TUNNEL_TOKEN=paste-your-token-here
       networks:
         bridgarr-net:
           ipv4_address: 172.30.0.2   # fixed, so Bridgarr can trust exactly this container

   networks:
     bridgarr-net:
       ipam:
         config:
           - subnet: 172.30.0.0/24
   ```

   Replace `bridgarr.example.com` with your address and `192.168.1.10` with the computer's address on your home network.
3. Back in Cloudflare, on the tunnel's **Public Hostname** tab, add: subdomain `bridgarr`, your domain, type **HTTP**, URL **`bridgarr:5150`**.
4. Run `docker compose up -d`. Open `https://bridgarr.example.com`. It should show Bridgarr's sign-in page.

**Why those two settings?** `TRUSTED_PROXIES` (cloudflared's fixed address) tells Bridgarr to believe the visitor address and "this was HTTPS" that cloudflared passes along. Without it, everyone looks like one visitor (so one person's wrong passwords would lock everyone out) and sign-in cookies aren't marked Secure. `ALLOWED_HOSTS` makes Bridgarr refuse requests for any other host name.

Cloudflare Access (the login screen Cloudflare can put in front of a site) is optional. If you turn it on, make a bypass rule for `/join/*` and `/api/join/*`, or invited friends can't get in.

---

## Option 2: Reverse proxy with your own domain

You need a domain (or a free dynamic DNS name such as DuckDNS) pointing at your home's public IP address, and your router forwarding ports **80** and **443** to the computer running the proxy.

### Caddy

Caddy gets HTTPS certificates for you.

```yaml
services:
  bridgarr:
    image: ghcr.io/schwaby412/bridgarr:latest
    container_name: bridgarr
    restart: unless-stopped
    volumes:
      - ./config:/config
    environment:
      - TRUSTED_PROXIES=172.30.0.3
      - ALLOWED_HOSTS=bridgarr.example.com
    networks: [bridgarr-net]

  caddy:
    image: caddy:2
    container_name: caddy
    restart: unless-stopped
    ports: ["80:80", "443:443"]
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile
      - caddy-data:/data
    networks:
      bridgarr-net:
        ipv4_address: 172.30.0.3

networks:
  bridgarr-net:
    ipam:
      config:
        - subnet: 172.30.0.0/24
volumes:
  caddy-data:
```

`Caddyfile`:

```
bridgarr.example.com {
    reverse_proxy bridgarr:5150
}
```

### Nginx Proxy Manager

Add a **Proxy Host**: domain `bridgarr.example.com`, scheme `http`, forward host `bridgarr` (or the computer's IP), port `5150`. On the SSL tab, request a Let's Encrypt certificate and turn on **Force SSL**. Then set `TRUSTED_PROXIES` to Nginx Proxy Manager's address (give it a fixed address on a shared network, as in the Caddy example) and `ALLOWED_HOSTS` to your domain. Trust only the proxy's own address, not the whole network: Docker's gateway address is in that range too, and every visitor from your home network arrives through it.

Bridgarr must be at the root of its own host name (`bridgarr.example.com`), not under a path like `example.com/bridge`.

---

## Option 3: Tailscale

Install Tailscale on the computer running Bridgarr.

- **Private:** share that computer with each friend from the Tailscale admin console. They install Tailscale and open `http://<computer-name>:5150`. Nothing is on the public internet, but every friend needs Tailscale.
- **Public, with Funnel:** run `tailscale funnel 5150` on that computer. Tailscale gives you an `https://<computer-name>.<tailnet>.ts.net` address that works for anyone. Set `TRUSTED_PROXIES=127.0.0.1` and `ALLOWED_HOSTS` to that name (Funnel connects from the same machine).

---

## After it works

1. In Bridgarr, go to **Settings → Invites** and set **Invite links start with** to your new `https://` address.
2. On your phone, turn off Wi-Fi and open Bridgarr's address. Go to **Health → Security check**. It judges how you're reaching Bridgarr right now; fix anything it flags.
3. Send yourself an invite link and open it on your phone to see what friends will see.

### What's reachable from the internet

Everything in Bridgarr needs a sign-in except: the sign-in page, the invite join page (needs a valid code, and guessing is rate-limited), incoming webhooks from your apps (need the secret token in the URL), and the page's own files. Your apps' API keys and your Plex token never leave the server.
