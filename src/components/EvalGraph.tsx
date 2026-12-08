import { useEffect, useRef, useState } from 'react';
import { formatScore, type GameAnalysis } from '../lib/analysis';
import { CLASSIFICATIONS } from '../lib/classification';
import type { Ply } from '../lib/game';

type Props = {
  analysis: GameAnalysis;
  plies: Ply[];
  index: number;
  onSelect: (index: number) => void;
};

const HEIGHT = 80;
const PAD_Y = 6;
const MARKED = new Set(['brilliant', 'great', 'mistake', 'miss', 'blunder']);

/**
 * White's win chance over the game. The light area is White's share, the dark area
 * Black's; the dashed line is equal. Hover for details, click to jump to a move.
 */
export function EvalGraph({ analysis, plies, index, onSelect }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(560);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const total = plies.length; // positions are 0..total
  const x = (i: number) => (total === 0 ? 0 : (i / total) * width);
  const y = (whiteWin: number) => PAD_Y + (1 - whiteWin / 100) * (HEIGHT - PAD_Y * 2);

  // Evaluated prefix only (analysis fills in from the start).
  const points: [number, number][] = [];
  for (let i = 0; i <= total; i++) {
    const e = analysis.evals[i];
    if (!e) break;
    points.push([x(i), y(e.whiteWin)]);
  }
  const line = points.map(([px, py], i) => `${i ? 'L' : 'M'}${px},${py}`).join(' ');
  const area =
    points.length > 1 ? `${line} L${points.at(-1)![0]},${HEIGHT} L0,${HEIGHT} Z` : '';

  const indexFromEvent = (clientX: number) => {
    const rect = wrapRef.current!.getBoundingClientRect();
    const i = Math.round(((clientX - rect.left) / rect.width) * total);
    return Math.max(0, Math.min(total, i));
  };

  const hovered = hover !== null ? analysis.evals[hover] : undefined;
  const hoveredPly = hover ? plies[hover - 1] : undefined;
  const hoveredMove = hover ? analysis.moves[hover - 1] : undefined;

  return (
    <div
      className="eval-graph"
      ref={wrapRef}
      // Mouse: hover shows the tip, click jumps. Touch/pen: press and slide to scrub through the game.
      onPointerDown={(e) => {
        if (e.pointerType === 'mouse') return;
        e.currentTarget.setPointerCapture(e.pointerId);
        const i = indexFromEvent(e.clientX);
        setHover(i);
        onSelect(i);
      }}
      onPointerMove={(e) => {
        if (e.pointerType === 'mouse') return setHover(indexFromEvent(e.clientX));
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const i = indexFromEvent(e.clientX);
        setHover(i);
        if (i !== index) onSelect(i);
      }}
      onPointerUp={(e) => {
        if (e.pointerType !== 'mouse') setHover(null);
      }}
      onPointerCancel={() => setHover(null)}
      onPointerLeave={(e) => {
        if (e.pointerType === 'mouse') setHover(null);
      }}
      onClick={(e) => onSelect(indexFromEvent(e.clientX))}
      role="img"
      aria-label="Graphique d'évaluation : chances de gain des Blancs au fil de la partie"
    >
      <svg width={width} height={HEIGHT} style={{ display: 'block' }}>
        <rect width={width} height={HEIGHT} fill="var(--graph-black)" />
        {area && <path d={area} fill="var(--graph-white)" />}
        <line
          x1={0}
          x2={width}
          y1={y(50)}
          y2={y(50)}
          stroke="var(--graph-mid)"
          strokeDasharray="3 3"
          strokeWidth={1}
        />
        {points.length > 1 && <path d={line} fill="none" stroke="var(--graph-line)" strokeWidth={2} />}

        {/* current move */}
        <line x1={x(index)} x2={x(index)} y1={0} y2={HEIGHT} stroke="var(--accent)" strokeWidth={2} />

        {/* hover crosshair */}
        {hover !== null && (
          <line x1={x(hover)} x2={x(hover)} y1={0} y2={HEIGHT} stroke="var(--muted)" strokeWidth={1} />
        )}

        {analysis.moves.map((m, i) => {
          const e = analysis.evals[i + 1];
          if (!m || !e || !MARKED.has(m.classification)) return null;
          return (
            <circle
              key={i}
              cx={x(i + 1)}
              cy={y(e.whiteWin)}
              r={4.5}
              fill={CLASSIFICATIONS[m.classification].color}
              stroke="var(--panel)"
              strokeWidth={2}
            />
          );
        })}
      </svg>

      {hover !== null && hovered && (
        <div
          className="graph-tip"
          style={{
            left: Math.min(Math.max(x(hover), 70), width - 70),
          }}
        >
          <strong>
            {hoveredPly
              ? `${hoveredPly.moveNumber}${hoveredPly.color === 'w' ? '.' : '...'} ${hoveredPly.san}`
              : 'Départ'}
          </strong>{' '}
          {formatScore(hovered.white)}
          {hoveredMove && (
            <span style={{ color: 'var(--muted)' }}>
              {' · '}
              {CLASSIFICATIONS[hoveredMove.classification].label}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
