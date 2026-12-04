import { useEffect, useRef } from 'react';
import type { MoveAnalysis } from '../lib/analysis';
import type { Ply } from '../lib/game';
import { ClassBadge } from './ClassBadge';

type Props = {
  plies: Ply[];
  moves: (MoveAnalysis | undefined)[];
  index: number;
  onSelect: (index: number) => void;
};

export function MoveList({ plies, moves, index, onSelect }: Props) {
  const activeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest' });
  }, [index]);

  // Group plies into rows: [white, black]. A game starting from a custom FEN may begin with black.
  const rows: { number: number; white?: Ply; black?: Ply }[] = [];
  for (const p of plies) {
    if (p.color === 'w' || rows.length === 0) rows.push({ number: p.moveNumber });
    rows[rows.length - 1][p.color === 'w' ? 'white' : 'black'] = p;
  }

  const cell = (p: Ply | undefined, placeholder: string) => {
    if (!p) return <span className="move move-empty">{placeholder}</span>;
    const m = moves[p.ply - 1];
    return (
      <button
        ref={p.ply === index ? activeRef : undefined}
        className={`move ${p.ply === index ? 'move-on' : ''}`}
        onClick={() => onSelect(p.ply)}
      >
        <span>{p.san}</span>
        {m && <ClassBadge value={m.classification} size={15} />}
      </button>
    );
  };

  return (
    <div className="move-list">
      <ol className="move-rows">
        {rows.map((r) => (
          <li key={r.number} className="move-row">
            <span className="move-num">{r.number}.</span>
            {cell(r.white, '…')}
            {cell(r.black, '')}
          </li>
        ))}
      </ol>
      <p className="hint muted">← → to step · ↑ ↓ start/end · F to flip · drag or click a piece to try a move</p>
    </div>
  );
}
