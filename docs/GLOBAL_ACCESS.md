# PRView Global Access Guide

By default, PRView previews use `*.localhost` or a LAN IP with `sslip.io`, which only works on the host machine or the same local Wi-Fi/LAN.

To make preview URLs accessible from anywhere on the internet or across remote teams, choose one of the three options below.

---

## Option 1: Cloudflare Tunnel (Best for Home Servers Behind NAT)

Use Cloudflare Tunnel (`cloudflared`) when your server is on a home/office network without a static public IP or router port forwarding. Cloudflare also provides automatic HTTPS.

### Prerequisites
- A domain managed by Cloudflare DNS (for example, `example.com`).
- PRView running locally on Traefik port `80` (`prview setup`).

### Setup steps

1. **Install `cloudflared` on the PRView host:**
   ```bash
   curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg | sudo tee /usr/share/keyrings/cloudflare-main.gpg >/dev/null
   echo "deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main" | sudo tee /etc/apt/sources.list.d/cloudflared.list
   sudo apt update && sudo apt install -y cloudflared
   ```

2. **Authenticate and create a tunnel:**
   ```bash
   cloudflared tunnel login
   cloudflared tunnel create prview-tunnel
   ```

3. **Route a wildcard subdomain to the tunnel:**
   ```bash
   cloudflared tunnel route dns prview-tunnel "*.preview.example.com"
   ```

4. **Create `/etc/cloudflared/config.yml`** (replace `<TUNNEL_UUID>` with the ID printed in step 2):
   ```yaml
   tunnel: <TUNNEL_UUID>
   credentials-file: /root/.cloudflared/<TUNNEL_UUID>.json

   ingress:
     - hostname: "*.preview.example.com"
       service: http://127.0.0.1:80
     - service: http_status:404
   ```

5. **Run the tunnel as a background service:**
   ```bash
   sudo cloudflared service install
   sudo systemctl enable --now cloudflared
   ```

6. **Update your GitHub workflow (`domain` input):**
   ```yaml
   - uses: ./.github/actions/prview
     with:
       github-token: ${{ secrets.GITHUB_TOKEN }}
       domain: preview.example.com
   ```
   Reviewers anywhere can now open `https://pr-42.my-app.preview.example.com`.

---

## Option 2: Cloud VPS with a Public IP

Run PRView on an Ubuntu VPS (DigitalOcean, Hetzner, AWS EC2, Linode) with a static public IPv4 address (for example, `203.0.113.10`).

### Setup steps

1. **Open only HTTP/HTTPS (and SSH) in the firewall:**
   ```bash
   sudo ufw allow 22/tcp
   sudo ufw allow 80/tcp
   sudo ufw allow 443/tcp
   sudo ufw enable
   ```

2. **Bootstrap PRView on the VPS:**
   ```bash
   cd packages/cli && npm ci && chmod +x bin/prview.js && sudo npm link
   prview setup
   ```

3. **Choose how to route domains:**
   - **Zero-domain (`sslip.io`):** Pass `domain: 203.0.113.10.sslip.io` in `.github/workflows/prview.yml` (or detect the public IP dynamically with `curl -fsS https://api.ipify.org`).
   - **Custom domain + HTTPS:** Point a wildcard DNS `A` record (`*.preview.example.com`) to `203.0.113.10`, pass `domain: preview.example.com`, and configure Let's Encrypt on Traefik `:443` in `infra/traefik/traefik.yml`.

---

## Option 3: Tailscale (Private Global Access for Your Team)

Use Tailscale when previews must be reachable from anywhere, but **only** by teammates signed into your private Tailscale network (tailnet).

### Setup steps

1. **Install Tailscale on the PRView host and teammate laptops:**
   ```bash
   curl -fsSL https://tailscale.com/install.sh | sh
   sudo tailscale up
   ```

2. **Get the host's Tailscale IP (`100.x.y.z`):**
   ```bash
   tailscale ip -4
   ```

3. **Use the Tailscale IP in `.github/workflows/prview.yml`:**
   ```yaml
   - name: Detect Tailscale IP
     id: host
     run: echo "domain=$(tailscale ip -4).sslip.io" >> "$GITHUB_OUTPUT"

   - uses: ./.github/actions/prview
     with:
       github-token: ${{ secrets.GITHUB_TOKEN }}
       domain: ${{ steps.host.outputs.domain }}
   ```
   Preview URLs like `http://pr-42.my-app.100.88.12.34.sslip.io` work globally for tailnet members while staying unreachable from the public internet.

---

## Security Checklist for Public Hosts

- **Keep the control API private:** Bind `prview serve` to loopback (`prview serve --port 3001 --bind 127.0.0.1`) and do not open port `3001` or `5173` in `ufw`.
- **Access the dashboard safely:** Use an SSH tunnel (`ssh -L 5173:127.0.0.1:5173 user@host`) or Tailscale.
- **Protect sensitive previews:** Enable `security.auth_mode: basic` in `preview.yaml` and set `PRVIEW_BASIC_AUTH_USERS` in `~/.prview/.env`.
- **Enforce fork guardrails:** Keep `safe-to-preview` label checks active in `.github/actions/prview/action.yml` and disable `post_deploy` hooks on untrusted repos.
