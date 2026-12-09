import { useEffect, useRef, useState, type FormEvent } from 'react';
import { getEngine } from '../lib/engine';
import { track } from '../lib/stats';

const SEEN_KEY = 'chess-review:onboarded';

/** First visit: never onboarded, and no username saved by an earlier version of the app. */
export function isFirstVisit(hasUsername: boolean): boolean {
  return !hasUsername && !localStorage.getItem(SEEN_KEY);
}

type Step = { icon: string; title: string; text: string; points?: string[] };

const STEPS: Step[] = [
  {
    icon: '♞',
    title: 'Bienvenue !',
    text: "Revois tes parties chess.com coup par coup, avec le moteur Stockfish et un coach qui t'explique tes erreurs.",
    points: ['Gratuit, sans compte à créer.', 'Tes analyses restent dans ton navigateur.'],
  },
  {
    icon: '♜',
    title: 'Choisis une partie',
    text: 'Entre ton pseudo chess.com : tes parties apparaissent mois par mois. Touche celle que tu veux revoir.',
    points: ['Analyse rapide pour un premier coup d’œil, approfondie pour étudier.'],
  },
  {
    icon: '♝',
    title: 'Comprends chaque coup',
    text: 'Chaque coup est classé, de « Meilleur coup » à « Gaffe », avec la courbe d’évaluation de toute la partie.',
    points: ['Pour chaque coup, tu vois ce qu’il fallait jouer.', 'Essaie tes propres coups sur l’échiquier.'],
  },
  {
    icon: '♛',
    title: 'Demande au coach',
    text: 'Pose tes questions sur un coup ; le coach répond avec les calculs de Stockfish.',
    points: ['Les boutons « Expliquer » et « Quoi de mieux ? » répondent tout de suite.'],
  },
];

type Props = {
  /** Called with the username typed on the last step (may be empty) when the user starts. */
  onDone: (username: string) => void;
};

/** Short intro shown over the app on the first visit; full screen on phones. */
export function Onboarding({ onDone }: Props) {
  const [step, setStep] = useState(0);
  const [name, setName] = useState('');
  const nextRef = useRef<HTMLButtonElement>(null);
  const touchX = useRef<number | null>(null);
  const last = step === STEPS.length - 1;

  const finish = (username = '') => {
    localStorage.setItem(SEEN_KEY, '1');
    track(username.trim() ? 'onboarding-termine' : 'onboarding-passe');
    onDone(username.trim());
  };
  const go = (to: number) => setStep(Math.max(0, Math.min(STEPS.length - 1, to)));

  // Start downloading Stockfish (~99 MB, once) while the user reads, so the first analysis starts sooner.
  useEffect(() => {
    getEngine();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') finish();
      if ((e.target as HTMLElement).tagName === 'INPUT') return;
      if (e.key === 'ArrowRight') setStep((s) => Math.min(STEPS.length - 1, s + 1));
      if (e.key === 'ArrowLeft') setStep((s) => Math.max(0, s - 1));
    };
    window.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden'; // no scrolling behind the overlay
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
    };
  }, []);

  useEffect(() => {
    if (!last) nextRef.current?.focus();
  }, [step, last]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    finish(name);
  };

  const s = STEPS[step];
  return (
    <div className="onboarding-overlay" role="dialog" aria-modal="true" aria-labelledby="onboarding-title">
      <div
        className="onboarding"
        onTouchStart={(e) => (touchX.current = e.touches[0].clientX)}
        onTouchEnd={(e) => {
          if (touchX.current === null) return;
          const dx = e.changedTouches[0].clientX - touchX.current;
          touchX.current = null;
          if (Math.abs(dx) > 50) go(step + (dx < 0 ? 1 : -1));
        }}
      >
        <button type="button" className="btn btn-ghost onboarding-skip" onClick={() => finish()}>
          Passer
        </button>

        <div className="onboarding-body" key={step}>
          <div className="onboarding-icon" aria-hidden="true">
            {s.icon}
          </div>
          <h2 id="onboarding-title">{s.title}</h2>
          <p>{s.text}</p>
          {s.points && (
            <ul>
              {s.points.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
          {last && (
            <form className="onboarding-form" onSubmit={submit}>
              <label className="field">
                Ton pseudo chess.com
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="ex. MagnusCarlsen"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  autoFocus
                />
              </label>
              <button type="submit" className="btn onboarding-primary">
                {name.trim() ? 'Voir mes parties' : 'Commencer'}
              </button>
            </form>
          )}
        </div>

        <div className="onboarding-nav">
          <div className="onboarding-dots" role="tablist" aria-label="Étapes">
            {STEPS.map((st, i) => (
              <button
                key={st.title}
                type="button"
                role="tab"
                aria-selected={i === step}
                aria-label={`Étape ${i + 1} : ${st.title}`}
                className={`onboarding-dot${i === step ? ' active' : ''}`}
                onClick={() => go(i)}
              />
            ))}
          </div>
          <div className="onboarding-buttons">
            {step > 0 && (
              <button type="button" className="btn btn-ghost" onClick={() => go(step - 1)}>
                Retour
              </button>
            )}
            {!last && (
              <button ref={nextRef} type="button" className="btn onboarding-primary" onClick={() => go(step + 1)}>
                Suivant
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
