# RebAI Backend

Backend API + worker for the clipping SaaS.

Folder:

- `D:\MONEY_MAKING_SOFTWARE\CLIPPING SOFTWARE BACK END`

Frontend lives separately in:

- `D:\MONEY_MAKING_SOFTWARE\CLIPPING SOFTWARE WEBSITE`

## Setup

1. Copy env file

```bash
cp .env.example .env
```

Key env values for real publishing:

- `PUBLIC_STORAGE_BASE_URL` (must be publicly reachable for TikTok/Instagram URL-pull publishing)
- `YOUTUBE_CLIENT_ID` / `YOUTUBE_CLIENT_SECRET` (for refresh-token based YouTube uploads)
- `INSTAGRAM_GRAPH_VERSION` (defaults to `v21.0`)
- `TREND_INGESTION_ENABLED` / `TREND_REFRESH_MINUTES`

2. Install and generate Prisma client

```bash
pnpm install
pnpm prisma:generate
```

3. Run API + worker

```bash
pnpm dev
pnpm dev:worker
```

## Real integrations added

1. Social publishing adapters
- YouTube: uploads via YouTube Data API (`videos.insert`).
- TikTok: publish init flow via TikTok Content Posting API using URL pull.
- Instagram: Reels container + publish via Meta Graph API.

2. URL media downloading
- URL imports now download to storage using `yt-dlp` (if installed) with `ffmpeg` fallback.

3. Trend ingestion scheduler
- Periodic trend refresh writes snapshots per platform (`youtube`, `tiktok`, `instagram`, plus global).
- Sources: Google Trends + Reddit + optional YouTube API key.

## Core endpoints

- `GET /health`
- `GET /ready`
- `POST /v1/videos/upload`
- `POST /v1/videos/import-url`
- `GET /v1/jobs/:jobId`
- `GET /v1/videos/:videoId/clips`
- `PATCH /v1/clips/:clipId/edit`
- `POST /v1/clips/:clipId/render`
- `POST /v1/publish/:clipId/:platform`
- `GET /v1/billing/usage`
- `POST /v1/billing/topup/stripe`
- `POST /v1/billing/topup/gcash-request`
- `POST /v1/admin/gcash/:requestId/approve`
- `POST /v1/webhooks/stripe`

## Notes

- Storage defaults to local `storage/` for MVP.
- Set `PUBLIC_STORAGE_BASE_URL` to a public URL if using TikTok/Instagram publish from URL.
- For Instagram publishing, connect account with `platformAccountId` set to IG User ID.
- Stripe is live when keys are configured; otherwise checkout returns mock mode.
