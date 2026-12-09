import { useCallback, useEffect, useRef, useState } from 'react';

// Dictating questions to the coach with the browser's speech recognition (Web Speech API:
// Chrome, Edge, Safari; not Firefox). Chrome and Edge send the audio to their makers'
// servers to transcribe it. Spoken moves ("cavalier prend e5") become SAN ("Nxe5"), which
// the coach's precheck and fact check read.

type Alternative = { transcript: string };
type Result = { isFinal: boolean; 0: Alternative; length: number };
type ResultEvent = { resultIndex: number; results: { length: number; [i: number]: Result } };
type ErrorEvent = { error: string };
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: ResultEvent) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
};
type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | null {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export const SPEECH_SUPPORTED = typeof window !== 'undefined' && recognitionCtor() !== null;

const PIECE: Record<string, string> = { roi: 'K', dame: 'Q', reine: 'Q', tour: 'R', fou: 'B', cavalier: 'N' };
const P = '(roi|dame|reine|tour|fou|cavalier)';
const SQ = '([a-h][1-8])';
const CHECK = '(\\s+échec(?:\\s+et\\s+mat)?)?';
const ARTICLE = "(?:(?:le|la|mon|ma|ton|ta|son|sa)\\s+|l')";
/** Verbs that move a piece: what follows is a move ("je joue la dame en h5"). */
const MOVE_VERB = '((?:je\\s+|tu\\s+)?(?:jou|déplac|ramèn|ramen|amèn|amen|sor|développ|mets|mettre|mettr|pouss)\\S*)';

const san = (piece: string, takes: boolean, square: string, check?: string) =>
  `${PIECE[piece.toLowerCase()]}${takes ? 'x' : ''}${square}${check ? (/mat/i.test(check) ? '#' : '+') : ''}`;

/**
 * Spoken French moves to SAN, the rest unchanged. Only phrases that are clearly moves:
 * a capture ("le cavalier prend e5" → "Nxe5"), a move verb ("je joue la dame en h5" →
 * "je joue Qh5"), or a bare piece and square ("cavalier f3" → "Nf3"). "Le cavalier en c6"
 * stays: it usually means the knight standing on c6. Also "E4" → "e4", "petit roque" → "O-O",
 * "grand roque" → "O-O-O".
 */
export function spokenMovesToSan(text: string): string {
  return (
    text
      .replace(/\bgrand roque\b/gi, 'O-O-O')
      .replace(/\bpetit roque\b/gi, 'O-O')
      // Squares as dictated: "E4", "H 5" → "e4", "h5". Capitals only: "il y a 2 coups" stays.
      .replace(/\b([A-H])\s?([1-8])\b/g, (_, f: string, r: string) => `${f.toLowerCase()}${r}`)
      .replace(
        new RegExp(`(?<![\\wÀ-ÿ])${ARTICLE}?${P}\\s+(?:prend|x)\\s+(?:en\\s+|sur\\s+)?${SQ}\\b${CHECK}`, 'gi'),
        (_, p: string, sq: string, check?: string) => san(p, true, sq, check),
      )
      .replace(
        new RegExp(`(?<![\\wÀ-ÿ])${MOVE_VERB}\\s+${ARTICLE}?${P}\\s+(?:en\\s+|sur\\s+)?${SQ}\\b${CHECK}`, 'gi'),
        (_, verb: string, p: string, sq: string, check?: string) => `${verb} ${san(p, false, sq, check)}`,
      )
      .replace(
        new RegExp(`(?<![\\wÀ-ÿ])${P}\\s+${SQ}\\b${CHECK}`, 'gi'),
        (match: string, p: string, sq: string, check: string | undefined, offset: number, whole: string) =>
          DETERMINER.test(whole.slice(0, offset)) ? match : san(p, false, sq, check),
      )
  );
}

/** Text ending with a determiner: "le cavalier f3" names a piece, it isn't a move. */
const DETERMINER = /(?:^|[^\wÀ-ÿ])(?:le|la|les|l'|mon|ma|mes|ton|ta|tes|son|sa|ses|du|de|des|un|une|ce|cet|cette|leur)\s*$/i;

const ERRORS: Record<string, string> = {
  'not-allowed': "Le micro est bloqué : autorise-le pour ce site dans ton navigateur.",
  'service-not-allowed': "Ton navigateur ne permet pas la reconnaissance vocale ici.",
  'no-speech': "Je n'ai rien entendu. Réessaie en parlant plus près du micro.",
  'audio-capture': 'Aucun micro trouvé.',
  network: "La reconnaissance vocale a besoin d'une connexion Internet.",
};

/**
 * French dictation. `start(base)` listens and calls `onText` with `base` followed by what was
 * said so far (interim words included), spoken moves converted to SAN.
 */
export function useDictation(onText: (text: string) => void) {
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<Recognition | null>(null);
  const onTextRef = useRef(onText);
  onTextRef.current = onText;

  /** Stops listening; what was just said still arrives. */
  const stop = useCallback(() => rec.current?.stop(), []);
  /** Stops listening and drops what hasn't arrived yet (the question was sent). */
  const cancel = useCallback(() => {
    if (!rec.current) return;
    rec.current.onresult = null;
    rec.current.abort();
  }, []);

  const start = useCallback((base: string) => {
    const Ctor = recognitionCtor();
    if (!Ctor || rec.current) return;
    const r = new Ctor();
    r.lang = 'fr-FR';
    r.continuous = true;
    r.interimResults = true;
    const prefix = base.trim() ? `${base.trim()} ` : '';
    let finals = '';
    r.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const said = e.results[i][0].transcript;
        if (e.results[i].isFinal) finals += said;
        else interim += said;
      }
      onTextRef.current(prefix + spokenMovesToSan(`${finals}${interim}`.replace(/\s+/g, ' ').trim()));
    };
    r.onerror = (e) => {
      if (e.error !== 'aborted') setError(ERRORS[e.error] ?? `Reconnaissance vocale interrompue (${e.error}).`);
    };
    r.onend = () => {
      rec.current = null;
      setListening(false);
    };
    setError(null);
    rec.current = r;
    setListening(true);
    try {
      r.start();
    } catch {
      rec.current = null;
      setListening(false);
    }
  }, []);

  useEffect(() => () => rec.current?.abort(), []);

  return { listening, error, start, stop, cancel };
}
