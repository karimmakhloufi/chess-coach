import { useState } from 'react';
import { ApiCost } from './components/ApiCost';
import { Feedback } from './components/Feedback';
import { GamePicker } from './components/GamePicker';
import { GameViewer } from './components/GameViewer';
import { isFirstVisit, Onboarding } from './components/Onboarding';
import type { ChessComGame } from './lib/chesscom';
import { track } from './lib/stats';

const USERNAME_KEY = 'chess-review:username';

export default function App() {
  // Last username used; empty on the first visit.
  const [username, setUsername] = useState(() => localStorage.getItem(USERNAME_KEY) ?? '');
  const [game, setGame] = useState<ChessComGame | null>(null);
  const [listVersion, setListVersion] = useState(0); // refresh 'analyzed' badges after viewing a game
  const [onboarding, setOnboarding] = useState(() => isFirstVisit(!!username));

  const changeUsername = (u: string) => {
    localStorage.setItem(USERNAME_KEY, u);
    setUsername(u);
  };

  return (
    <div className="app">
      <header className="app-header">
        <h1>Analyse de parties d'échecs</h1>
      </header>
      <main>
        {/* Picker stays mounted (hidden) so going back keeps the month and filter. */}
        <div hidden={!!game}>
          <GamePicker
            username={username}
            onUsernameChange={changeUsername}
            onSelect={(g) => {
              track('partie-ouverte');
              setGame(g);
            }}
            refreshKey={listVersion}
          />
        </div>
        {game && (
          <GameViewer
            key={game.uuid}
            game={game}
            username={username}
            onBack={() => {
              setGame(null);
              setListVersion((v) => v + 1);
            }}
          />
        )}
      </main>
      <footer className="app-footer muted">
        <Feedback gameUrl={game?.url} />
        <ApiCost />
      </footer>
      {onboarding && (
        <Onboarding
          onDone={(u) => {
            if (u) changeUsername(u);
            setOnboarding(false);
          }}
        />
      )}
    </div>
  );
}
