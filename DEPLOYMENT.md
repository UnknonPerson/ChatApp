# Baat Karo single-server deployment

Run from the repository root with Node 22.12+ or a newer supported Node release. Use a single persistent Node process behind HTTPS with WebSocket upgrades enabled. Membership ordering, presence and rate limits currently depend on process memory.

1. Set the public origin in the deployment environment as CLIENT_URL, including the scheme and no trailing slash. Set VITE_SOCKET_URL to that same origin and VITE_API_URL to the origin followed by /api/v1 before building. These public values override the local development URLs.
2. Configure the server environment with NODE_ENV=production, SERVE_FRONTEND=true, MONGO_URI, independent JWT_SECRET and JWT_REFRESH_SECRET values, CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET. Keep secrets out of frontend variables and version control.
3. Install dependencies and build from the repository root. Include build tools even when NODE_ENV is production.

```sh
npm --prefix Backend ci
npm --prefix Frontend ci --include=dev
npm --prefix Frontend run build
npm --prefix Backend start
```

Route HTTPS traffic to PORT (default 5000). Allow multipart requests slightly larger than 5 MiB. Back up MongoDB before rollout. Attachments are stored in MongoDB, so plan database storage and backup capacity accordingly. The developer portrait is a public static asset.

Verify login, direct navigation to /app/developer, a two-account message exchange, attachment download and reconnect on the deployed origin. For local regression tests use npm --prefix integration ci followed by npm --prefix integration test with Chrome and a permitted MongoDB binary. MONGOMS_SYSTEM_BINARY can point to an approved local mongod executable.
