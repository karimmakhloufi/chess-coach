import { useCallback, useEffect, useRef, useState } from 'react';
import { loadCoach, saveCoach, type SavedAnswer } from '../storage';
import { answerItems, answerQuestion, type Board } from './answer';
import {
  API_KEY_STORAGE,
  apiProvider,
  bridgeAvailable,
  claudeCodeProvider,
  DEFAULT_EFFORT,
  DEFAULT_MODEL,
  errorMessage,
  MODELS,
  USE_PROXY,
  type ChatItem,
  type Effort,
  type ModelId,
  type ProviderKind,
  visibleText,
} from './providers';

const PROVIDER_STORAGE = 'chess-review:coach-provider';
const MODEL_STORAGE = 'chess-review:coach-model';
const EFFORT_STORAGE = 'chess-review:coach-effort';
const REVIEW_STORAGE = 'chess-review:coach-review';

/** Questions per chat: every question resends the whole chat, so long chats get slow and costly. */
export const MAX_QUESTIONS = 12;

/** The quick buttons (answers saved and reused) or a typed question. */
export type QuestionKind = 'explain' | 'better' | 'typed';

export type CoachSettings = {
  /** null while checking whether the bridge is running. */
  bridge: boolean | null;
  apiKey: string;
  preferred: ProviderKind;
  model: ModelId;
  effort: Effort;
  /** Second Claude pass that reviews each answer before it's shown. */
  review: boolean;
};

/** Which way to reach Claude, given what's available. */
export function activeProvider(s: CoachSettings): ProviderKind | null {
  if (USE_PROXY) return 'proxy';
  if (s.preferred === 'api' && s.apiKey) return 'api';
  if (s.bridge) return 'claude-code';
  if (s.apiKey) return 'api';
  return null;
}


/**
 * The coach conversation for one game, saved with the game. `getContext` and `getBoard`
 * are read when a question is sent: the game summary (frozen for the conversation, so it
 * can be cached) and the position on the board.
 */
export function useCoach(gameId: string, getContext: () => string, getBoard: () => Board) {
  const [settings, setSettings] = useState<CoachSettings>(() => ({
    bridge: null,
    apiKey: localStorage.getItem(API_KEY_STORAGE) ?? '',
    preferred: (localStorage.getItem(PROVIDER_STORAGE) as ProviderKind | null) ?? 'claude-code',
    // Production is locked to Sonnet low without review; the settings are for development.
    model: USE_PROXY ? DEFAULT_MODEL : storedModel(),
    effort: USE_PROXY ? DEFAULT_EFFORT : ((localStorage.getItem(EFFORT_STORAGE) as Effort | null) ?? DEFAULT_EFFORT),
    review: USE_PROXY ? false : (localStorage.getItem(REVIEW_STORAGE) ?? 'off') === 'on',
  }));
  const [items, setItems] = useState<ChatItem[]>([]);
  const [streaming, setStreaming] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const context = useRef<string | null>(null);
  const saved = useRef<Record<string, SavedAnswer>>({});
  const loaded = useRef(false);
  const controller = useRef<AbortController | null>(null);

  // Restore this game's conversation and saved answers.
  useEffect(() => {
    let live = true;
    if (!USE_PROXY) bridgeAvailable().then((ok) => live && setSettings((s) => ({ ...s, bridge: ok })));
    loadCoach(gameId).then((record) => {
      if (!live) return;
      if (record) {
        context.current = record.context;
        saved.current = record.saved;
        setItems(record.items);
      }
      loaded.current = true;
    });
    return () => {
      live = false;
      controller.current?.abort();
    };
  }, [gameId]);

  const persist = useCallback(
    (next: ChatItem[]) => {
      if (!loaded.current) return;
      saveCoach({ id: gameId, context: context.current, items: next, saved: saved.current, updatedAt: Date.now() });
    },
    [gameId],
  );

  const busy = streaming !== null || status !== null;
  const provider = activeProvider(settings);
  const questions = items.filter((i) => i.role === 'user' && !i.hidden).length;

  const ask = useCallback(
    async (question: string, kind: QuestionKind = 'typed') => {
      if (!question.trim()) return;
      // Quick buttons: answered by code from the analysis, no Claude call.
      if (kind !== 'typed') {
        const text = getBoard().quick?.[kind];
        if (text) {
          const next: ChatItem[] = [
            ...items,
            { role: 'user', text: question.trim(), board: '' },
            { role: 'assistant', text, calls: [], model: settings.model, local: true },
          ];
          setItems(next);
          persist(next);
          return;
        }
      }
      if (!provider) return;
      controller.current?.abort();
      const ctrl = new AbortController();
      controller.current = ctrl;
      setError(null);
      const board = getBoard();

      // Same quick question about the same move: reuse the saved answer for free.
      // Per model, so switching to a stronger model gives a fresh answer.
      const key = kind === 'typed' ? null : `${kind}|fr|${settings.model}|${board.fenBefore ?? ''}|${board.fen}`;
      const reuse = key ? saved.current[key] : undefined;
      if (reuse) {
        const next: ChatItem[] = [
          ...items,
          { role: 'user', text: question.trim(), board: board.note },
          // Text only: the original call's internal blocks belong to the chat they were made in.
          { role: 'assistant', text: reuse.text, calls: [], model: reuse.model, saved: true },
        ];
        setItems(next);
        persist(next);
        return;
      }
      if (questions >= MAX_QUESTIONS) return;

      context.current ??= getContext();
      const client =
        provider === 'proxy' ? apiProvider(null) : provider === 'api' ? apiProvider(settings.apiKey) : claudeCodeProvider;
      const params = { model: settings.model, effort: settings.effort };
      try {
        const next = await answerQuestion(client, params, context.current, board, items, question.trim(), ctrl.signal, {
          onItems: setItems,
          onStreaming: (t) => controller.current === ctrl && setStreaming(t),
          onStatus: (s) => controller.current === ctrl && setStatus(s),
        }, settings.review);
        const final = answerItems(next, items.length).filter((it) => it.role === 'assistant').at(-1);
        if (key && final?.role === 'assistant' && visibleText(final.text)) {
          saved.current = { ...saved.current, [key]: { text: visibleText(final.text), model: final.model } };
        }
        persist(next);
      } catch (e) {
        if (!ctrl.signal.aborted) setError(errorMessage(e));
      }
    },
    [provider, settings, items, questions, getContext, getBoard, persist],
  );

  const stop = useCallback(() => {
    controller.current?.abort();
    setStreaming(null);
    setStatus(null);
  }, []);

  /** New conversation; saved quick answers are kept. */
  const reset = useCallback(() => {
    stop();
    setItems([]);
    setError(null);
    context.current = null;
    persist([]);
  }, [stop, persist]);

  // Each way of reaching Claude keeps its own conversation format: start over when switching.
  const lastProvider = useRef(provider);
  useEffect(() => {
    if (lastProvider.current && provider && lastProvider.current !== provider) reset();
    lastProvider.current = provider ?? lastProvider.current;
  }, [provider, reset]);

  const saveSettings = useCallback(
    (next: Partial<Pick<CoachSettings, 'apiKey' | 'preferred' | 'model' | 'effort' | 'review'>>) => {
      setSettings((s) => {
        const merged = { ...s, ...next };
        if (merged.apiKey) localStorage.setItem(API_KEY_STORAGE, merged.apiKey);
        else localStorage.removeItem(API_KEY_STORAGE);
        localStorage.setItem(PROVIDER_STORAGE, merged.preferred);
        localStorage.setItem(MODEL_STORAGE, merged.model);
        localStorage.setItem(EFFORT_STORAGE, merged.effort);
        localStorage.setItem(REVIEW_STORAGE, merged.review ? 'on' : 'off');
        return merged;
      });
    },
    [],
  );

  return { items, streaming, status, error, busy, provider, settings, questions, ask, stop, reset, saveSettings };
}

export type Coach = ReturnType<typeof useCoach>;

function storedModel(): ModelId {
  const m = localStorage.getItem(MODEL_STORAGE);
  return m && m in MODELS ? (m as ModelId) : DEFAULT_MODEL;
}
