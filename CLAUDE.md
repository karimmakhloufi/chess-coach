# Chess Review app — overview

Browser-only (no backend) chess.com game reviewer: Stockfish analysis + a Claude "coach" chat.
React 19 + Vite + TS, chess.js, react-chessboard, stockfish (WASM), @anthropic-ai/sdk.
`npm run dev` / `npm run build`. Postinstall copies Stockfish builds into `public/` (scripts/copy-engine.mjs), except the full engine's 99 MB wasm, loaded from unpkg.
Production: Netlify (`netlify.toml`, COOP/COEP headers, usage stats: GoatCounter, `lib/stats.ts`, self-hosted `public/count.js`, page view + `track()` events, dashboard chessia.goatcounter.com, production only) + `netlify/edge-functions/coach.ts` (key-injecting pass-through to the Claude API, only Sonnet 5.5 at low effort, no rate limiting) + `netlify/edge-functions/cost.ts` (`/api/cost`: what the key has cost; the coach proxy prices each answer's `usage` and adds it to a total in Netlify Blobs, `netlify/lib/usage.ts`, plus optional `COST_START_USD`; shown to everyone by `components/ApiCost.tsx` in the footer, production only).
Footer also has `components/Feedback.tsx`: "Envoyer un commentaire" dialog posted to Netlify Forms (form `feedback`, hidden copy in `index.html` for detection; Netlify emails it; production only). See PRODUCTION_PLAN.md.

## Flow
1. `App.tsx`: first visit (no saved username, no `chess-review:onboarded` flag) shows `Onboarding` (4 steps, full screen on phones, username asked on the last one). Username (last one used, in localStorage; empty on first visit) → `GamePicker` lists games from the chess.com public API (`lib/chesscom.ts`, monthly archives).
2. Pick a game → `GameViewer` (main screen): board, `EvalBar`, `EvalGraph`, `MoveList`, `MoveInfo`, `Summary`, `ExplorePanel`, `CoachPanel`.
3. `AnalysisChooser` overlay asks quick vs deep mode (`MODES` in `lib/analysis.ts`; time-limited, not depth-limited).

## Engine / analysis (`src/lib`)
- `engine.ts`: UCI wrapper over Stockfish Web Worker, serialized searches. Multi-threaded build needs cross-origin isolation (COOP/COEP headers in vite.config.ts / netlify.toml), else lite build. Full wasm from unpkg (`FULL_WASM` and its exact size `FULL_WASM_SIZE`, keep both in step with the exact `stockfish` version in package.json), downloaded once by `loadFullEngine` (bypassing the HTTP cache, which drops or truncates a 99 MB file) into Cache Storage (`stockfish-wasm`, size-checked), and handed to the workers as a `blob:` URL in the script's #hash; falls back to lite if the download fails or stalls 30 s, or the engine doesn't answer 120 s after starting (`ENGINE_INFO` updated in place). Two singletons sharing that download: `getEngine()` (game analysis; started by `Onboarding` so the download begins early) and `getExploreEngine()` (user's own moves). `getEngineLoad`/`subscribeEngineLoad`: loading state (checking/downloading %/starting/ready); `components/AnalysisStatus.tsx` shows the download/start-up, then the analysis progress, once, under the coach's disabled question box, which waits for the analysis to finish.
- `analysis.ts`: per-position eval, Lichess win-chance & accuracy formulas, move classification. `classification.ts`: labels/colors/order.
- `useGameAnalysis.ts`: phases loading/choose/running/done; resumes partial analyses, saves after each position.
- `storage.ts`: IndexedDB. Stores raw engine output only (ratings recomputed on load) + coach conversations and cached quick answers.
- `useExplorer.ts`: "try a move" variations branching off the game, rated by the explore engine.
- `game.ts`: PGN parsing (plies, clocks).

## Coach (`src/lib/coach`, `components/CoachPanel.tsx`)
Principle: do everything possible in code; Claude only for typed questions, with as few tokens as possible.
Language: the whole interface is French (tutoiement); `CLASSIFICATIONS[c].label/description` are French, `.en` holds the English ones used in Claude's prompt and game context (`endReason`/`formatTimeControl` take `'en'` there too). The coach speaks French — Claude via the system prompt, `explain.ts` templates, CoachPanel UI, status messages. Moves stay in English SAN (Nf3, not Cf3) and evals use a decimal point so `verify.ts` can check them. Prompts, facts and app→Claude feedback stay English. `claims.ts` has English and French patterns (both always run).
- `useCoach.ts`: per-game chat (no question limit). Quick buttons `explain`/`better` are answered by code (`explain.ts`, item `local: true`, free, no Claude needed); typed questions go to Claude. Settings in localStorage (dev only): provider, model (default Sonnet 5.5), effort (default low), review (default off), API key. Production is locked to Sonnet low, no review (`DEFAULT_MODEL`/`DEFAULT_EFFORT`), with no settings menu; the edge function refuses any other model/effort. Chosen with the bench (Dec 2026, 29 questions: Sonnet low 4.93/5 correctness, Opus medium 4.55, Haiku low 3.24).
- `explain.ts`: template answers from analysis + board (rating, mate allowed, pieces left hanging/threats ignored, opponent's best reply and material won, best move's captures/checks/attacks/threats handled).
- `chess.ts`: shared helpers (playUci, loosePieces, attacksOf, material, lineSwing). `pins.ts`: pin detection.
- `facts.ts`: compact engine facts for Claude (piece letters like Nf3, after-move attack map + only differing before-lines, pins, best/reply lines with capture swing, which piece the played and best moves take from where, king escape squares after a check and what covers the ones the best move takes away).
- `providers.ts`: `claude-code` (dev bridge), `api` (user's key, SDK, prompt caching) or `proxy` (production: same SDK via `/api/coach`, `USE_PROXY` = `import.meta.env.PROD`; key/provider settings hidden). `errorMessage` gives French errors. `compactHistory` drops old questions' facts and rejected drafts before sending.
- `scripts/claude-bridge.mjs`: Vite dev-server plugin, `/api/claude-code` spawns the Claude Code CLI (NDJSON stream). Dev only.
- `context.ts`: system prompt (static for caching; tells Claude to adapt to the player's rating, with level bands), compact per-move game context (starts with the coached player's rating in that game) ("12. Nf3 good +0.4 (best Bd3)"), text Stockfish tool protocol for the bridge.
- `board.ts`: builds `Board` (note, ref, `quick` answers, claim positions near the move).
- `precheck.ts`: moves named in a typed question are run through Stockfish before calling Claude (saves a tool round).
- `stockfish.ts`: runs Stockfish checks.
- `verify.ts` + `claims.ts`: fact-check — legal/known lines, evals, piece on square (colour), attacks/defends/pins (SAN subjects too), undefended/hanging. Claims must hold near the selected move, on facts/check lines, or on lines the answer quotes. Hedged/negated sentences skipped.
- `autofix.ts`: code fixes before asking Claude — replaces wrong evals with Stockfish's, drops sentences with false claims (if ≤1/3 of answer; after the single allowed rewrite, drops whatever remains).
- `answer.ts`: precheck → reply → run requested checks (≤4 rounds) → verify → autofix → at most 1 Claude rewrite → optional 1 review.
- `lines.ts`: numbered move lines in answers (`findRuns`) become clickable (CoachPanel `Markdown`); each move shows the position after it, as a variation (`useExplorer.load`, skips moves that agree with the game) or the game position. Lines start from a game position, the variation on screen, or an earlier line of the same answer.
- `speech.ts`: French dictation for questions (Web Speech API, `fr-FR`; mic button in CoachPanel, hidden where unsupported, e.g. Firefox). The transcript fills the question box for the user to check and send; `spokenMovesToSan` turns spoken moves into SAN only when they are clearly moves ("cavalier prend e5" → Nxe5, "je joue la dame en h5", "cavalier f3", "petit roque"), not "le cavalier en c6" (a piece standing there). Chrome/Edge send the audio to their makers' servers.
- `evalRun.ts`: dev-only bench (`await __coachEval.run()` in console) comparing model/effort configs, graded by Opus.
