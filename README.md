# Chess coach

Review your chess.com games in the browser: Stockfish analyses every move, and a Claude coach answers your questions about them. The interface is in French.

## What it does

- Lists your recent games from the chess.com public API (just type a username).
- Analyses a game with Stockfish 19 (WebAssembly, runs in your browser), rates each move (best, good, inaccuracy, mistake, blunder…) and computes accuracy.
- Shows the board, an evaluation bar and graph, and lets you try your own moves from any position.
- Coach chat: the "explain" and "better move" buttons are answered instantly by code from the analysis. Typed questions go to Claude, whose answers are checked against Stockfish (moves, evaluations, pieces, attacks) and corrected before you see them.

No backend apart from a small proxy that holds the Claude API key. Analyses and conversations are saved in your browser (IndexedDB).

## Run it locally

Requires Node 22.

```sh
npm install   # also copies the Stockfish builds into public/
npm run dev
```

In development the coach talks to Claude through your local [Claude Code](https://claude.com/claude-code) installation, or through your own API key (set in the coach's ⚙ settings).

## Deploy

Built for Netlify: `netlify.toml` sets the build and the cross-origin isolation headers multi-threaded Stockfish needs, and `netlify/edge-functions/coach.ts` forwards coach requests to the Claude API with the key from the `ANTHROPIC_API_KEY` environment variable. In production the coach uses Claude Sonnet 5.5 at low effort, and the proxy refuses anything else.

The proxy has no rate limiting: set a monthly spend limit on the API key. See [PRODUCTION_PLAN.md](PRODUCTION_PLAN.md) for the deploy steps.

## Built with

React, TypeScript, Vite, [chess.js](https://github.com/jhlywa/chess.js), [react-chessboard](https://github.com/Clariity/react-chessboard), [Stockfish.js](https://github.com/nmrugg/stockfish.js) and the [Claude API](https://docs.claude.com).
