import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { MODELS, USE_PROXY, visibleText, type ChatItem, type Effort, type ModelId } from '../lib/coach/providers';
import { isHidden, itemsCost } from '../lib/coach/answer';
import { type Coach, type QuestionKind } from '../lib/coach/useCoach';
import { findMoveLinks, type LineRoot, type LineTarget, type MoveLink } from '../lib/coach/lines';
import { SPEECH_SUPPORTED, useDictation } from '../lib/coach/speech';
import { track } from '../lib/stats';

type Props = {
  coach: Coach;
  /** Name of the selected move, e.g. "12. Bc4", for the quick question. */
  moveName?: string;
  /** Positions the moves in the answers may start from, so they can be shown on the board. */
  lineRoots: LineRoot[];
  onShowLine: (target: LineTarget) => void;
  /** Questions wait for Stockfish's analysis of the whole game: the coach's answers rely on it. */
  analysisDone: boolean;
  /** Where the analysis stands, shown under the (disabled) question box while it runs. */
  analysisStatus?: ReactNode;
};

/** Chat with Claude about the game: explanations of ratings, alternatives, plans. */
export function CoachPanel({ coach, moveName, lineRoots, onShowLine, analysisDone, analysisStatus }: Props) {
  const { items, streaming, status, error, busy, provider, settings } = coach;
  const [draft, setDraft] = useState('');
  const [showSettings, setShowSettings] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const dictation = useDictation(setDraft);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [items, streaming, status]);

  const send = (text: string, kind: QuestionKind = 'typed') => {
    if (busy || !analysisDone || !text.trim()) return;
    dictation.cancel();
    coach.ask(text, kind);
    if (kind === 'typed') setDraft('');
  };

  const ready = provider !== null;
  const via = provider === 'api' ? 'Claude API' : provider === 'claude-code' ? 'Claude Code' : null;

  return (
    <div className="coach">
      <div className="coach-head">
        <strong>Coach</strong>
        {/* Visitors don't see which model answers. */}
        {ready && !USE_PROXY && (
          <span className="muted coach-via">
            {MODELS[settings.model].label}
            {via && ` · via ${via}`}
          </span>
        )}
        <span className="coach-head-actions">
          {items.length > 0 && (
            <button className="btn btn-small btn-ghost" onClick={coach.reset} title="Commencer une nouvelle conversation">
              Nouvelle discussion
            </button>
          )}
          {/* Production is locked to Sonnet low: nothing to set. */}
          {!USE_PROXY && (
            <button
              className={`btn btn-small btn-ghost ${showSettings ? 'chip-on' : ''}`}
              onClick={() => setShowSettings((v) => !v)}
              title="Comment l'app contacte Claude"
            >
              ⚙
            </button>
          )}
        </span>
      </div>

      {!USE_PROXY && (showSettings || (settings.bridge === false && provider === null)) && (
        <CoachSettingsForm coach={coach} />
      )}

      {items.length > 0 && (
        <div className="coach-log" ref={scroller}>
          {items.map((item, i) =>
            isHidden(item) ? null : item.role === 'user' ? (
              <div key={i} className="coach-msg coach-user">
                {item.text}
              </div>
            ) : item.role === 'assistant' ? (
              <Fragment key={i}>
                {visibleText(item.text) && (
                  <div className="coach-msg coach-claude">
                    <Markdown text={visibleText(item.text)} roots={lineRoots} onShowLine={onShowLine} />
                  </div>
                )}
                {answerDone(items, i, streaming !== null || status !== null) && <AnswerCost items={items} end={i} />}
              </Fragment>
            ) : (
              <div key={i} className="coach-checks muted">
                {item.results.map((r) => (
                  <span key={r.id}>♞ Stockfish a vérifié {r.label}</span>
                ))}
              </div>
            ),
          )}
          {streaming !== null && (
            <div className="coach-msg coach-claude">
              {visibleText(streaming) ? <Markdown text={visibleText(streaming)} /> : <span className="spinner" />}
            </div>
          )}
          {status && (
            <div className="coach-checks muted">
              <span className="spinner" /> {status}
            </div>
          )}
        </div>
      )}
      {error && <p className="msg msg-error coach-error">{error}</p>}

      {analysisDone && !busy && moveName && (
        <div className="coach-quick">
          <button className="chip" onClick={() => send(`Pourquoi ${moveName} est-il classé ainsi ?`, 'explain')}>
            Expliquer {moveName}
          </button>
          <button
            className="chip"
            onClick={() => send(`Qu'aurais-je dû jouer à la place de ${moveName}, et pourquoi ?`, 'better')}
          >
            Quoi de mieux ?
          </button>
        </div>
      )}
      {ready && (
        <>
          <form
            className="coach-input"
            onSubmit={(e) => {
              e.preventDefault();
              send(draft);
            }}
          >
            <textarea
              value={draft}
              rows={3}
              disabled={!analysisDone}
              placeholder={
                !analysisDone
                  ? "Le coach répondra à tes questions dès que Stockfish aura fini d'analyser la partie."
                  : busy
                    ? 'Le coach répond…'
                    : dictation.listening
                      ? 'Je t’écoute…'
                      : SPEECH_SUPPORTED
                        ? 'Pose une question sur ce coup ou la partie, au clavier ou au micro…'
                        : 'Pose une question sur ce coup ou la partie…'
              }
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation(); // arrow keys move the cursor, not the board
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  send(draft);
                }
              }}
            />
            <div className="coach-buttons">
              {SPEECH_SUPPORTED && !busy && (
                <button
                  type="button"
                  className={`btn coach-mic${dictation.listening ? ' coach-mic-on' : ''}`}
                  disabled={!analysisDone}
                  aria-pressed={dictation.listening}
                  aria-label={dictation.listening ? 'Arrêter la dictée' : 'Dicter ta question'}
                  title={
                    dictation.listening
                      ? 'Arrêter la dictée'
                      : 'Dicter ta question en français (ton navigateur transcrit ce que tu dis)'
                  }
                  onClick={() => {
                    if (dictation.listening) return dictation.stop();
                    track('dictee');
                    dictation.start(draft);
                  }}
                >
                  <MicIcon />
                </button>
              )}
              {busy ? (
                <button type="button" className="btn" onClick={coach.stop}>
                  Arrêter
                </button>
              ) : (
                <button type="submit" className="btn" disabled={!analysisDone || !draft.trim()}>
                  Envoyer
                </button>
              )}
            </div>
          </form>
          {dictation.error && <p className="coach-mic-error muted">{dictation.error}</p>}
        </>
      )}
      {!analysisDone && analysisStatus}
    </div>
  );
}

function MicIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="2" width="6" height="12" rx="3" />
      <path d="M5 10a7 7 0 0 0 14 0M12 17v5M8 22h8" />
    </svg>
  );
}

/** True when item `i` is the last reply to a question (no more Stockfish rounds after it). */
function answerDone(items: ChatItem[], i: number, busy: boolean): boolean {
  const next = items[i + 1];
  return next ? next.role === 'user' && !next.hidden : !busy;
}

/** "Haiku 5.5 · 2 calls · $0.004 at API prices" for the answer ending at item `end`. */
function AnswerCost({ items, end }: { items: ChatItem[]; end: number }) {
  let start = end;
  while (start > 0 && !(items[start - 1].role === 'user' && !isHidden(items[start - 1]))) start--;
  const replies = items.slice(start, end + 1).filter((it) => it.role === 'assistant');
  const fixes = items.slice(start, end + 1).filter((it) => it.role === 'user' && it.hidden).length;
  if (replies.some((r) => r.local)) {
    return <div className="coach-cost muted">D'après l'analyse de l'app · gratuit</div>;
  }
  if (replies.some((r) => r.saved)) {
    return <div className="coach-cost muted">Réponse enregistrée · sans coût</div>;
  }
  const answer = items.slice(start, end + 1);
  const total = itemsCost(answer);
  const models = [...new Set(replies.map((r) => r.model))];
  const reviews = answer.filter((it) => it.role !== 'tool' && it.reviewCostUsd !== undefined).length;
  const calls = replies.length + reviews;
  return (
    <div className="coach-cost muted">
      {!USE_PROXY && <>{models.map((m: ModelId) => MODELS[m].label).join(', ')} · </>}
      {calls} appel{calls > 1 ? 's' : ''}
      {total !== undefined && <> · ${total < 0.01 ? total.toFixed(4) : total.toFixed(3)} au prix de l'API</>}
      {' · '}
      <span
        title={`Coups, variantes, évaluations et positions des pièces vérifiés avec Stockfish et l'échiquier${
          reviews ? ', et une seconde passe a relu le raisonnement' : ''
        }`}
      >
        ✓ {reviews ? 'vérifié et relu' : 'vérifié'}
        {fixes ? ` (${fixes} correction${fixes > 1 ? 's' : ''})` : ''}
      </span>
    </div>
  );
}

function CoachSettingsForm({ coach }: { coach: Coach }) {
  const { settings } = coach;

  return (
    <div className="coach-settings">
      <label className="coach-model">
        <span>Modèle</span>
        <select
          value={settings.model}
          onChange={(e) => coach.saveSettings({ model: e.target.value as ModelId })}
        >
          {(Object.keys(MODELS) as ModelId[]).map((m) => (
            <option key={m} value={m}>
              {MODELS[m].label} · {MODELS[m].note}
            </option>
          ))}
        </select>
      </label>
      <label className="coach-model">
        <span>Effort</span>
        <select
          value={settings.effort}
          onChange={(e) => coach.saveSettings({ effort: e.target.value as Effort })}
        >
          <option value="low">Faible · le moins cher, réfléchit brièvement</option>
          <option value="medium">Moyen</option>
          <option value="high">Élevé · le plus approfondi, le plus cher</option>
        </select>
      </label>
      <label className="coach-option">
        <input
          type="checkbox"
          checked={settings.review}
          onChange={(e) => coach.saveSettings({ review: e.target.checked })}
        />
        <span>
          <strong>Relire les réponses</strong>
          <span className="muted"> Une seconde passe relit le raisonnement avant que tu le voies. Plus fiable, environ deux fois plus cher.</span>
        </span>
      </label>
      {!USE_PROXY && <ProviderSettings coach={coach} />}
    </div>
  );
}

/** Dev only: Claude Code bridge or the user's own API key. Production uses the site's backend. */
function ProviderSettings({ coach }: { coach: Coach }) {
  const { settings, provider } = coach;
  const [key, setKey] = useState(settings.apiKey);

  return (
    <>
      <label className={`coach-option ${settings.bridge ? '' : 'coach-option-off'}`}>
        <input
          type="radio"
          name="coach-provider"
          checked={provider === 'claude-code'}
          disabled={!settings.bridge}
          onChange={() => coach.saveSettings({ preferred: 'claude-code' })}
        />
        <span>
          <strong>Claude Code sur cet ordinateur</strong>
          <span className="muted">
            {settings.bridge === null
              ? ' Vérification…'
              : settings.bridge
                ? ' Utilise ton compte Claude. Fonctionne tant que le serveur de dev (npm run dev) tourne.'
                : " Indisponible : lance l'app avec npm run dev, avec Claude Code installé et connecté."}
          </span>
        </span>
      </label>
      <label className="coach-option">
        <input
          type="radio"
          name="coach-provider"
          checked={provider === 'api'}
          disabled={!settings.apiKey}
          onChange={() => coach.saveSettings({ preferred: 'api' })}
        />
        <span>
          <strong>Clé API Claude</strong>
          <span className="muted"> Facturée sur ton compte Claude Console. Stockée uniquement dans ce navigateur.</span>
        </span>
      </label>
      <form
        className="coach-key"
        onSubmit={(e) => {
          e.preventDefault();
          coach.saveSettings({ apiKey: key.trim(), preferred: key.trim() ? 'api' : 'claude-code' });
        }}
      >
        <input
          type="password"
          value={key}
          placeholder="sk-ant-…"
          autoComplete="off"
          onChange={(e) => setKey(e.target.value)}
          onKeyDown={(e) => e.stopPropagation()}
        />
        <button type="submit" className="btn btn-small" disabled={key.trim() === settings.apiKey}>
          Enregistrer
        </button>
        {settings.apiKey && (
          <button
            type="button"
            className="btn btn-small btn-ghost"
            onClick={() => {
              setKey('');
              coach.saveSettings({ apiKey: '', preferred: 'claude-code' });
            }}
          >
            Supprimer
          </button>
        )}
      </form>
    </>
  );
}

/** Minimal Markdown: paragraphs, "- " bullet lists and **bold**; moves link to the board. */
function Markdown({ text, roots, onShowLine }: { text: string; roots?: LineRoot[]; onShowLine?: (t: LineTarget) => void }) {
  const links = useMemo(() => (roots && onShowLine ? findMoveLinks(text, roots) : []), [text, roots, onShowLine]);
  const show = onShowLine ?? (() => {});

  // Group consecutive lines into paragraphs and bullet lists; `at` is where each line's text starts.
  const groups: { list: boolean; lines: { text: string; at: number }[] }[] = [];
  let offset = 0;
  for (const line of text.split('\n')) {
    const at = offset;
    offset += line.length + 1;
    if (!line.trim()) {
      groups.push({ list: false, lines: [] });
      continue;
    }
    const bullet = line.match(/^\s*[-*] /);
    const entry = bullet ? { text: line.slice(bullet[0].length), at: at + bullet[0].length } : { text: line, at };
    const last = groups.at(-1);
    if (last && last.list === !!bullet && last.lines.length) last.lines.push(entry);
    else groups.push({ list: !!bullet, lines: [entry] });
  }
  return (
    <>
      {groups
        .filter((g) => g.lines.length)
        .map((g, i) =>
          g.list ? (
            <ul key={i}>
              {g.lines.map((l, j) => (
                <li key={j}>{inline(l.text, l.at, links, show)}</li>
              ))}
            </ul>
          ) : (
            <p key={i}>
              {g.lines.map((l, j) => (
                <Fragment key={j}>
                  {j > 0 && <br />}
                  {inline(l.text, l.at, links, show)}
                </Fragment>
              ))}
            </p>
          ),
        )}
    </>
  );
}

/** **bold** spans of `text` (found at `at` in the whole answer), with its moves as links. */
function inline(text: string, at: number, links: MoveLink[], show: (t: LineTarget) => void): ReactNode[] {
  let pos = at;
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) => {
    const partAt = pos;
    pos += part.length;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={i}>{withLinks(part.slice(2, -2), partAt + 2, links, show)}</strong>;
    }
    return <Fragment key={i}>{withLinks(part, partAt, links, show)}</Fragment>;
  });
}

function withLinks(text: string, at: number, links: MoveLink[], show: (t: LineTarget) => void): ReactNode {
  // A link cut by a bold marker ("14. **Nf3**") is linked on both sides.
  const inside = links
    .filter((l) => l.end > at && l.start < at + text.length)
    .map((l) => ({ ...l, start: Math.max(l.start, at), end: Math.min(l.end, at + text.length) }));
  if (!inside.length) return text;
  const out: ReactNode[] = [];
  let pos = at;
  for (const l of inside) {
    if (l.start > pos) out.push(text.slice(pos - at, l.start - at));
    out.push(
      <button
        key={l.start}
        type="button"
        className="coach-move"
        title="Voir sur l'échiquier"
        onClick={() => show(l.target)}
      >
        {text.slice(l.start - at, l.end - at)}
      </button>,
    );
    pos = l.end;
  }
  if (pos < at + text.length) out.push(text.slice(pos - at));
  return out;
}
