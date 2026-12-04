import type { Classification } from './analysis';

export const CLASSIFICATIONS: Record<
  Classification,
  { label: string; symbol: string; color: string; description: string }
> = {
  brilliant: {
    label: 'Brilliant',
    symbol: '!!',
    color: '#1baca6',
    description: 'A strong move that sacrifices material.',
  },
  great: {
    label: 'Great',
    symbol: '!',
    color: '#5c8bb0',
    description: 'The only good move in the position.',
  },
  best: { label: 'Best', symbol: '★', color: '#81b64c', description: "The engine's top move." },
  excellent: {
    label: 'Excellent',
    symbol: '✓',
    color: '#81b64c',
    description: 'Almost as good as the best move.',
  },
  good: { label: 'Good', symbol: '+', color: '#77915f', description: 'A decent move, slightly weaker than best.' },
  book: { label: 'Book', symbol: 'B', color: '#a88865', description: 'Known opening theory.' },
  inaccuracy: {
    label: 'Inaccuracy',
    symbol: '?!',
    color: '#f0c15c',
    description: 'A weaker move that gives away a little.',
  },
  mistake: {
    label: 'Mistake',
    symbol: '?',
    color: '#e6912c',
    description: 'A bad move that gives away a clear advantage.',
  },
  miss: {
    label: 'Miss',
    symbol: '✗',
    color: '#ee6b55',
    description: "You didn't punish your opponent's mistake.",
  },
  blunder: {
    label: 'Blunder',
    symbol: '??',
    color: '#ca3431',
    description: 'A very bad move that can lose the game.',
  },
};

/** Display order for the summary table. */
export const CLASSIFICATION_ORDER: Classification[] = [
  'brilliant',
  'great',
  'best',
  'excellent',
  'good',
  'book',
  'inaccuracy',
  'mistake',
  'miss',
  'blunder',
];
