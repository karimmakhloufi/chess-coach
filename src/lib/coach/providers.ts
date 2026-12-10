import Anthropic from '@anthropic-ai/sdk';
import { SYSTEM_PROMPT, TEXT_TOOL_PROMPT } from './context';
import type { StockfishCheck } from './stockfish';

// ---------- The conversation, independent of how Claude is reached ----------

/** A Stockfish check Claude asked for; `error` when its input was malformed. */
export type ToolCall = { id: string; check?: StockfishCheck; error?: string };

export type ChatItem =
  | {
      role: 'user';
      /** What the player typed (shown in the chat). */
      text: string;
      /** Board description sent along with it. */
      board: string;
      /** A fix request from the fact check or reviewer, not shown in the chat. */
      hidden?: boolean;
      /** What the review that led to this fix request cost. */
      reviewCostUsd?: number;
    }
  | {
      role: 'assistant';
      text: string;
      calls: ToolCall[];
      /** The API's own content blocks, sent back unchanged (thinking blocks must stay intact). */
      apiContent?: Anthropic.Beta.BetaContentBlockParam[];
      model: ModelId;
      costUsd?: number;
      /** Reused from an earlier identical question: no call was made. */
      saved?: boolean;
      /** Written by the app's own code from Stockfish's analysis: no call was made. */
      local?: boolean;
      /** Cost of the review that approved this answer. */
      reviewCostUsd?: number;
      /** A draft the fact check sent back; replaced by the next reply. */
      superseded?: boolean;
    }
  | { role: 'tool'; results: { id: string; label: string; output: string }[] };

export type TurnResult = {
  text: string;
  calls: ToolCall[];
  apiContent?: Anthropic.Beta.BetaContentBlockParam[];
  /** What this call cost at API prices, when known. */
  costUsd?: number;
};

export interface ChatProvider {
  /** One reply from Claude: streams text through `onText`, returns any Stockfish checks it asked for. */
  reply(
    params: ReplyParams,
    gameContext: string,
    items: ChatItem[],
    onText: (text: string) => void,
    signal: AbortSignal,
  ): Promise<TurnResult>;
  /** A single standalone request (used by the answer reviewer). */
  complete(params: ReplyParams, system: string, prompt: string, signal: AbortSignal): Promise<{ text: string; costUsd?: number }>;
}

/**
 * claude-code: dev server bridge. api: the user's own key, from the browser.
 * proxy: production, through the site's backend (netlify/edge-functions/coach.ts) holding the key.
 */
export type ProviderKind = 'claude-code' | 'api' | 'proxy';

/** Production builds always go through the site's backend; no key or provider to choose. */
export const USE_PROXY = import.meta.env.PROD;
const PROXY_URL = '/api/coach';

/** A French message for a failed Claude request. */
export function errorMessage(e: unknown): string {
  if (e instanceof Anthropic.APIConnectionError) return 'Impossible de joindre le coach. Vérifie ta connexion et réessaie.';
  if (e instanceof Anthropic.APIError) {
    if (e.status === 401 || e.status === 403) return 'La clé API a été refusée.';
    if (e.status === 429) return 'Trop de demandes en ce moment. Réessaie dans une minute.';
    if ((e.status ?? 0) >= 500) return 'Le coach est indisponible pour le moment. Réessaie plus tard.';
    // The API's own message names models and the provider: visitors get a plain one.
    if (USE_PROXY) return "Le coach n'a pas pu répondre. Réessaie.";
  }
  return e instanceof Error ? e.message : String(e);
}

/**
 * The conversation as sent to Claude. Earlier questions keep only the first lines of their
 * board note (the engine facts are long and were for that question), and drafts the fact
 * check rejected, with their fix requests, are dropped. The current question goes in full.
 */
export function compactHistory(items: ChatItem[]): ChatItem[] {
  let current = items.length - 1;
  while (current > 0 && !(items[current].role === 'user' && !(items[current] as { hidden?: boolean }).hidden)) current--;
  return items.flatMap((item, i): ChatItem[] => {
    if (i >= current) return [item];
    if (item.role === 'user' && item.hidden) return [];
    if (item.role === 'assistant' && item.superseded) return [];
    if (item.role === 'user') return [{ ...item, board: shortBoard(item.board) }];
    return [item];
  });
}

function shortBoard(note: string): string {
  return note
    .split('\n')
    .filter((l) => /^(The board shows|Selected move|Its rating|No move selected)/.test(l))
    .join('\n');
}

export type Effort = 'low' | 'medium' | 'high';
export type ReplyParams = { model: ModelId; effort: Effort };

export const MODELS = {
  // Measured with the coach test bench (src/lib/coach/evalRun.ts), 29 questions, Dec 2026:
  // correctness /5: Sonnet low 4.93, Opus medium 4.55, Haiku low 3.24.
  'claude-sonnet-5-5': { label: 'Sonnet 5.5', note: 'recommandé : le plus fiable ici, ~0,01 à 0,025 $ par question' },
  'claude-opus-5-5': { label: 'Opus 5.5', note: 'moins fiable ici, ~0,05 $ par question' },
  'claude-haiku-5-5': { label: 'Haiku 5.5', note: "le moins cher (~0,002 $) mais beaucoup d'erreurs d'échecs" },
} as const;
export type ModelId = keyof typeof MODELS;
export const DEFAULT_MODEL: ModelId = 'claude-sonnet-5-5';
export const DEFAULT_EFFORT: Effort = 'low';
// Production is locked to these (no settings, no review; netlify/edge-functions/coach.ts refuses
// anything else): Sonnet low was the most accurate setup on the bench and the cheapest reliable one.

// ---------- Claude Code on this computer (dev server bridge) ----------

const BRIDGE_URL = '/api/claude-code';

/** True when the dev server's bridge is running (it isn't in a production build). */
export async function bridgeAvailable(): Promise<boolean> {
  try {
    const res = await fetch(BRIDGE_URL);
    return res.ok && (await res.json()).ok === true;
  } catch {
    return false;
  }
}

const CHECK_TAG = /\[\[stockfish\s+(before_move|current)\s*:([^\]]*)\]\]/g;

/** Hides check requests (and a half-written one while streaming) from the displayed text. */
export function visibleText(text: string): string {
  return text.replace(CHECK_TAG, '').replace(/\[\[[^\]]*$/, '').trimEnd();
}

/** One Claude Code call through the bridge, with any system prompt. */
export async function callBridge(
  req: { system: string; prompt: string; model: ModelId; effort: Effort },
  onText: (text: string) => void,
  signal?: AbortSignal,
): Promise<{ text: string; costUsd?: number }> {
  const res = await fetch(BRIDGE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
    signal,
  });
  if (!res.ok || !res.body) throw new Error(`Pont Claude Code : erreur HTTP ${res.status}`);

  // NDJSON: one event per line.
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let text = '';
  let buffer = '';
  let costUsd: number | undefined;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl);
      buffer = buffer.slice(nl + 1);
      if (!line.trim()) continue;
      const ev = JSON.parse(line) as { type: string; text?: string; message?: string; costUsd?: number };
      if (ev.type === 'text' && ev.text) {
        text += ev.text;
        onText(text);
      } else if (ev.type === 'done') {
        costUsd = ev.costUsd;
      } else if (ev.type === 'error') {
        throw new Error(ev.message ?? 'Erreur de Claude Code');
      }
    }
  }
  return { text, costUsd };
}

export const claudeCodeProvider: ChatProvider = {
  async reply({ model, effort }, gameContext, items, onText, signal) {
    const { text, costUsd } = await callBridge(
      {
        system: `${SYSTEM_PROMPT}

${TEXT_TOOL_PROMPT}`,
        prompt: transcript(gameContext, compactHistory(items)),
        model,
        effort,
      },
      onText,
      signal,
    );

    const calls: ToolCall[] = [...text.matchAll(CHECK_TAG)].slice(0, 4).map((m, i) => ({
      id: `check-${Date.now()}-${i}`,
      check: { start: m[1] as StockfishCheck['start'], moves: m[2].trim().split(/\s+/).filter(Boolean) },
    }));
    return { text, calls, costUsd };
  },
  complete({ model, effort }, system, prompt, signal) {
    return callBridge({ system, prompt, model, effort }, () => {}, signal);
  },
};

/** The whole conversation as one prompt (each Claude Code call starts fresh). */
function transcript(gameContext: string, items: ChatItem[]): string {
  const parts = [`<game>\n${gameContext}\n</game>`, '<conversation>'];
  for (const item of items) {
    if (item.role === 'user' && item.hidden) parts.push(`App (not shown to the player):\n${item.text}`);
    else if (item.role === 'user') parts.push(item.board ? `Player:\n<board>\n${item.board}\n</board>\n${item.text}` : `Player:\n${item.text}`);
    else if (item.role === 'assistant') parts.push(`Coach:\n${item.text}`);
    else parts.push(`Stockfish results:\n${item.results.map((r) => r.output).join('\n\n')}`);
  }
  parts.push('</conversation>', 'Write the coach\'s next message.');
  return parts.join('\n\n');
}

// ---------- Claude API with your own key ----------

export const API_KEY_STORAGE = 'chess-review:api-key';

const STOCKFISH_TOOL: Anthropic.Beta.BetaTool = {
  name: 'stockfish',
  description:
    'Plays a sequence of moves and returns Stockfish 19\'s evaluation of the resulting position, with its two best lines. Use it to check an alternative move, a threat, or the best reply instead of guessing. Takes about a second.',
  input_schema: {
    type: 'object',
    properties: {
      start: {
        type: 'string',
        enum: ['before_move', 'current'],
        description:
          '"before_move": the position before the selected move (to test alternatives to it). "current": the position on the board.',
      },
      moves: {
        type: 'array',
        items: { type: 'string' },
        description: 'Moves in standard algebraic notation without move numbers, e.g. ["Nf3", "Nc6"]. Empty to evaluate the start position.',
      },
    },
    required: ['start', 'moves'],
    additionalProperties: false,
  },
  eager_input_streaming: true,
};

function isCheck(input: unknown): input is StockfishCheck {
  const i = input as StockfishCheck;
  return (
    !!i &&
    (i.start === 'before_move' || i.start === 'current') &&
    Array.isArray(i.moves) &&
    i.moves.every((m) => typeof m === 'string')
  );
}

/** With a key: straight to api.anthropic.com. Without (null): through the site's backend. */
export function apiProvider(apiKey: string | null): ChatProvider {
  const client = apiKey
    ? // The key stays in this browser and goes only to api.anthropic.com.
      new Anthropic({ apiKey, dangerouslyAllowBrowser: true })
    : // The backend replaces this placeholder with the real key.
      new Anthropic({ apiKey: 'proxy', baseURL: `${location.origin}${PROXY_URL}`, dangerouslyAllowBrowser: true });

  return {
    async reply({ model, effort }, gameContext, items, onText, signal) {
      const messages: Anthropic.Beta.BetaMessageParam[] = compactHistory(items).map((item) => {
        if (item.role === 'user') {
          if (item.hidden || !item.board) return { role: 'user', content: item.text };
          return { role: 'user', content: `<board>\n${item.board}\n</board>\n\n${item.text}` };
        }
        if (item.role === 'assistant') {
          return { role: 'assistant', content: item.apiContent ?? item.text };
        }
        return {
          role: 'user',
          content: item.results.map((r) => ({ type: 'tool_result' as const, tool_use_id: r.id, content: r.output })),
        };
      });

      const stream = client.beta.messages.stream(
        {
          model,
          max_tokens: 16000,
          // If Claude declines, the API retries on another model by itself (not offered for Haiku).
          ...(model === 'claude-haiku-5-5'
            ? {}
            : { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }),
          output_config: { effort },
          // Also cache the conversation so far: follow-up questions re-read it at a tenth of the price.
          cache_control: { type: 'ephemeral' },
          system: [
            { type: 'text', text: SYSTEM_PROMPT },
            // The game is fixed for the whole conversation, so it is cached after the first message.
            { type: 'text', text: `<game>\n${gameContext}\n</game>`, cache_control: { type: 'ephemeral' } },
          ],
          tools: [STOCKFISH_TOOL],
          messages,
        },
        { signal },
      );
      let text = '';
      stream.on('text', (delta) => {
        text += delta;
        onText(text);
      });
      const message = await stream.finalMessage();

      if (message.stop_reason === 'refusal') {
        throw new Error('Le coach a refusé de répondre à cette question. Essaie de la reformuler.');
      }
      const calls: ToolCall[] = [];
      const invalid: string[] = [];
      for (const block of message.content) {
        if (block.type !== 'tool_use') continue;
        if (isCheck(block.input)) calls.push({ id: block.id, check: block.input });
        else invalid.push(block.id);
      }
      if (message.stop_reason === 'max_tokens' && message.content.some((b) => b.type === 'tool_use')) {
        throw new Error('La réponse a été coupée. Repose la question.');
      }
      // Malformed tool input: answer it with an error so the conversation stays valid.
      for (const id of invalid) calls.push({ id, error: 'Invalid input: expected {start, moves}.' });

      return {
        text,
        calls,
        apiContent: message.content as unknown as Anthropic.Beta.BetaContentBlockParam[],
      };
    },

    async complete({ model, effort }, system, prompt, signal) {
      const message = await client.messages
        .stream(
          { model, max_tokens: 16000, output_config: { effort }, system, messages: [{ role: 'user', content: prompt }] },
          { signal },
        )
        .finalMessage();
      if (message.stop_reason === 'refusal') return { text: 'OK' }; // don't block the answer on a declined review
      return { text: message.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('') };
    },
  };
}
