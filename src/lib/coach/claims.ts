import { Chess, type Color, type PieceSymbol, type Square } from 'chess.js';
import { findPins } from './pins';

// Statements about the board in an answer: where pieces stand, what attacks/defends/pins
// what, and what is (un)defended or hanging. Each must hold in at least one of the
// positions under discussion (not anywhere in the game).

export type ClaimIssue =
  | { kind: 'piece'; claim: string }
  | { kind: 'relation'; claim: string; from: string; to: string }
  | { kind: 'pin'; claim: string; from: string; to: string }
  | { kind: 'state'; claim: string; square: string; state: State };

type State = 'undefended' | 'defended' | 'hanging';

const PIECES: Record<string, PieceSymbol> = { king: 'k', queen: 'q', rook: 'r', bishop: 'b', knight: 'n', pawn: 'p' };
const PIECES_FR: Record<string, PieceSymbol> = { roi: 'k', dame: 'q', reine: 'q', tour: 'r', fou: 'b', cavalier: 'n', pion: 'p' };
/** Verbs that move a piece somewhere ("jouer la dame en h5", "ramène le fou en e2"). */
const MOTION_FR =
  /(?<![\p{L}\d])(?:jou|am[eè]n|ram[eè]n|mett|met|plac|d[ée]plac|recul|rentr|sort|envoy|apport|d[ée]velopp|transf[ée]r|pouss|avanc|all|va|vont|ira|vien|ven)\p{L}*(?![\p{L}\d])/iu;
const VALUE: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

const PIECE = '(?:king|queen|rook|bishop|knight|pawn)';
/** A square, also as part of a move ("Nxe5", "exd5", "e8=Q+"): the piece is on it after the move. */
const SUBJ = '(?<![\\w])(?:[KQRBN][a-h]?[1-8]?x?|[a-h]x)?([a-h][1-8])(?:=[QRBN])?[+#]?(?!\\w)';
/** Up to 30 characters within the clause, with no other square in them (so the subject is the nearest square). */
const FILLER = '((?:(?![a-h][1-8](?!\\w))[^.;:!?\\n]){0,30}?)';
/** Words that make a statement negative, hypothetical or about something else. */
const HEDGE = /\b(?:not|no|never|longer|cannot|can|could|would|will|might|may|to|if|once|until|unless|threat|threatens|threatening|wants?|tries|trying)\b|n['’]t\b/i;

const ATTACK_VERBS = 'attacks|attacking|attacked|hits|hitting|eyes|eyeing|targets|targeting|forks|forking|forked|covers|covering|controls|controlling';
const DEFEND_VERBS = 'defends|defending|defended|protects|protecting|protected|guards|guarding|guarded';
const PIN_VERBS = 'pins|pinning|pinned';
const ACTIVE = new RegExp(`${SUBJ}${FILLER}\\b(${ATTACK_VERBS}|${DEFEND_VERBS}|${PIN_VERBS})\\b(?!\\s+by\\b)`, 'gi');
const PASSIVE = new RegExp(
  `${SUBJ}(?:[\\s-]${PIECE})?${FILLER}\\b(attacked|defended|protected|guarded|hit|targeted|covered|controlled|pinned|forked|eyed)\\s+by\\b`,
  'gi',
);

const OBJ_PREFIX = `(?:(?:the|a|an|your|its|his|her|their|both|(?:white|black)(?:'s|’s)?)\\s+)?(?:(?:undefended|unprotected|loose|weak|backward|isolated|enemy|opponent's)\\s+)?(?:${PIECE}s?\\s+(?:on\\s+)?)?(?:[KQRBN]x?)?`;
const OBJ_TAIL = `(?![\\w])(?:[\\s-]${PIECE}s?\\b|\\s+square\\b)?`;
/** The first object: after up to 30 characters, stopping at the next clause. */
const FIRST_OBJ = new RegExp(
  `^((?:(?!\\b(?:which|that|so|but|while|because|when|after|before|then|if|and|or|to)\\b|[a-h][1-8](?!\\w))[^.;:!?\\n]){0,30}?)(?<![\\w])(?:[KQRBN]x?)?([a-h][1-8])${OBJ_TAIL}`,
  'i',
);
/** Further objects in a list: ", the rook on a8 and the king on e8". */
const MORE_OBJ = new RegExp(`^(?:\\s*,\\s*(?:and\\s+)?|\\s+(?:and|as well as)\\s+)${OBJ_PREFIX}([a-h][1-8])${OBJ_TAIL}`, 'i');

// The same statements in French (the coach answers in French, with English move letters):
// "le cavalier en c6 attaque e5", "c6 est défendu par le pion en b7", "Bb5 cloue le cavalier en c6",
// "le fou en g4 est en prise", "laisse la tour en a1 sans défense". \b doesn't work next to
// accented letters, so these use letter lookarounds (u flag).
const B = '(?<![\\p{L}\\d])';
const E = '(?![\\p{L}\\d])';
const PIECE_FR = '(?:roi|dame|reine|tour|fou|cavalier|pion)s?';
const COLOR_FR = '(?:\\s+(?:blanc|blanche|noir|noire)s?)?(?:\\s+adverses?)?';
/** Negation, conditionals, threats and intentions: the statement isn't about the board as it is. */
const HEDGE_FR = new RegExp(
  `(?:${B}(?:ne|pas|plus|jamais|peut|peuvent|pourrait|pourraient|pourra|pouvait|va|vont|ira|irait|allait|si|sauf|menace|menacent|menaçant|menacer|veut|voulait|essaie|essaye|tente|pour|afin|aurait|serait|devrait|doit|une\\s+fois)${E}|${B}(?:n|s|jusqu)['’])`,
  'iu',
);
const hedged = (s: string) => HEDGE.test(s) || HEDGE_FR.test(s);
/** "le contrôle de d5", "la garde": the noun, not the verb. Also "le défend" (object pronoun). */
const NOT_VERB_FR = `(?<!${B}(?:le|la|les|l['’]|du|au|un|une|sa|son|ta|ton|leur|lui)\\s*)`;
const ATTACK_FR = 'attaqu(?:e|ent|ait|aient|ant)|vis(?:e|ent|ait|aient|ant)|cibl(?:e|ent|ait|aient|ant)|contr[ôo]l(?:e|ent|ait|aient|ant)|couvr(?:e|ent|ait|aient|ant)';
const DEFEND_FR = 'd[ée]fend(?:s|ent|ait|aient|ant)?|prot[èeé]g(?:e|ent|eait|eaient|eant)|gard(?:e|ent|ait|aient|ant)|soutien(?:t|nent)|soutenait';
const PIN_FR = 'clou(?:e|ent|ait|aient|ant)';
const ACTIVE_FR = new RegExp(`${SUBJ}${FILLER}${B}${NOT_VERB_FR}(${ATTACK_FR}|${DEFEND_FR}|${PIN_FR})${E}(?!\\s+par${E})`, 'giu');
const PASSIVE_FR = new RegExp(
  `${SUBJ}${FILLER}${B}(attaqu[ée]e?s?|d[ée]fendue?s?|prot[ée]g[ée]e?s?|gard[ée]e?s?|vis[ée]e?s?|cibl[ée]e?s?|contr[ôo]l[ée]e?s?|couverte?s?|soutenue?s?|clou[ée]e?s?)\\s+par${E}`,
  'giu',
);
const OBJ_PREFIX_FR = `(?:(?:le|la|les|l['’]|un|une|ton|ta|tes|son|sa|ses|leur|leurs|votre|vos)\\s*)?(?:${PIECE_FR}${COLOR_FR}\\s+(?:en\\s+|sur\\s+)?)?(?:[KQRBN]x?)?`;
const FIRST_OBJ_FR = new RegExp(
  `^((?:(?!${B}(?:qui|que|qu['’]|donc|mais|car|pendant|parce|quand|lorsque|après|avant|puis|si|et|ou|pour)${E}|[a-h][1-8](?!\\w))[^.;:!?\\n]){0,30}?)(?<![\\w])(?:[KQRBN]x?)?([a-h][1-8])(?!\\w)`,
  'iu',
);
const MORE_OBJ_FR = new RegExp(`^(?:\\s*,\\s*(?:et\\s+)?|\\s+(?:et|ainsi\\s+que)\\s+)${OBJ_PREFIX_FR}([a-h][1-8])(?!\\w)`, 'iu');

/** The squares a verb applies to, from the text right after it. */
function objects(tail: string, french = false): { squares: string[]; text: string } {
  const [FIRST, MORE] = french ? [FIRST_OBJ_FR, MORE_OBJ_FR] : [FIRST_OBJ, MORE_OBJ];
  const first = tail.match(FIRST);
  if (!first || hedged(first[1])) return { squares: [], text: '' };
  const squares = [first[2].toLowerCase()];
  let used = first[0].length;
  for (let m = tail.slice(used).match(MORE); m; m = tail.slice(used).match(MORE)) {
    squares.push(m[1].toLowerCase());
    used += m[0].length;
  }
  return { squares, text: tail.slice(0, used) };
}

type Relation = { claim: string; from: string; to: string; pin: boolean };

/** The words before `at` in the same clause ("If", "Si", "Après", ...), up to 25 characters. */
function clauseStart(text: string, at: number): string {
  const before = text.slice(Math.max(0, at - 25), at);
  return before.slice(before.search(/[^.;:!?,\n]*$/));
}

function relationClaims(text: string): Relation[] {
  const out: Relation[] = [];
  for (const [re, french] of [[ACTIVE, false], [ACTIVE_FR, true]] as const) {
    for (const m of text.matchAll(re)) {
      if (hedged(m[2]) || hedged(clauseStart(text, m.index!))) continue;
      const end = m.index! + m[0].length;
      const obj = objects(text.slice(end, end + 120), french);
      const pin = /^(?:pin|clou)/i.test(m[3]);
      for (const to of obj.squares) out.push({ claim: m[0] + obj.text, from: m[1].toLowerCase(), to, pin });
    }
  }
  for (const [re, french] of [[PASSIVE, false], [PASSIVE_FR, true]] as const) {
    for (const m of text.matchAll(re)) {
      if (hedged(m[2]) || hedged(clauseStart(text, m.index!))) continue;
      const end = m.index! + m[0].length;
      const obj = objects(text.slice(end, end + 120), french);
      const pin = /^(?:pin|clou)/i.test(m[3]);
      for (const from of obj.squares) out.push({ claim: m[0] + obj.text, from, to: m[1].toLowerCase(), pin });
    }
  }
  return out.filter((r) => r.from !== r.to);
}

const STATE = new RegExp(
  `${SUBJ}(?:[\\s-]${PIECE})?,?\\s+(?:(?:is|was|are|were|stays|stayed|remains|remained|becomes|became|gets|got|now|still|left|completely|totally|simply|already)\\s+){0,3}((?:is|was|are|were)n['’]t\\s+|not\\s+)?(undefended|unprotected|unguarded|hanging|loose|en prise|defended|protected|guarded)\\b(?!\\s+(?:by|only|once|twice))`,
  'gi',
);
const LEFT = new RegExp(
  `\\b(?:leaves?|leaving|left)\\s+(?:(?:the|your|its|his|her|their|(?:white|black)(?:'s|’s)?)\\s+)?(?:${PIECE}\\s+(?:on\\s+)?)?${SUBJ}(?:[\\s-]${PIECE})?\\s+(undefended|unprotected|unguarded|hanging|loose|en prise)\\b`,
  'gi',
);

const STATE_WORDS_FR = "non\\s+d[ée]fendue?s?|non\\s+prot[ée]g[ée]e?s?|sans\\s+d[ée]fense|sans\\s+protection|en\\s+prise|d[ée]fendue?s?|prot[ée]g[ée]e?s?";
const STATE_FR = new RegExp(
  `${SUBJ}${COLOR_FR}\\s+(?:(?:est|était|sont|étaient|reste|restait|restent|devient|semble|maintenant|toujours|déjà|alors|complètement|totalement|désormais|se\\s+retrouve)\\s+){0,3}(n['’](?:est|était|étaient)\\s+(?:pas|plus|jamais)\\s+(?:du\\s+tout\\s+)?|ne\\s+(?:sont|reste|restent|restait|semble)\\s+(?:pas|plus|jamais)\\s+)?(${STATE_WORDS_FR})${E}(?!\\s+(?:par|que|une|deux)${E})`,
  'giu',
);
const LEFT_FR = new RegExp(
  `${B}laiss(?:e|es|ent|ait|aient|ant|é|ée|er)\\s+(?:(?:le|la|les|l['’]|ton|ta|tes|son|sa|ses|leur|leurs|votre|vos)\\s*)?(?:${PIECE_FR}${COLOR_FR}\\s+(?:en\\s+|sur\\s+)?)?${SUBJ}\\s+(non\\s+d[ée]fendue?s?|non\\s+prot[ée]g[ée]e?s?|sans\\s+d[ée]fense|sans\\s+protection|en\\s+prise)${E}`,
  'giu',
);

function stateOfFr(word: string, negated: boolean): State | null {
  const w = word.toLowerCase().replace(/\s+/g, ' ');
  if (/^en prise/.test(w)) return negated ? null : 'hanging';
  if (/^(?:non|sans) /.test(w)) return negated ? null : 'undefended';
  return negated ? 'undefended' : 'defended';
}

function stateOf(word: string, negated: boolean): State | null {
  const w = word.toLowerCase();
  const defended = w === 'defended' || w === 'protected' || w === 'guarded';
  if (negated) return defended ? 'undefended' : null;
  if (defended) return 'defended';
  return w === 'hanging' || w === 'loose' || w === 'en prise' ? 'hanging' : 'undefended';
}

function stateHolds(chess: Chess, square: Square, state: State): boolean {
  const piece = chess.get(square);
  if (!piece || piece.type === 'k') return false;
  const enemy: Color = piece.color === 'w' ? 'b' : 'w';
  const defenders = chess.attackers(square, piece.color).length;
  if (state === 'defended') return defenders > 0;
  if (state === 'undefended') return defenders === 0;
  const attackers = chess.attackers(square, enemy);
  if (!attackers.length) return false;
  const cheapest = Math.min(...attackers.map((a) => VALUE[chess.get(a)!.type] || 100));
  return defenders === 0 || cheapest < VALUE[piece.type];
}

/** Checks the answer's board statements against the positions under discussion. */
export function checkClaims(text: string, positions: string[]): ClaimIssue[] {
  const boards = positions.map((fen) => new Chess(fen));
  const issues: ClaimIssue[] = [];

  // "knight on c6", "Black's knights on c6 and f6", "the c6 knight".
  const pieceClaims: { claim: string; color?: Color; type: PieceSymbol; squares: string[] }[] = [];
  for (const m of text.matchAll(
    /\b(?:(white|black)(?:'s|’s)?\s+)?(king|queen|rook|bishop|knight|pawn)s?\s+on\s+([a-h][1-8](?:(?:\s*,\s*(?:and\s+)?|\s+and\s+)[a-h][1-8])*)\b/gi,
  )) {
    if (hedged(text.slice(Math.max(0, m.index! - 12), m.index!))) continue;
    const color = m[1] ? (m[1][0].toLowerCase() as Color) : undefined;
    pieceClaims.push({ claim: m[0], color, type: PIECES[m[2].toLowerCase()], squares: m[3].match(/[a-h][1-8]/gi)!.map((s) => s.toLowerCase()) });
  }
  for (const m of text.matchAll(/\b(?:(white|black)(?:'s|’s)?\s+)?([a-h][1-8])[\s-](king|queen|rook|bishop|knight|pawn)\b/gi)) {
    if (hedged(text.slice(Math.max(0, m.index! - 12), m.index!))) continue;
    const color = m[1] ? (m[1][0].toLowerCase() as Color) : undefined;
    pieceClaims.push({ claim: m[0], color, type: PIECES[m[3].toLowerCase()], squares: [m[2].toLowerCase()] });
  }
  // "le cavalier en c6", "les cavaliers noirs en c6 et f6", "la tour a1". Not after a move verb
  // ("jouer la dame en h5": that's where it goes, not where it is).
  for (const m of text.matchAll(
    new RegExp(`${B}(roi|dame|reine|tour|fou|cavalier|pion)s?(?:\\s+(blanc|blanche|noir|noire)s?)?(?:\\s+adverses?)?\\s+(?:en\\s+|sur\\s+)?([a-h][1-8](?:(?:\\s*,\\s*|\\s+et\\s+)(?:en\\s+|sur\\s+)?[a-h][1-8])*)(?!\\w)`, 'giu'),
  )) {
    const before = text.slice(Math.max(0, m.index! - 30), m.index!);
    if (hedged(before) || MOTION_FR.test(before)) continue;
    const color = m[2] ? (/^blanc/i.test(m[2]) ? 'w' : 'b') : undefined;
    pieceClaims.push({ claim: m[0], color, type: PIECES_FR[m[1].toLowerCase()], squares: m[3].match(/[a-h][1-8]/gi)!.map((s) => s.toLowerCase()) });
  }
  for (const c of pieceClaims) {
    for (const sq of c.squares) {
      const ok = boards.some((b) => {
        const p = b.get(sq as Square);
        return !!p && p.type === c.type && (!c.color || p.color === c.color);
      });
      if (!ok) issues.push({ kind: 'piece', claim: c.claim });
    }
  }

  // "Nf3 attacks e5 and g5", "c6 is defended by the pawn on b7", "the bishop on b5 pins the knight on c6".
  for (const r of relationClaims(text)) {
    const holds = boards.some((b) => {
      if (r.pin) return findPins(b.fen()).some((p) => p.pinner === r.from && p.pinned === r.to);
      const piece = b.get(r.from as Square);
      return !!piece && b.attackers(r.to as Square, piece.color).includes(r.from as Square);
    });
    if (!holds) issues.push({ kind: r.pin ? 'pin' : 'relation', claim: r.claim, from: r.from, to: r.to });
  }

  // "the knight on c6 is undefended", "e5 isn't protected", "leaves the bishop on g4 hanging".
  const states: { claim: string; square: string; state: State | null }[] = [];
  for (const m of text.matchAll(STATE)) states.push({ claim: m[0], square: m[1].toLowerCase(), state: stateOf(m[3], !!m[2]) });
  for (const m of text.matchAll(LEFT)) states.push({ claim: m[0], square: m[1].toLowerCase(), state: stateOf(m[2], false) });
  for (const m of text.matchAll(STATE_FR)) states.push({ claim: m[0], square: m[1].toLowerCase(), state: stateOfFr(m[3], !!m[2]) });
  for (const m of text.matchAll(LEFT_FR)) {
    if (hedged(text.slice(Math.max(0, m.index! - 15), m.index!))) continue;
    states.push({ claim: m[0], square: m[1].toLowerCase(), state: stateOfFr(m[2], false) });
  }
  for (const s of states) {
    if (!s.state) continue;
    if (!boards.some((b) => stateHolds(b, s.square as Square, s.state!))) {
      issues.push({ kind: 'state', claim: s.claim, square: s.square, state: s.state });
    }
  }
  return issues;
}
