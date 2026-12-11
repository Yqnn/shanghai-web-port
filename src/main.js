import './style.css';
import {
  ShanghaiGame,
  MODES,
  slotPoint,
  SLOT_COUNT,
  TILE_W,
  TILE_H,
  faceGroup,
} from './engine.js';
import {
  BoardRenderer,
  preloadImages,
  faceImage,
} from './render.js';
import { Sound, VICTORY_SECONDS } from './audio.js';
import { STR401, STR402, STR403, STR404, STR405, STR500 } from './text.js';

const canvas = document.getElementById('gameCanvas');
const renderer = new BoardRenderer(canvas);
const sound = new Sound();
const SAVE_KEY = 'shanghai2-save-v1';
const TOURNAMENT_KEY = 'shanghai2-tournament-v1';
const SETTINGS_KEY = 'shanghai2-settings-v1';

const $ = (id) => document.getElementById(id);

const settings = loadSettings();
settings.background ||= 'tiger';
let game = null;
let hintMode = false;
let hintTypes = [];
let hintIndex = 0;
let hintSlots = [];
let panelTimer = 0;
let sidePanelHovered = false;
let invalidTimer = 0;
let lastFrame = performance.now();
let saveTimer = 0;
let lastClickSecond = -1;
let lastChallengePlayer = -1;
let lastClickSlot = 0;
let lastClickTime = 0;
let started = false;
let gameOverFor = null;
let victoryTimer = 0;
let victoryGame = null;

function loadSettings() {
  try {
    return JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {};
  } catch {
    return {};
  }
}

function saveSettings() {
  localStorage.setItem(
    SETTINGS_KEY,
    JSON.stringify({
      background: settings.background || 'tiger',
      mode: $('modeSelect').value,
      music: sound.musicEnabled,
      sound: sound.enabled,
      challengeSeconds: settings.challengeSeconds,
      challengeP1: settings.challengeP1,
      challengeP2: settings.challengeP2,
      tournamentName: settings.tournamentName,
    }),
  );
}

function resize() {
  const wrap = document.querySelector('.game-wrapper');
  const panel = $('sidePanelWrapper');
  const collapsed = panel?.classList.contains('collapsed');
  const container = document.querySelector('.main-container');
  const mobile = window.matchMedia(
    '(max-width: 768px), (hover: none) and (max-width: 1024px)',
  ).matches;
  const availW = mobile
    ? Math.floor(container?.clientWidth || window.innerWidth)
    : Math.max(240, window.innerWidth - (collapsed ? 40 : 220));
  // On mobile the container already excludes the bottom bezel; let the board
  // use its full height instead of reserving a desktop margin.
  const availH = mobile
    ? Math.max(200, Math.floor(container?.clientHeight || window.innerHeight - 70))
    : Math.max(200, window.innerHeight - 40);
  const logicalW = canvas.width || 640;
  const logicalH = canvas.height || 480;
  const maxScale = Math.min(availW / logicalW, availH / logicalH);
  // Whole and half steps only on desktop: 1x and 2x are pixel-perfect, 1.5x
  // is the largest fitting step on narrow desktops. Mobile scales continuously
  // so the canvas fills the space above the bezel.
  const scale = mobile
    ? Math.max(0.35, maxScale)
    : maxScale >= 2
      ? Math.floor(maxScale)
      : maxScale >= 1.5
        ? 1.5
        : maxScale >= 1
          ? 1
          : Math.max(0.35, maxScale);
  const displayW = Math.floor(logicalW * scale);
  // Set only the width.  CSS derives the height from the canvas' intrinsic
  // aspect ratio, so a max-width clamp (for example while the side menu is
  // open) shrinks both axes equally instead of squashing the board.
  canvas.style.aspectRatio = `${logicalW} / ${logicalH}`;
  canvas.style.width = `${displayW}px`;
  canvas.style.height = 'auto';
  if (wrap) {
    wrap.style.maxWidth = '100%';
    updateBoardScale();
  }
}

let resizeTimer = 0;
let lateResizeTimer = 0;

function scheduleResize() {
  resize();
  window.clearTimeout(resizeTimer);
  window.clearTimeout(lateResizeTimer);
  // iOS reports the new viewport before the safe-area and layout settle after
  // a rotation. Re-run once the PWA has finished relaying out.
  resizeTimer = window.setTimeout(resize, 150);
  lateResizeTimer = window.setTimeout(resize, 600);
}

function updateBoardScale() {
  const wrap = document.querySelector('.game-wrapper');
  if (!wrap || !canvas.width) return;
  // Read the laid-out width, which may have been clamped by max-width after
  // the side menu opened.  The board controls must follow the actual canvas
  // size, not the pre-clamp size chosen above.
  const width = canvas.getBoundingClientRect().width;
  if (width > 0) wrap.style.setProperty('--board-scale', String(width / canvas.width));
}

function syncMenuReservation() {
  const panel = $('sidePanelWrapper');
  if (!panel) return;
  document.body.classList.toggle(
    'menu-hidden',
    panel.classList.contains('collapsed') && !panel.classList.contains('menu-peek'),
  );
}

function setMenuPeek(peek) {
  const panel = $('sidePanelWrapper');
  if (!panel) return;
  panel.classList.toggle(
    'menu-peek',
    !!peek && panel.classList.contains('collapsed-interactive'),
  );
  syncMenuReservation();
}

function closeMobileMenu() {
  document.body.classList.remove('mobile-controls-expanded');
}

// Best-effort landscape lock. Android honours this in an installed PWA; iOS
// Safari does not expose screen.orientation.lock, so the portrait prompt
// below is the fallback there.
function requestLandscapeLock() {
  const orientation = window.screen && window.screen.orientation;
  if (!orientation || typeof orientation.lock !== 'function') return;
  orientation.lock('landscape').catch(() => {
    // Locking needs fullscreen or an installed app; ignore rejection.
  });
}

function setMenuCollapsed(collapsed) {
  const panel = $('sidePanelWrapper');
  if (!panel) return;
  if (panelTimer) {
    window.clearTimeout(panelTimer);
    panelTimer = 0;
  }
  panel.classList.toggle('collapsed', collapsed);
  panel.classList.remove('collapsed-interactive');
  setMenuPeek(false);
  syncMenuReservation();
  if (collapsed) {
    panelTimer = window.setTimeout(() => {
      if (panel.classList.contains('collapsed')) {
        panel.classList.add('collapsed-interactive');
        setMenuPeek(sidePanelHovered);
        syncMenuReservation();
      }
    }, 300);
  }
  resize();
}

function randomSeed() {
  return (Date.now() ^ (Math.random() * 0x7fffffff)) >>> 0;
}

function loadTournament() {
  try {
    const t = JSON.parse(localStorage.getItem(TOURNAMENT_KEY));
    if (!t || typeof t.limit !== 'number' || !Array.isArray(t.scores)) return null;
    if (typeof t.seed !== 'number') t.seed = randomSeed();
    return t;
  } catch {
    return null;
  }
}

function saveTournament(t) {
  localStorage.setItem(TOURNAMENT_KEY, JSON.stringify(t));
}

function tournamentLimitLabel(limit) {
  if (limit === 1200) return '(Time Limit:  20 minutes)';
  if (limit === 600) return '(Time Limit:  10 minutes)';
  if (limit === 300) return '(Time Limit:  5 minutes)';
  return '(No Time Limit)';
}

function newGame(mode, opts = {}) {
  const m = mode || $('modeSelect').value;
  const tournament = m === MODES.TOURNAMENT ? loadTournament() : null;
  let players = opts.players;
  if (!players && m === MODES.CHALLENGE) {
    players = [settings.challengeP1 || 'Player 1', settings.challengeP2 || 'Player 2'];
  }
  if (!players && m === MODES.TOURNAMENT) {
    players = [settings.tournamentName || 'Player 1'];
  }
  players ||= ['Player 1', 'Player 2'];
  const turnSeconds =
    opts.turnSeconds ?? (m === MODES.CHALLENGE ? Number(settings.challengeSeconds) || 30 : 30);
  const timeLimit =
    opts.timeLimit ?? (m === MODES.TOURNAMENT ? Number(tournament?.limit) || 0 : 0);
  const seed =
    opts.seed ?? (m === MODES.TOURNAMENT && tournament ? tournament.seed : randomSeed());
  cancelVictory();
  game = new ShanghaiGame({
    mode: m,
    // The original's "Look for Moves" check is always enabled in this port.
    seed,
    players,
    turnSeconds,
    timeLimit,
    onChange: onGameChange,
  });
  started = true;
  gameOverFor = null;
  lastClickSecond = -1;
  lastChallengePlayer = -1;
  renderer.setGame(game);
  renderer.showTitle = false;
  renderer.syncCanvas();
  resize();
  renderer.background = settings.background || 'tiger';
  renderer.shadows = true;
  renderer.setHint(null);
  cancelHintMode();
  invalidTimer = 0;
  renderer.flashSlot = 0;
  $('undoBtn').disabled = true;
  localStorage.removeItem(SAVE_KEY);
  setMenuCollapsed(true);
  closeMobileMenu();
  sound.restartMusic();
  onGameChange(game);
}

function resumeGame() {
  if (!game) return false;
  started = true;
  renderer.showTitle = false;
  renderer.syncCanvas();
  resize();
  renderer.background = settings.background || 'tiger';
  renderer.shadows = true;
  renderer.setHint(null);
  cancelHintMode();
  invalidTimer = 0;
  renderer.flashSlot = 0;
  game.setPaused(false);
  setMenuCollapsed(true);
  closeMobileMenu();
  // Resuming never autoplays music; only a newly started game does.
  onGameChange(game);
  return true;
}

function beginGame() {
  const mode = $('modeSelect').value;
  if (mode === MODES.TOURNAMENT) showTournamentDialog();
  else if (mode === MODES.CHALLENGE) showChallengeDialog();
  else newGame(mode);
}

function showTournamentDialog() {
  const tournament = loadTournament();
  if (!tournament) {
    showTournamentSetup(true);
    return;
  }
  const rows = tournament.scores
    .slice(0, 5)
    .map((r, i) => `<tr><td>${i + 1}</td><td>${escapeHtml(r.name)}</td><td>${r.score}</td></tr>`)
    .join('');
  const table = `<table class="score-table"><tr><th>#</th><th>Name</th><th>Score</th></tr>${
    rows || '<tr><td colspan="3">No one has played this tournament.</td></tr>'
  }</table>`;
  const played = Number.isInteger(tournament.playerCount)
    ? tournament.playerCount
    : tournament.scores.length;
  const defaultName = `Player ${played + 1}`;
  openDialog(
    'Tournament Scoreboard',
    `<p>Top contestants in this tournament:</p>${table}
     <p>${tournamentLimitLabel(tournament.limit)}</p>
     <p>Your name:</p><input id="tourName" class="highscore-modal-input" maxlength="20" value="${escapeHtml(
       defaultName,
     )}" />`,
    `<button class="game-btn primary" id="tourPlay">Play</button>
     <button class="game-btn" id="tourNew">New</button>
     <button class="game-btn" id="tourCancel">Cancel</button>`,
    { plain: true },
  );
  const focusTournamentName = () => {
    const input = $('tourName');
    if (!input) return;
    input.focus();
    input.select();
    try {
      input.setSelectionRange(0, input.value.length);
    } catch {
      /* non-text input */
    }
  };
  focusTournamentName();
  requestAnimationFrame(focusTournamentName);
  $('tourPlay').onclick = () => {
    const name = ($('tourName').value || defaultName).slice(0, 20);
    settings.tournamentName = name;
    saveSettings();
    closeDialog();
    newGame(MODES.TOURNAMENT, {
      players: [name],
      timeLimit: tournament.limit,
      seed: tournament.seed,
    });
  };
  $('tourNew').onclick = () => showTournamentSetup(false);
  $('tourCancel').onclick = closeDialog;
}

function showTournamentSetup(first) {
  const tournament = loadTournament();
  const limit = tournament?.limit ?? 0;
  const radio = (value, label) =>
    `<label><input type="radio" name="tourLimit" value="${value}" ${
      limit === value ? 'checked' : ''
    } /> ${label}</label>`;
  openDialog(
    'Tournament Setup',
    `<p>Set the limit for this tournament:</p>
     <div class="radio-list">
       ${radio(0, 'No limit')}
       ${radio(1200, '20 minutes')}
       ${radio(600, '10 minutes')}
       ${radio(300, '5 minutes')}
     </div>`,
    `<button class="game-btn primary" id="tourSetup">Setup</button>
     <button class="game-btn" id="tourSetupCancel">Cancel</button>`,
    { plain: true },
  );
  $('tourSetup').onclick = () => {
    const value = Number(document.querySelector('input[name="tourLimit"]:checked').value);
    saveTournament({ limit: value, scores: [], playerCount: 0, seed: randomSeed() });
    showTournamentDialog();
  };
  $('tourSetupCancel').onclick = () => {
    if (first || !tournament) closeDialog();
    else showTournamentDialog();
  };
}

function showChallengeDialog() {
  const seconds = Number(settings.challengeSeconds) || 30;
  const p1 = settings.challengeP1 || 'Player 1';
  const p2 = settings.challengeP2 || 'Player 2';
  const radio = (value, label, note) =>
    `<label><input type="radio" name="challengeSeconds" value="${value}" ${
      seconds === value ? 'checked' : ''
    } /> ${label} <span class="small">${note}</span></label>`;
  openDialog(
    'Challenge',
    `<p>Choose a time limit for each turn:</p>
     <div class="radio-list">
       ${radio(60, 'Beginner', '(60 seconds)')}
       ${radio(30, 'Intermediate', '(30 seconds)')}
       ${radio(20, 'Advanced', '(20 seconds)')}
       ${radio(10, 'Expert', '(10 seconds)')}
     </div>
     <p>Player #1:</p><input id="challengeP1" class="highscore-modal-input" maxlength="20" value="${escapeHtml(
       p1,
     )}" />
     <p>Player #2:</p><input id="challengeP2" class="highscore-modal-input" maxlength="20" value="${escapeHtml(
       p2,
     )}" />`,
    `<button class="game-btn primary" id="challengePlay">Play</button>
     <button class="game-btn" id="challengeCancel">Cancel</button>`,
    { plain: true },
  );
  $('challengePlay').onclick = () => {
    const turnSeconds = Number(
      document.querySelector('input[name="challengeSeconds"]:checked').value,
    );
    const names = [
      ($('challengeP1').value || 'Player 1').slice(0, 20),
      ($('challengeP2').value || 'Player 2').slice(0, 20),
    ];
    settings.challengeSeconds = turnSeconds;
    settings.challengeP1 = names[0];
    settings.challengeP2 = names[1];
    saveSettings();
    closeDialog();
    newGame(MODES.CHALLENGE, { players: names, turnSeconds });
  };
  $('challengeCancel').onclick = closeDialog;
}

function cancelVictory({ resume = false } = {}) {
  if (victoryTimer) {
    window.clearTimeout(victoryTimer);
    victoryTimer = 0;
  }
  const g = victoryGame;
  victoryGame = null;
  const wasActive = renderer.victoryActive;
  renderer.stopVictory();
  if (wasActive) sound.stopMusic();
  if (resume && g && game === g && g.won && g.over) {
    // The original alert/victory is advisory: the completed board remains
    // available for Backup A Move or Start This Game Over.
    g.over = false;
    g.overReason = '';
    gameOverFor = null;
    updateControls();
    updateBoardUi();
  }
}

function finishVictory() {
  cancelVictory({ resume: true });
}

function resetToWelcome() {
  localStorage.removeItem(SAVE_KEY);
  cancelVictory();
  game = null;
  started = false;
  gameOverFor = null;
  cancelHintMode();
  invalidTimer = 0;
  renderer.flashSlot = 0;
  renderer.showTitle = true;
  renderer.syncCanvas();
  resize();
  renderer.setHint(null);
  setMenuCollapsed(false);
  $('boardControls').hidden = true;
  updateControls();
  updateBoardUi();
}

function quitMode() {
  if (!game) return;
  if (game.mode === MODES.TOURNAMENT) {
    // Quitting always shows the run's status window, whether the player is
    // quitting mid-game or after a finish/time-out.  OK then reopens the
    // scoreboard without resetting the tournament.
    const finished = game;
    const wasOver = finished.over;
    const result = finished._tournamentResult || recordTournamentScore(finished);
    resetToWelcome();
    showTournamentResults(finished, { quit: !wasOver, result });
    return;
  }
  if (game.mode === MODES.CHALLENGE) {
    if (game.over) {
      const finished = game;
      const resultShown = finished._challengeResultShown;
      resetToWelcome();
      if (!resultShown) showChallengeResults(finished);
      return;
    }
    const snapshot = {
      scores: game.scores.slice(),
      players: game.players.slice(),
      overReason: 'quit',
    };
    resetToWelcome();
    showChallengeResults(snapshot, { quit: true });
  }
}

function updateControls() {
  const tournamentQuit = !!(game && game.mode === MODES.TOURNAMENT);
  const challengeQuit = !!(game && game.mode === MODES.CHALLENGE);
  $('quitBtn').textContent = tournamentQuit
    ? 'Quit Tournament'
    : challengeQuit
      ? 'Quit Challenge'
      : 'Quit';
  const modeActive = tournamentQuit || challengeQuit;
  // The sidebar shows only the command that is relevant: Begin Game while
  // idle and Quit Tournament/Challenge while a run is active.
  $('quitBtn').disabled = !modeActive;
  $('quitBtn').hidden = !modeActive;
  $('startBtn').disabled = modeActive;
  $('startBtn').hidden = modeActive;
  if (!game) {
    for (const id of [
      'undoBtn',
      'hintBtn',
      'startOverBtn',
      'boardRemoveBtn',
      'showNextBtn',
      'cancelHintBtn',
      'mobileUndo',
    ]) {
      $(id).disabled = true;
    }
    $('showNextBtn').hidden = true;
    $('cancelHintBtn').hidden = true;
    return;
  }
  const limited =
    !game.over && (game.mode === MODES.TOURNAMENT || game.mode === MODES.CHALLENGE);
  $('undoBtn').disabled = game.history.length === 0 || limited || game.over;
  $('mobileUndo').disabled = $('undoBtn').disabled;
  $('hintBtn').disabled = limited || game.over || game.won || hintMode;
  $('startOverBtn').disabled = limited || game.over;
  const canRemove = !!game.pairReady && !game.over && !hintMode;
  $('boardRemoveBtn').disabled = !canRemove;
  $('showNextBtn').hidden = !hintMode;
  $('cancelHintBtn').hidden = !hintMode;
  $('showNextBtn').disabled = !hintMode || hintIndex >= hintTypes.length - 1;
  $('cancelHintBtn').disabled = !hintMode;
}

function boardMessageLines() {
  if (!game || hintMode || game.over || game.won || game.mode === MODES.CHALLENGE) return null;
  if (game.lastError) return game.lastError.split('\n');
  if (game.selState === 2) return null;
  if (game.selState === 1) {
    return ['Click on a second tile,', 'or choose a new', 'first tile.'];
  }
  return ['Click on a tile.'];
}

function updateBoardUi() {
  const title = renderer.showTitle || !game || renderer.victoryActive;
  $('boardControls').hidden = title;
  if (title) {
    renderer.setMessage(null);
    return;
  }
  renderer.setMessage(boardMessageLines());
}

function onGameChange(g) {
  updateControls();
  updateBoardUi();
  if (g.over && started && gameOverFor !== g) {
    gameOverFor = g;
    cancelHintMode();
    setMenuCollapsed(false);
    sound.stopMusic();
    if (g.won) {
      sound.win();
      if (g.mode !== MODES.TOURNAMENT && g.mode !== MODES.CHALLENGE) {
        // The original celebrates with the colour dragon animation.  Keep
        // the completed board behind it; when the animation ends the board
        // remains available for Backup A Move or Start This Game Over.
        cancelVictory();
        victoryGame = g;
        renderer.startVictory(VICTORY_SECONDS);
        victoryTimer = setTimeout(() => {
          victoryTimer = 0;
          if (game === g) finishVictory();
        }, VICTORY_SECONDS * 1000 + 100);
      }
    } else {
      sound.lose();
    }
    if (g.mode === MODES.TOURNAMENT) recordTournamentScore(g);
    setTimeout(() => {
      if (!g.over || game !== g) return;
      if (g.mode === MODES.TOURNAMENT) {
        // End the run before showing its status window; the tournament itself
        // stays in the scoreboard.  This leaves the welcome screen (Begin
        // enabled, Quit disabled) behind the result instead of a finished
        // board that still looks like a playable game.
        resetToWelcome();
        showTournamentResults(g, { result: g._tournamentResult });
      } else if (g.mode === MODES.CHALLENGE) {
        showChallengeResults(g);
      } else if (!g.won) {
        showNoMoves(g);
      }
    }, 300);
  }
}

// --- Saving/resuming -------------------------------------------------------

function saveGame() {
  if (!game || !started || game.over || game.won || game.remaining === 0) return;
  // A fresh board is not worth restoring; also discard an older empty save so
  // the next launch still shows the welcome screen.
  if (game.remaining >= SLOT_COUNT) {
    localStorage.removeItem(SAVE_KEY);
    return;
  }
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(game.serialize()));
  } catch {
    /* ignore quota errors */
  }
}

function restoreGame() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return false;
    const data = JSON.parse(raw);
    // Saves written before this rule may contain an untouched board.
    if (!data || typeof data.remaining !== 'number' || data.remaining >= SLOT_COUNT) {
      localStorage.removeItem(SAVE_KEY);
      return false;
    }
    game = ShanghaiGame.restore(data, {
      onChange: onGameChange,
    });
    // Older builds may have saved an advisory no-moves/completed state.  The
    // Rats/victory alerts are not persisted; resume with the board active.
    if (game.over) {
      game.over = false;
      game.overReason = '';
    }
    // A saved game resumes directly; the welcome image is for a new session
    // with no restorable board.
    started = true;
    renderer.setGame(game);
    renderer.showTitle = false;
    renderer.syncCanvas();
    resize();
    renderer.background = settings.background || 'tiger';
    renderer.shadows = true;
    renderer.setHint(null);
    setMenuCollapsed(true);
    $('modeSelect').value = game.mode;
    game.setPaused(false);
    return true;
  } catch {
    return false;
  }
}

// --- Tournament scores ----------------------------------------------------

function ordinal(n) {
  const suffix = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th';
  return `${n}${suffix}`;
}

function recordTournamentScore(g) {
  const current = loadTournament() || {
    limit: g.timeLimit || 0,
    scores: [],
    seed: g.seed,
  };
  const name = (g.players[0] || 'Player 1').slice(0, 20);
  const score = g.scoreFor(0);
  const known = current.scores.some((r) => r.name === name);
  const entries = current.scores.filter((r) => r.name !== name);
  entries.push({ name, score });
  entries.sort((a, b) => b.score - a.score);
  const rank = entries.findIndex((r) => r.name === name) + 1;
  const tied = entries.filter((r) => r.score === score).length > 1;
  if (!Number.isInteger(current.playerCount)) current.playerCount = current.scores.length;
  if (!known) current.playerCount += 1;
  current.scores = entries.slice(0, 5);
  current.limit = typeof current.limit === 'number' ? current.limit : g.timeLimit || 0;
  current.seed = current.seed ?? g.seed;
  saveTournament(current);
  const result = {
    score,
    rank,
    tied,
    inTop: rank > 0 && rank <= 5,
    top: current.scores[0]?.score ?? score,
  };
  g._tournamentResult = result;
  return result;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// --- Dialogs ---------------------------------------------------------------

let dialogMenuCollapsed = null;
let dialogOnClose = null;

const INFO_DIALOG_CLASSES = ['about-info', 'guide-info', 'paged-info'];

function openDialog(
  title,
  html,
  footer = '',
  {
    alert = false,
    info = false,
    plain = false,
    width = 0,
    height = 0,
    dialogClass = '',
    footerVisible = true,
    onClose = null,
  } = {},
) {
  if ($('dialogOverlay').hidden) {
    // While a popup is open the side menu stays revealed, then returns to its
    // previous auto-hidden state when the popup closes.
    dialogMenuCollapsed = $('sidePanelWrapper')?.classList.contains('collapsed') ?? null;
    setMenuCollapsed(false);
  }
  const win = $('dialogWindow');
  win.classList.toggle('alert-dialog', alert);
  win.classList.toggle('info-dialog', info);
  win.classList.add('plain-dialog');
  win.classList.remove(...INFO_DIALOG_CLASSES);
  if (dialogClass) win.classList.add(dialogClass);
  win.style.width = info && width ? `min(${width}px, calc(100vw - 32px))` : '';
  win.style.height = info && height ? `${height}px` : '';
  $('dialogClose').hidden = true;
  $('dialogTitle').textContent = title;
  const heading = plain ? `<h2 class="dialog-heading">${escapeHtml(title)}</h2>` : '';
  $('dialogBody').innerHTML = heading + html;
  $('dialogFooter').hidden = !footerVisible;
  $('dialogFooter').innerHTML =
    footerVisible ? footer || '<button class="game-btn" id="dialogOk">OK</button>' : '';
  dialogOnClose = onClose;
  $('dialogOverlay').hidden = false;
  $('dialogOk')?.addEventListener('click', closeDialog);
  $('dialogClose').onclick = closeDialog;
}

function closeDialog() {
  $('dialogOverlay').hidden = true;
  const win = $('dialogWindow');
  win.classList.remove('alert-dialog', 'info-dialog', 'plain-dialog', ...INFO_DIALOG_CLASSES);
  win.style.width = '';
  win.style.height = '';
  $('dialogClose').hidden = false;
  $('dialogFooter').hidden = false;
  if (dialogMenuCollapsed !== null) {
    setMenuCollapsed(dialogMenuCollapsed);
    dialogMenuCollapsed = null;
  }
  const onClose = dialogOnClose;
  dialogOnClose = null;
  if (onClose) onClose();
}

// DITL 500: a small centered alert with a single "Rats" button.  The
// "Look for Moves" check is always on, so this follows any move that leaves no
// matching free pair.
function showNoMoves(g) {
  const resume = () => {
    if (!game || game !== g || game.won) return;
    // The original alert is advisory: dismissing it leaves the board active so
    // the player can Back Up A Move or Start This Game Over.
    game.over = false;
    game.overReason = '';
    gameOverFor = null;
    updateControls();
    updateBoardUi();
  };
  openDialog(
    'Shanghai',
    '<p>There are no more moves.</p>',
    '<button class="game-btn" id="dialogRats">Rats</button>',
    { alert: true, onClose: resume },
  );
  $('dialogRats').addEventListener('click', closeDialog);
}

function showTournamentResults(g, { quit = false, result: preset = null } = {}) {
  const result = preset || g._tournamentResult || recordTournamentScore(g);
  const lines = [];
  if (result.inTop) {
    lines.push(
      result.tied
        ? `You're tied for ${ordinal(result.rank)} place, with a score of ${result.score}!`
        : `You're in ${ordinal(result.rank)} place, with a score of ${result.score}!`,
    );
  } else {
    lines.push(`You scored ${result.score}.`);
  }
  if (!result.inTop || result.rank > 1) {
    lines.push(`The top score so far in this tournament is ${result.top}.`);
  }
  if (!quit && g) {
    if (g.won || g.overReason === 'cleared') lines.push('No more tiles to take!  Game\'s over.');
    else if (g.overReason === 'time-limit') lines.push('Time limit reached.');
    else lines.push('No more moves!  Game\'s over.');
  }
  openDialog(
    'Tournament Results',
    `<p>${lines.map((line) => escapeHtml(line)).join('<br>')}</p>`,
    '<button class="game-btn" id="tourResultOk">OK</button>',
    { plain: true },
  );
  $('tourResultOk').onclick = () => showTournamentDialog();
}

function showChallengeResults(g, { quit = false } = {}) {
  if (g && !quit) g._challengeResultShown = true;
  const [s1, s2] = g.scores;
  const lines = [];
  if (s1 === s2) lines.push(`It's a tie!  You both scored ${s1}.`);
  else {
    const winner = s1 > s2 ? g.players[0] : g.players[1];
    lines.push(`${winner} wins, with a score of ${Math.max(s1, s2)}!`);
  }
  if (!quit) {
    lines.push(`${g.players[0]}: ${s1}    ${g.players[1]}: ${s2}`);
    if (g.overReason === 'four-passes') lines.push("Four passes in a row!  Game's over.");
    else if (g.won || g.overReason === 'cleared') lines.push("No more tiles to take!  Game's over.");
    else lines.push("No more moves!  Game's over.");
  }
  openDialog(
    'Challenge Results',
    `<p>${lines.map((line) => escapeHtml(line)).join('<br>')}</p>`,
    '',
    { plain: true },
  );
}

function showAbout() {
  openDialog(
    'About Shanghai 2.0',
    `<div class="about-dialog">
      <img class="about-logo" src="images/logo.png" alt="Shanghai" width="242" height="40" />
      <p class="about-version">Version 2.0</p>
      <button type="button" class="game-btn about-ok" id="aboutOk">OK</button>
      <div class="about-credits">
        <p>Designed and programmed by Brodie Lockard</p>
        <p>Art by Brodie Lockard, Don Woo, David McMacken &amp; Doug Barnett</p>
        <p>Music by Russell Lieblich</p>
        <p>Sound Driver provided by Ed Bogas Productions</p>
        <p>Version 2.0 produced by Tony Van</p>
        <p>Special thanks to Stephen Blackstock, Neil Cormia and Bill Volk</p>
        <p>Copyright 1986, 1989 Activision, Inc.</p>
      </div>
    </div>`,
    '',
    { info: true, width: 306, height: 201, dialogClass: 'about-info', footerVisible: false },
  );
  $('aboutOk').addEventListener('click', closeDialog);
}

const GUIDE_CATEGORIES = {
  dragons: {
    label: 'Dragons',
    faces: [31, 33, 32],
    names: [['Red', 'Dragon'], ['White', 'Dragon'], ['Green', 'Dragon']],
    text: 'There are four of each dragon.',
  },
  winds: {
    label: 'Winds',
    faces: [27, 28, 29, 30],
    names: [['East', 'Wind'], ['South', 'Wind'], ['West', 'Wind'], ['North', 'Wind']],
    text: 'There are four of each wind.',
  },
  dots: {
    label: 'Dots',
    faces: [0, 1, 2, 3, 4, 5, 6, 7, 8],
    names: [
      ['1st', 'Dot'], ['2nd', 'Dot'], ['3rd', 'Dot'], ['4th', 'Dot'], ['5th', 'Dot'],
      ['6th', 'Dot'], ['7th', 'Dot'], ['8th', 'Dot'], ['9th', 'Dot'],
    ],
    text: 'There are four of each dot.',
  },
  bams: {
    label: 'Bams',
    faces: [9, 10, 11, 12, 13, 14, 15, 16, 17],
    names: [
      ['1st', 'Bam'], ['2nd', 'Bam'], ['3rd', 'Bam'], ['4th', 'Bam'], ['5th', 'Bam'],
      ['6th', 'Bam'], ['7th', 'Bam'], ['8th', 'Bam'], ['9th', 'Bam'],
    ],
    text: 'There are four of each bam.',
  },
  craks: {
    label: 'Craks',
    faces: [18, 19, 20, 21, 22, 23, 24, 25, 26],
    names: [
      ['1st', 'Crak'], ['2nd', 'Crak'], ['3rd', 'Crak'], ['4th', 'Crak'], ['5th', 'Crak'],
      ['6th', 'Crak'], ['7th', 'Crak'], ['8th', 'Crak'], ['9th', 'Crak'],
    ],
    text: 'There are four of each crak.',
  },
  seasons: {
    label: 'Seasons',
    faces: [34, 35, 36, 37],
    names: [['Spring'], ['Summer'], ['Autumn'], ['Winter']],
    text: 'There is one of each season.',
  },
  flowers: {
    label: 'Flowers',
    faces: [38, 39, 40, 41],
    names: [['Orchid'], ['Plum'], ['Mum'], ['Bamboo']],
    text: 'There is one of each flower.',
  },
};
const GUIDE_LEFT = ['dragons', 'winds', 'dots', 'bams'];
const GUIDE_RIGHT = ['craks', 'seasons', 'flowers'];

const GUIDE_TILE_CACHE = new Map();

// The board sprite is cropped for overlap drawing: it carries the top and
// right outlines, while the board's shadow pass supplies the left and bottom
// edges.  Standalone guide tiles need those edges back, so build a 50x60
// source with a black left silhouette and a black bottom line.
function guideTileSource(face) {
  if (GUIDE_TILE_CACHE.has(face)) return GUIDE_TILE_CACHE.get(face);
  const img = faceImage(face);
  if (!img) return '';
  const c = document.createElement('canvas');
  c.width = 50;
  c.height = 60;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, 1, -1);
  const frame = ctx.getImageData(0, 0, 50, 60);
  const px = frame.data;
  const black = (x, y) => {
    const i = (y * 50 + x) * 4;
    px[i] = 0;
    px[i + 1] = 0;
    px[i + 2] = 0;
    px[i + 3] = 255;
  };
  // The original standalone tile has a 51px left outline starting at y=9
  // and a 41px bottom outline from x=0..40.  The board sprite is cropped for
  // overlap drawing, so add exactly those runs.
  for (let y = 9; y < 60; y += 1) {
    if (px[(y * 50 + 1) * 4 + 3] > 0) black(0, y);
  }
  for (let x = 0; x < 41; x += 1) black(x, 59);
  ctx.putImageData(frame, 0, 0);
  const src = c.toDataURL('image/png');
  GUIDE_TILE_CACHE.set(face, src);
  return src;
}

function guideTile(face, name) {
  const src = guideTileSource(face);
  return `<figure class="guide-tile">
    <img class="guide-img" src="${src}" alt="" width="50" height="60" />
    <figcaption>${name.join('<br>')}</figcaption>
  </figure>`;
}

function showGuide(category = 'dragons') {
  const selected = GUIDE_CATEGORIES[category] ? category : 'dragons';
  const radio = (key) => `
    <label><input type="radio" name="guideCat" value="${key}" ${
      key === selected ? 'checked' : ''
    } /> <span>${GUIDE_CATEGORIES[key].label}</span></label>`;
  const current = GUIDE_CATEGORIES[selected];
  const dense = current.faces.length > 4;
  const figures = current.faces.map((face, i) => guideTile(face, current.names[i]));
  const rows = dense ? [figures.slice(0, 5), figures.slice(5)] : [figures];
  openDialog(
    'Guide to Mah-Jongg Tiles',
    `<div class="guide-dialog${dense ? ' dense' : ''}">
      <h2 class="info-title">Guide to Mah-Jongg Tiles</h2>
      <div class="guide-options">
        <div class="guide-col">${GUIDE_LEFT.map(radio).join('')}</div>
        <div class="guide-col">${GUIDE_RIGHT.map(radio).join('')}</div>
      </div>
      <div class="guide-preview">
        ${rows.map((row) => `<div class="guide-row">${row.join('')}</div>`).join('')}
      </div>
      <p class="guide-desc">${current.text}</p>
    </div>`,
    '',
    { info: true, width: 306, height: 364, dialogClass: 'guide-info' },
  );
  document.querySelectorAll('input[name="guideCat"]').forEach((input) => {
    input.addEventListener('change', () => showGuide(input.value));
  });
}

function helpParagraphs(text) {
  return text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
}

// The original pager shows 18 hard-wrapped source lines at a time.  The port
// text is joined into paragraphs, so keep the original page boundaries:
// pages 1-3, 4-5, 6-8, and 9-11 (the removed Peek paragraph was on page 2).
const HELP_PARAGRAPHS = helpParagraphs(STR500);
const HELP_PAGES = [
  HELP_PARAGRAPHS.slice(0, 3),
  HELP_PARAGRAPHS.slice(3, 5),
  HELP_PARAGRAPHS.slice(5, 8),
  HELP_PARAGRAPHS.slice(8),
].map((parts) => parts.join('\n\n'));

function infoText(text) {
  return escapeHtml(text);
}

function pagerFooter(last) {
  return `<button class="game-btn" id="infoMore" ${
    last ? 'disabled' : ''
  }>More</button><button class="game-btn" id="infoCancel">Cancel</button>`;
}

function showHelp(page = 0) {
  if (typeof page !== 'number') page = 0;
  const current = Math.max(0, Math.min(page, HELP_PAGES.length - 1));
  const last = current >= HELP_PAGES.length - 1;
  openDialog(
    'How to play Shanghai',
    `<h2 class="info-title">How to play Shanghai</h2>
     <div class="info-text">${infoText(HELP_PAGES[current])}</div>`,
    pagerFooter(last),
    { info: true, width: 431, height: 304, dialogClass: 'paged-info' },
  );
  $('infoMore').onclick = () => showHelp(current + 1);
  $('infoCancel').onclick = closeDialog;
}

function showStrategy() {
  openDialog(
    'Strategy Hints',
    `<h2 class="info-title">Strategy Hints</h2>
     <div class="info-text">${infoText(STR401)}</div>`,
    pagerFooter(true),
    { info: true, width: 431, height: 304, dialogClass: 'paged-info' },
  );
  $('infoCancel').onclick = closeDialog;
}

// Each rules set fills the original 18-line page.  Tournament and Challenge
// need two pages, exactly as in the original pager.
const TOURNAMENT_RULES = helpParagraphs(STR404);
const CHALLENGE_RULES = helpParagraphs(STR405);
const RULES_PAGES = [
  ['Rules for Solitaire Shanghai', STR402],
  ['Rules for Team Shanghai', STR403],
  ['Rules for Tournament Shanghai', TOURNAMENT_RULES.slice(0, 2).join('\n\n')],
  ['Rules for Tournament Shanghai', TOURNAMENT_RULES.slice(2).join('\n\n')],
  ['Rules for Challenge Shanghai', CHALLENGE_RULES.slice(0, 2).join('\n\n')],
  ['Rules for Challenge Shanghai', CHALLENGE_RULES.slice(2).join('\n\n')],
];

function showRules(page = 0) {
  if (typeof page !== 'number') page = 0;
  const current = Math.max(0, Math.min(page, RULES_PAGES.length - 1));
  const [title, text] = RULES_PAGES[current];
  const last = current >= RULES_PAGES.length - 1;
  openDialog(
    title,
    `<h2 class="info-title">${title}</h2>
     <div class="info-text">${infoText(text)}</div>`,
    pagerFooter(last),
    { info: true, width: 431, height: 304, dialogClass: 'paged-info' },
  );
  $('infoMore').onclick = () => showRules(current + 1);
  $('infoCancel').onclick = closeDialog;
}

// --- Input -----------------------------------------------------------------

function canvasPoint(evt) {
  const rect = canvas.getBoundingClientRect();
  const x = ((evt.clientX - rect.left) / rect.width) * canvas.width;
  const y = ((evt.clientY - rect.top) / rect.height) * canvas.height;
  return { x, y };
}

canvas.addEventListener('pointerdown', (evt) => {
  evt.preventDefault();
  if (!started || renderer.showTitle) {
    if (renderer.showTitle && game) resumeGame();
    else beginGame();
    return;
  }
  if (!game || game.paused || hintMode) return;
  if (renderer.victoryActive) {
    finishVictory();
    return;
  }
  const { x, y } = canvasPoint(evt);
  const slot = renderer.tileAt(x, y);
  if (!slot) return;
  const now = performance.now();
  const doubleClick =
    slot === lastClickSlot && now - lastClickTime < 400 && game.selState === 2 && game.pairReady && slot === game.second;
  lastClickSlot = slot;
  lastClickTime = now;
  if (doubleClick) {
    confirmRemove();
    return;
  }
  const beforeSel = game.selState;
  const beforeFirst = game.first;
  const wasFree = game.isFree(slot);
  const changed = game.pick(slot);
  if (!changed) {
    const invalid =
      !wasFree ||
      (beforeSel === 1 &&
        slot !== beforeFirst &&
        !game.matches(beforeFirst, slot));
    if (invalid) {
      renderer.flashSlot = slot;
      invalidTimer = 0.5;
    }
  }
});

// The original checks the double-click flag before FINDSTAC.  This fallback
// covers a double-click on an already-selected second tile.
canvas.addEventListener('dblclick', (evt) => {
  evt.preventDefault();
  if (!game || game.paused || renderer.showTitle || hintMode || !game.pairReady) return;
  const { x, y } = canvasPoint(evt);
  const slot = renderer.tileAt(x, y);
  if (slot === game.second || slot === game.first) confirmRemove();
});

canvas.addEventListener('contextmenu', (e) => e.preventDefault());

document.addEventListener('keydown', (e) => {
  if ($('dialogOverlay').hidden === false) {
    if (e.key === 'Escape' || e.key === 'Enter') {
      if ($('dialogRats')) $('dialogRats').click();
      else closeDialog();
    }
    return;
  }
  if (e.key === 'Escape' && hintMode) {
    cancelHintMode();
    return;
  }
  if (e.key.toLowerCase() === 'b') {
    undo();
  } else if (e.key.toLowerCase() === 'a') {
    showAllMoves();
  } else if (e.key.toLowerCase() === 'h') {
    showHelp();
  } else if (e.key === '-' || e.key === '_') {
    debugRemoveSelectedTile();
  }
});

// Temporary debug helper: remove the currently selected tile directly.
function debugRemoveSelectedTile() {
  if (!game || renderer.showTitle || game.paused) return;
  const slot = game.first || game.selected;
  if (!slot || !game.present[slot]) return;
  game.present[slot] = false;
  game.remaining -= 1;
  game.over = false;
  game.won = false;
  game.clearSelection();
  renderer.flashSlot = 0;
  renderer.draw(0);
}

// --- Actions ---------------------------------------------------------------

function undo() {
  if (!game) return;
  if (hintMode) {
    cancelHintMode();
    return;
  }
  if (!game.over && (game.mode === MODES.TOURNAMENT || game.mode === MODES.CHALLENGE)) return;
  if (game.undo()) {
    $('undoBtn').disabled = game.history.length === 0;
  }
}

function confirmRemove() {
  if (!game || game.paused || game.over || hintMode) return false;
  const ok = game.confirmPair();
  if (ok) sound.match();
  return ok;
}

// Show All Moves mode: highlight every free tile of one matching type at a
// time.  Show Next advances without wrapping; Cancel leaves the mode.
function hintGroups() {
  const groups = new Map();
  for (let slot = 1; slot <= SLOT_COUNT; slot += 1) {
    if (!game.present[slot] || !game.isFree(slot)) continue;
    const key = faceGroup(game.face[slot]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(slot);
  }
  const order = (key) =>
    typeof key === 'number' ? key : key === 'season' ? 100 : 101;
  return [...groups.entries()]
    .filter(([, slots]) => slots.length >= 2)
    .sort((a, b) => order(a[0]) - order(b[0]));
}

function updateHint() {
  hintSlots = hintTypes[hintIndex]?.[1].slice() || [];
  renderer.setHint(hintSlots);
  updateControls();
  updateBoardUi();
}

function startHintMode() {
  if (!game || game.over || hintMode) return;
  if (!game.over && (game.mode === MODES.TOURNAMENT || game.mode === MODES.CHALLENGE)) {
    return;
  }
  hintTypes = hintGroups();
  if (!hintTypes.length) {
    sound.error();
    return;
  }
  hintMode = true;
  hintIndex = 0;
  game.clearSelection();
  updateHint();
  updateControls();
  updateBoardUi();
}

function showNextHint() {
  if (!hintMode || hintIndex >= hintTypes.length - 1) return;
  hintIndex += 1;
  updateHint();
}

function cancelHintMode() {
  const was = hintMode;
  hintMode = false;
  hintTypes = [];
  hintIndex = 0;
  hintSlots = [];
  renderer.setHint(null);
  if (was) {
    updateControls();
    updateBoardUi();
  }
}

function showAllMoves() {
  startHintMode();
}

// --- Frame loop ------------------------------------------------------------

function frame(now) {
  const dt = Math.min(0.05, (now - lastFrame) / 1000);
  $('boardControls').hidden = renderer.showTitle || renderer.victoryActive;
  lastFrame = now;
  if (invalidTimer > 0) {
    invalidTimer -= dt;
    if (invalidTimer <= 0) renderer.flashSlot = 0;
  }
  if (started && game && !game.over && !game.paused) {
    game.tick(dt);
    if (sound.enabled) {
      if (game.mode === MODES.CHALLENGE && game.turnSeconds) {
        if (game.currentPlayer !== lastChallengePlayer) {
          lastChallengePlayer = game.currentPlayer;
          lastClickSecond = -1;
        }
        const s = Math.ceil(game.turnLeft);
        if (s <= 3 && s > 0 && s !== lastClickSecond) {
          lastClickSecond = s;
          sound.blip(1200, 0.04, 'square', 0.04);
        }
      } else if (game.mode === MODES.TOURNAMENT && game.timeLimit) {
        const left = Math.ceil(game.timeLimit - game.elapsed);
        if (left > 0 && left % 60 === 0 && left !== lastClickSecond) {
          lastClickSecond = left;
          sound.blip(1000, 0.05, 'square', 0.04);
        }
      }
    }
    saveTimer += dt;
    if (saveTimer > 1) {
      saveTimer = 0;
      saveGame();
    }
  }
  if (started && game) {
    updateControls();
    updateBoardUi();
  }
  renderer.draw(dt);
  requestAnimationFrame(frame);
}

// --- Wiring ----------------------------------------------------------------

function setToggleButton(button, state, on) {
  if (!button || !state) return;
  button.setAttribute('aria-pressed', on ? 'true' : 'false');
  state.textContent = on ? 'On' : 'Off';
}

function wireUi() {
  $('startBtn').addEventListener('click', beginGame);
  $('mobileUndo').addEventListener('click', () => {
    undo();
    closeMobileMenu();
  });
  $('mobileMenu').addEventListener('click', () => {
    document.body.classList.toggle('mobile-controls-expanded');
  });
  document.addEventListener(
    'touchstart',
    (e) => {
      const target = e.target;
      if (!target || typeof target.closest !== 'function') return;
      if (target.closest('.side-panel') || target.closest('#mobileMenu')) return;
      closeMobileMenu();
    },
    { capture: true },
  );
  $('boardRemoveBtn').addEventListener('click', confirmRemove);
  $('showNextBtn').addEventListener('click', showNextHint);
  $('cancelHintBtn').addEventListener('click', cancelHintMode);
  $('undoBtn').addEventListener('click', undo);
  $('hintBtn').addEventListener('click', showAllMoves);
  $('aboutBtn').addEventListener('click', showAbout);
  $('guideBtn').addEventListener('click', () => showGuide());
  $('helpBtn').addEventListener('click', () => showHelp(0));
  $('strategyBtn').addEventListener('click', showStrategy);
  document.getElementById('rulesBtn')?.addEventListener('click', () => showRules(0));
  $('startOverBtn').addEventListener('click', () => {
    if (!game) return;
    openDialog(
      'Start This Game Over?',
      '<p>Start this game over?</p>',
      '<button class="game-btn" id="dialogYes">Yes</button><button class="game-btn" id="dialogNo">No</button>',
    );
    $('dialogYes').onclick = () => {
      const m = game;
      closeDialog();
      newGame(m.mode, {
        players: m.players.slice(),
        turnSeconds: m.turnSeconds,
        timeLimit: m.timeLimit,
      });
    };
    $('dialogNo').onclick = closeDialog;
  });
  $('musicBtn').addEventListener('click', () => {
    sound.musicEnabled = !sound.musicEnabled;
    if (sound.musicEnabled && game && !game.paused && !game.over) sound.startMusic();
    else sound.stopMusic();
    setToggleButton($('musicBtn'), $('musicState'), sound.musicEnabled);
    saveSettings();
  });
  $('backgroundSelect').addEventListener('change', (e) => {
    settings.background = e.target.value;
    renderer.background = e.target.value;
    saveSettings();
  });
  $('modeSelect').addEventListener('change', saveSettings);
  $('soundBtn').addEventListener('click', () => {
    sound.enabled = !sound.enabled;
    setToggleButton($('soundBtn'), $('soundState'), sound.enabled);
    saveSettings();
  });

  $('dialogOverlay').addEventListener('pointerdown', (e) => {
    if (e.target === $('dialogOverlay')) closeDialog();
  });

  // Catch Quit in the capture phase.  The revealed side panel sits under the
  // dialog overlay, so an open scoreboard/result can swallow the button's
  // normal click.  Matching either the button target (keyboard activation) or
  // its on-screen bounds keeps Quit working through any modal.
  const quitHit = (e) => {
    const quit = $('quitBtn');
    if (!quit || quit.disabled) return null;
    const r = quit.getBoundingClientRect();
    const hitBounds =
      e.clientX >= r.left &&
      e.clientX <= r.right &&
      e.clientY >= r.top &&
      e.clientY <= r.bottom;
    return e.target === quit || hitBounds ? quit : null;
  };
  // Safari suppresses the click event when the dimming overlay is removed on
  // pointerdown, so activate Quit on the capture-phase pointerdown first.
  // The click listener remains for keyboard activation and programmatic
  // clicks, where no pointer event is produced.
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (!quitHit(e)) return;
      e.preventDefault();
      e.stopPropagation();
      quitMode();
    },
    true,
  );
  document.addEventListener(
    'click',
    (e) => {
      if (!quitHit(e)) return;
      e.preventDefault();
      e.stopPropagation();
      quitMode();
    },
    true,
  );
  // Drive the auto-hidden side menu from pointer state instead of relying on
  // CSS :hover.  This keeps the game-area shift and the panel visibility in
  // sync when the pointer leaves through the top/bottom of the window.
  const sidePanel = $('sidePanelWrapper');
  sidePanel.addEventListener('pointerenter', () => {
    sidePanelHovered = true;
    setMenuPeek(true);
  });
  sidePanel.addEventListener('pointerleave', () => {
    sidePanelHovered = false;
    setMenuPeek(false);
  });
  for (const type of ['pointerleave', 'mouseleave']) {
    document.addEventListener(type, () => {
      sidePanelHovered = false;
      setMenuPeek(false);
    });
  }
  window.addEventListener('blur', () => {
    sidePanelHovered = false;
    setMenuPeek(false);
  });
  document.body.classList.add('enable-transition');
  if (typeof window.ResizeObserver !== 'undefined') {
    new window.ResizeObserver(updateBoardScale).observe(canvas);
  }
  window.addEventListener('resize', scheduleResize);
  window.addEventListener('orientationchange', scheduleResize);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', scheduleResize);
  }
  if (window.screen?.orientation?.addEventListener) {
    window.screen.orientation.addEventListener('change', scheduleResize);
  }
  window.addEventListener('beforeunload', saveGame);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) saveGame();
  });
}

async function boot() {
  const bar = $('loadingProgress');
  try {
    await preloadImages((p) => {
      bar.style.width = `${Math.round(p * 100)}%`;
    });
  } catch {
    /* boot with fallback art */
  }
  sound.enabled = settings.sound !== false;
  sound.musicEnabled = settings.music !== false;
  setToggleButton($('soundBtn'), $('soundState'), sound.enabled);
  setToggleButton($('musicBtn'), $('musicState'), sound.musicEnabled);
  if (settings.mode) $('modeSelect').value = settings.mode;
  if (settings.background) {
    $('backgroundSelect').value = settings.background;
    renderer.background = settings.background;
  }
  wireUi();
  requestLandscapeLock();
  document.addEventListener('pointerdown', requestLandscapeLock, { once: true });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) requestLandscapeLock();
  });
  renderer.shadows = true;
  const restored = restoreGame();
  if (restored) {
    // The board is already synced by restoreGame.  Do not autoplay music for
    // a restored session; the music cue belongs to a newly started game.
    renderer.showTitle = false;
    updateControls();
    updateBoardUi();
    setMenuCollapsed(true);
    $('boardControls').hidden = false;
  } else {
    game = null;
    renderer.showTitle = true;
    renderer.syncCanvas();
    resize();
    setMenuCollapsed(false);
    $('boardControls').hidden = true;
    updateControls();
    updateBoardUi();
  }
  document.body.classList.remove('booting');
  $('loading-overlay').remove();
  requestAnimationFrame(frame);
}

boot();

window.__shanghai = {
  get game() {
    return game;
  },
  newGame,
  renderer,
  sound,
  finishVictory,
  get victory() {
    return {
      active: renderer.victoryActive,
      time: renderer.victoryTime,
    };
  },
  get hint() {
    return {
      mode: hintMode,
      index: hintIndex,
      types: hintTypes.length,
      slots: [...renderer.hintSlots],
    };
  },
  tilePoint(slot) {
    const p = slotPoint(game, slot);
    return { x: p.x + TILE_W / 2, y: p.y + TILE_H / 2 };
  },
  version: '2.0',
  shadowBuild: '2026-12-03-canvas-backdrop',
};
console.info('[shanghai] shadow model', window.__shanghai.shadowBuild);
