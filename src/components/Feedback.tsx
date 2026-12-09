import { useEffect, useRef, useState, type FormEvent } from 'react';
import { track } from '../lib/stats';

type Props = {
  /** Game on screen (chess.com link), sent with the comment for context. */
  gameUrl?: string;
};

type Status = 'idle' | 'sending' | 'sent' | 'error';

/**
 * "Envoyer un commentaire" link: a small dialog whose comment is posted to Netlify Forms
 * (form "feedback", declared in index.html for detection); Netlify emails it to the address
 * set in its form notifications. Production only: the dev server has no form handler.
 */
export function Feedback({ gameUrl }: Props) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<Status>('idle');
  const areaRef = useRef<HTMLTextAreaElement>(null);

  const close = () => {
    setOpen(false);
    if (status === 'sent') {
      setText('');
      setStatus('idle');
    }
  };

  useEffect(() => {
    if (!open) return;
    areaRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim() || status === 'sending') return;
    setStatus('sending');
    try {
      const res = await fetch('/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          'form-name': 'feedback',
          message: text.trim(),
          email: email.trim(),
          game: gameUrl ?? '',
          page: location.href,
        }).toString(),
      });
      if (res.ok) track('commentaire-envoye');
      setStatus(res.ok ? 'sent' : 'error');
    } catch {
      setStatus('error');
    }
  };

  return (
    <>
      <button type="button" className="feedback-link" onClick={() => setOpen(true)}>
        Envoyer un commentaire
      </button>
      {open && (
        <div className="chooser-overlay" onClick={(e) => e.target === e.currentTarget && close()}>
          <form
            className="feedback"
            role="dialog"
            aria-modal="true"
            aria-labelledby="feedback-title"
            onSubmit={submit}
          >
            <h2 id="feedback-title">Envoyer un commentaire</h2>
            {status === 'sent' ? (
              <>
                <p>Merci ! Ton commentaire a bien été envoyé.</p>
                <div className="feedback-actions">
                  <button type="button" className="btn" onClick={close}>
                    Fermer
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="muted">Une idée, un bug, une remarque sur le coach ? Dis-le ici.</p>
                <textarea
                  ref={areaRef}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="Ton commentaire…"
                  rows={6}
                  required
                />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Ton email (facultatif, pour qu'on te réponde)"
                />
                {status === 'error' && (
                  <p className="feedback-error">L'envoi a échoué. Réessaie dans un moment.</p>
                )}
                <div className="feedback-actions">
                  <button type="button" className="btn btn-ghost" onClick={close}>
                    Annuler
                  </button>
                  <button type="submit" className="btn" disabled={!text.trim() || status === 'sending'}>
                    {status === 'sending' ? 'Envoi…' : 'Envoyer'}
                  </button>
                </div>
              </>
            )}
          </form>
        </div>
      )}
    </>
  );
}
