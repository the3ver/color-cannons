// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { LEVEL_COUNT } from '../src/core/types';
import {
  PVP_CONNECTION_FAILED_HINT,
  PVP_CONNECTION_TIPS,
  PVP_CONNECTION_TIPS_INTRO,
  PVP_CONNECTION_TIPS_TITLE,
  type PvpSnapshot,
} from '../src/pvp';
import { maxUnlockedLevel } from '../src/ui/progress';
import {
  buildPvpEntryView,
  buildPvpLobbyView,
  buildPvpMatchResultCard,
  buildPvpOutcomeView,
  buildPvpWaitingView,
  createConnectionTipsEl,
  formatOpponentProgress,
  formatPvpDuration,
} from '../src/ui/pvp-ui';

function makeSnapshot(overrides: Partial<PvpSnapshot> = {}): PvpSnapshot {
  return {
    role: 'host',
    roomCode: 'AB2CD3',
    phase: 'lobby',
    peerConnected: true,
    remoteAppVersion: '0.3.0',
    sharedUnlockedMax: 5,
    selectedLevelId: 2,
    localReady: true,
    remoteReady: false,
    matchSeed: null,
    countdownMs: 0,
    countdownRemainingMs: 0,
    localCleared: 0,
    localTotal: 0,
    opponentCleared: 0,
    opponentTotal: 0,
    rematchRequestedByOpponent: false,
    outcome: null,
    ...overrides,
  };
}

describe('pvp-ui helpers', () => {
  it('formats opponent progress and match durations', () => {
    expect(formatOpponentProgress(345, 1200)).toBe('Gegner: 345/1200 Würfel');
    expect(formatOpponentProgress(1500, 1200)).toBe('Gegner: 1200/1200 Würfel');
    expect(formatOpponentProgress(-5, 100)).toBe('Gegner: 0/100 Würfel');
    expect(formatPvpDuration(12430)).toBe('12,4 s');
    expect(formatPvpDuration(0)).toBe('0,0 s');
  });

  it('computes maxUnlockedLevel from progress and unlockAll', () => {
    expect(maxUnlockedLevel({ stars: {} })).toBe(1);
    expect(maxUnlockedLevel({ stars: { 1: 3, 2: 1 } })).toBe(3);
    expect(maxUnlockedLevel({ stars: {} }, true)).toBe(LEVEL_COUNT);
  });

  it('renders connection tips collapsed by default on entry screen and expanded on connect_failed', () => {
    const entry = buildPvpEntryView({ onCreateRoom: () => {}, onJoinRoom: () => {} });
    const details = entry.querySelector<HTMLDetailsElement>('details.pvp-tips');
    expect(details).not.toBeNull();
    expect(details!.open).toBe(false);
    expect(details!.querySelector('summary')?.textContent).toBe(PVP_CONNECTION_TIPS_TITLE);
    expect(details!.textContent).toContain(PVP_CONNECTION_TIPS_INTRO);
    for (const tip of PVP_CONNECTION_TIPS) {
      expect(details!.textContent).toContain(tip);
    }

    const failed = buildPvpOutcomeView(
      { kind: 'connect_failed', hint: PVP_CONNECTION_FAILED_HINT },
      { onBackToOnline: () => {}, onBackToList: () => {} },
    );
    expect(failed.textContent).toContain(PVP_CONNECTION_FAILED_HINT);
    const expandedTips = failed.querySelector('.pvp-tips-expanded');
    expect(expandedTips).not.toBeNull();
    expect(expandedTips!.textContent).toContain(PVP_CONNECTION_TIPS_INTRO);
  });

  it('validates room code input on join form and normalizes valid codes', () => {
    const onJoinRoom = vi.fn();
    const entry = buildPvpEntryView({ onCreateRoom: () => {}, onJoinRoom });
    const input = entry.querySelector<HTMLInputElement>('.pvp-code-input')!;
    const form = entry.querySelector<HTMLFormElement>('.pvp-join-form')!;
    const err = entry.querySelector<HTMLElement>('.pvp-code-error')!;

    input.value = 'BAD';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(onJoinRoom).not.toHaveBeenCalled();
    expect(err.hidden).toBe(false);

    input.value = ' ab2-cd3 ';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(onJoinRoom).toHaveBeenCalledWith('AB2CD3');
    expect(err.hidden).toBe(true);
  });

  it('shows connection tips in waiting view only when showTips is true (after 45s wait hint)', () => {
    const snap = makeSnapshot({ phase: 'waiting', peerConnected: false });
    const before = buildPvpWaitingView(snap, false, { onLeave: () => {} });
    expect(before.querySelector('[data-pvp-tips]')).toBeNull();
    expect(before.querySelector('.pvp-room-code')?.textContent).toBe('AB2CD3');

    const after = buildPvpWaitingView(snap, true, { onLeave: () => {} });
    expect(after.querySelector('.pvp-tips-expanded')).not.toBeNull();
  });

  it('renders lobby with sharedUnlockedMax levels and fires pickLevel/setReady callbacks', () => {
    const onPickLevel = vi.fn();
    const onToggleReady = vi.fn();
    const onLeave = vi.fn();
    const lobby = buildPvpLobbyView(makeSnapshot({ sharedUnlockedMax: 4, selectedLevelId: 2, localReady: true, remoteReady: false }), {
      onPickLevel,
      onToggleReady,
      onLeave,
    });

    const levelButtons = lobby.querySelectorAll<HTMLButtonElement>('.pvp-level-btn');
    expect(levelButtons).toHaveLength(4);
    expect(lobby.querySelector('.pvp-level-btn.selected')?.getAttribute('data-pvp-level')).toBe('2');

    levelButtons[2]!.click();
    expect(onPickLevel).toHaveBeenCalledWith(3);

    lobby.querySelector<HTMLButtonElement>('[data-pvp-ready]')!.click();
    expect(onToggleReady).toHaveBeenCalledWith(false);
  });

  it('renders match result cards for win, loss, and disconnected', () => {
    const cb = { onBackToOnline: () => {}, onBackToList: () => {} };
    const winCard = buildPvpMatchResultCard(
      { kind: 'win', localElapsedMs: 15200, localCleared: 120, localTotal: 120, opponentCleared: 80, opponentTotal: 120 },
      120,
      cb,
    );
    expect(winCard.textContent).toContain('Gewonnen!');
    expect(winCard.textContent).toContain('15,2 s');
    expect(winCard.textContent).toContain('Du: 120/120 Würfel');
    expect(winCard.textContent).toContain('Gegner: 80/120 Würfel');
    expect(winCard.dataset.winnerElapsedMs).toBe('15200');
    expect(winCard.dataset.localCubes).toBe('120/120');
    expect(winCard.dataset.opponentCubes).toBe('80/120');

    const lossCard = buildPvpMatchResultCard(
      { kind: 'loss', opponentElapsedMs: 14100, opponentCleared: 120, opponentTotal: 120, localCleared: 95, localTotal: 120 },
      120,
      cb,
    );
    expect(lossCard.textContent).toContain('Verloren');
    expect(lossCard.textContent).toContain('14,1 s');
    expect(lossCard.textContent).toContain('Gegner: 120/120 Würfel');
    expect(lossCard.textContent).toContain('Du: 95/120 Würfel');
    expect(lossCard.dataset.winnerElapsedMs).toBe('14100');
    expect(lossCard.dataset.localCubes).toBe('95/120');
    expect(lossCard.dataset.opponentCubes).toBe('120/120');

    const discCard = buildPvpMatchResultCard(
      { kind: 'disconnected', hint: PVP_CONNECTION_FAILED_HINT },
      120,
      cb,
    );
    expect(discCard.querySelector('.pvp-tips-expanded')).not.toBeNull();
  });

  it('supports collapsible open=true in createConnectionTipsEl', () => {
    const openDetails = createConnectionTipsEl({ collapsible: true, open: true }) as HTMLDetailsElement;
    expect(openDetails.tagName).toBe('DETAILS');
    expect(openDetails.open).toBe(true);
  });

  it('renders Nochmal button when onRematch is provided and rematch hint in lobby', () => {
    const onRematch = vi.fn();
    const card = buildPvpMatchResultCard(
      { kind: 'win', localElapsedMs: 10000, localCleared: 100, localTotal: 100, opponentCleared: 40, opponentTotal: 100 },
      100,
      { onBackToOnline: () => {}, onBackToList: () => {}, onRematch },
    );
    const btn = card.querySelector<HTMLButtonElement>('[data-pvp-rematch="1"]');
    expect(btn?.textContent).toBe('Nochmal');
    btn!.click();
    expect(onRematch).toHaveBeenCalledTimes(1);

    const lobby = buildPvpLobbyView(makeSnapshot({ rematchRequestedByOpponent: true }), {
      onPickLevel: () => {},
      onToggleReady: () => {},
      onLeave: () => {},
    });
    expect(lobby.querySelector('[data-pvp-rematch-hint="1"]')?.textContent).toBe('Gegner möchte nochmal');
  });
});
