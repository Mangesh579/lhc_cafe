# Speed: what was done and the optional café-network route

## What is already in the code (2026-11-30)
- **Active Orders** asks for the open orders only (`GET /orders?active=1`). It used to download the café's whole order history every 5 seconds on every device.
- **GET /orders** fetches the lines, corrections and cancelled KOTs of all orders in 3 queries. It used to run 3 queries for every order.
- **The Order Log** opens on the last 30 days, and "Show all history" loads everything. Its date filter now follows the Nepal day.
- **Replies are gzipped** before they leave the café's internet line. JSON shrinks 80 to 90%.
- **The browser's permission check (CORS preflight)** is remembered for 2 hours. Before, Chrome forgot it after 5 seconds, so most taps went through the tunnel twice.
- **Background cards** pause while the tab is hidden; the stock-request card checks every 15 s instead of 5 s. The new-order and table-request sounds still check every 5 s.
- **Moving between pages** reuses data loaded in the last 10 s.
- **The Speed card** on the admin's Dashboard shows:
  - this device to the server, typical and worst;
  - the server's own database time;
  - the server calling itself through the tunnel;
  - the slowest API calls since the last restart.

Measure first: open the Dashboard as the admin on a café device, press **Test again** a few times, and note the numbers.

## Optional: the direct route over the café network
**What it does:** café devices reach the PC in a few milliseconds instead of going out through the Cloudflare tunnel. Devices outside the café keep using the tunnel. Nothing is replaced, and removing one Vercel variable undoes it.

**Do it only if** the Speed card still shows the tunnel above about 250 ms after the changes above.

**What you need:** the café Wi-Fi on 192.168.2.x, the PC at 192.168.2.50, and the API port (`ss -ltnp | grep -i node` on the server).

**It must be HTTPS.** The app is served over HTTPS (Vercel), and a page on HTTPS cannot call a plain `http://` address: the browser blocks it as mixed content. So `VITE_LAN_API_BASE` must be an `https://` URL with a certificate the browsers trust, such as `https://lan-api.sulimhadurbar.com:8443` with the Let's Encrypt certificate Caddy gets in step 3. `http://192.168.2.50:3000` or a self-signed certificate will not work. If `VITE_LAN_API_BASE` is not reachable this way, the app simply keeps using the tunnel.

### 1. DNS record
In Cloudflare, open the domain, then DNS, then **Add record**:
- Type: A
- Name: `lan-api`
- IPv4: `192.168.2.50`
- Proxy status: **DNS only** (grey cloud)

### 2. API token, for the certificate
In Cloudflare, go to My Profile, then API Tokens, then **Create Token**. Use the **Edit zone DNS** template for your domain and copy the token.

### 3. Caddy on the PC (WSL)
Download Caddy with the Cloudflare DNS module:
```bash
mkdir -p ~/caddy && cd ~/caddy
curl -L -o caddy "https://caddyserver.com/api/download?os=linux&arch=amd64&p=github.com%2Fcaddy-dns%2Fcloudflare"
chmod +x caddy
./caddy list-modules | grep cloudflare   # must print dns.providers.cloudflare
```

Create `~/caddy/Caddyfile`. Replace 3000 with the API port:
```
lan-api.sulimhadurbar.com:8443 {
	tls {
		dns cloudflare {env.CF_API_TOKEN}
	}
	reverse_proxy 127.0.0.1:3000
}
```

Create `~/caddy/start-caddy.sh`. The token stays only in this file:
```bash
#!/bin/bash
export CF_API_TOKEN="paste-your-token-here"
cd ~/caddy && exec ./caddy run --config Caddyfile
```

Start it under PM2:
```bash
chmod 700 ~/caddy/start-caddy.sh
pm2 start ~/caddy/start-caddy.sh --name caddy --interpreter bash
pm2 save
pm2 logs caddy --lines 30   # look for: certificate obtained for lan-api.sulimhadurbar.com
```

### 4. Open port 8443 to the café network
In Windows PowerShell as administrator:
```powershell
netsh interface portproxy show all
```
- **If a rule for port 3000 is listed,** add the same rule for 8443, with the same connectaddress:
  ```powershell
  netsh interface portproxy add v4tov4 listenport=8443 listenaddress=0.0.0.0 connectport=8443 connectaddress=<same as the 3000 rule>
  ```
- **If no rules are listed,** skip that command.

Either way, allow the port through the firewall:
```powershell
New-NetFirewallRule -DisplayName "Cafe API 8443" -Direction Inbound -Protocol TCP -LocalPort 8443 -Action Allow
```

### 5. Test from a café device
Open `https://lan-api.sulimhadurbar.com:8443/api/speed/ping`. It should show `{"ok":true}` with a padlock.
- **If the name doesn't resolve,** the router is blocking private addresses in DNS ("DNS rebinding protection"). Allow `sulimhadurbar.com` in the router, or ask for the router-side alternative.

### 6. Switch it on in the app
In Vercel, open Settings, then Environment Variables. Add `VITE_LAN_API_BASE` with the value `https://lan-api.sulimhadurbar.com:8443`, then **Redeploy**.

Newer Chrome asks once on each device: **"… wants to access devices on your local network"**. Press **Allow**. The API already answers Chrome's private-network check.

### 7. Check it worked
On a café device, the Speed card should show:
- **Café network:** a few ms;
- **This device is using:** the café network.

On a phone on mobile data it should say **the tunnel**.

**To undo,** delete `VITE_LAN_API_BASE` in Vercel and redeploy.

## Optional experiment: tunnel protocol
Some connections run more smoothly over HTTP/2 than the tunnel's default QUIC.
1. Add `protocol: http2` at the top level of the cloudflared config (`~/.cloudflared/config.yml` or `/etc/cloudflared/config.yml`).
2. Restart cloudflared.
3. Compare with **Test again**. If it's no better, remove the line.
