// Dev-only bridge: lets the page talk to Claude through the Claude Code CLI you're
// logged into, so no API key is needed while developing. It runs inside the Vite dev
// server (see vite.config.ts) and is not part of the production build.
//
// POST /api/claude-code  {system, prompt, model, effort}  -> NDJSON stream: {type:"text",text} ... {type:"done",costUsd} | {type:"error",message}
// GET  /api/claude-code                    -> {ok:true} when the bridge is available

import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROUTE = '/api/claude-code';
const MODELS = new Set(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']);
const EFFORTS = new Set(['low', 'medium', 'high']);

// Run Claude Code in an empty folder so it doesn't pick up any project's CLAUDE.md.
const WORK_DIR = join(tmpdir(), 'chess-review-claude');

export function claudeBridge() {
  return {
    name: 'claude-code-bridge',
    apply: 'serve',
    configureServer(server) {
      mkdirSync(WORK_DIR, { recursive: true });
      server.middlewares.use(ROUTE, (req, res) => {
        if (req.method === 'GET') return json(res, 200, { ok: true });
        if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed' });

        // Only this page may use the bridge: other websites open in the browser can't
        // send a JSON POST to localhost without the Origin header giving them away.
        const origin = req.headers.origin;
        if (!origin || new URL(origin).host !== req.headers.host) {
          return json(res, 403, { error: 'Forbidden origin' });
        }
        if (!String(req.headers['content-type']).startsWith('application/json')) {
          return json(res, 415, { error: 'Expected JSON' });
        }

        let body = '';
        req.on('data', (chunk) => (body += chunk));
        req.on('end', () => {
          let input;
          try {
            input = JSON.parse(body);
          } catch {
            return json(res, 400, { error: 'Invalid JSON' });
          }
          if (typeof input.system !== 'string' || typeof input.prompt !== 'string') {
            return json(res, 400, { error: 'Expected {system, prompt}' });
          }
          if (input.model !== undefined && !MODELS.has(input.model)) {
            return json(res, 400, { error: 'Unknown model' });
          }
          if (input.effort !== undefined && !EFFORTS.has(input.effort)) {
            return json(res, 400, { error: 'Unknown effort' });
          }
          run(input, req, res);
        });
      });
    },
  };
}

function run({ system, prompt, model = 'claude-opus-5-5', effort = 'medium' }, req, res) {
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-cache' });
  const send = (event) => res.write(JSON.stringify(event) + '\n');

  const env = { ...process.env };
  delete env.CLAUDECODE; // allow running from a terminal that is itself inside Claude Code
  // `netlify dev` loads the site's key from .env; Claude Code would bill it instead of your plan.
  delete env.ANTHROPIC_API_KEY;

  const child = spawn(
    'claude',
    [
      '-p',
      '--output-format', 'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--tools', '', // no file, shell or web access: it only answers
      '--strict-mcp-config',
      '--no-session-persistence',
      '--disable-slash-commands',
      '--model', model,
      '--effort', effort,
      '--system-prompt', system,
    ],
    { cwd: WORK_DIR, env, windowsHide: true },
  );

  let finished = false;
  let stderr = '';
  let buffer = '';
  const finish = (event) => {
    if (finished) return;
    finished = true;
    send(event);
    res.end();
  };

  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      const ev = msg.type === 'stream_event' ? msg.event : null;
      if (ev?.type === 'content_block_delta' && ev.delta?.type === 'text_delta') {
        send({ type: 'text', text: ev.delta.text });
      } else if (msg.type === 'result') {
        if (msg.is_error) finish({ type: 'error', message: String(msg.result || msg.subtype || 'Claude Code error') });
        // Claude Code reports what the call would cost at API prices.
        else finish({ type: 'done', costUsd: msg.total_cost_usd });
      }
    }
  });
  child.stderr.on('data', (chunk) => (stderr += chunk));
  child.on('error', (err) =>
    finish({
      type: 'error',
      message:
        err.code === 'ENOENT'
          ? 'Claude Code (the "claude" command) was not found on this computer.'
          : err.message,
    }),
  );
  child.on('close', (code) => {
    if (code === 0) finish({ type: 'done' });
    else finish({ type: 'error', message: stderr.trim().slice(-500) || `Claude Code exited with code ${code}` });
  });

  // The page stopped the request (Stop button, new question, left the game).
  res.on('close', () => {
    if (!finished) child.kill();
  });

  child.stdin.end(prompt);
}

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(value));
}
