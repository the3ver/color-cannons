import {
  PVP_CONNECTION_FAILED_HINT,
  PVP_CONNECTION_TIPS,
  PVP_CONNECTION_TIPS_INTRO,
  PVP_CONNECTION_TIPS_TITLE,
  ROOM_CODE_LENGTH,
  isValidRoomCode,
  normalizeRoomCode,
  type PvpOutcome,
  type PvpSnapshot,
} from '../pvp';
import { LEVEL_SPECS } from '../levels';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

function clampCount(value: number, max: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(max, Math.floor(value)));
}

/** Formats opponent cube-clearing progress for the PvP result card. */
export function formatOpponentProgress(cleared: number, total: number): string {
  const safeTotal = Number.isFinite(total) ? Math.max(0, Math.floor(total)) : 0;
  const safeCleared = clampCount(cleared, safeTotal);
  return `Gegner: ${safeCleared}/${safeTotal} Würfel`;
}

export type PvpLeadState = 'ahead' | 'behind' | 'tied';

export interface PvpBarMetrics {
  readonly total: number;
  readonly localCleared: number;
  readonly opponentCleared: number;
  readonly localPct: number;
  readonly opponentPct: number;
  readonly delta: number;
  readonly lead: PvpLeadState;
  readonly localText: string;
  readonly opponentText: string;
  readonly deltaSigned: string;
  readonly deltaLabel: string;
  readonly leadText: string;
}

/** Formats a plain-German lead summary shown below the two PvP bars (handles singular "1 Würfel" and ties). */
export function formatPvpLeadText(delta: number): string {
  const safeDelta = Number.isFinite(delta) ? Math.trunc(delta) : 0;
  if (safeDelta === 0) return 'Gleichauf';
  const count = Math.abs(safeDelta);
  const unit = count === 1 ? 'Würfel' : 'Würfel';
  return safeDelta > 0
    ? `Du liegst ${count} ${unit} vorn`
    : `Gegner liegt ${count} ${unit} vorn`;
}

/** Computes fill percentages, lead delta and display labels for the two-bar PvP HUD. */
export function computePvpBarMetrics(
  localCleared: number,
  opponentCleared: number,
  total: number,
): PvpBarMetrics {
  const safeTotal = Number.isFinite(total) ? Math.max(0, Math.floor(total)) : 0;
  const safeLocal = clampCount(localCleared, safeTotal);
  const safeOpponent = clampCount(opponentCleared, safeTotal);
  const pct = (n: number): number => (safeTotal > 0 ? Math.round((n / safeTotal) * 1000) / 10 : 0);
  const delta = safeLocal - safeOpponent;
  const lead: PvpLeadState = delta > 0 ? 'ahead' : delta < 0 ? 'behind' : 'tied';
  const deltaSigned = delta > 0 ? `+${delta}` : String(delta);
  return {
    total: safeTotal,
    localCleared: safeLocal,
    opponentCleared: safeOpponent,
    localPct: pct(safeLocal),
    opponentPct: pct(safeOpponent),
    delta,
    lead,
    localText: `${safeLocal}/${safeTotal}`,
    opponentText: `${safeOpponent}/${safeTotal}`,
    deltaSigned,
    deltaLabel: `${deltaSigned} Würfel`,
    leadText: formatPvpLeadText(delta),
  };
}

export interface PvpHudView {
  readonly root: HTMLElement;
  update(localCleared: number, opponentCleared: number, total: number): PvpBarMetrics;
}

/** Builds the live PvP HUD with two equal-length stacked progress bars ("Du" / "Gegner") and delta badge. */
export function createPvpHud(): PvpHudView {
  const root = el('div', 'pvp-hud');
  root.hidden = true;

  const makeRow = (role: 'local' | 'opponent', labelText: string) => {
    const label = el('span', `pvp-hud-label pvp-hud-label-${role}`, labelText);
    const bar = el('div', `pvp-hud-bar pvp-hud-bar-${role}`);
    bar.setAttribute('role', 'progressbar');
    bar.setAttribute('aria-label', labelText);
    bar.setAttribute('aria-valuemin', '0');
    bar.setAttribute('aria-valuemax', '0');
    bar.setAttribute('aria-valuenow', '0');
    bar.dataset.pvpTrack = role;
    const fill = el('span', `pvp-hud-fill pvp-hud-fill-${role}`);
    fill.dataset.pvpBar = role;
    bar.append(fill);
    const count = el('span', `pvp-hud-count pvp-hud-count-${role}`, '0/0');
    count.dataset.pvpCount = role;
    return { label, bar, fill, count };
  };

  const localRow = makeRow('local', 'Du');
  const oppRow = makeRow('opponent', 'Gegner');

  const deltaBox = el('div', 'pvp-hud-delta');
  deltaBox.dataset.pvpDelta = '0';
  deltaBox.dataset.pvpDeltaState = 'tied';
  const deltaVal = el('span', 'pvp-hud-delta-val', '0');
  const deltaUnit = el('span', 'pvp-hud-delta-unit', 'Würfel');
  deltaBox.append(deltaVal, ' ', deltaUnit);

  const leadEl = el('div', 'pvp-hud-lead', formatPvpLeadText(0));
  leadEl.dataset.pvpLeadText = '1';
  leadEl.dataset.pvpLeadState = 'tied';

  root.append(
    localRow.label,
    localRow.bar,
    localRow.count,
    oppRow.label,
    oppRow.bar,
    oppRow.count,
    deltaBox,
    leadEl,
  );

  let lastKey = '';
  const update = (localCleared: number, opponentCleared: number, total: number): PvpBarMetrics => {
    const m = computePvpBarMetrics(localCleared, opponentCleared, total);
    const key = `${m.localCleared}/${m.opponentCleared}/${m.total}`;
    if (key === lastKey) return m;
    lastKey = key;

    localRow.bar.setAttribute('aria-valuemax', String(m.total));
    localRow.bar.setAttribute('aria-valuenow', String(m.localCleared));
    localRow.fill.style.width = `${m.localPct}%`;
    localRow.count.textContent = m.localText;

    oppRow.bar.setAttribute('aria-valuemax', String(m.total));
    oppRow.bar.setAttribute('aria-valuenow', String(m.opponentCleared));
    oppRow.fill.style.width = `${m.opponentPct}%`;
    oppRow.count.textContent = m.opponentText;

    deltaVal.textContent = m.deltaSigned;
    deltaBox.dataset.pvpDelta = m.deltaSigned;
    deltaBox.dataset.pvpDeltaState = m.lead;
    deltaBox.setAttribute('aria-label', m.leadText);

    leadEl.textContent = m.leadText;
    leadEl.dataset.pvpLeadState = m.lead;
    return m;
  };

  return { root, update };
}

/** Formats match duration in seconds with German decimal comma (e.g. "12,4 s"). */
export function formatPvpDuration(ms: number): string {
  const secs = Math.max(0, ms) / 1000;
  return `${secs.toFixed(1).replace('.', ',')} s`;
}

/** Renders the direct-connection tips either as a collapsible <details> or directly expanded. */
export function createConnectionTipsEl(opts: { collapsible: boolean; open?: boolean }): HTMLElement {
  const intro = el('p', 'pvp-tips-intro', PVP_CONNECTION_TIPS_INTRO);
  const list = el('ul', 'pvp-tips-list');
  for (const tip of PVP_CONNECTION_TIPS) {
    list.append(el('li', '', tip));
  }
  const body = el('div', 'pvp-tips-body');
  body.append(intro, list);

  if (opts.collapsible) {
    const details = el('details', 'pvp-tips');
    details.dataset.pvpTips = '1';
    if (opts.open) details.open = true;
    details.append(el('summary', 'pvp-tips-summary', PVP_CONNECTION_TIPS_TITLE), body);
    return details;
  }

  const box = el('div', 'pvp-tips pvp-tips-expanded');
  box.dataset.pvpTips = '1';
  box.dataset.expanded = '1';
  box.append(el('div', 'pvp-tips-heading', PVP_CONNECTION_TIPS_TITLE), body);
  return box;
}

export function pvpEntryIconSvg(): string {
  return (
    '<svg viewBox="0 0 48 48" fill="none" aria-hidden="true">' +
    '<circle cx="16" cy="18" r="7" fill="#ffd60a"/>' +
    '<path d="M6 36c0-5.5 4.5-9.5 10-9.5S26 30.5 26 36" fill="#ffd60a"/>' +
    '<circle cx="33" cy="16" r="6" fill="#52d273"/>' +
    '<path d="M25 34c.5-4.8 4-8 8.5-8 4.8 0 8.5 3.6 8.5 8.5" fill="#52d273"/>' +
    '</svg>'
  );
}

export interface PvpEntryCallbacks {
  onCreateRoom: () => void;
  onJoinRoom: (roomCode: string) => void;
}

/** Builds the Online entry screen: open room, join with 6-char code, collapsible connection tips. */
export function buildPvpEntryView(cb: PvpEntryCallbacks): HTMLElement {
  const wrap = el('div', 'pvp-body');

  const createCard = el('div', 'pvp-card');
  createCard.append(
    el('h2', 'pvp-card-title', 'Raum öffnen'),
    el('p', 'pvp-card-desc', 'Erstellt einen 6-stelligen Code zum Teilen mit deinem Freund.'),
  );
  const createBtn = el('button', 'btn pvp-create-btn', 'Raum öffnen');
  createBtn.type = 'button';
  createBtn.dataset.pvpCreate = '1';
  createBtn.addEventListener('click', () => cb.onCreateRoom());
  createCard.append(createBtn);

  const joinCard = el('div', 'pvp-card');
  joinCard.append(
    el('h2', 'pvp-card-title', 'Raum beitreten'),
    el('p', 'pvp-card-desc', 'Gib den 6-stelligen Raumcode deines Mitspielers ein.'),
  );
  const form = el('form', 'pvp-join-form');
  const input = el('input', 'pvp-code-input');
  input.type = 'text';
  input.name = 'roomCode';
  input.maxLength = ROOM_CODE_LENGTH + 1;
  input.autocomplete = 'off';
  input.autocapitalize = 'characters';
  input.spellcheck = false;
  input.placeholder = 'ABC234';
  input.setAttribute('aria-label', 'Raumcode');

  const errorEl = el('div', 'pvp-code-error');
  errorEl.hidden = true;

  input.addEventListener('input', () => {
    const clean = normalizeRoomCode(input.value).slice(0, ROOM_CODE_LENGTH);
    if (input.value !== clean) input.value = clean;
    errorEl.hidden = true;
  });

  const joinBtn = el('button', 'btn pvp-join-btn', 'Beitreten');
  joinBtn.type = 'submit';
  joinBtn.dataset.pvpJoin = '1';

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const code = normalizeRoomCode(input.value);
    if (!isValidRoomCode(code)) {
      errorEl.textContent = 'Bitte gib einen gültigen 6-stelligen Code ein (ohne 0, O, 1, I).';
      errorEl.hidden = false;
      input.focus();
      return;
    }
    errorEl.hidden = true;
    cb.onJoinRoom(code);
  });

  form.append(input, joinBtn);
  joinCard.append(form, errorEl);

  const tips = createConnectionTipsEl({ collapsible: true, open: false });
  wrap.append(createCard, joinCard, tips);
  return wrap;
}

export interface PvpWaitingCallbacks {
  onLeave: () => void;
  onCopyCode?: (code: string) => void;
}

/** Builds the waiting room screen (host waiting for guest, or guest connecting). */
export function buildPvpWaitingView(
  snap: PvpSnapshot,
  showTips: boolean,
  cb: PvpWaitingCallbacks,
): HTMLElement {
  const wrap = el('div', 'pvp-body');
  const card = el('div', 'pvp-card pvp-waiting-card');

  const title = snap.role === 'host' ? 'Raum geöffnet' : 'Verbinde…';
  const desc =
    snap.role === 'host'
      ? 'Teile diesen Code mit deinem Mitspieler. Das Spiel startet, sobald ihr euch einigt.'
      : 'Suche den Raum und baue eine Direktverbindung auf…';

  const codeBox = el('div', 'pvp-room-code', snap.roomCode);
  codeBox.dataset.roomCode = snap.roomCode;
  codeBox.setAttribute('aria-label', `Raumcode ${snap.roomCode}`);

  card.append(el('h2', 'pvp-card-title', title), el('p', 'pvp-card-desc', desc), codeBox);

  const actions = el('div', 'pvp-actions');
  if (snap.role === 'host') {
    const copyBtn = el('button', 'btn secondary pvp-copy-btn', 'Code kopieren');
    copyBtn.type = 'button';
    copyBtn.addEventListener('click', () => {
      cb.onCopyCode?.(snap.roomCode);
      copyBtn.textContent = 'Kopiert!';
      window.setTimeout(() => {
        copyBtn.textContent = 'Code kopieren';
      }, 1500);
    });
    actions.append(copyBtn);
  }
  const leaveBtn = el('button', 'btn secondary pvp-leave-btn', 'Abbrechen');
  leaveBtn.type = 'button';
  leaveBtn.addEventListener('click', () => cb.onLeave());
  actions.append(leaveBtn);

  const statusText = snap.role === 'host' ? 'Warte auf Mitspieler…' : 'Verbinde mit Raum…';
  card.append(el('div', 'pvp-wait-status', statusText), actions);
  wrap.append(card);

  if (showTips) {
    wrap.append(createConnectionTipsEl({ collapsible: false }));
  }
  return wrap;
}

export interface PvpLobbyCallbacks {
  onPickLevel: (levelId: number) => void;
  onToggleReady: (nextReady: boolean) => void;
  onLeave: () => void;
}

/** Builds the connected lobby view where both players agree on a level and tap Ready. */
export function buildPvpLobbyView(snap: PvpSnapshot, cb: PvpLobbyCallbacks): HTMLElement {
  const wrap = el('div', 'pvp-body');

  const headCard = el('div', 'pvp-card pvp-lobby-head');
  const roomRow = el('div', 'pvp-lobby-meta');
  const codePill = el('span', 'pvp-code-pill', `Raum ${snap.roomCode}`);
  codePill.dataset.roomCode = snap.roomCode;
  const connPill = el('span', 'pvp-conn-pill', 'Verbunden');
  roomRow.append(codePill, connPill);

  const selectedSpec = LEVEL_SPECS.find((s) => s.id === snap.selectedLevelId) ?? LEVEL_SPECS[0]!;
  const selectedTitle = el('div', 'pvp-selected-level', `Level ${selectedSpec.id} · ${selectedSpec.name}`);

  const readyBadges = el('div', 'pvp-ready-badges');
  const localBadge = el(
    'span',
    `pvp-badge${snap.localReady ? ' ready' : ''}`,
    snap.localReady ? 'Du: Bereit' : 'Du: Wartet',
  );
  localBadge.dataset.pvpLocalReady = String(snap.localReady);
  const remoteBadge = el(
    'span',
    `pvp-badge${snap.remoteReady ? ' ready' : ''}`,
    snap.remoteReady ? 'Gegner: Bereit' : 'Gegner: Wartet',
  );
  remoteBadge.dataset.pvpRemoteReady = String(snap.remoteReady);
  readyBadges.append(localBadge, remoteBadge);

  const actions = el('div', 'pvp-actions');
  const readyBtn = el(
    'button',
    `btn pvp-ready-btn${snap.localReady ? ' secondary' : ''}`,
    snap.localReady ? 'Bereit ✓' : 'Bereit',
  );
  readyBtn.type = 'button';
  readyBtn.dataset.pvpReady = '1';
  readyBtn.addEventListener('click', () => cb.onToggleReady(!snap.localReady));

  const leaveBtn = el('button', 'btn secondary pvp-leave-btn', 'Verlassen');
  leaveBtn.type = 'button';
  leaveBtn.addEventListener('click', () => cb.onLeave());
  actions.append(leaveBtn, readyBtn);

  headCard.append(roomRow);
  if (snap.rematchRequestedByOpponent) {
    const rematchHint = el('div', 'pvp-rematch-hint', 'Gegner möchte nochmal');
    rematchHint.dataset.pvpRematchHint = '1';
    headCard.append(rematchHint);
  }
  headCard.append(selectedTitle, readyBadges, actions);

  const pickerCard = el('div', 'pvp-card pvp-picker-card');
  pickerCard.append(
    el('div', 'pvp-picker-title', `Level wählen (1–${snap.sharedUnlockedMax} gemeinsam offen)`),
    el('p', 'pvp-picker-hint', 'Wer ein Level vorschlägt, ist automatisch bereit. Der andere bestätigt mit „Bereit“.'),
  );
  const grid = el('div', 'pvp-level-grid');
  for (const spec of LEVEL_SPECS) {
    if (spec.id > snap.sharedUnlockedMax) break;
    const selected = snap.selectedLevelId === spec.id;
    const btn = el('button', `pvp-level-btn${selected ? ' selected' : ''}`);
    btn.type = 'button';
    btn.dataset.pvpLevel = String(spec.id);
    if (selected) btn.setAttribute('aria-pressed', 'true');
    btn.append(el('span', 'pvp-level-num', String(spec.id)), el('span', 'pvp-level-name', spec.name));
    btn.addEventListener('click', () => cb.onPickLevel(spec.id));
    grid.append(btn);
  }
  pickerCard.append(grid);

  wrap.append(headCard, pickerCard);
  return wrap;
}

export interface PvpOutcomeCallbacks {
  onBackToOnline: () => void;
  onBackToList: () => void;
  onRematch?: () => void;
}

function outcomeTexts(outcome: PvpOutcome): { title: string; body: string; showTips: boolean } {
  switch (outcome.kind) {
    case 'connect_failed':
      return {
        title: 'Verbindung fehlgeschlagen',
        body: outcome.hint || PVP_CONNECTION_FAILED_HINT,
        showTips: true,
      };
    case 'disconnected':
      return {
        title: 'Verbindung getrennt',
        body: outcome.hint || PVP_CONNECTION_FAILED_HINT,
        showTips: true,
      };
    case 'room_full':
      return {
        title: 'Raum voll',
        body: 'In diesem Raum spielen bereits zwei Personen.',
        showTips: false,
      };
    case 'version_mismatch':
      return {
        title: 'Version passt nicht',
        body: 'Eure Spielversionen sind nicht kompatibel. Bitte aktualisiert beide auf die neueste Version.',
        showTips: false,
      };
    case 'opponent_left':
      return {
        title: 'Gegner hat verlassen',
        body: 'Dein Mitspieler hat den Raum verlassen.',
        showTips: false,
      };
    case 'win':
      return {
        title: 'Gewonnen!',
        body: `Zeit: ${formatPvpDuration(outcome.localElapsedMs)}`,
        showTips: false,
      };
    case 'loss':
      return {
        title: 'Verloren',
        body: `Gegner war schneller (${formatPvpDuration(outcome.opponentElapsedMs)}).`,
        showTips: false,
      };
  }
}

/** Builds the outcome view when a PvP session ends outside an active game screen. */
export function buildPvpOutcomeView(outcome: PvpOutcome, cb: PvpOutcomeCallbacks): HTMLElement {
  const wrap = el('div', 'pvp-body');
  const info = outcomeTexts(outcome);
  const card = el('div', 'pvp-card pvp-outcome-card');
  card.dataset.pvpOutcome = outcome.kind;
  card.append(el('h2', 'pvp-card-title', info.title), el('p', 'pvp-card-desc', info.body));

  const actions = el('div', 'pvp-actions');
  const listBtn = el('button', 'btn secondary', 'Level-Liste');
  listBtn.type = 'button';
  listBtn.addEventListener('click', () => cb.onBackToList());
  const retryBtn = el('button', 'btn', 'Zurück zu Online');
  retryBtn.type = 'button';
  retryBtn.addEventListener('click', () => cb.onBackToOnline());
  actions.append(listBtn, retryBtn);
  card.append(actions);

  wrap.append(card);
  if (info.showTips) {
    wrap.append(createConnectionTipsEl({ collapsible: false }));
  }
  return wrap;
}

/** Builds the in-game result card shown in `winOverlay` when a PvP match ends. */
export function buildPvpMatchResultCard(
  outcome: PvpOutcome,
  fallbackTotal: number,
  cb: PvpOutcomeCallbacks,
): HTMLElement {
  const card = el('div', 'win-card pvp-result-card');
  card.dataset.pvpOutcome = outcome.kind;

  if (outcome.kind === 'win') {
    const ownTotal = outcome.localTotal > 0 ? outcome.localTotal : fallbackTotal;
    const ownCleared = outcome.localTotal > 0 ? outcome.localCleared : ownTotal;
    const oppTotal = outcome.opponentTotal > 0 ? outcome.opponentTotal : fallbackTotal;
    card.dataset.winnerElapsedMs = String(outcome.localElapsedMs);
    card.dataset.localCubes = `${ownCleared}/${ownTotal}`;
    card.dataset.opponentCubes = `${outcome.opponentCleared}/${oppTotal}`;
    card.append(
      el('h2', '', 'Gewonnen!'),
      el('div', 'pvp-result-time', `Deine Zeit: ${formatPvpDuration(outcome.localElapsedMs)}`),
      el('div', 'pvp-result-detail', `Du: ${ownCleared}/${ownTotal} Würfel`),
      el('div', 'pvp-result-detail', formatOpponentProgress(outcome.opponentCleared, oppTotal)),
    );
  } else if (outcome.kind === 'loss') {
    const ownTotal = outcome.localTotal > 0 ? outcome.localTotal : fallbackTotal;
    const oppTotal = outcome.opponentTotal > 0 ? outcome.opponentTotal : fallbackTotal;
    const oppCleared = outcome.opponentTotal > 0 ? outcome.opponentCleared : oppTotal;
    card.dataset.winnerElapsedMs = String(outcome.opponentElapsedMs);
    card.dataset.localCubes = `${outcome.localCleared}/${ownTotal}`;
    card.dataset.opponentCubes = `${oppCleared}/${oppTotal}`;
    card.append(
      el('h2', '', 'Verloren'),
      el('div', 'pvp-result-time', `Gegner-Zeit: ${formatPvpDuration(outcome.opponentElapsedMs)}`),
      el('div', 'pvp-result-detail', formatOpponentProgress(oppCleared, oppTotal)),
      el('div', 'pvp-result-detail', `Du: ${outcome.localCleared}/${ownTotal} Würfel`),
    );
  } else {
    const info = outcomeTexts(outcome);
    card.append(el('h2', '', info.title), el('p', 'pvp-result-detail', info.body));
    if (info.showTips) {
      card.append(createConnectionTipsEl({ collapsible: false }));
    }
  }

  const isMatchResult = outcome.kind === 'win' || outcome.kind === 'loss';
  if (isMatchResult && !cb.onRematch) {
    card.append(el('div', 'pvp-result-note', 'Verbindung getrennt – neues Match nötig.'));
  }

  const buttons = el('div', 'win-buttons');
  const listBtn = el('button', 'btn secondary', 'Level-Liste');
  listBtn.type = 'button';
  listBtn.addEventListener('click', () => cb.onBackToList());
  if (isMatchResult && cb.onRematch) {
    const rematchBtn = el('button', 'btn', 'Nochmal');
    rematchBtn.type = 'button';
    rematchBtn.dataset.pvpRematch = '1';
    rematchBtn.addEventListener('click', () => cb.onRematch?.());
    buttons.append(listBtn, rematchBtn);
  } else {
    const onlineBtn = el('button', 'btn', 'Neues Match');
    onlineBtn.type = 'button';
    onlineBtn.addEventListener('click', () => cb.onBackToOnline());
    buttons.append(listBtn, onlineBtn);
  }
  card.append(buttons);
  return card;
}
