# LifeFlow Entertainment — Watch Together SFU & TURN Deployment Guide

Watch Together uses a dual-transport media architecture:

1. **Primary (SFU Mode — LiveKit):** When `LIVEKIT_URL`, `LIVEKIT_API_KEY`, and `LIVEKIT_API_SECRET` are configured, the room host captures the local movie `<video>` element's audio and video tracks and publishes them once to a **LiveKit SFU** (`livekit-client` / `livekit-server-sdk`). All authorized participants subscribe to those tracks with adaptive bitrate/simulcast and built-in WebRTC/TURN traversal.
2. **Fallback (P2P Mesh Mode):** When LiveKit environment variables are unset, Watch Together automatically falls back to direct peer-to-peer WebRTC signaling over `/api/entertainment/rooms/[roomId]/rtc`, optionally using configured STUN/TURN servers.

---

## 1. Environment Variables

Configure these server-only environment variables in `.env.local` (development) or your production hosting platform (Azure App Service / Vercel / Docker). **Never** prefix any secret with `NEXT_PUBLIC_`.

| Variable | Required for SFU | Description | Example |
| :--- | :---: | :--- | :--- |
| `LIVEKIT_URL` | Yes | Public WebSocket URL of the LiveKit SFU server | `wss://your-project.livekit.cloud` or `wss://sfu.yourdomain.com` |
| `LIVEKIT_API_KEY` | Yes | LiveKit API Key used server-side to mint short-lived room tokens | `APIxxxxxxxxxxxx` |
| `LIVEKIT_API_SECRET` | Yes | LiveKit API Secret (server-side only; never sent to browser) | `xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx` |
| `ENTERTAINMENT_TURN_URLS` | Recommended | Comma-separated TURN relay URLs (UDP, TCP, and TLS) | `turn:turn.yourdomain.com:3478?transport=udp,turn:turn.yourdomain.com:3478?transport=tcp,turns:turn.yourdomain.com:5349?transport=tcp` |
| `ENTERTAINMENT_TURN_SECRET` | Recommended | Coturn `use-auth-secret` shared secret for time-limited HMAC-SHA1 credentials (server-only) | `strong-hmac-secret` |
| `ENTERTAINMENT_TURN_TTL_SECONDS` | Optional | Lifetime of ephemeral TURN credentials in seconds (default `7200`, clamped `300..86400`) | `7200` |
| `ENTERTAINMENT_TURN_USERNAME` | Static Fallback | Static TURN username (used only if `ENTERTAINMENT_TURN_SECRET` is unset) | `lifeflow-turn` |
| `ENTERTAINMENT_TURN_CREDENTIAL` | Static Fallback | Static TURN password (used only if `ENTERTAINMENT_TURN_SECRET` is unset) | `strong-secret-token` |
| `ENTERTAINMENT_STUN_URLS` | Optional | Comma-separated custom STUN URLs (defaults to Google public STUN if omitted) | `stun:stun.l.google.com:19302` |

### Token Security Model
- `POST /api/entertainment/rooms/[roomId]/livekit-token` verifies:
  1. Authenticated session (`requireAuth()`).
  2. Room membership / access (`canAccessRoom()`).
  3. Host ownership (`isRoomHost()`).
- Minted JWTs expire after **2 hours**.
- Only the room host receives `canPublish: true`. Viewers receive `canPublish: false, canSubscribe: true`.

---

## 2. Deployment Options & Estimated Costs

### Option A: LiveKit Cloud (Fastest, Managed SFU + Global TURN)
1. Create a project at [LiveKit Cloud](https://cloud.livekit.io/).
2. Copy the WebSocket URL (`wss://...`), API Key, and API Secret into `LIVEKIT_URL`, `LIVEKIT_API_KEY`, and `LIVEKIT_API_SECRET`.
3. **Cost:** LiveKit Cloud offers a free tier (typically suitable for testing and small rooms) and pay-as-you-go pricing based on participant minutes and egress/bandwidth beyond the free quota. LiveKit Cloud includes managed TURN/TLS fallback automatically.

### Option B: Self-Hosted LiveKit + Coturn (Docker / VM)
1. Provision a Linux VM (2–4 vCPU, 4+ GB RAM, open ports `7880/tcp`, `7881/tcp`, `50000-60000/udp`, and `443/tcp` behind TLS reverse proxy).
2. Run `livekit/livekit-server` with a `livekit.yaml` config matching `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET`.
3. Optionally run `coturn` for `turns:` on port `5349` / `443` and set `ENTERTAINMENT_TURN_*`.
4. **Cost:** Predictable VM + bandwidth cost (typically \$10–\$30/month for small-to-medium workloads on Azure/DigitalOcean/Hetzner).

---

## 3. Rollback Steps

To revert to P2P Mesh mode at any time without a code deployment:
1. Remove or unset `LIVEKIT_URL`, `LIVEKIT_API_KEY`, and `LIVEKIT_API_SECRET` in your environment configuration.
2. Restart the Next.js server.
3. `/api/entertainment/rooms/[roomId]/livekit-token` will automatically return `{ configured: false, mode: "mesh" }`, and the room client will use P2P WebRTC with any configured `ENTERTAINMENT_TURN_*` servers.

---

## 4. Two-Computer Verification Checklist

Because automated CI tests mock or run on a single host, verify end-to-end media delivery on **two separate physical computers** with **two separate accounts**:
1. **Host (Computer A):** Create a Watch Together room, select a local `.mp4`/`.webm` movie, verify transport badge shows `LiveKit SFU` (or `P2P Mesh` with TURN), and press **Play**.
2. **Viewer (Computer B, different network/NAT):** Join via room link/code. Confirm video and audio play without selecting a local file.
3. **Sync controls:** Host pauses, resumes, seeks, and changes playback speed — confirm Computer B follows without false "Waiting for host" overlays.
4. **Late joiner (Computer C or reconnect Computer B):** Join mid-movie — confirm stream attaches and seeks/syncs to host's current position.
5. **Reconnection:** Temporarily drop network on Computer B, restore it, and confirm automatic stream recovery.
