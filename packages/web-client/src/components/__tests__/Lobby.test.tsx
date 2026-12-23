import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import type { GameType } from '@packages/engine-core';
import { Lobby } from '../Lobby';

const API_URL = 'http://localhost:3000';

describe('Lobby', () => {
  let onJoinRoom: ReturnType<typeof vi.fn<(roomId: string, localPlayerIds: string[], gameType: GameType, sessionToken: string) => void>>;
  let onSpectate: ReturnType<typeof vi.fn<(roomId: string, gameType: GameType, spectatorId: string, token: string) => void>>;

  beforeEach(() => {
    onJoinRoom = vi.fn<(roomId: string, localPlayerIds: string[], gameType: GameType, sessionToken: string) => void>();
    onSpectate = vi.fn<(roomId: string, gameType: GameType, spectatorId: string, token: string) => void>();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function mockFetchResponse(body: Record<string, unknown>) {
    if (typeof body === 'object' && body !== null && !body.rooms) {
        body.roomCode = body.roomCode || 'mock-code';
    }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ json: async () => body }));
  }

  it('creates a hot-seat game and joins with all player ids', async () => {
    mockFetchResponse({
      roomId: 'room-1',
      playerIds: ['p1', 'p2'],
      gameType: 'monopoly',
      sessionToken: 'tok-1',
    });
    render(<Lobby onJoinRoom={onJoinRoom} onSpectate={onSpectate} />);

    fireEvent.click(screen.getByText('Create New Game'));

    await waitFor(() => expect(onJoinRoom).toHaveBeenCalledWith('room-1', ['p1', 'p2'], 'monopoly', 'tok-1', 'mock-code'));

    expect(fetch).toHaveBeenCalledWith(`${API_URL}/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerCount: 2, gameType: 'monopoly', hotSeat: true, bots: [], isPublic: true }),
    });
  });

  it('submits the selected game type and player count', async () => {
    mockFetchResponse({
      roomId: 'room-2',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      gameType: 'catan',
      sessionToken: 'tok-2',
    });
    render(<Lobby onJoinRoom={onJoinRoom} onSpectate={onSpectate} />);

    fireEvent.click(screen.getByRole('button', { name: 'Select Catan' }));
    fireEvent.change(screen.getByLabelText('Number of players'), { target: { value: '4' } });
    fireEvent.click(screen.getByText('Create New Game'));

    await waitFor(() => expect(onJoinRoom).toHaveBeenCalledWith('room-2', ['p1', 'p2', 'p3', 'p4'], 'catan', 'tok-2', 'mock-code'));

    expect(fetch).toHaveBeenCalledWith(`${API_URL}/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerCount: 4, gameType: 'catan', hotSeat: true, bots: [], isPublic: true }),
    });
  });

  it('shows a loading state while creating and re-enables the button afterwards', async () => {
    let resolveFetch!: (r: { json: () => Promise<unknown> }) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockReturnValue(new Promise(r => { resolveFetch = r; }))
    );
    render(<Lobby onJoinRoom={onJoinRoom} onSpectate={onSpectate} />);

    const createButton = screen.getByText('Create New Game');
    fireEvent.click(createButton);

    expect(screen.getByText('Creating...')).toBeInTheDocument();
    expect(createButton).toBeDisabled();

    await act(async () => {
      resolveFetch({ json: async () => ({ roomId: 'room-3', playerIds: ['p1', 'p2'], gameType: 'monopoly', sessionToken: 'tok-3' }) });
    });

    await waitFor(() => expect(screen.getByText('Create New Game')).toBeEnabled());
  });

  it('shows an inline alert and resets when the server request fails', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')));
    render(<Lobby onJoinRoom={onJoinRoom} onSpectate={onSpectate} />);

    fireEvent.click(screen.getByText('Create New Game'));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Failed to create room. Is the server running?');
      expect(screen.getByText('Create New Game')).toBeEnabled();
    });
    expect(onJoinRoom).not.toHaveBeenCalled();
    consoleErrorSpy.mockRestore();
  });

  it('renders the game mode, game type and player count controls', () => {
    mockFetchResponse({});
    render(<Lobby onJoinRoom={onJoinRoom} onSpectate={onSpectate} />);

    expect(screen.getByText('Welcome to the Lobby')).toBeInTheDocument();
    expect(screen.getByText('Hot Seat (Local)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Select Monopoly' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Select Catan' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Select Scotland Yard' })).toBeInTheDocument();
    expect(screen.getByLabelText('Number of players')).toHaveValue('2');
    expect(screen.getByLabelText('Computer players')).toHaveValue('0');
  });

  it('shows the correct player count range and re-clamps per selected game', () => {
    mockFetchResponse({});
    render(<Lobby onJoinRoom={onJoinRoom} onSpectate={onSpectate} />);

    const combo = () => screen.getByLabelText('Number of players') as HTMLSelectElement;

    expect(Array.from(combo().options).map(o => o.value)).toEqual(['2', '3', '4', '5', '6', '7', '8']);
    expect(combo()).toHaveValue('2');

    fireEvent.click(screen.getByRole('button', { name: 'Select Catan' }));
    expect(Array.from(combo().options).map(o => o.value)).toEqual(['3', '4']);
    expect(combo()).toHaveValue('3');

    fireEvent.change(combo(), { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Select Monopoly' }));
    expect(Array.from(combo().options).map(o => o.value)).toEqual(['2', '3', '4', '5', '6', '7', '8']);
    expect(combo()).toHaveValue('4');

    fireEvent.click(screen.getByRole('button', { name: 'Select Scotland Yard' }));
    expect(Array.from(combo().options).map(o => o.value)).toEqual(['3', '4', '5', '6']);
    expect(combo()).toHaveValue('4');

    fireEvent.click(screen.getByRole('button', { name: 'Select Night of the Ninja' }));
    expect(Array.from(combo().options).map(o => o.value)).toEqual(['4', '5', '6', '7', '8', '9', '10', '11']);
    expect(combo()).toHaveValue('4');
  });

  it('creates an online game joining with only the creator seat', async () => {
    mockFetchResponse({
      roomId: 'room-online',
      playerIds: ['p1', 'p2', 'p3'],
      gameType: 'catan',
      sessionToken: 'tok-online',
    });
    render(<Lobby onJoinRoom={onJoinRoom} onSpectate={onSpectate} />);

    fireEvent.click(screen.getByText('Online'));
    fireEvent.click(screen.getByText('Create New Game'));

    await waitFor(() => expect(onJoinRoom).toHaveBeenCalledWith('room-online', ['p1'], 'catan', 'tok-online', 'mock-code'));
  });

  it('joins an existing room by id', async () => {
    mockFetchResponse({
      playerId: 'p2',
      gameType: 'monopoly',
      sessionToken: 'tok-join',
    });
    render(<Lobby onJoinRoom={onJoinRoom} onSpectate={onSpectate} />);

    fireEvent.change(screen.getByPlaceholderText('Room ID or Code'), { target: { value: 'abc123' } });
    fireEvent.click(screen.getByText('Join'));

    await waitFor(() => expect(onJoinRoom).toHaveBeenCalledWith('abc123', ['p2'], 'monopoly', 'tok-join', 'mock-code'));
    expect(fetch).toHaveBeenCalledWith(`${API_URL}/rooms/abc123/join`, { method: 'POST' });
  });

  it('shows an inline alert when joining a missing or full room', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ status: 404, json: async () => ({}) })
    );
    render(<Lobby onJoinRoom={onJoinRoom} onSpectate={onSpectate} />);

    fireEvent.change(screen.getByPlaceholderText('Room ID or Code'), { target: { value: 'nope' } });
    fireEvent.click(screen.getByText('Join'));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Room not found'));
    expect(onJoinRoom).not.toHaveBeenCalled();
    consoleErrorSpy.mockRestore();
  });

  it('creates a hot-seat game with one computer player filling the last seat', async () => {
    mockFetchResponse({
      roomId: 'room-bot',
      playerIds: ['p1', 'p2', 'p3'],
      gameType: 'monopoly',
      sessionToken: 'tok-bot',
    });
    render(<Lobby onJoinRoom={onJoinRoom} onSpectate={onSpectate} />);

    fireEvent.change(screen.getByLabelText('Number of players'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Computer players'), { target: { value: '1' } });
    fireEvent.click(screen.getByText('Create New Game'));

    await waitFor(() => expect(onJoinRoom).toHaveBeenCalledWith('room-bot', ['p1', 'p2', 'p3'], 'monopoly', 'tok-bot', 'mock-code'));

    expect(fetch).toHaveBeenCalledWith(`${API_URL}/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerCount: 3, gameType: 'monopoly', hotSeat: true, bots: ['p3'], isPublic: true }),
    });
  });

  it('never marks the creator (first) seat as a bot', async () => {
    mockFetchResponse({
      roomId: 'room-abot',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      gameType: 'monopoly',
      sessionToken: 'tok-abot',
    });
    render(<Lobby onJoinRoom={onJoinRoom} onSpectate={onSpectate} />);

    fireEvent.change(screen.getByLabelText('Number of players'), { target: { value: '4' } });
    fireEvent.change(screen.getByLabelText('Computer players'), { target: { value: '3' } });
    fireEvent.click(screen.getByText('Create New Game'));

    await waitFor(() => expect(onJoinRoom).toHaveBeenCalledTimes(1));

    expect(fetch).toHaveBeenCalledWith(`${API_URL}/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerCount: 4, gameType: 'monopoly', hotSeat: true, bots: ['p2', 'p3', 'p4'], isPublic: true }),
    });
  });

  it('fills all non-creator seats with bots in online mode', async () => {
    mockFetchResponse({
      roomId: 'room-online-bot',
      playerIds: ['p1', 'p2', 'p3'],
      gameType: 'catan',
      sessionToken: 'tok-online-bot',
    });
    render(<Lobby onJoinRoom={onJoinRoom} onSpectate={onSpectate} />);

    fireEvent.click(screen.getByText('Online'));
    fireEvent.click(screen.getByRole('button', { name: 'Select Catan' }));
    fireEvent.change(screen.getByLabelText('Computer players'), { target: { value: '2' } });
    fireEvent.click(screen.getByText('Create New Game'));

    await waitFor(() =>
      expect(onJoinRoom).toHaveBeenCalledWith('room-online-bot', ['p1'], 'catan', 'tok-online-bot', 'mock-code')
    );

    expect(fetch).toHaveBeenCalledWith(`${API_URL}/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerCount: 3, gameType: 'catan', hotSeat: false, bots: ['p2', 'p3'], isPublic: true }),
    });
  });

  it('re-clamps computer players when the player count shrinks below the bot count', async () => {
    mockFetchResponse({
      roomId: 'room-clamp',
      playerIds: ['p1', 'p2', 'p3'],
      gameType: 'monopoly',
      sessionToken: 'tok-clamp',
    });
    render(<Lobby onJoinRoom={onJoinRoom} onSpectate={onSpectate} />);

    fireEvent.change(screen.getByLabelText('Number of players'), { target: { value: '4' } });
    fireEvent.change(screen.getByLabelText('Computer players'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Number of players'), { target: { value: '3' } });

    expect(screen.getByLabelText('Computer players')).toHaveValue('2');

    fireEvent.click(screen.getByText('Create New Game'));

    await waitFor(() => expect(onJoinRoom).toHaveBeenCalledTimes(1));

    expect(fetch).toHaveBeenCalledWith(`${API_URL}/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerCount: 3, gameType: 'monopoly', hotSeat: true, bots: ['p2', 'p3'], isPublic: true }),
    });
  });

  it('watches a room as a spectator without a seat', async () => {
    mockFetchResponse({
      roomId: 'room-spec',
      gameType: 'monopoly',
      spectatorId: 'spectator-1',
      token: 'tok-spec',
    });
    render(<Lobby onJoinRoom={onJoinRoom} onSpectate={onSpectate} />);

    fireEvent.change(screen.getByPlaceholderText('Room ID or Code to watch'), { target: { value: 'abc123' } });
    fireEvent.click(screen.getByText('Spectate'));

    await waitFor(() => expect(onSpectate).toHaveBeenCalledWith('room-spec', 'monopoly', 'spectator-1', 'tok-spec', 'mock-code'));
    expect(fetch).toHaveBeenCalledWith(`${API_URL}/rooms/abc123/spectate`, { method: 'POST' });
    expect(onJoinRoom).not.toHaveBeenCalled();
  });

  it('shows an inline alert when watching a missing room', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ status: 404, json: async () => ({}) })
    );
    render(<Lobby onJoinRoom={onJoinRoom} onSpectate={onSpectate} />);

    fireEvent.change(screen.getByPlaceholderText('Room ID or Code to watch'), { target: { value: 'nope' } });
    fireEvent.click(screen.getByText('Spectate'));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Room not found'));
    expect(onSpectate).not.toHaveBeenCalled();
    consoleErrorSpy.mockRestore();
  });

  it('creates a private room when the public toggle is unchecked (Phase 37)', async () => {
    mockFetchResponse({
      roomId: 'room-priv',
      playerIds: ['p1', 'p2'],
      gameType: 'monopoly',
      sessionToken: 'tok-priv',
    });
    render(<Lobby onJoinRoom={onJoinRoom} onSpectate={onSpectate} />);

    fireEvent.click(screen.getByLabelText('Public room'));
    fireEvent.click(screen.getByText('Create New Game'));

    await waitFor(() => expect(onJoinRoom).toHaveBeenCalledWith('room-priv', ['p1', 'p2'], 'monopoly', 'tok-priv', 'mock-code'));
    expect(fetch).toHaveBeenCalledWith(`${API_URL}/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerCount: 2, gameType: 'monopoly', hotSeat: true, bots: [], isPublic: false }),
    });
  });

  it('renders the public room browser from GET /rooms (Phase 37)', async () => {
    const rooms = [
      {
        roomId: 'room-a',
        gameType: 'monopoly',
        label: 'Monopoly',
        seats: 2,
        capacity: 8,
        connectedCount: 1,
        availableSeats: 1,
        status: 'LOBBY',
        isFull: false,
        isHotSeat: false,
        botCount: 0,
        hasBots: false,
        spectatorCount: 2,
      },
      {
        roomId: 'room-b',
        gameType: 'catan',
        label: 'Catan',
        seats: 4,
        capacity: 4,
        connectedCount: 4,
        availableSeats: 0,
        status: 'IN_PROGRESS',
        isFull: true,
        isHotSeat: true,
        botCount: 1,
        hasBots: true,
        spectatorCount: 0,
      },
    ];
    vi.stubGlobal('fetch', vi.fn(async (_url: string) => ({ json: async () => ({ rooms }) })));
    render(<Lobby onJoinRoom={onJoinRoom} onSpectate={onSpectate} />);

    await screen.findByText('room-a');
    expect(
      screen.getByText((content: string) => content.includes('1/2 seats taken') && content.includes('2 watching'))
    ).toBeInTheDocument();
    expect(screen.getByText('Hot Seat')).toBeInTheDocument();
    expect(screen.getByText('1 Bot')).toBeInTheDocument();
    expect(screen.getByText('Full')).toBeInTheDocument();
    expect(screen.getByText('2 live')).toBeInTheDocument();
  });

  it('joins a room from the public browser (Phase 37)', async () => {
    const rooms = [
      {
        roomId: 'room-a',
        roomCode: 'ABCDEF',
        gameType: 'monopoly',
        label: 'Monopoly',
        seats: 2,
        capacity: 8,
        connectedCount: 1,
        availableSeats: 1,
        status: 'LOBBY',
        isFull: false,
        isHotSeat: false,
        botCount: 0,
        hasBots: false,
        spectatorCount: 0,
      },
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === `${API_URL}/rooms`) return { json: async () => ({ rooms }) };
        return { json: async () => ({ roomId: 'room-a', roomCode: 'ABCDEF', playerId: 'p2', gameType: 'monopoly', sessionToken: 'tok-dir' }) };
      })
    );
    render(<Lobby onJoinRoom={onJoinRoom} onSpectate={onSpectate} />);

    const joinButton = (await screen.findByText('room-a')).closest('li')!.querySelector('button')!;
    fireEvent.click(joinButton);

    await waitFor(() => expect(onJoinRoom).toHaveBeenCalledWith('room-a', ['p2'], 'monopoly', 'tok-dir', 'ABCDEF'));
    expect(fetch).toHaveBeenCalledWith(`${API_URL}/rooms/room-a/join`, { method: 'POST' });
  });

  it('watches a room from the public browser (Phase 37)', async () => {
    const rooms = [
      {
        roomId: 'room-a',
        gameType: 'monopoly',
        label: 'Monopoly',
        seats: 2,
        capacity: 8,
        connectedCount: 2,
        availableSeats: 0,
        status: 'IN_PROGRESS',
        isFull: true,
        isHotSeat: false,
        botCount: 0,
        hasBots: false,
        spectatorCount: 0,
      },
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === `${API_URL}/rooms`) return { json: async () => ({ rooms }) };
        return { json: async () => ({ roomId: 'room-a', roomCode: 'GH1234', gameType: 'monopoly', spectatorId: 'spectator-9', token: 's-tok' }) };
      })
    );
    render(<Lobby onJoinRoom={onJoinRoom} onSpectate={onSpectate} />);

    const listItem = (await screen.findByText('room-a')).closest('li')!;
    const buttons = listItem.querySelectorAll('button');
    fireEvent.click(buttons[1]! as HTMLButtonElement); // the Watch button

    await waitFor(() => expect(onSpectate).toHaveBeenCalledWith('room-a', 'monopoly', 'spectator-9', 's-tok', 'GH1234'));
    expect(fetch).toHaveBeenCalledWith(`${API_URL}/rooms/room-a/spectate`, { method: 'POST' });
    expect(onJoinRoom).not.toHaveBeenCalled();
  });

  it('filters the public browser by game type via GET /rooms?gameType= (Phase 37)', async () => {
    const allRooms = [
      {
        roomId: 'room-a',
        gameType: 'monopoly',
        label: 'Monopoly',
        seats: 2,
        capacity: 8,
        connectedCount: 1,
        availableSeats: 1,
        status: 'LOBBY',
        isFull: false,
        isHotSeat: false,
        botCount: 0,
        hasBots: false,
        spectatorCount: 0,
      },
      {
        roomId: 'room-b',
        gameType: 'catan',
        label: 'Catan',
        seats: 4,
        capacity: 4,
        connectedCount: 1,
        availableSeats: 3,
        status: 'LOBBY',
        isFull: false,
        isHotSeat: false,
        botCount: 0,
        hasBots: false,
        spectatorCount: 0,
      },
    ];
    const catanOnly = [allRooms[1]!];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === `${API_URL}/rooms?gameType=catan`) return { json: async () => ({ rooms: catanOnly }) };
        return { json: async () => ({ rooms: allRooms }) };
      })
    );
    render(<Lobby onJoinRoom={onJoinRoom} onSpectate={onSpectate} />);

    await screen.findByText('room-a');
    expect(screen.getByText('room-b')).toBeInTheDocument();

    expect(screen.getByRole('button', { name: 'Show all rooms' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Filter to Catan rooms' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Filter to Scotland Yard rooms' })).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(screen.getByRole('button', { name: 'Filter to Catan rooms' }));

    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith(`${API_URL}/rooms?gameType=catan`);
      expect(screen.getByRole('button', { name: 'Filter to Catan rooms' })).toHaveAttribute('aria-pressed', 'true');
    });
    await screen.findByText('room-b');
    await waitFor(() => expect(screen.queryByText('room-a')).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Show all rooms' }));
    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith(`${API_URL}/rooms`);
      expect(screen.getByRole('button', { name: 'Show all rooms' })).toHaveAttribute('aria-pressed', 'true');
    });
    await waitFor(() => expect(screen.getByText('room-a')).toBeInTheDocument());
  });

  it('shows a per-game empty state when the filter matches no rooms (Phase 37)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ json: async () => ({ rooms: [] }) }));
    render(<Lobby onJoinRoom={onJoinRoom} onSpectate={onSpectate} />);

    await screen.findByText('No public rooms right now. Create one above to appear here.');
    fireEvent.click(screen.getByRole('button', { name: 'Filter to Scotland Yard rooms' }));

    await screen.findByText('No Scotland Yard rooms right now.');
    expect(screen.getByText('0 live')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Filter to Night of the Ninja rooms' }));
    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith(`${API_URL}/rooms?gameType=night-of-the-ninja`);
      expect(screen.getByRole('button', { name: 'Filter to Night of the Ninja rooms' })).toHaveAttribute('aria-pressed', 'true');
    });
    await screen.findByText('No Night of the Ninja rooms right now.');

    fireEvent.click(screen.getByRole('button', { name: 'Filter to Cluedo rooms' }));
    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith(`${API_URL}/rooms?gameType=cluedo`);
      expect(screen.getByRole('button', { name: 'Filter to Cluedo rooms' })).toHaveAttribute('aria-pressed', 'true');
    });
    await screen.findByText('No Cluedo rooms right now.');

    fireEvent.click(screen.getByRole('button', { name: 'Filter to Ticket to Ride rooms' }));
    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith(`${API_URL}/rooms?gameType=ticket-to-ride`);
      expect(screen.getByRole('button', { name: 'Filter to Ticket to Ride rooms' })).toHaveAttribute('aria-pressed', 'true');
    });
    await screen.findByText('No Ticket to Ride rooms right now.');

    fireEvent.click(screen.getByRole('button', { name: 'Filter to Splendor rooms' }));
    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith(`${API_URL}/rooms?gameType=splendor`);
      expect(screen.getByRole('button', { name: 'Filter to Splendor rooms' })).toHaveAttribute('aria-pressed', 'true');
    });
    await screen.findByText('No Splendor rooms right now.');
  });

  it('shows a room code and an Invite copy button on each public room row (Phase 40)', async () => {
    const rooms = [
      {
        roomId: 'room-a',
        roomCode: 'M4KQ2V',
        gameType: 'monopoly',
        label: 'Monopoly',
        seats: 2,
        capacity: 8,
        connectedCount: 1,
        availableSeats: 1,
        status: 'LOBBY',
        isFull: false,
        isHotSeat: false,
        botCount: 0,
        hasBots: false,
        spectatorCount: 0,
      },
    ];
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ json: async () => ({ rooms }) }));
    render(<Lobby onJoinRoom={onJoinRoom} onSpectate={onSpectate} />);

    await screen.findByText(/M4KQ2V/);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    fireEvent.click(screen.getByRole('button', { name: 'Copy invite link for room M4KQ2V' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('http://localhost:3000/?join=M4KQ2V'));
    expect(await screen.findByText('Copied!')).toBeInTheDocument();
  });

  it('auto-joins a room from a ?join=<code> deep link and strips the params (Phase 40)', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === `${API_URL}/rooms`) return { json: async () => ({ rooms: [] }) };
      return { json: async () => ({ roomId: 'room-deep', roomCode: 'ABCDEF', playerId: 'p2', gameType: 'monopoly', sessionToken: 'tok-deep' }) };
    }));
    window.history.replaceState({}, '', `/?join=abcdef`);
    render(<Lobby onJoinRoom={onJoinRoom} onSpectate={onSpectate} />);

    await waitFor(() => expect(onJoinRoom).toHaveBeenCalledWith('room-deep', ['p2'], 'monopoly', 'tok-deep', 'ABCDEF'));
    expect(fetch).toHaveBeenCalledWith(`${API_URL}/rooms/abcdef/join`, { method: 'POST' });
    // The invite params are cleared so a reload lands on a clean Lobby.
    expect(window.location.search).toBe('');
  });

  it('auto-watches a room from a ?watch=<code> deep link (Phase 40)', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === `${API_URL}/rooms`) return { json: async () => ({ rooms: [] }) };
      return { json: async () => ({ roomId: 'room-w', roomCode: 'GH1234', gameType: 'catan', spectatorId: 'spec-7', token: 's-tok' }) };
    }));
    window.history.replaceState({}, '', `/?watch=GH1234`);
    render(<Lobby onJoinRoom={onJoinRoom} onSpectate={onSpectate} />);

    await waitFor(() => expect(onSpectate).toHaveBeenCalledWith('room-w', 'catan', 'spec-7', 's-tok', 'GH1234'));
    expect(fetch).toHaveBeenCalledWith(`${API_URL}/rooms/GH1234/spectate`, { method: 'POST' });
  });

  it('shows the hot-seat privacy notice for Scotland Yard, Night of the Ninja, and Cluedo when multiple human seats exist', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ json: async () => ({ rooms: [] }) }));
    render(<Lobby onJoinRoom={onJoinRoom} onSpectate={onSpectate} />);

    expect(screen.queryByText(/pass-the-device privacy screen/i)).not.toBeInTheDocument();

    for (const label of ['Select Scotland Yard', 'Select Night of the Ninja', 'Select Cluedo']) {
      fireEvent.click(screen.getByRole('button', { name: label }));
      expect(await screen.findByText(/pass-the-device privacy screen/i)).toBeInTheDocument();
    }

    fireEvent.click(screen.getByRole('button', { name: 'Select Monopoly' }));
    expect(screen.queryByText(/pass-the-device privacy screen/i)).not.toBeInTheDocument();
  });
});