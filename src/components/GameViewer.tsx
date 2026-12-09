import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Chess, type Square } from "chess.js";
import { Chessboard } from "react-chessboard";
import { CLASSIFICATIONS } from "../lib/classification";
import {
  endReason,
  formatTimeControl,
  TIME_CLASS_FR,
  userColor,
  type ChessComGame,
  type ChessComPlayer,
} from "../lib/chesscom";
import { formatClock, parseGame, type Ply } from "../lib/game";
import { MODES, type GameAnalysis } from "../lib/analysis";
import { ENGINE_INFO } from "../lib/engine";
import { EngineDownload, useEngineLoad } from "./EngineDownload";
import { useExplorer } from "../lib/useExplorer";
import { useGameAnalysis } from "../lib/useGameAnalysis";
import { boardFor } from "../lib/coach/board";
import { buildGameContext, moveName } from "../lib/coach/context";
import { useCoach } from "../lib/coach/useCoach";
import type { LineRoot, LineTarget } from "../lib/coach/lines";
import { AnalysisChooser } from "./AnalysisChooser";
import { CoachPanel } from "./CoachPanel";
import { ClassBadge } from "./ClassBadge";
import { EvalBar } from "./EvalBar";
import { EvalGraph } from "./EvalGraph";
import { ExplorePanel } from "./ExplorePanel";
import { MoveInfo } from "./MoveInfo";
import { MoveList } from "./MoveList";
import { Summary } from "./Summary";

/** How long a piece takes to slide to its new square. */
const MOVE_ANIMATION_MS = 220;

type Props = {
  game: ChessComGame;
  username: string;
  onBack: () => void;
};

export function GameViewer({ game, username, onBack }: Props) {
  const parsed = useMemo(() => parseGame(game.pgn), [game.pgn]);
  const { plies, startFen } = parsed;
  const [index, setIndex] = useState(0); // 0 = start position, n = after ply n
  const [orientation, setOrientation] = useState<"white" | "black">(
    userColor(game, username),
  );
  const {
    phase,
    mode,
    analysis,
    done,
    total,
    error,
    saved,
    canCancel,
    start,
    reanalyze,
    cancelChoice,
  } = useGameAnalysis(game.uuid, parsed);
  // The first analysis waits for Stockfish to download and start: show that first.
  const engineReady = useEngineLoad().phase === "ready";

  const explorer = useExplorer(parsed, analysis.evals);
  const exploring = explorer.active;

  const go = useCallback(
    (i: number) => setIndex(Math.max(0, Math.min(plies.length, i))),
    [plies.length],
  );
  /** Jump to a game move, leaving any variation. */
  const goGame = useCallback(
    (i: number) => {
      explorer.exit();
      go(i);
    },
    [explorer, go],
  );

  // What the board and panels show: the game, or your variation.
  const view = exploring
    ? {
        plies: explorer.plies,
        analysis: {
          evals: explorer.evals,
          moves: explorer.moves,
          accuracy: {},
          bookPlies: 0,
        } as GameAnalysis,
        index: explorer.index,
        fen: explorer.fens[explorer.index],
      }
    : {
        plies,
        analysis,
        index,
        fen: index === 0 ? startFen : plies[index - 1].fenAfter,
      };
  const step = (i: number) => (exploring ? explorer.go(i) : go(i));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target;
      if (
        t instanceof HTMLInputElement ||
        t instanceof HTMLSelectElement ||
        t instanceof HTMLTextAreaElement
      )
        return;
      if (phase === "choose") return; // the overlay is open
      const actions: Record<string, () => void> = {
        // ← at the start of a variation goes back to the game
        ArrowLeft: () =>
          exploring && view.index === 0
            ? explorer.exit()
            : step(view.index - 1),
        ArrowRight: () => step(view.index + 1),
        ArrowUp: () => step(0),
        ArrowDown: () => step(view.plies.length),
        Home: () => step(0),
        End: () => step(view.plies.length),
        Escape: () => explorer.exit(),
        f: () => setOrientation((o) => (o === "white" ? "black" : "white")),
      };
      const action = actions[e.key];
      if (action) {
        e.preventDefault();
        action();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const current: Ply | undefined = view.plies[view.index - 1];
  const currentMove = current ? view.analysis.moves[view.index - 1] : undefined;
  const position = view.fen;
  const sideToMove = position.split(" ")[1];

  // Arrows and the rating badge wait until the piece has landed, then fade in.
  const [settled, setSettled] = useState(position);
  useEffect(() => {
    const t = setTimeout(() => setSettled(position), MOVE_ANIMATION_MS);
    return () => clearTimeout(t);
  }, [position]);
  const landed = settled === position;

  // The coach reads the game and the board at the moment a question is asked.
  const latest = useRef({ analysis, view, current, currentMove, exploring });
  latest.current = { analysis, view, current, currentMove, exploring };
  const getContext = useCallback(
    () => buildGameContext(game, parsed, latest.current.analysis, username),
    [game, parsed, username],
  );
  const getBoard = useCallback(() => {
    const { view: v, exploring: inVariation } = latest.current;
    return boardFor({
      fen: v.fen,
      plies: v.plies,
      index: v.index,
      evals: v.analysis.evals,
      moves: v.analysis.moves,
      playerColor: userColor(game, username) === "white" ? "w" : "b",
      variation: inVariation
        ? { from: plies[index - 1], line: v.plies.slice(0, v.index) }
        : undefined,
      game: inVariation
        ? { fen: startFen, sans: plies.map((p) => p.san) }
        : undefined,
    });
  }, [plies, index, game, username, startFen]);
  const coach = useCoach(game.uuid, getContext, getBoard);

  // Lines the coach writes can be clicked: they start from a game position, else one of the
  // variation on screen (second, so clicking a line doesn't change how the others resolve).
  const gameRoots = useMemo(
    () =>
      [startFen, ...plies.map((p) => p.fenAfter)].map(
        (fen, i): LineRoot => ({ fen, baseIndex: i, prefix: [] }),
      ),
    [startFen, plies],
  );
  const lineRoots = useMemo(
    () =>
      exploring
        ? [
            ...gameRoots,
            ...explorer.plies.map(
              (p, k): LineRoot => ({
                fen: p.fenAfter,
                baseIndex: explorer.baseIndex,
                prefix: explorer.plies.slice(0, k + 1).map((q) => q.san),
              }),
            ),
          ]
        : gameRoots,
    [exploring, explorer.plies, explorer.baseIndex, gameRoots],
  );
  const { load } = explorer;
  const showLine = useCallback(
    (t: LineTarget) => go(load(t.baseIndex, t.sans, t.upTo).index),
    [load, go],
  );

  // Click-to-move: the selected piece and its legal destinations.
  const [selected, setSelected] = useState<string | null>(null);
  useEffect(() => setSelected(null), [position]);
  const targets = useMemo(() => {
    if (!selected) return [];
    return new Chess(position)
      .moves({ square: selected as Square, verbose: true })
      .map((m): string => m.to);
  }, [selected, position]);

  const tint = currentMove
    ? CLASSIFICATIONS[currentMove.classification].color
    : "#ffd60a";
  const squareStyles: Record<string, React.CSSProperties> = current
    ? {
        [current.from]: { backgroundColor: `${tint}66` },
        [current.to]: { backgroundColor: `${tint}99` },
      }
    : {};
  if (selected)
    squareStyles[selected] = { backgroundColor: "rgba(80, 150, 230, 0.55)" };
  for (const t of targets) {
    squareStyles[t] = {
      ...squareStyles[t],
      backgroundImage:
        "radial-gradient(circle, rgba(20, 20, 20, 0.35) 22%, transparent 24%)",
    };
  }

  // Green arrow for the move the engine preferred, when the played move wasn't it.
  const arrows =
    landed &&
    currentMove?.bestUci &&
    currentMove.classification !== "best" &&
    currentMove.classification !== "book"
      ? [
          {
            startSquare: currentMove.bestUci.slice(0, 2),
            endSquare: currentMove.bestUci.slice(2, 4),
            color: "rgba(129, 182, 76, 0.85)",
          },
        ]
      : [];
  // In a variation, a blue arrow shows Stockfish's best move for the side to play.
  const reply =
    exploring && landed
      ? view.analysis.evals[view.index]?.lines[0]?.pv[0]
      : undefined;
  if (reply) {
    arrows.push({
      startSquare: reply.slice(0, 2),
      endSquare: reply.slice(2, 4),
      color: "rgba(80, 150, 230, 0.8)",
    });
  }

  const onSquareClick = (square: string, pieceType?: string) => {
    if (phase === "choose") return;
    if (selected && targets.includes(square)) {
      onPieceDrop(selected, square);
      setSelected(null);
    } else if (
      pieceType &&
      pieceType[0] === sideToMove &&
      square !== selected
    ) {
      setSelected(square);
    } else {
      setSelected(null);
    }
  };

  const onPieceDrop = (from: string, to: string | null): boolean => {
    setSelected(null);
    if (!to || from === to) return false;
    const result = explorer.play(index, from, to);
    if (result === "game") go(index + 1); // same move as the game: just step forward
    return result !== "illegal";
  };

  // Latest clock for each side at the current point in the game.
  const clockFor = (color: "w" | "b") => {
    for (let i = index - 1; i >= 0; i--)
      if (plies[i].color === color) return plies[i].clock;
    return undefined;
  };

  const top = orientation === "white" ? "black" : "white";
  const bottom = orientation;

  return (
    <div className="viewer">
      <div className="viewer-top">
        <button className="btn btn-ghost" onClick={onBack}>
          ← Parties
        </button>
        <span className="muted">
          {formatTimeControl(game.time_control)} · {TIME_CLASS_FR[game.time_class]} ·{" "}
          {parsed.headers.Result} par {endReason(game)}
          {parsed.headers.ECOUrl && (
            <>
              {" "}
              ·{" "}
              {decodeURIComponent(
                parsed.headers.ECOUrl.split("/").pop() ?? "",
              ).replace(/-/g, " ")}
            </>
          )}
        </span>
        <a
          className="btn btn-ghost"
          href={game.url}
          target="_blank"
          rel="noreferrer"
        >
          Ouvrir sur chess.com ↗
        </a>
      </div>

      <div className="viewer-main">
        <div className="board-area">
        <div className="board-col">
          <PlayerBar
            player={game[top]}
            clock={clockFor(top === "white" ? "w" : "b")}
          />
          <div className="board-row">
            <EvalBar
              evaluation={view.analysis.evals[view.index]}
              orientation={orientation}
            />
            <div className={`board ${exploring ? "board-exploring" : ""}`}>
              <Chessboard
                options={{
                  id: "review-board",
                  position,
                  boardOrientation: orientation,
                  allowDragging: phase !== "choose",
                  canDragPiece: ({ piece }) =>
                    piece.pieceType[0] === sideToMove,
                  onPieceDrop: ({ sourceSquare, targetSquare }) =>
                    onPieceDrop(sourceSquare, targetSquare),
                  onSquareClick: ({ square, piece }) =>
                    onSquareClick(square, piece?.pieceType),
                  allowDrawingArrows: false,
                  arrows,
                  animationDurationInMs: MOVE_ANIMATION_MS,
                  darkSquareStyle: { backgroundColor: "#7a9a5b" },
                  lightSquareStyle: { backgroundColor: "#ebecd0" },
                  // With a custom renderer the library ignores squareStyles, so apply them here.
                  squareRenderer: ({ square, children }) => (
                    <div
                      className="board-square"
                      style={{
                        position: "relative",
                        width: "100%",
                        height: "100%",
                        ...squareStyles[square],
                      }}
                    >
                      {children}
                      {landed &&
                        currentMove &&
                        current &&
                        square === current.to && (
                          <span className="board-badge">
                            <ClassBadge
                              value={currentMove.classification}
                              size={22}
                            />
                          </span>
                        )}
                    </div>
                  ),
                }}
              />
            </div>
          </div>
          <PlayerBar
            player={game[bottom]}
            clock={clockFor(bottom === "white" ? "w" : "b")}
          />

          <div className="controls">
            <button
              className="btn"
              onClick={() => step(0)}
              title="Début (↑ / Origine)"
            >
              ⏮
            </button>
            <button
              className="btn"
              onClick={() => step(view.index - 1)}
              title="Précédent (←)"
            >
              ◀
            </button>
            <button
              className="btn"
              onClick={() => step(view.index + 1)}
              title="Suivant (→)"
            >
              ▶
            </button>
            <button
              className="btn"
              onClick={() => step(view.plies.length)}
              title="Fin (↓ / Fin)"
            >
              ⏭
            </button>
            <button
              className="btn"
              onClick={() =>
                setOrientation((o) => (o === "white" ? "black" : "white"))
              }
              title="Retourner l'échiquier (F)"
            >
              ⇅
            </button>
          </div>

          <EvalGraph
            analysis={analysis}
            plies={plies}
            index={index}
            onSelect={goGame}
          />
        </div>
        <div className="moves-col">
          <MoveList
            plies={plies}
            moves={analysis.moves}
            index={index}
            onSelect={goGame}
          />
        </div>
        </div>

        <div className="side-col">
          {phase === "choose" && (
            <AnalysisChooser
              positions={total}
              subtitle={`${game.white.username} contre ${game.black.username} · ${Math.ceil(plies.length / 2)} coups`}
              onChoose={start}
              onCancel={canCancel ? cancelChoice : undefined}
              onBack={onBack}
            />
          )}
          {phase === "running" && mode && !error && !engineReady && <EngineDownload />}
          {phase === "running" && mode && !error && engineReady && (
            <div className="progress" aria-live="polite">
              <div className="progress-text">
                Analyse {MODES[mode].label.toLowerCase()} avec {ENGINE_INFO.name}
                {ENGINE_INFO.threads > 1
                  ? ` (${ENGINE_INFO.threads} cœurs)`
                  : ""}
                … {done}/{total}
                <span className="muted">
                  {" "}
                  · {timeLeft((total - done) * MODES[mode].movetime)}
                </span>
                <div className="muted progress-note">
                  La progression est enregistrée : tu peux partir et revenir plus tard.
                </div>
              </div>
              <div className="progress-track">
                <div
                  className="progress-fill"
                  style={{ width: `${(done / total) * 100}%` }}
                />
              </div>
            </div>
          )}
          {error && <p className="msg msg-error">Erreur du moteur : {error}</p>}

          {exploring && (
            <ExplorePanel explorer={explorer} basePly={plies[index - 1]} />
          )}
          <MoveInfo
            analysis={view.analysis}
            plies={view.plies}
            index={view.index}
            analyzing={exploring || phase === "running"}
            startText={
              exploring
                ? "La position où commence ta variante. Fais glisser une pièce pour essayer un coup."
                : undefined
            }
          />
          {phase !== "choose" && (
            <CoachPanel
              coach={coach}
              moveName={current && currentMove ? moveName(current) : undefined}
              lineRoots={lineRoots}
              onShowLine={showLine}
            />
          )}
          {phase === "done" && (
            <Summary game={game} analysis={analysis} plies={plies} />
          )}
          {phase === "done" && saved && (
            <div className="saved-note muted">
              <span>
                Enregistrée · analyse {MODES[saved.mode].label.toLowerCase()} · {saved.engine} ·{" "}
                {new Date(saved.updatedAt).toLocaleDateString("fr-FR", {
                  month: "short",
                  day: "numeric",
                })}
              </span>
              <button className="btn btn-small" onClick={reanalyze}>
                Réanalyser
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function timeLeft(ms: number): string {
  const secs = Math.ceil(ms / 1000);
  return secs < 60
    ? `encore environ ${Math.max(1, secs)} s`
    : `encore environ ${Math.ceil(secs / 60)} min`;
}

function PlayerBar({
  player,
  clock,
}: {
  player: ChessComPlayer;
  clock?: string;
}) {
  return (
    <div className="player-bar">
      <span>
        <strong>{player.username}</strong>{" "}
        <span className="muted">({player.rating})</span>
      </span>
      {clock && <span className="clock">{formatClock(clock)}</span>}
    </div>
  );
}
