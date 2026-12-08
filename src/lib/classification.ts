import type { Classification } from './analysis';

type Info = {
  /** Shown in the interface (French, chess.com's French wording). */
  label: string;
  symbol: string;
  color: string;
  description: string;
  /** English, for the coach's instructions and game context sent to Claude. */
  en: { label: string; description: string };
};

export const CLASSIFICATIONS: Record<Classification, Info> = {
  brilliant: {
    label: 'Brillant',
    symbol: '!!',
    color: '#1baca6',
    description: 'Un coup fort qui sacrifie du matériel.',
    en: { label: 'Brilliant', description: 'A strong move that sacrifices material.' },
  },
  great: {
    label: 'Très bon coup',
    symbol: '!',
    color: '#5c8bb0',
    description: 'Le seul bon coup de la position.',
    en: { label: 'Great', description: 'The only good move in the position.' },
  },
  best: {
    label: 'Meilleur coup',
    symbol: '★',
    color: '#81b64c',
    description: 'Le premier choix du moteur.',
    en: { label: 'Best', description: "The engine's top move." },
  },
  excellent: {
    label: 'Excellent',
    symbol: '✓',
    color: '#81b64c',
    description: 'Presque aussi bon que le meilleur coup.',
    en: { label: 'Excellent', description: 'Almost as good as the best move.' },
  },
  good: {
    label: 'Bon',
    symbol: '+',
    color: '#77915f',
    description: 'Un coup correct, un peu moins fort que le meilleur.',
    en: { label: 'Good', description: 'A decent move, slightly weaker than best.' },
  },
  book: {
    label: 'Théorie',
    symbol: 'T',
    color: '#a88865',
    description: "Un coup connu de la théorie d'ouverture.",
    en: { label: 'Book', description: 'Known opening theory.' },
  },
  inaccuracy: {
    label: 'Imprécision',
    symbol: '?!',
    color: '#f0c15c',
    description: 'Un coup plus faible qui concède un peu.',
    en: { label: 'Inaccuracy', description: 'A weaker move that gives away a little.' },
  },
  mistake: {
    label: 'Erreur',
    symbol: '?',
    color: '#e6912c',
    description: 'Un mauvais coup qui laisse filer un net avantage.',
    en: { label: 'Mistake', description: 'A bad move that gives away a clear advantage.' },
  },
  miss: {
    label: 'Occasion manquée',
    symbol: '✗',
    color: '#ee6b55',
    description: "Tu n'as pas puni l'erreur de ton adversaire.",
    en: { label: 'Miss', description: "You didn't punish your opponent's mistake." },
  },
  blunder: {
    label: 'Gaffe',
    symbol: '??',
    color: '#ca3431',
    description: 'Un très mauvais coup qui peut perdre la partie.',
    en: { label: 'Blunder', description: 'A very bad move that can lose the game.' },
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
