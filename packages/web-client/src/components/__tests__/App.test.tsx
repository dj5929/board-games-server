import { beforeEach, describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import App from '../../App';

const testHooks = vi.hoisted(() => {
  let gameType = 'monopoly' as 'monopoly' | 'catan' | 'scotland-yard' | 'night-of-the-ninja' | 'cluedo' | 'ticket-to-ride' | 'splendor';
  return {
    setGameType: (g: 'monopoly' | 'catan' | 'scotland-yard' | 'night-of-the-ninja' | 'cluedo' | 'ticket-to-ride' | 'splendor') => { gameType = g; },
    getGameType: () => gameType,
  };
});

vi.mock('../Lobby', () => ({
  Lobby: (props: { onJoinRoom: (roomId: string, ids: string[], type: string, token: string) => void; onSpectate: (roomId: string, type: string, spectatorId: string, token: string) => void }) => (
    <div>
      LOBBY
      <button onClick={() => props.onJoinRoom('room-1', ['p1'], testHooks.getGameType(), 'tok')}>
        JOIN
      </button>
      <button onClick={() => props.onSpectate('room-9', 'monopoly', 'spectator-1', 'speck')}>
        SPECTATE
      </button>
    </div>
  ),
}));

vi.mock('../GameRoom', () => ({
  GameRoom: (props: { onLeave: () => void }) => (
    <div>
      GAME-MONOPOLY
      <button onClick={props.onLeave}>LEAVE</button>
    </div>
  ),
}));

vi.mock('../CatanRoom', () => ({
  CatanRoom: () => <div>GAME-CATAN</div>,
}));

vi.mock('../ScotlandYardRoom', () => ({
  ScotlandYardRoom: () => <div>GAME-SCOTLAND</div>,
}));

vi.mock('../NightOfTheNinjaRoom', () => ({
  NightOfTheNinjaRoom: () => <div>GAME-NINJA</div>,
}));

vi.mock('../CluedoRoom', () => ({
  CluedoRoom: () => <div>GAME-CLUEDO</div>,
}));

vi.mock('../TicketToRideRoom', () => ({
  TicketToRideRoom: () => <div>GAME-TTR</div>,
}));

vi.mock('../SplendorRoom', () => ({
  SplendorRoom: () => <div>GAME-SPLENDOR</div>,
}));

describe('App', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  it('renders the audio toggle and the lobby initially', async () => {
    render(<App />);
    expect(screen.getByTestId('audio-toggle')).toBeInTheDocument();
    expect(await screen.findByText('LOBBY')).toBeInTheDocument();
    expect(screen.queryByText('GAME-MONOPOLY')).not.toBeInTheDocument();
  });

  it('routes a monopoly join into GameRoom and back on leave', async () => {
    testHooks.setGameType('monopoly');
    render(<App />);
    fireEvent.click(await screen.findByText('JOIN'));

    expect(await screen.findByText('GAME-MONOPOLY')).toBeInTheDocument();
    expect(screen.queryByText('LOBBY')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('LEAVE'));
    expect(await screen.findByText('LOBBY')).toBeInTheDocument();
  });

  it('routes a catan join into CatanRoom', async () => {
    testHooks.setGameType('catan');
    render(<App />);
    fireEvent.click(await screen.findByText('JOIN'));
    expect(await screen.findByText('GAME-CATAN')).toBeInTheDocument();
  });

  it('routes a scotland-yard join into ScotlandYardRoom', async () => {
    testHooks.setGameType('scotland-yard');
    render(<App />);
    fireEvent.click(await screen.findByText('JOIN'));
    expect(await screen.findByText('GAME-SCOTLAND')).toBeInTheDocument();
  });

  it('routes a night-of-the-ninja join into NightOfTheNinjaRoom', async () => {
    testHooks.setGameType('night-of-the-ninja');
    render(<App />);
    fireEvent.click(await screen.findByText('JOIN'));
    expect(await screen.findByText('GAME-NINJA')).toBeInTheDocument();
  });

  it('routes a cluedo join into CluedoRoom', async () => {
    testHooks.setGameType('cluedo');
    render(<App />);
    fireEvent.click(await screen.findByText('JOIN'));
    expect(await screen.findByText('GAME-CLUEDO')).toBeInTheDocument();
  });

  it('routes a ticket-to-ride join into TicketToRideRoom', async () => {
    testHooks.setGameType('ticket-to-ride');
    render(<App />);
    fireEvent.click(await screen.findByText('JOIN'));
    expect(await screen.findByText('GAME-TTR')).toBeInTheDocument();
  });

  it('routes a splendor join into SplendorRoom', async () => {
    testHooks.setGameType('splendor');
    render(<App />);
    fireEvent.click(await screen.findByText('JOIN'));
    expect(await screen.findByText('GAME-SPLENDOR')).toBeInTheDocument();
  });

  it('routes a spectator watch into the game room with no local seats', async () => {
    testHooks.setGameType('monopoly');
    render(<App />);
    fireEvent.click(await screen.findByText('SPECTATE'));
    expect(await screen.findByText('GAME-MONOPOLY')).toBeInTheDocument();
    expect(screen.queryByText('LOBBY')).not.toBeInTheDocument();
  });

  it('persists and restores the active room session across remounts until Leave', async () => {
    testHooks.setGameType('catan');
    const first = render(<App />);
    fireEvent.click(await screen.findByText('JOIN'));
    expect(await screen.findByText('GAME-CATAN')).toBeInTheDocument();
    first.unmount();

    render(<App />);
    expect(await screen.findByText('GAME-CATAN')).toBeInTheDocument();
  });

  it('ignores corrupt or incomplete bgs_active_session entries and falls back to Lobby', async () => {
    window.sessionStorage.setItem(
      'bgs_active_session',
      JSON.stringify({
        roomId: 'room-1',
        localPlayerIds: [],
        gameType: 'monopoly',
        sessionToken: 'tok-1',
      })
    );
    render(<App />);
    expect(await screen.findByText('LOBBY')).toBeInTheDocument();
  });
});