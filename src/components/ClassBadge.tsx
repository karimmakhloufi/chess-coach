import type { Classification } from '../lib/analysis';
import { CLASSIFICATIONS } from '../lib/classification';

export function ClassBadge({ value, size = 18 }: { value: Classification; size?: number }) {
  const c = CLASSIFICATIONS[value];
  return (
    <span
      className="class-badge"
      title={c.label}
      aria-label={c.label}
      style={{
        background: c.color,
        width: size,
        height: size,
        fontSize: size * (c.symbol.length > 1 ? 0.5 : 0.62),
      }}
    >
      {c.symbol}
    </span>
  );
}
