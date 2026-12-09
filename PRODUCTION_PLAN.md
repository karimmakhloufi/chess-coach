# Production plan (Netlify)

The app is static, plus one tiny backend that holds the Anthropic API key. Everything is
ready in the repo; what is left is the deploy steps below.

## Deploy steps (to do)

1. **Anthropic Console:** create an API key for this site and set a **monthly spend limit**.
   The backend has no rate limiting, so this limit is the only cap on cost.
2. **Netlify:** Add new site → import the Git repository. `netlify.toml` already sets the
   build command (`npm run build`), the publish folder (`dist`) and Node 22.
3. **Netlify:** Site configuration → Environment variables → add `ANTHROPIC_API_KEY`.
   Redeploy if the first deploy ran before it was set.
4. **Check on the live site:**
   - the console shows `crossOriginIsolated === true`,
   - an analysis says "Stockfish 19 (N cœurs)" (or "Stockfish 19 lite" if the CDN failed),
   - games load from chess.com,
   - a typed coach question streams an answer, including a long one (more than 40 s),
   - mobile Safari works.

## What is in place

### Backend: `netlify/edge-functions/coach.ts`
- A pass-through on `/api/coach/*`: adds the `x-api-key` header from the environment variable and forwards to `https://api.anthropic.com`. The answer streams back unchanged, and prompt caching still works.
- Only `POST /v1/messages` is forwarded; anything else gets a 404.
- No rate limiting, database or login, by choice. Risk: anyone who finds the endpoint can use the key, up to the Console spend limit.
- It is an **Edge Function**, because Netlify's serverless functions stop streams after 10 s. Edge Functions must start replying within 40 s, which Claude does in a few seconds. A Netlify forum answer says they can then stream without a time limit; the docs don't confirm this, so test a long answer after deploy (step 4).
- Tested locally in Node without a key: the request reaches Anthropic (401 "x-api-key header is required"), and other paths return 404. Not yet tested with a real key or on Netlify.

### Hosting config: `netlify.toml`
- Build settings, and the `Cross-Origin-Opener-Policy` / `Cross-Origin-Embedder-Policy` headers that multi-threaded Stockfish needs (the same as the dev server in `vite.config.ts`).

### App (production builds only: `import.meta.env.PROD`)
- The coach always uses the `proxy` provider (`USE_PROXY` in `src/lib/coach/providers.ts`): the SDK with `baseURL` set to `/api/coach` and a placeholder key.
- The settings panel hides the Claude Code and API key options; model, effort and review stay.
- The Claude Code bridge check is skipped. The bridge itself and `__coachEval` were already dev-only.
- Claude errors are shown in French (`errorMessage` in `providers.ts`): no connection, key refused, 429, 5xx.
- Dev (`npm run dev`) is unchanged: Claude Code bridge or the user's own key.

### Engine on a CDN, with automatic fallback (`src/lib/engine.ts`)
- The full engine's 99 MB `.wasm` comes from unpkg (`FULL_WASM`), so it doesn't use Netlify bandwidth credits. unpkg sends the CORS and `Cross-Origin-Resource-Policy` headers the cross-origin isolation (COEP) requires. jsDelivr refuses the file (403).
- The small `.js` loader stays on our domain, because workers must be same-origin. It gets the wasm URL from its `#hash`.
- The app downloads the wasm itself, once, into Cache Storage, and gives the loader a `blob:` URL. Browsers' HTTP caches didn't keep it (Chrome caps one entry at a fraction of its cache size), so it was downloaded again on every visit, and once served a truncated copy. The download bypasses the HTTP cache and is checked against the exact size (`FULL_WASM_SIZE`).
- `scripts/copy-engine.mjs` no longer copies the big wasm: `dist/` is about 2.7 MB.
- `stockfish` is pinned to exactly `19.0.1` in package.json. When upgrading, change the version in `FULL_WASM` and the size in `FULL_WASM_SIZE` too.
- **Fallback to the self-hosted lite engine (1.8 MB):**
  - if the wasm download fails, is incomplete, or gets no byte for 30 s,
  - or if the full engine hasn't answered 120 s after starting.
  `ENGINE_INFO` switches to lite in place, so the UI and saved analyses show the right engine.
- Tested (Dec 2026): first load downloads 99,076,105 bytes in about 15 s and is ready 2 s later; next loads make no request to unpkg and are ready in about 1.7 s; full engine, 12 threads, for both engines. (The CDN-error and no-answer fallbacks were tested with the earlier HEAD-check version.)

## Costs

- **Netlify:** the Free plan has 300 credits per month, a hard cap that pauses the site when used up. Personal is $9/month for 1,000 credits. Main uses here: about 15 credits per production deploy, and bandwidth at about 20 credits per GB. The app is about 2.7 MB, so about 0.05 credit per new visitor. Edge Functions are counted as web requests, not compute (about 2 credits per 10,000 requests). The Free plan should be enough unless deploys are frequent. Check netlify.com/pricing; these figures come from third-party summaries.
- **Anthropic:** about $0.025 per typed question with Sonnet 5.5 at low effort (coach test bench). Quick buttons are answered by code and are free.

## Later, if needed

- If the endpoint is abused: an `Origin` check, a forced model / `max_tokens` in the function, or rate limiting (Netlify Blobs or Upstash).
- Lock the model choice server-side if users pick expensive settings.
