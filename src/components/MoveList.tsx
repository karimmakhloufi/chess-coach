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
  const listRef = useRef<HTMLOListElement>(null);

  // Keep the current move visible by scrolling the list only (scrollIntoView would also scroll the page).
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const active = activeRef.current;
    if (!active) {
      list.scrollTop = 0;
      return;
    }
    const top = active.offsetTop - list.offsetTop;
    const bottom = top + active.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top - 6;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight + 6;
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
      <ol className="move-rows" ref={listRef}>
        {rows.map((r) => (
          <li key={r.number} className="move-row">
            <span className="move-num">{r.number}.</span>
            {cell(r.white, '…')}
            {cell(r.black, '')}
          </li>
        ))}
      </ol>
      <p className="hint muted">
        <span className="hint-keys">← → pour avancer · ↑ ↓ début/fin · F pour retourner l'échiquier · </span>
        <span className="hint-touch">Glisse le doigt sur le graphique pour parcourir la partie · </span>
        fais glisser ou touche une pièce pour essayer un coup
      </p>
    </div>
  );
}
