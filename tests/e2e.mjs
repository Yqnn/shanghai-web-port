// Headless Chromium smoke tests for the built port in docs/.
// Run: npm run build && node tests/e2e.mjs
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'docs');
const mime = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.ttf': 'font/ttf',
  '.wav': 'audio/wav',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
};

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const file = path.join(root, p);
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404);
    res.end('not found');
    return;
  }
  res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

const port = Number(process.env.E2E_PORT) || 4173;
const origin = `http://localhost:${port}/`;
await new Promise((r) => server.listen(port, r));
const browser = await chromium.launch();
const errors = [];
let failed = 0;
const check = (name, cond, extra = '') => {
  if (cond) console.log(`ok   ${name}`);
  else {
    failed++;
    console.error(`FAIL ${name} ${extra}`);
  }
};

try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(`HTTP ${r.status()} ${r.url()}`);
  });
  await page.goto(origin, { waitUntil: 'networkidle' });
  await page.waitForSelector('#loading-overlay', { state: 'detached', timeout: 10000 });
  check('loading overlay removed', true);
  const rawHtml = await page.evaluate(async () => (await fetch('index.html')).text());
  check('boot overlay is inline (no HTML flash)', rawHtml.includes('id="loading-overlay"') && rawHtml.includes('booting'));
  check('canvas present', await page.locator('#gameCanvas').isVisible());
  const canvasSurface = await page.evaluate(() => {
    const canvas = document.getElementById('gameCanvas');
    const style = getComputedStyle(canvas);
    return { background: style.backgroundColor, shadow: style.boxShadow };
  });
  check(
    'canvas has no pale backdrop or drop shadow',
    canvasSurface.background === 'rgba(0, 0, 0, 0)' && canvasSurface.shadow === 'none',
    JSON.stringify(canvasSurface),
  );
  const welcomeBackdrop = await page.evaluate(() => ({
    html: getComputedStyle(document.documentElement).backgroundColor,
    body: getComputedStyle(document.body).backgroundColor,
    classed: document.body.classList.contains('welcome-screen'),
  }));
  check(
    'welcome screen uses a black backdrop',
    welcomeBackdrop.html === 'rgb(0, 0, 0)' &&
      welcomeBackdrop.body === 'rgb(0, 0, 0)' &&
      welcomeBackdrop.classed,
    JSON.stringify(welcomeBackdrop),
  );
  await page.screenshot({ path: 'tests/shot-title.png' });

  // Title click starts a game.
  await page.locator('#gameCanvas').click({ position: { x: 256, y: 160 } });
  await page.waitForFunction(() => window.__shanghai?.game, null, { timeout: 5000 });
  const info = await page.evaluate(() => ({
    remaining: window.__shanghai.game.remaining,
    moves: window.__shanghai.game.findMoves().length,
    mode: window.__shanghai.game.mode,
    canvas: [document.querySelector('canvas').width, document.querySelector('canvas').height],
  }));
  check('new game has 144 tiles', info.remaining === 144, JSON.stringify(info));
  check('new game has moves', info.moves > 0, JSON.stringify(info));
  const boardBackdrop = await page.evaluate(() => ({
    html: getComputedStyle(document.documentElement).backgroundColor,
    body: getComputedStyle(document.body).backgroundColor,
    classed: document.body.classList.contains('welcome-screen'),
  }));
  check(
    'game board uses the green backdrop',
    boardBackdrop.html === 'rgb(0, 167, 0)' &&
      boardBackdrop.body === 'rgb(0, 167, 0)' &&
      !boardBackdrop.classed,
    JSON.stringify(boardBackdrop),
  );
  const portOnly = await page.evaluate(() => {
    const r = window.__shanghai.renderer;
    return {
      hasPort: !!r.portMasks,
      hasOwners: !!r.portMasks?.owners,
      oldMask: 'shadowMasks' in r,
      oldApi: 'setShadowModel' in window.__shanghai,
    };
  });
  check(
    'port shadow renderer is the only model',
    portOnly.hasPort && portOnly.hasOwners && !portOnly.oldMask && !portOnly.oldApi,
    JSON.stringify(portOnly),
  );
  check('canvas is 640x441', info.canvas[0] === 640 && info.canvas[1] === 441);
  check(
    'messages and look-for-moves options are gone',
    await page.evaluate(
      () => !document.getElementById('messagesBtn') && !document.getElementById('lookBtn'),
    ),
  );
  check(
    'sidebar challenge/tournament selectors and high scores are gone',
    await page.evaluate(
      () =>
        !document.getElementById('difficultySelect') &&
        !document.getElementById('timeLimitSelect') &&
        !document.getElementById('highScoresBtn'),
    ),
  );
  const audio = await page.evaluate(async () => {
    const tile = await fetch('audio/tile.wav').then((r) => r.ok);
    const score = await fetch('audio/shanghai.json').then((r) => r.json());
    const cue = await fetch('audio/tile.json').then((r) => r.json());
    const notes = score.tracks.flat().filter((e) => e.k === 'n').length;
    return {
      tile,
      notes,
      tracks: score.tracks.length,
      cueTracks: cue.tracks.length,
      tempo: score.tempo,
    };
  });
  check('original HCOM tile asset is present', audio.tile);
  check(
    'original six-track SoundMusic score is present',
    audio.notes > 100 && audio.tracks === 6,
    JSON.stringify(audio),
  );
  check('original Tile.Sng cue has six voices', audio.cueTracks === 6, JSON.stringify(audio));
  check('Remove starts disabled', await page.locator('#boardRemoveBtn').isDisabled());
  const disabledStyle = await page.evaluate(() => {
    const s = getComputedStyle(document.getElementById('boardRemoveBtn'));
    return { color: s.color, background: s.backgroundColor };
  });
  check(
    'disabled board button uses the captured palette',
    disabledStyle.color === 'rgb(151, 151, 151)' &&
      disabledStyle.background === 'rgb(231, 228, 230)',
    JSON.stringify(disabledStyle),
  );
  await page.waitForFunction(() => window.__shanghai.sound.musicPlayed === true, null, {
    timeout: 10000,
  });
  check('music starts with a new game', await page.evaluate(() => window.__shanghai.sound.musicPlayed));
  const musicLevel = await page.evaluate(() => window.__shanghai.sound.musicGain?.gain.value);
  check(
    'music bus is attenuated to match the effects',
    typeof musicLevel === 'number' && musicLevel > 0 && musicLevel <= 0.5,
    String(musicLevel),
  );
  await page.waitForTimeout(450);
  const menu = await page.evaluate(() => {
    const wrapper = document.getElementById('sidePanelWrapper');
    const panel = wrapper.querySelector('.side-panel');
    return {
      collapsed: wrapper.classList.contains('collapsed'),
      interactive: wrapper.classList.contains('collapsed-interactive'),
      transform: getComputedStyle(panel).transform,
      removed: ['collapseBtn', 'hud', 'layoutSelect', 'shadowsBtn', 'centerBtn', 'mobileHud', 'messagesBtn', 'lookBtn', 'removeBtn', 'highScoresBtn', 'difficultySelect', 'timeLimitSelect', 'peekBtn', 'clicksBtn']
        .map((id) => document.getElementById(id))
        .filter(Boolean).length,
      shadows: window.__shanghai.renderer.shadows,
      message: window.__shanghai.renderer.messageLines,
    };
  });
  check('right menu hides automatically while playing', menu.collapsed && menu.interactive, JSON.stringify(menu));
  check('removed menu/HUD/mobile/shadow controls are gone', menu.removed === 0, JSON.stringify(menu));
  const vp = page.viewportSize();
  for (const [edge, y] of [
    ['top', 8],
    ['bottom', vp.height - 8],
  ]) {
    await page.mouse.move(vp.width - 5, y);
    await page
      .waitForFunction(
        () => getComputedStyle(document.querySelector('.main-container')).marginRight === '200px',
        null,
        { timeout: 2000 },
      )
      .catch(() => {});
    const peeked = await page.evaluate(() => {
      const wrapper = document.getElementById('sidePanelWrapper');
      return {
        peek: wrapper.classList.contains('menu-peek'),
        hidden: document.body.classList.contains('menu-hidden'),
        margin: getComputedStyle(document.querySelector('.main-container')).marginRight,
      };
    });
    check(
      `side menu reveals when entered from the ${edge}`,
      peeked.peek && !peeked.hidden && peeked.margin === '200px',
      JSON.stringify(peeked),
    );
    await page.mouse.move(vp.width / 2, y);
    await page
      .waitForFunction(
        () =>
          document.body.classList.contains('menu-hidden') &&
          getComputedStyle(document.querySelector('.main-container')).marginRight === '0px',
        null,
        { timeout: 2000 },
      )
      .catch(() => {});
    const closed = await page.evaluate(() => {
      const wrapper = document.getElementById('sidePanelWrapper');
      return {
        peek: wrapper.classList.contains('menu-peek'),
        hidden: document.body.classList.contains('menu-hidden'),
        margin: getComputedStyle(document.querySelector('.main-container')).marginRight,
        panelLeft: Math.round(wrapper.querySelector('.side-panel').getBoundingClientRect().left),
      };
    });
    check(
      `quitting the side menu at the ${edge} recenters the game area`,
      !closed.peek && closed.hidden && closed.margin === '0px' && closed.panelLeft >= vp.width,
      JSON.stringify(closed),
    );
  }
  check('shadows are always on', menu.shadows === true);
  check('board shows the original click prompt', JSON.stringify(menu.message) === JSON.stringify(['Click on a tile.']), JSON.stringify(menu));
  const backgroundDefault = await page.evaluate(() => ({
    select: document.getElementById('backgroundSelect').value,
    renderer: window.__shanghai.renderer.background,
  }));
  check(
    'Tiger is the default background',
    backgroundDefault.select === 'tiger' && backgroundDefault.renderer === 'tiger',
    JSON.stringify(backgroundDefault),
  );
  await page.mouse.move(1388, 450);
  await page.waitForTimeout(350);
  const menuHover = await page.evaluate(() => getComputedStyle(document.querySelector('.side-panel')).transform);
  check('hovering the right edge reveals the menu', menuHover === 'none' || menuHover === 'matrix(1, 0, 0, 1, 0, 0)', menuHover);
  await page.mouse.move(20, 20);
  await page.waitForTimeout(250);
  await page.screenshot({ path: 'tests/shot-board.png' });

  // The autosave timer runs while playing, but an untouched board must not
  // leave a save behind.
  await page.waitForTimeout(1200);
  check(
    'untouched board is not saved',
    (await page.evaluate(() => localStorage.getItem('shanghai2-save-v1'))) === null,
  );

  // Remove a pair through the engine and make sure the UI updates.
  const after = await page.evaluate(() => {
    const g = window.__shanghai.game;
    const [a, b] = g.findMoves()[0];
    g.pick(a);
    g.pick(b);
    const armed = g.pairReady && g.remaining === 144;
    g.confirmPair();
    return { remaining: g.remaining, hist: g.history.length, armed };
  });
  check('pair selection arms Remove', after.armed === true, JSON.stringify(after));
  check('pair removal updates state', after.remaining === 142 && after.hist === 1, JSON.stringify(after));

  // Undo via the menu button (the panel is auto-hidden, so invoke the
  // original control directly).
  await page.evaluate(() => document.getElementById('undoBtn').click());
  const undone = await page.evaluate(() => window.__shanghai.game.remaining);
  check('undo button restores tiles', undone === 144, String(undone));

  // Click a free pair through the canvas; verifies hit-testing vs. rendering.
  const points = await page.evaluate(() => {
    const g = window.__shanghai.game;
    const pairs = g.findMoves().sort((p, q) => {
      const pl = Math.min(g.levelOf(p[0]), g.levelOf(p[1]));
      const ql = Math.min(g.levelOf(q[0]), g.levelOf(q[1]));
      return ql - pl;
    });
    const [a, b] = pairs[0];
    return [window.__shanghai.tilePoint(a), window.__shanghai.tilePoint(b)];
  });
  const boardBox = await page.locator('#gameCanvas').boundingBox();
  const sx = boardBox.width / 640;
  const sy = boardBox.height / 441;
  await page.mouse.click(boardBox.x + points[0].x * sx, boardBox.y + points[0].y * sy);
  await page.mouse.click(boardBox.x + points[1].x * sx, boardBox.y + points[1].y * sy);
  const armed = await page.evaluate(() => window.__shanghai.game.pairReady);
  check('canvas selection arms Remove', armed === true, String(armed));
  const enabledStyle = await page.evaluate(() => {
    const s = getComputedStyle(document.getElementById('boardRemoveBtn'));
    return { color: s.color, background: s.backgroundColor };
  });
  check(
    'enabled board button uses the captured palette',
    enabledStyle.color === 'rgb(58, 57, 58)' &&
      enabledStyle.background === 'rgb(231, 228, 230)',
    JSON.stringify(enabledStyle),
  );
  const cyan = await page.evaluate(() => {
    const c = document.querySelector('#gameCanvas');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let face = 0;
    let side = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i] === 162 && d[i + 1] === 231 && d[i + 2] === 252) face++;
      if (d[i] === 80 && d[i + 1] === 176 && d[i + 2] === 214) side++;
    }
    return { face, side };
  });
  check('selection uses the material cyan face highlight', cyan.face > 100, JSON.stringify(cyan));
  const sprite = await page.evaluate(() => {
    const c = window.__shanghai.renderer.selectedSprite(0);
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let face = 0;
    let side = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i] === 162 && d[i + 1] === 231 && d[i + 2] === 252) face++;
      if (d[i] === 80 && d[i + 1] === 176 && d[i + 2] === 214) side++;
    }
    return { face, side };
  });
  check('selection sprite uses the blue lower side highlight', sprite.side > 20, JSON.stringify(sprite));
  const seasonArt = await page.evaluate(() => {
    const sprite = window.__shanghai.renderer.selectedSprite(35);
    const ctx = sprite.getContext('2d');
    const d = ctx.getImageData(8, 2, 40, 50).data;
    let blue = 0;
    let periwinkle = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i] === 80 && d[i + 1] === 176 && d[i + 2] === 214) blue += 1;
      if (d[i] === 105 && d[i + 1] === 122 && d[i + 2] === 247) periwinkle += 1;
    }
    return { blue, periwinkle };
  });
  check(
    'selected season faces use the recovered recolor palette',
    seasonArt.blue > 100 && seasonArt.periwinkle > 50,
    JSON.stringify(seasonArt),
  );

  await page.locator('#boardRemoveBtn').click();
  const clicked = await page.evaluate(() => window.__shanghai.game.remaining);
  check('Remove button removes the selected pair', clicked === 142, String(clicked));
  await page.evaluate(() => document.getElementById('undoBtn').click());

  // Double-clicking the second tile removes the pair directly.
  const points2 = await page.evaluate(() => {
    const g = window.__shanghai.game;
    const [a, b] = g.findMoves()[0];
    return [window.__shanghai.tilePoint(a), window.__shanghai.tilePoint(b)];
  });
  await page.mouse.click(boardBox.x + points2[0].x * sx, boardBox.y + points2[0].y * sy);
  await page.mouse.dblclick(boardBox.x + points2[1].x * sx, boardBox.y + points2[1].y * sy);
  await page.waitForTimeout(60);
  const doubled = await page.evaluate(() => window.__shanghai.game.remaining);
  check('double-click on second tile removes the pair', doubled === 142, String(doubled));
  await page.evaluate(() => document.getElementById('undoBtn').click());

  // Dialogs.
  await page.evaluate(() => document.getElementById('aboutBtn').click());
  check('about dialog opens', await page.locator('#dialogOverlay').isVisible());
  const about = await page.evaluate(() => {
    const win = document.getElementById('dialogWindow').getBoundingClientRect();
    const body = document.getElementById('dialogBody').getBoundingClientRect();
    const credits = document.querySelector('.about-credits').getBoundingClientRect();
    return {
      body: document.getElementById('dialogBody').innerText,
      titleBar: getComputedStyle(document.querySelector('#dialogWindow .title-bar')).display,
      footerHidden: document.getElementById('dialogFooter').hidden,
      width: Math.round(win.width),
      height: Math.round(win.height),
      creditLines: document.querySelectorAll('.about-credits p').length,
      creditsFit: credits.bottom <= body.bottom,
    };
  });
  check(
    'About uses the original logo, version and credits layout',
    about.body.includes('Version 2.0') &&
      about.body.includes('Designed and programmed by Brodie Lockard') &&
      about.body.includes('Copyright 1986, 1989 Activision, Inc.') &&
      !about.body.includes('Accurate browser port') &&
      about.titleBar === 'none' &&
      about.footerHidden &&
      about.width === 306 &&
      about.height === 201 &&
      about.creditLines === 7 &&
      about.creditsFit,
    JSON.stringify(about),
  );
  await page.waitForTimeout(250);
  const dialogChrome = await page.evaluate(() => {
    const win = document.getElementById('dialogWindow');
    const wr = win.getBoundingClientRect();
    const cr = document.getElementById('gameCanvas').getBoundingClientRect();
    const before = getComputedStyle(win, '::before');
    return {
      boxShadow: getComputedStyle(win).boxShadow,
      bevel: before.borderTopColor,
      winCx: wr.left + wr.width / 2,
      winCy: wr.top + wr.height / 2,
      canvasCx: cr.left + cr.width / 2,
      canvasCy: cr.top + cr.height / 2,
    };
  });
  check(
    'dialog reuses the Tetris Max window frame',
    dialogChrome.boxShadow.includes('1px 1px') && dialogChrome.bevel === 'rgb(187, 187, 187)',
    JSON.stringify(dialogChrome),
  );
  check(
    'dialog is centred in the game area',
    Math.abs(dialogChrome.winCx - dialogChrome.canvasCx) <= 1 &&
      Math.abs(dialogChrome.winCy - dialogChrome.canvasCy) <= 1,
    JSON.stringify(dialogChrome),
  );
  const dialogMenu = await page.evaluate(() => ({
    collapsed: document.getElementById('sidePanelWrapper').classList.contains('collapsed'),
  }));
  check('side menu stays open while a popup is open', dialogMenu.collapsed === false, JSON.stringify(dialogMenu));
  await page.mouse.click(10, 10);
  await page.waitForTimeout(80);
  check(
    'clicking outside a dialog closes it',
    await page.evaluate(() => document.getElementById('dialogOverlay').hidden),
  );
  await page.evaluate(() => document.getElementById('aboutBtn').click());
  await page.waitForTimeout(80);
  await page.locator('#aboutOk').click();
  const menuAfterDialog = await page.evaluate(
    () => document.getElementById('sidePanelWrapper').classList.contains('collapsed'),
  );
  check('side menu returns to auto-hide after a popup closes', menuAfterDialog === true);
  await page.evaluate(() => {
    document.querySelector('.side-panel-scroll').scrollTop = 10000;
  });
  await page.evaluate(() => document.getElementById('guideBtn').click());
  const guideDialog = await page.evaluate(() => {
    const win = document.getElementById('dialogWindow').getBoundingClientRect();
    return {
      body: document.getElementById('dialogBody').innerText,
      titleBar: getComputedStyle(document.querySelector('#dialogWindow .title-bar')).display,
      width: Math.round(win.width),
      height: Math.round(win.height),
      radios: document.querySelectorAll('input[name="guideCat"]').length,
      tiles: document.querySelectorAll('.guide-tile').length,
      rows: document.querySelectorAll('.guide-row').length,
    };
  });
  check(
    'guide dialog uses the original category layout',
    guideDialog.body.includes('Guide to Mah-Jongg Tiles') &&
      guideDialog.body.includes('Dragons') &&
      guideDialog.body.includes('There are four of each dragon.') &&
      guideDialog.titleBar === 'none' &&
      guideDialog.width === 306 &&
      guideDialog.height === 364 &&
      guideDialog.radios === 7 &&
      guideDialog.tiles === 3 &&
      guideDialog.rows === 1,
    JSON.stringify(guideDialog),
  );
  const guideControls = await page.evaluate(async () => {
    const ok = getComputedStyle(document.getElementById('dialogOk'));
    const radio = document.querySelector('input[name="guideCat"]');
    const rs = getComputedStyle(radio);
    const img = document.querySelector('.guide-img');
    await img.decode();
    const c = document.createElement('canvas');
    c.width = 50;
    c.height = 60;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const pixel = (x, y) => Array.from(ctx.getImageData(x, y, 1, 1).data);
    const black = (p) => p[0] === 0 && p[1] === 0 && p[2] === 0 && p[3] === 255;
    const leftRows = [];
    for (let y = 0; y < 60; y += 1) if (black(pixel(0, y))) leftRows.push(y);
    const bottomCols = [];
    for (let x = 0; x < 50; x += 1) if (black(pixel(x, 59))) bottomCols.push(x);
    return {
      okBackground: ok.backgroundColor,
      okShadow: ok.boxShadow,
      radioAppearance: rs.appearance,
      radioBackground: rs.backgroundColor,
      radioShadow: rs.boxShadow,
      radioWidth: rs.width,
      top: pixel(25, 0),
      right: pixel(49, 30),
      bottom: pixel(25, 59),
      left: pixel(0, 30),
      leftRows,
      bottomCols,
    };
  });
  check(
    'dialog and radio buttons use the sidebar button style',
    guideControls.okBackground === 'rgb(221, 221, 221)' &&
      guideControls.okShadow !== 'none' &&
      guideControls.radioAppearance === 'none' &&
      guideControls.radioBackground === 'rgb(221, 221, 221)' &&
      guideControls.radioShadow !== 'none' &&
      guideControls.radioWidth === '14px',
    JSON.stringify(guideControls),
  );
  check(
    'guide tiles keep their left, right, top and bottom outlines',
    [guideControls.top, guideControls.right, guideControls.bottom, guideControls.left].every(
      (p) => p[0] === 0 && p[1] === 0 && p[2] === 0 && p[3] === 255,
    ),
    JSON.stringify(guideControls),
  );
  check(
    'guide tile outlines have the original 51px left and 41px bottom runs',
    guideControls.leftRows.length === 51 &&
      guideControls.leftRows[0] === 9 &&
      guideControls.leftRows[50] === 59 &&
      guideControls.bottomCols.length === 41 &&
      guideControls.bottomCols[0] === 0 &&
      guideControls.bottomCols[40] === 40,
    JSON.stringify({
      leftRows: guideControls.leftRows,
      bottomCols: guideControls.bottomCols,
    }),
  );
  await page.evaluate(() => {
    document.querySelector('input[name="guideCat"][value="seasons"]').click();
  });
  const guideSeasons = await page.locator('#dialogBody').innerText();
  check(
    'guide categories switch the preview and description',
    guideSeasons.includes('Spring') &&
      guideSeasons.includes('Summer') &&
      guideSeasons.includes('There is one of each season.'),
    guideSeasons,
  );
  await page.evaluate(() => {
    document.querySelector('input[name="guideCat"][value="craks"]').click();
  });
  const guideCraks = await page.evaluate(() => ({
    body: document.getElementById('dialogBody').innerText,
    tiles: document.querySelectorAll('.guide-tile').length,
    rows: document.querySelectorAll('.guide-row').length,
    okWidth: Math.round(document.getElementById('dialogOk').getBoundingClientRect().width),
  }));
  check(
    'guide shows all nine number tiles in the original two rows',
    guideCraks.body.includes('1st') &&
      guideCraks.body.includes('Crak') &&
      guideCraks.body.includes('There are four of each crak.') &&
      guideCraks.tiles === 9 &&
      guideCraks.rows === 2 &&
      guideCraks.okWidth === 60,
    JSON.stringify(guideCraks),
  );
  await page.locator('#dialogOk').click();
  // Let the side-panel close transition finish before using board coordinates.
  await page.waitForTimeout(300);

  // Invalid clicks highlight the tile for about half a second and put the
  // original message at the top right of the board.
  const invalid = await page.evaluate(() => {
    const g = window.__shanghai.game;
    const [a] = g.findMoves()[0];
    let b = 0;
    for (let s = 1; s <= 144; s += 1) {
      if (s !== a && g.present[s] && g.isFree(s) && !g.matches(a, s)) {
        b = s;
        break;
      }
    }
    if (!b) return null;
    return { a, b, p: window.__shanghai.tilePoint(b) };
  });
  if (invalid) {
    const firstPoint = await page.evaluate((a) => window.__shanghai.tilePoint(a), invalid.a);
    await page.mouse.click(boardBox.x + firstPoint.x * sx, boardBox.y + firstPoint.y * sy);
    await page.waitForTimeout(60);
    await page.mouse.click(boardBox.x + invalid.p.x * sx, boardBox.y + invalid.p.y * sy);
    await page.waitForTimeout(80);
    const flashed = await page.evaluate(() => ({
      flash: window.__shanghai.renderer.flashSlot,
      message: window.__shanghai.renderer.messageLines,
      first: window.__shanghai.game.first,
      selected: window.__shanghai.game.selState,
    }));
    check('invalid tile is highlighted', flashed.flash === invalid.b, JSON.stringify(flashed));
    check(
      'mismatch message matches the original',
      JSON.stringify(flashed.message) === JSON.stringify(["That tile doesn't", 'match the first one.']),
      JSON.stringify(flashed),
    );
    check('first tile stays selected after a mismatch', flashed.first === invalid.a && flashed.selected === 1, JSON.stringify({ flashed, invalid }));
    await page.waitForTimeout(650);
    check('invalid highlight clears after about half a second', (await page.evaluate(() => window.__shanghai.renderer.flashSlot)) === 0);
    // Clear the pending error by clicking the first tile again.
    const firstAgain = await page.evaluate((a) => window.__shanghai.tilePoint(a), invalid.a);
    await page.mouse.click(boardBox.x + firstAgain.x * sx, boardBox.y + firstAgain.y * sy);
    await page.waitForTimeout(40);
  }

  const covered = await page.evaluate(() => {
    const g = window.__shanghai.game;
    g.clearSelection();
    for (let s = 1; s <= 144; s += 1) {
      if (!g.present[s]) continue;
      const pos = g.position(s);
      if (pos >= 84 && pos <= 87) continue;
      if (g.topSlot(pos) !== s) {
        g.pick(s);
        return { error: g.lastError, slot: s };
      }
    }
    return null;
  });
  await page.waitForTimeout(80);
  const coveredMessage = await page.evaluate(() => window.__shanghai.renderer.messageLines);
  check(
    'covered tile in an ordinary stack uses the not-free message',
    covered && covered.error === 'That tile is not free.\nChoose another.' &&
      JSON.stringify(coveredMessage) === JSON.stringify(['That tile is not free.', 'Choose another.']),
    JSON.stringify({ covered, coveredMessage }),
  );

  const coveredClick = await page.evaluate(() => {
    const g = window.__shanghai.game;
    const r = window.__shanghai.renderer;
    g.clearSelection();
    r.draw(0);
    const owners = r.portMasks?.owners;
    if (!owners) return null;
    for (let slot = 1; slot <= 144; slot += 1) {
      if (!g.present[slot]) continue;
      const pos = g.position(slot);
      if (pos >= 84 && pos <= 87) continue;
      if (g.topSlot(pos) === slot) continue;
      for (let y = 0; y < 441; y += 1) {
        for (let x = 0; x < 640; x += 1) {
          if (owners.body[y * 640 + x] === slot) {
            const c = document.getElementById('gameCanvas').getBoundingClientRect();
            return {
              slot,
              x: c.x + x * (c.width / 640),
              y: c.y + y * (c.height / 441),
            };
          }
        }
      }
    }
    return null;
  });
  if (coveredClick) {
    await page.mouse.click(coveredClick.x, coveredClick.y);
    await page.waitForTimeout(80);
    const clickMessage = await page.evaluate(() => ({
      error: window.__shanghai.game.lastError,
      flash: window.__shanghai.renderer.flashSlot,
      message: window.__shanghai.renderer.messageLines,
    }));
    check(
      'clicking a partially exposed lower tile explains it is not free',
      clickMessage.error === 'That tile is not free.\nChoose another.' &&
        clickMessage.flash === coveredClick.slot &&
        JSON.stringify(clickMessage.message) ===
          JSON.stringify(['That tile is not free.', 'Choose another.']),
      JSON.stringify({ coveredClick, clickMessage }),
    );
  } else {
    check('clicking a partially exposed lower tile explains it is not free', false, 'no covered tile pixel');
  }

  const lowers = await page.evaluate(() => {
    const g = window.__shanghai.game;
    const r = window.__shanghai.renderer;
    g.clearSelection();
    r.draw(0);
    const owners = r.portMasks?.owners;
    if (!owners) return null;
    if (!g.topSlot(88)) return null;
    const out = [];
    for (let pos = 84; pos <= 87; pos += 1) {
      const slot = g.topSlot(pos);
      if (!slot) continue;
      let point = null;
      for (let y = 0; y < 441 && !point; y += 1) {
        for (let x = 0; x < 640; x += 1) {
          if (owners.body[y * 640 + x] === slot) {
            point = { x, y };
            break;
          }
        }
      }
      if (point) out.push({ pos, slot, ...point });
    }
    return out;
  });
  if (lowers && lowers.length === 4) {
    for (const lower of lowers) {
      const c = await page.locator('#gameCanvas').boundingBox();
      await page.mouse.click(
        c.x + lower.x * (c.width / 640),
        c.y + lower.y * (c.height / 441),
      );
      await page.waitForTimeout(80);
      const lowerMessage = await page.evaluate(() => ({
        error: window.__shanghai.game.lastError,
        flash: window.__shanghai.renderer.flashSlot,
        message: window.__shanghai.renderer.messageLines,
      }));
      check(
        `tile under the raised centre ${lower.pos} shows the top-tile message`,
        lowerMessage.error === 'You must remove\nthe top tile first.' &&
          lowerMessage.flash === lower.slot &&
          JSON.stringify(lowerMessage.message) ===
            JSON.stringify(['You must remove', 'the top tile first.']),
        JSON.stringify({ lower, lowerMessage }),
      );
    }
  } else {
    check(
      'all four tiles under the raised centre show the top-tile message',
      false,
      JSON.stringify(lowers),
    );
  }

  // Show All Moves: one matching type at a time, Show Next does not wrap.
  await page.evaluate(() => document.getElementById('hintBtn').click());
  await page.waitForTimeout(60);
  const hint = await page.evaluate(() => ({
    state: window.__shanghai.hint,
    message: window.__shanghai.renderer.messageLines,
    nextHidden: document.getElementById('showNextBtn').hidden,
    nextDisabled: document.getElementById('showNextBtn').disabled,
    cancelHidden: document.getElementById('cancelHintBtn').hidden,
    removeDisabled: document.getElementById('boardRemoveBtn').disabled,
  }));
  check('Show All Moves enters the type-by-type mode', hint.state.mode && hint.state.types > 0, JSON.stringify(hint));
  check('Show All Moves hides messages and disables Remove', hint.message === null && hint.removeDisabled, JSON.stringify(hint));
  check('Show All Moves shows Show Next and Cancel', !hint.nextHidden && !hint.cancelHidden, JSON.stringify(hint));
  const hintGeom = await page.evaluate(() => {
    const c = document.getElementById('gameCanvas').getBoundingClientRect();
    const sn = document.getElementById('showNextBtn').getBoundingClientRect();
    const cn = document.getElementById('cancelHintBtn').getBoundingClientRect();
    const style = getComputedStyle(document.getElementById('showNextBtn'));
    return {
      snx: (sn.x - c.x) / c.width,
      sny: (sn.y - c.y) / c.height,
      cnx: (cn.x - c.x) / c.width,
      cny: (cn.y - c.y) / c.height,
      color: style.color,
      background: style.backgroundColor,
    };
  });
  check(
    'Show Next and Cancel sit in the lower-right column',
    Math.abs(hintGeom.snx - 0.83) < 0.002 &&
      Math.abs(hintGeom.sny - 0.68) < 0.002 &&
      Math.abs(hintGeom.cnx - 0.83) < 0.002 &&
      Math.abs(hintGeom.cny - 0.75) < 0.002,
    JSON.stringify(hintGeom),
  );
  check(
    'Show Next and Cancel use the captured button palette',
    hintGeom.color === 'rgb(58, 57, 58)' &&
      hintGeom.background === 'rgb(231, 228, 230)',
    JSON.stringify(hintGeom),
  );
  const firstType = hint.state.index;
  if (hint.state.types > 1) {
    await page.locator('#showNextBtn').click();
    const next = await page.evaluate(() => window.__shanghai.hint);
    check('Show Next advances to the next type', next.index === firstType + 1, JSON.stringify(next));
  }
  let advances = 0;
  while (!(await page.locator('#showNextBtn').isDisabled()) && advances < 20) {
    await page.locator('#showNextBtn').click();
    advances += 1;
  }
  const last = await page.evaluate(() => window.__shanghai.hint);
  check('Show Next stops on the last type without looping', last.index === last.types - 1, JSON.stringify(last));
  check('Show Next is disabled on the last type', await page.locator('#showNextBtn').isDisabled());
  check('Cancel remains enabled on the last type', await page.locator('#cancelHintBtn').isEnabled());
  await page.waitForTimeout(1200);
  check('Show All Moves does not auto-advance', (await page.evaluate(() => window.__shanghai.hint.index)) === last.index);
  await page.locator('#cancelHintBtn').click();
  const cancelled = await page.evaluate(() => ({
    state: window.__shanghai.hint,
    message: window.__shanghai.renderer.messageLines,
    nextHidden: document.getElementById('showNextBtn').hidden,
  }));
  check('Cancel leaves Show All Moves', !cancelled.state.mode && cancelled.nextHidden, JSON.stringify(cancelled));
  check('Cancel restores the click prompt', JSON.stringify(cancelled.message) === JSON.stringify(['Click on a tile.']), JSON.stringify(cancelled));

  // Save/resume.
  await page.evaluate(() => {
    const g = window.__shanghai.game;
    g.clearSelection();
    const [a, b] = g.findMoves()[0];
    g.pick(a);
    g.pick(b);
    g.confirmPair();
  });
  await page.evaluate(() => window.dispatchEvent(new Event('beforeunload')));
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__shanghai?.game, null, { timeout: 5000 });
  const restored = await page.evaluate(() => ({
    remaining: window.__shanghai.game.remaining,
    paused: window.__shanghai.game.paused,
    showTitle: window.__shanghai.renderer.showTitle,
    removeHidden: document.getElementById('boardControls').hidden,
    musicPlayed: window.__shanghai.sound.musicPlayed,
    musicPlaying: window.__shanghai.sound.musicPlaying,
  }));
  check(
    'save/resume resumes directly without the welcome screen',
    restored.remaining === 142 &&
      restored.paused === false &&
      restored.showTitle === false &&
      restored.removeHidden === false,
    JSON.stringify(restored),
  );
  check(
    'restored game does not autoplay music',
    restored.musicPlayed === false && restored.musicPlaying === false,
    JSON.stringify(restored),
  );

  // Remove button geometry stays locked to the canvas at any zoom.
  for (const [w, h] of [[1000, 700], [800, 600]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(250);
    const geom = await page.evaluate(() => {
      const c = document.getElementById('gameCanvas').getBoundingClientRect();
      const b = document.getElementById('boardRemoveBtn').getBoundingClientRect();
      return {
        x: (b.x - c.x) / c.width,
        y: (b.y - c.y) / c.height,
        w: b.width / c.width,
        h: b.height / c.height,
        ratio: c.width / c.height,
      };
    });
    check(
      `Remove button tracks the board at ${w}x${h}`,
      Math.abs(geom.x - 20 / 640) < 0.002 &&
        Math.abs(geom.y - 84 / 441) < 0.002 &&
        Math.abs(geom.w - 70 / 640) < 0.002 &&
        Math.abs(geom.h - 20 / 441) < 0.002 &&
        Math.abs(geom.ratio - 640 / 441) < 1e-9,
      JSON.stringify(geom),
    );
  }

  // The menu opening changes the available width.  The board may get smaller,
  // but it must keep the 640:441 ratio and the controls must follow it.
  await page.setViewportSize({ width: 800, height: 600 });
  await page.mouse.move(10, 10);
  await page.waitForTimeout(300);
  await page.mouse.move(790, 300);
  await page.waitForTimeout(400);
  const openGeom = await page.evaluate(() => {
    const c = document.getElementById('gameCanvas').getBoundingClientRect();
    const b = document.getElementById('boardRemoveBtn').getBoundingClientRect();
    return {
      x: (b.x - c.x) / c.width,
      y: (b.y - c.y) / c.height,
      w: b.width / c.width,
      h: b.height / c.height,
      ratio: c.width / c.height,
    };
  });
  check(
    'menu hover keeps the board aspect and control geometry',
    Math.abs(openGeom.x - 20 / 640) < 0.002 &&
      Math.abs(openGeom.y - 84 / 441) < 0.002 &&
      Math.abs(openGeom.w - 70 / 640) < 0.002 &&
      Math.abs(openGeom.h - 20 / 441) < 0.002 &&
      Math.abs(openGeom.ratio - 640 / 441) < 1e-9,
    JSON.stringify(openGeom),
  );
  await page.mouse.move(10, 10);
  await page.waitForTimeout(300);

  // Challenge setup and match summary.
  await page.evaluate(() => {
    const sel = document.getElementById('modeSelect');
    sel.value = 'challenge';
    sel.dispatchEvent(new Event('change'));
    document.getElementById('startBtn').click();
  });
  await page.waitForSelector('#challengePlay', { timeout: 5000 });
  const challengeSetup = await page.evaluate(() => {
    const radio = getComputedStyle(document.querySelector('input[name="challengeSeconds"]'));
    return {
      title: document.getElementById('dialogTitle').textContent,
      body: document.getElementById('dialogBody').innerText,
      titleBar: getComputedStyle(document.querySelector('#dialogWindow .title-bar')).display,
      closeHidden: document.getElementById('dialogClose').hidden,
      primary: document.getElementById('challengePlay').classList.contains('primary'),
      quitHidden: document.getElementById('quitBtn').hidden,
      quitLabel: document.getElementById('quitBtn').textContent,
      startHidden: document.getElementById('startBtn').hidden,
      radioAppearance: radio.appearance,
      radioWidth: radio.width,
      radioBackground: radio.backgroundColor,
      radioShadow: radio.boxShadow,
    };
  });
  check(
    'challenge opens its time-limit and player-name setup',
    challengeSetup.title === 'Challenge' &&
      challengeSetup.body.includes('60 seconds') &&
      challengeSetup.body.includes('10 seconds') &&
      challengeSetup.body.includes('Player #1') &&
      challengeSetup.body.includes('Player #2') &&
      challengeSetup.titleBar === 'none' &&
      challengeSetup.closeHidden &&
      challengeSetup.primary &&
      challengeSetup.quitHidden &&
      challengeSetup.quitLabel === 'Quit' &&
      challengeSetup.startHidden === false &&
      challengeSetup.radioAppearance === 'none' &&
      challengeSetup.radioWidth === '14px' &&
      challengeSetup.radioBackground === 'rgb(221, 221, 221)' &&
      challengeSetup.radioShadow !== 'none',
    JSON.stringify(challengeSetup),
  );
  await page.evaluate(() => {
    document.querySelector('input[name="challengeSeconds"][value="10"]').checked = true;
    document.getElementById('challengeP1').value = 'Alice';
    document.getElementById('challengeP2').value = 'Bob';
    document.getElementById('challengePlay').click();
  });
  await page.waitForFunction(() => window.__shanghai.game?.mode === 'challenge', null, {
    timeout: 5000,
  });
  await page.waitForTimeout(150);
  const challengeStarted = await page.evaluate(() => {
    const g = window.__shanghai.game;
    const c = document.getElementById('gameCanvas');
    const d = c.getContext('2d').getImageData(470, 72, 130, 38).data;
    let ink = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i] < 80 && d[i + 1] < 80 && d[i + 2] < 80) ink += 1;
    }
    return {
      players: g.players,
      turnSeconds: g.turnSeconds,
      turnLeft: g.turnLeft,
      message: window.__shanghai.renderer.messageLines,
      quitHidden: document.getElementById('quitBtn').hidden,
      quitLabel: document.getElementById('quitBtn').textContent,
      quitPrimary: document.getElementById('quitBtn').classList.contains('primary'),
      startHidden: document.getElementById('startBtn').hidden,
      ink,
    };
  });
  check(
    'challenge starts with the setup names and turn clock',
    challengeStarted.players[0] === 'Alice' &&
      challengeStarted.players[1] === 'Bob' &&
      challengeStarted.turnSeconds === 10 &&
      challengeStarted.turnLeft > 0 &&
      challengeStarted.message === null &&
      challengeStarted.quitHidden === false &&
      challengeStarted.quitLabel === 'Quit Challenge' &&
      challengeStarted.quitPrimary &&
      challengeStarted.startHidden === true,
    JSON.stringify(challengeStarted),
  );
  check(
    'challenge HUD draws player scores and remaining time',
    challengeStarted.ink > 20,
    String(challengeStarted.ink),
  );
  await page.evaluate(() => {
    const g = window.__shanghai.game;
    const [a, b] = g.findMoves()[0];
    g.pick(a);
    g.pick(b);
    g.confirmPair();
  });
  await page.waitForTimeout(100);
  const challengeScore = await page.evaluate(() => window.__shanghai.game.scores.slice());
  check(
    'challenge awards a point to the player who removed the pair',
    challengeScore[0] === 1 && challengeScore[1] === 0,
    JSON.stringify(challengeScore),
  );
  await page.evaluate(() => {
    const g = window.__shanghai.game;
    for (let i = 0; i < 4; i += 1) g.tick(10.2);
  });
  await page.waitForSelector('#dialogOk', { timeout: 5000 });
  await page.waitForFunction(
    () => document.getElementById('dialogTitle').textContent === 'Challenge Results',
    null,
    { timeout: 5000 },
  );
  const challengeResult = await page.evaluate(() => ({
    body: document.getElementById('dialogBody').innerText,
    titleBar: getComputedStyle(document.querySelector('#dialogWindow .title-bar')).display,
    closeHidden: document.getElementById('dialogClose').hidden,
    menuOpen: !document.getElementById('sidePanelWrapper').classList.contains('collapsed'),
    quitHidden: document.getElementById('quitBtn').hidden,
    quitLabel: document.getElementById('quitBtn').textContent,
  }));
  check(
    'challenge match ends with the original summary',
    challengeResult.body.includes('Alice wins, with a score of 1!') &&
      challengeResult.body.includes('Alice: 1') &&
      challengeResult.body.includes('Bob: 0') &&
      challengeResult.body.includes('Four passes in a row!') &&
      challengeResult.titleBar === 'none' &&
      challengeResult.closeHidden &&
      challengeResult.menuOpen &&
      challengeResult.quitHidden === false &&
      challengeResult.quitLabel === 'Quit Challenge',
    JSON.stringify(challengeResult),
  );
  await page.locator('#dialogOk').click();
  await page.waitForTimeout(150);
  const challengeOver = await page.evaluate(() => ({
    over: window.__shanghai.game.over,
    showTitle: window.__shanghai.renderer.showTitle,
  }));
  check(
    'challenge summary keeps the finished board',
    challengeOver.over === true && challengeOver.showTitle === false,
    JSON.stringify(challengeOver),
  );
  await page.evaluate(() => document.getElementById('quitBtn').click());
  await page.waitForTimeout(150);
  const afterChallengeQuit = await page.evaluate(() => ({
    game: !!window.__shanghai.game,
    showTitle: window.__shanghai.renderer.showTitle,
    quitHidden: document.getElementById('quitBtn').hidden,
    quitLabel: document.getElementById('quitBtn').textContent,
    startHidden: document.getElementById('startBtn').hidden,
  }));
  check(
    'Quit Challenge returns to the welcome screen and hides Quit',
    !afterChallengeQuit.game &&
      afterChallengeQuit.showTitle &&
      afterChallengeQuit.quitHidden &&
      afterChallengeQuit.quitLabel === 'Quit' &&
      afterChallengeQuit.startHidden === false,
    JSON.stringify(afterChallengeQuit),
  );

  // Quitting an in-progress challenge shows its result window.
  await page.evaluate(() => {
    const sel = document.getElementById('modeSelect');
    sel.value = 'challenge';
    sel.dispatchEvent(new Event('change'));
    document.getElementById('startBtn').click();
  });
  await page.waitForSelector('#challengePlay', { timeout: 5000 });
  await page.evaluate(() => document.getElementById('challengePlay').click());
  await page.waitForFunction(() => window.__shanghai.game?.mode === 'challenge', null, {
    timeout: 5000,
  });
  await page.waitForTimeout(100);
  // Quit must still work through an open sidebar dialog (the overlay normally
  // intercepts the click).  This mirrors the About-then-Quit workaround.
  await page.evaluate(() => document.getElementById('aboutBtn').click());
  await page.waitForTimeout(100);
  const quitBox = await page.evaluate(() =>
    document.getElementById('quitBtn').getBoundingClientRect().toJSON(),
  );
  await page.mouse.click(quitBox.left + quitBox.width / 2, quitBox.top + quitBox.height / 2);
  await page.waitForSelector('#dialogOk', { timeout: 5000 });
  const challengeQuitResult = await page.evaluate(() => ({
    title: document.getElementById('dialogTitle').textContent,
    body: document.getElementById('dialogBody').innerText,
    titleBar: getComputedStyle(document.querySelector('#dialogWindow .title-bar')).display,
    closeHidden: document.getElementById('dialogClose').hidden,
    game: !!window.__shanghai.game,
    showTitle: window.__shanghai.renderer.showTitle,
    startHidden: document.getElementById('startBtn').hidden,
    quitHidden: document.getElementById('quitBtn').hidden,
  }));
  check(
    'Quit Challenge shows the result window before returning to the welcome screen',
    challengeQuitResult.title === 'Challenge Results' &&
      challengeQuitResult.body.includes("It's a tie! You both scored 0.") &&
      !challengeQuitResult.body.includes('Four passes') &&
      challengeQuitResult.titleBar === 'none' &&
      challengeQuitResult.closeHidden &&
      challengeQuitResult.game === false &&
      challengeQuitResult.showTitle &&
      challengeQuitResult.startHidden === false &&
      challengeQuitResult.quitHidden,
    JSON.stringify(challengeQuitResult),
  );
  await page.locator('#dialogOk').click();
  await page.waitForTimeout(100);
  const afterChallengeQuitResult = await page.evaluate(() => ({
    game: !!window.__shanghai.game,
    showTitle: window.__shanghai.renderer.showTitle,
    startHidden: document.getElementById('startBtn').hidden,
    quitHidden: document.getElementById('quitBtn').hidden,
  }));
  check(
    'Challenge quit result OK leaves the welcome screen with Begin shown',
    !afterChallengeQuitResult.game &&
      afterChallengeQuitResult.showTitle &&
      afterChallengeQuitResult.startHidden === false &&
      afterChallengeQuitResult.quitHidden,
    JSON.stringify(afterChallengeQuitResult),
  );

  // Tournament setup, scoreboard, same-board replay and results.
  await page.evaluate(() => localStorage.removeItem('shanghai2-tournament-v1'));
  await page.evaluate(() => {
    const sel = document.getElementById('modeSelect');
    sel.value = 'tournament';
    sel.dispatchEvent(new Event('change'));
    document.getElementById('startBtn').click();
  });
  await page.waitForSelector('#tourSetup', { timeout: 5000 });
  const tournamentSetup = await page.evaluate(() => {
    const radio = getComputedStyle(document.querySelector('input[name="tourLimit"]'));
    return {
      title: document.getElementById('dialogTitle').textContent,
      body: document.getElementById('dialogBody').innerText,
      titleBar: getComputedStyle(document.querySelector('#dialogWindow .title-bar')).display,
      closeHidden: document.getElementById('dialogClose').hidden,
      primary: document.getElementById('tourSetup').classList.contains('primary'),
      radioAppearance: radio.appearance,
      radioWidth: radio.width,
      radioBackground: radio.backgroundColor,
      radioShadow: radio.boxShadow,
    };
  });
  check(
    'tournament opens its limit setup on first use',
    tournamentSetup.title === 'Tournament Setup' &&
      tournamentSetup.body.includes('No limit') &&
      tournamentSetup.body.includes('20 minutes') &&
      tournamentSetup.body.includes('5 minutes') &&
      tournamentSetup.titleBar === 'none' &&
      tournamentSetup.closeHidden &&
      tournamentSetup.primary &&
      tournamentSetup.radioAppearance === 'none' &&
      tournamentSetup.radioWidth === '14px' &&
      tournamentSetup.radioBackground === 'rgb(221, 221, 221)' &&
      tournamentSetup.radioShadow !== 'none',
    JSON.stringify(tournamentSetup),
  );
  await page.evaluate(() => {
    document.querySelector('input[name="tourLimit"][value="300"]').checked = true;
    document.getElementById('tourSetup').click();
  });
  await page.waitForSelector('#tourPlay', { timeout: 5000 });
  const tournamentScoreboard = await page.evaluate(() => {
    const input = document.getElementById('tourName');
    return {
      title: document.getElementById('dialogTitle').textContent,
      body: document.getElementById('dialogBody').innerText,
      titleBar: getComputedStyle(document.querySelector('#dialogWindow .title-bar')).display,
      closeHidden: document.getElementById('dialogClose').hidden,
      primary: document.getElementById('tourPlay').classList.contains('primary'),
      name: input.value,
      focused: document.activeElement === input,
      selectionStart: input.selectionStart,
      selectionEnd: input.selectionEnd,
    };
  });
  check(
    'tournament setup leads to the scoreboard with its time limit',
    tournamentScoreboard.title === 'Tournament Scoreboard' &&
      tournamentScoreboard.body.includes('No one has played this tournament.') &&
      tournamentScoreboard.body.includes('(Time Limit: 5 minutes)') &&
      tournamentScoreboard.titleBar === 'none' &&
      tournamentScoreboard.closeHidden &&
      tournamentScoreboard.primary &&
      tournamentScoreboard.name === 'Player 1' &&
      tournamentScoreboard.focused &&
      tournamentScoreboard.selectionStart === 0 &&
      tournamentScoreboard.selectionEnd === 8,
    JSON.stringify(tournamentScoreboard),
  );
  await page.evaluate(() => {
    document.getElementById('tourName').value = 'Tester';
    document.getElementById('tourPlay').click();
  });
  await page.waitForFunction(() => window.__shanghai.game?.mode === 'tournament', null, {
    timeout: 5000,
  });
  await page.waitForTimeout(150);
  const tournamentStarted = await page.evaluate(() => {
    const g = window.__shanghai.game;
    const c = document.getElementById('gameCanvas');
    const d = c.getContext('2d').getImageData(520, 315, 120, 35).data;
    let ink = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i] < 80 && d[i + 1] < 80 && d[i + 2] < 80) ink += 1;
    }
    return {
      timeLimit: g.timeLimit,
      seed: g.seed,
      player: g.players[0],
      quitHidden: document.getElementById('quitBtn').hidden,
      quitLabel: document.getElementById('quitBtn').textContent,
      quitPrimary: document.getElementById('quitBtn').classList.contains('primary'),
      startHidden: document.getElementById('startBtn').hidden,
      ink,
    };
  });
  check(
    'tournament starts on its saved board and limit',
    tournamentStarted.timeLimit === 300 &&
      tournamentStarted.player === 'Tester' &&
      tournamentStarted.quitHidden === false &&
      tournamentStarted.quitLabel === 'Quit Tournament' &&
      tournamentStarted.quitPrimary &&
      tournamentStarted.startHidden === true,
    JSON.stringify(tournamentStarted),
  );
  check(
    'tournament clock is drawn at the lower right',
    tournamentStarted.ink > 10,
    String(tournamentStarted.ink),
  );
  await page.evaluate(() => {
    const g = window.__shanghai.game;
    const [a, b] = g.findMoves()[0];
    g.pick(a);
    g.pick(b);
    g.confirmPair();
    g.tick(301);
  });
  await page.waitForSelector('#tourResultOk', { timeout: 5000 });
  const tournamentResult = await page.evaluate(() => ({
    title: document.getElementById('dialogTitle').textContent,
    body: document.getElementById('dialogBody').innerText,
    titleBar: getComputedStyle(document.querySelector('#dialogWindow .title-bar')).display,
    closeHidden: document.getElementById('dialogClose').hidden,
    game: !!window.__shanghai.game,
    showTitle: window.__shanghai.renderer.showTitle,
    startHidden: document.getElementById('startBtn').hidden,
    quitHidden: document.getElementById('quitBtn').hidden,
    quitLabel: document.getElementById('quitBtn').textContent,
  }));
  check(
    'tournament time limit ends with a placement summary',
    tournamentResult.title === 'Tournament Results' &&
      tournamentResult.body.includes('1st place') &&
      tournamentResult.body.includes('score of 2') &&
      tournamentResult.body.includes('Time limit reached.') &&
      tournamentResult.titleBar === 'none' &&
      tournamentResult.closeHidden &&
      tournamentResult.game === false &&
      tournamentResult.showTitle &&
      tournamentResult.startHidden === false &&
      tournamentResult.quitHidden &&
      tournamentResult.quitLabel === 'Quit',
    JSON.stringify(tournamentResult),
  );
  await page.locator('#tourResultOk').click();
  await page.waitForSelector('#tourPlay', { timeout: 5000 });
  const updatedScoreboard = await page.evaluate(() => {
    const input = document.getElementById('tourName');
    return {
      body: document.getElementById('dialogBody').innerText,
      saved: localStorage.getItem('shanghai2-tournament-v1'),
      name: input.value,
      focused: document.activeElement === input,
      selectionStart: input.selectionStart,
      selectionEnd: input.selectionEnd,
    };
  });
  check(
    'tournament scoreboard records the finished run',
    updatedScoreboard.body.includes('Tester') &&
      updatedScoreboard.body.includes('2') &&
      !!updatedScoreboard.saved &&
      updatedScoreboard.name === 'Player 2' &&
      updatedScoreboard.focused &&
      updatedScoreboard.selectionStart === 0 &&
      updatedScoreboard.selectionEnd === 8,
    JSON.stringify(updatedScoreboard),
  );
  await page.locator('#tourCancel').click();
  await page.waitForTimeout(100);
  const afterTournamentScoreboard = await page.evaluate(() => ({
    game: !!window.__shanghai.game,
    showTitle: window.__shanghai.renderer.showTitle,
    startHidden: document.getElementById('startBtn').hidden,
    quitHidden: document.getElementById('quitBtn').hidden,
    quitLabel: document.getElementById('quitBtn').textContent,
  }));
  check(
    'closing the tournament scoreboard returns to a welcome screen ready for the next player',
    !afterTournamentScoreboard.game &&
      afterTournamentScoreboard.showTitle &&
      afterTournamentScoreboard.startHidden === false &&
      afterTournamentScoreboard.quitHidden &&
      afterTournamentScoreboard.quitLabel === 'Quit',
    JSON.stringify(afterTournamentScoreboard),
  );

  await page.evaluate(() => {
    const sel = document.getElementById('modeSelect');
    sel.value = 'tournament';
    sel.dispatchEvent(new Event('change'));
    document.getElementById('startBtn').click();
  });
  await page.waitForSelector('#tourPlay', { timeout: 5000 });
  await page.evaluate(() => {
    document.getElementById('tourName').value = 'Second';
    document.getElementById('tourPlay').click();
  });
  await page.waitForFunction(() => window.__shanghai.game?.mode === 'tournament', null, {
    timeout: 5000,
  });
  const replaySeed = await page.evaluate(() => window.__shanghai.game.seed);
  check(
    'Tournament Play reuses the same board for every player',
    replaySeed === tournamentStarted.seed,
    JSON.stringify({ first: tournamentStarted.seed, replay: replaySeed }),
  );
  // Quit must work even while another modal window is open and the dimming
  // overlay is the pointer target.
  await page.evaluate(() => document.getElementById('aboutBtn').click());
  await page.waitForFunction(
    () => document.getElementById('dialogTitle').textContent === 'About Shanghai 2.0',
    null,
    { timeout: 5000 },
  );
  const quitButton = await page.locator('#quitBtn').boundingBox();
  await page.mouse.click(
    quitButton.x + quitButton.width / 2,
    quitButton.y + quitButton.height / 2,
  );
  await page.waitForSelector('#tourResultOk', { timeout: 5000 });
  const tournamentQuitResult = await page.evaluate(() => ({
    title: document.getElementById('dialogTitle').textContent,
    body: document.getElementById('dialogBody').innerText,
    titleBar: getComputedStyle(document.querySelector('#dialogWindow .title-bar')).display,
    closeHidden: document.getElementById('dialogClose').hidden,
    game: !!window.__shanghai.game,
    startHidden: document.getElementById('startBtn').hidden,
    quitHidden: document.getElementById('quitBtn').hidden,
  }));
  check(
    'Quit Tournament shows a results window before the scoreboard',
    tournamentQuitResult.title === 'Tournament Results' &&
      tournamentQuitResult.body.includes('2nd place') &&
      tournamentQuitResult.body.includes('The top score so far in this tournament is 2.') &&
      !tournamentQuitResult.body.includes('No more moves') &&
      !tournamentQuitResult.body.includes('Time limit') &&
      tournamentQuitResult.titleBar === 'none' &&
      tournamentQuitResult.closeHidden &&
      tournamentQuitResult.game === false &&
      tournamentQuitResult.startHidden === false &&
      tournamentQuitResult.quitHidden,
    JSON.stringify(tournamentQuitResult),
  );
  await page.locator('#tourResultOk').click();
  await page.waitForSelector('#tourPlay', { timeout: 5000 });
  const afterTournamentQuit = await page.evaluate(() => ({
    game: !!window.__shanghai.game,
    title: document.getElementById('dialogTitle').textContent,
    body: document.getElementById('dialogBody').innerText,
    quitHidden: document.getElementById('quitBtn').hidden,
    quitLabel: document.getElementById('quitBtn').textContent,
    startHidden: document.getElementById('startBtn').hidden,
  }));
  check(
    'Quit Tournament ends the player, records the score and shows the scoreboard',
    !afterTournamentQuit.game &&
      afterTournamentQuit.title === 'Tournament Scoreboard' &&
      afterTournamentQuit.body.includes('Tester') &&
      afterTournamentQuit.body.includes('Second') &&
      afterTournamentQuit.quitHidden &&
      afterTournamentQuit.quitLabel === 'Quit' &&
      afterTournamentQuit.startHidden === false,
    JSON.stringify(afterTournamentQuit),
  );
  await page.locator('#tourCancel').click();
  await page.waitForTimeout(100);
  const afterTournamentCancel = await page.evaluate(() => ({
    game: !!window.__shanghai.game,
    showTitle: window.__shanghai.renderer.showTitle,
    startHidden: document.getElementById('startBtn').hidden,
    quitHidden: document.getElementById('quitBtn').hidden,
    quitLabel: document.getElementById('quitBtn').textContent,
  }));
  check(
    'closing the tournament scoreboard returns to the welcome screen',
    !afterTournamentCancel.game &&
      afterTournamentCancel.showTitle &&
      afterTournamentCancel.startHidden === false &&
      afterTournamentCancel.quitHidden &&
      afterTournamentCancel.quitLabel === 'Quit',
    JSON.stringify(afterTournamentCancel),
  );

  // About / Guide / How to Play / Strategy / Rules information windows.
  await page.evaluate(() => document.getElementById('helpBtn').click());
  await page.waitForTimeout(80);
  const help1 = await page.evaluate(() => {
    const win = document.getElementById('dialogWindow').getBoundingClientRect();
    return {
      body: document.getElementById('dialogBody').innerText,
      moreDisabled: document.getElementById('infoMore').disabled,
      titleBar: getComputedStyle(document.querySelector('#dialogWindow .title-bar')).display,
      width: Math.round(win.width),
      height: Math.round(win.height),
    };
  });
  check(
    'How to Play uses the paged original layout',
    help1.body.includes('How to play Shanghai') &&
      help1.body.includes('Shanghai is a game of strategy') &&
      help1.titleBar === 'none' &&
      help1.moreDisabled === false &&
      help1.width === 431 &&
      help1.height === 304,
    JSON.stringify(help1),
  );
  await page.locator('#infoMore').click();
  await page.waitForTimeout(60);
  const help2 = await page.locator('#dialogBody').innerText();
  check(
    'How to Play More advances the text',
    help2 !== help1.body && help2.startsWith('How to play Shanghai') &&
      help2.includes('The object of Shanghai'),
    help2,
  );
  await page.locator('#infoMore').click();
  await page.waitForTimeout(60);
  const help3 = await page.locator('#dialogBody').innerText();
  await page.locator('#infoMore').click();
  await page.waitForTimeout(60);
  const help4 = await page.evaluate(() => ({
    body: document.getElementById('dialogBody').innerText,
    moreDisabled: document.getElementById('infoMore').disabled,
  }));
  check(
    'How to Play uses the original four pages and disables More at the end',
    help3.includes('To remove a pair of tiles') &&
      help4.body.includes('Messages are always shown.') &&
      help4.moreDisabled,
    JSON.stringify({ help3: help3.slice(0, 80), help4 }),
  );
  await page.locator('#infoCancel').click();

  await page.evaluate(() => document.getElementById('strategyBtn').click());
  await page.waitForTimeout(80);
  const strategy = await page.evaluate(() => ({
    body: document.getElementById('dialogBody').innerText,
    moreDisabled: document.getElementById('infoMore').disabled,
    hasCancel: !!document.getElementById('infoCancel'),
  }));
  check(
    'Strategy uses the original text page and pager controls',
    strategy.body.includes('Strategy Hints') &&
      strategy.body.includes('Concentrate on the four tiles') &&
      strategy.moreDisabled &&
      strategy.hasCancel,
    JSON.stringify(strategy),
  );
  await page.locator('#infoCancel').click();

  await page.evaluate(() => document.getElementById('rulesBtn').click());
  await page.waitForTimeout(80);
  const rules1 = await page.evaluate(() => ({
    body: document.getElementById('dialogBody').innerText,
    moreDisabled: document.getElementById('infoMore').disabled,
  }));
  check(
    'Rules starts with the original Solitaire rules page',
    rules1.body.includes('Rules for Solitaire Shanghai') &&
      rules1.body.includes('Solitaire is the usual way to play Shanghai') &&
      rules1.moreDisabled === false,
    JSON.stringify(rules1),
  );
  await page.locator('#infoMore').click();
  await page.waitForTimeout(60);
  const rules2 = await page.locator('#dialogBody').innerText();
  check(
    'Rules More advances to the Team rules page',
    rules2.includes('Rules for Team Shanghai') && rules2.includes('cooperate'),
    rules2,
  );
  await page.locator('#infoMore').click();
  await page.waitForTimeout(60);
  const rules3 = await page.locator('#dialogBody').innerText();
  await page.locator('#infoMore').click();
  await page.waitForTimeout(60);
  const rules4 = await page.locator('#dialogBody').innerText();
  await page.locator('#infoMore').click();
  await page.waitForTimeout(60);
  const rules5 = await page.locator('#dialogBody').innerText();
  await page.locator('#infoMore').click();
  await page.waitForTimeout(60);
  const rules6 = await page.evaluate(() => ({
    body: document.getElementById('dialogBody').innerText,
    moreDisabled: document.getElementById('infoMore').disabled,
  }));
  check(
    'Rules keeps the original two Tournament and two Challenge pages',
    rules3.includes('Rules for Tournament Shanghai') &&
      rules3.includes('In a tournament') &&
      rules4.includes('Rules for Tournament Shanghai') &&
      rules4.includes('If you choose "New,"') &&
      rules5.includes('Rules for Challenge Shanghai') &&
      rules5.includes('In Challenge Shanghai') &&
      rules6.body.includes('Rules for Challenge Shanghai') &&
      rules6.body.includes('To warn you when your turn is nearly up') &&
      rules6.moreDisabled,
    JSON.stringify({
      rules3: rules3.slice(0, 80),
      rules4: rules4.slice(0, 80),
      rules5: rules5.slice(0, 80),
      rules6: rules6.body.slice(0, 80),
      moreDisabled: rules6.moreDisabled,
    }),
  );
  await page.locator('#infoCancel').click();

  // Sidebar scrolling must keep the footer outside the scrollable content.
  await page.setViewportSize({ width: 900, height: 520 });
  await page.mouse.move(890, 260);
  await page.waitForTimeout(350);
  const scrollInfo = await page.evaluate(() => {
    const sc = document.querySelector('.side-panel-scroll');
    sc.scrollTop = sc.scrollHeight;
    const footer = document.querySelector('.footer').getBoundingClientRect();
    const rows = document.querySelectorAll('.side-panel-scroll .controls-row');
    const last = rows[rows.length - 1].getBoundingClientRect();
    const panel = document.querySelector('.side-panel').getBoundingClientRect();
    return {
      scrollable: sc.scrollHeight > sc.clientHeight,
      footerTop: footer.top,
      footerBottom: footer.bottom,
      lastBottom: last.bottom,
      panelBottom: panel.bottom,
    };
  });
  check(
    'sidebar scrolls without its footer covering content',
    scrollInfo.scrollable &&
      scrollInfo.footerTop >= scrollInfo.lastBottom - 1 &&
      scrollInfo.footerBottom <= scrollInfo.panelBottom + 1,
    JSON.stringify(scrollInfo),
  );

  // Dialog bezel removal.
  await page.evaluate(() => document.getElementById('aboutBtn').click());
  await page.waitForTimeout(80);
  const dialogStyle = await page.evaluate(() => {
    const w = document.getElementById('dialogWindow');
    const cs = getComputedStyle(w);
    const before = getComputedStyle(w, '::before');
    const after = getComputedStyle(w, '::after');
    return {
      shadow: cs.boxShadow,
      before: before.display,
      after: after.display,
      beforeTop: before.borderTopColor,
      beforeBottom: before.borderBottomColor,
      afterTop: after.borderTopColor,
      afterBottom: after.borderBottomColor,
    };
  });
  check(
    'dialog windows reuse the Tetris Max window frame',
    dialogStyle.shadow.includes('1px 1px') &&
      dialogStyle.before === 'block' &&
      dialogStyle.after === 'block' &&
      dialogStyle.beforeTop === 'rgb(187, 187, 187)' &&
      dialogStyle.beforeBottom === 'rgb(85, 85, 85)' &&
      dialogStyle.afterTop === 'rgb(255, 255, 255)' &&
      dialogStyle.afterBottom === 'rgb(153, 153, 153)',
    JSON.stringify(dialogStyle),
  );
  await page.locator('#aboutOk').click();

  // A save from an older build may describe an untouched board.  It must be
  // discarded instead of opening an empty game without the welcome image.
  const emptyPage = await browser.newPage({ viewport: { width: 1000, height: 700 } });
  await emptyPage.goto(origin, { waitUntil: 'networkidle' });
  await emptyPage.waitForSelector('#loading-overlay', { state: 'detached', timeout: 10000 });
  await emptyPage.locator('#gameCanvas').click({ position: { x: 256, y: 160 } });
  await emptyPage.waitForFunction(() => window.__shanghai?.game, null, { timeout: 5000 });
  await emptyPage.evaluate(() => {
    const data = window.__shanghai.game.serialize();
    data.remaining = 144;
    data.present = new Array(145).fill(true);
    data.history = [];
    data.selState = 0;
    data.first = 0;
    data.second = 0;
    data.pairReady = false;
    data.selected = 0;
    localStorage.setItem('shanghai2-save-v1', JSON.stringify(data));
  });
  await emptyPage.reload({ waitUntil: 'networkidle' });
  await emptyPage.waitForSelector('#loading-overlay', { state: 'detached', timeout: 10000 });
  const emptyRestore = await emptyPage.evaluate(() => ({
    hasGame: !!window.__shanghai.game,
    showTitle: window.__shanghai.renderer.showTitle,
    saved: localStorage.getItem('shanghai2-save-v1'),
  }));
  check(
    'an untouched saved board is ignored',
    emptyRestore.hasGame === false && emptyRestore.showTitle === true && emptyRestore.saved === null,
    JSON.stringify(emptyRestore),
  );

  // Look for Moves is always on: the original centered Rats alert follows a
  // move that leaves no matching free pair.
  await emptyPage.locator('#gameCanvas').click({ position: { x: 256, y: 160 } });
  await emptyPage.waitForFunction(() => window.__shanghai?.game, null, { timeout: 5000 });
  await emptyPage.evaluate(() => {
    const g = window.__shanghai.game;
    const [a, b] = g.findMoves()[0];
    g.hasMoves = () => false;
    g.removePair(a, b);
  });
  await emptyPage.waitForSelector('#dialogRats', { timeout: 5000 });
  const noMoves = await emptyPage.evaluate(() => ({
    text: document.getElementById('dialogBody').innerText,
    menuOpen: !document.getElementById('sidePanelWrapper').classList.contains('collapsed'),
    titleBar: getComputedStyle(document.querySelector('#dialogWindow .title-bar')).display,
    closeHidden: document.getElementById('dialogClose').hidden,
  }));
  check(
    'no-moves alert shows the original text and Rats button without a title bar',
    noMoves.text.includes('There are no more moves.') &&
      noMoves.menuOpen &&
      noMoves.titleBar === 'none' &&
      noMoves.closeHidden,
    JSON.stringify(noMoves),
  );
  await emptyPage.locator('#dialogRats').click();
  await emptyPage.waitForTimeout(150);
  const afterRats = await emptyPage.evaluate(() => ({
    overlay: document.getElementById('dialogOverlay').hidden,
    title: document.getElementById('dialogTitle').textContent,
    game: !!window.__shanghai.game,
    over: window.__shanghai.game?.over,
    reason: window.__shanghai.game?.overReason,
    showTitle: window.__shanghai.renderer.showTitle,
    startHidden: document.getElementById('startBtn').hidden,
    quitHidden: document.getElementById('quitBtn').hidden,
    undoDisabled: document.getElementById('undoBtn').disabled,
    startOverDisabled: document.getElementById('startOverBtn').disabled,
  }));
  check(
    'Rats resumes the board without a Game Over window',
    afterRats.overlay &&
      afterRats.title !== 'Game Over' &&
      afterRats.game === true &&
      afterRats.over === false &&
      afterRats.reason === '' &&
      afterRats.showTitle === false &&
      afterRats.startHidden === false &&
      afterRats.quitHidden &&
      afterRats.undoDisabled === false &&
      afterRats.startOverDisabled === false,
    JSON.stringify(afterRats),
  );
  const afterRatsUndo = await emptyPage.evaluate(() => {
    document.getElementById('undoBtn').click();
    return {
      history: window.__shanghai.game.history.length,
      remaining: window.__shanghai.game.remaining,
    };
  });
  check(
    'Backup A Move works after dismissing the no-moves alert',
    afterRatsUndo.history === 0 && afterRatsUndo.remaining === 144,
    JSON.stringify(afterRatsUndo),
  );
  await emptyPage.close();

  // A successful solitaire finish must keep the completed board.  The
  // original celebrates with the colour dragon animation, then leaves the
  // board available for Backup A Move / Start This Game Over.
  const winPage = await browser.newPage({ viewport: { width: 1100, height: 850 } });
  const winSave = fs.readFileSync(
    path.join(root, '..', 'tests', 'fixtures', 'two-red-dragons.json'),
    'utf8',
  );
  await winPage.addInitScript((save) => {
    localStorage.setItem('shanghai2-save-v1', save);
  }, winSave);
  await winPage.goto(origin, { waitUntil: 'networkidle' });
  await winPage.waitForSelector('#loading-overlay', { state: 'detached', timeout: 10000 });
  await winPage.waitForFunction(() => window.__shanghai?.game?.remaining === 2, null, {
    timeout: 5000,
  });
  const winStart = await winPage.evaluate(() => ({
    remaining: window.__shanghai.game.remaining,
    moves: window.__shanghai.game.findMoves(),
    showTitle: window.__shanghai.renderer.showTitle,
  }));
  await winPage.evaluate(() => {
    const g = window.__shanghai.game;
    const [a, b] = g.findMoves()[0];
    g.pick(a);
    g.pick(b);
    g.confirmPair();
  });
  await winPage.waitForFunction(() => window.__shanghai.victory.active === true, null, {
    timeout: 5000,
  });
  const afterWin = await winPage.evaluate(() => ({
    remaining: window.__shanghai.game?.remaining,
    over: window.__shanghai.game?.over,
    won: window.__shanghai.game?.won,
    showTitle: window.__shanghai.renderer.showTitle,
    dialogHidden: document.getElementById('dialogOverlay').hidden,
    canvasWidth: document.getElementById('gameCanvas').width,
    canvasHeight: document.getElementById('gameCanvas').height,
    boardControlsHidden: document.getElementById('boardControls').hidden,
    victoryActive: window.__shanghai.victory.active,
  }));
  check(
    'completing the board starts the dragon celebration without resetting',
    winStart.remaining === 2 &&
      winStart.moves.length === 1 &&
      winStart.showTitle === false &&
      afterWin.remaining === 0 &&
      afterWin.won === true &&
      afterWin.showTitle === false &&
      afterWin.dialogHidden === true &&
      afterWin.canvasWidth === 640 &&
      afterWin.canvasHeight === 441 &&
      afterWin.boardControlsHidden === true &&
      afterWin.victoryActive === true,
    JSON.stringify({ winStart, afterWin }),
  );
  await winPage.locator('#gameCanvas').click({ position: { x: 320, y: 220 } });
  await winPage.waitForFunction(() => window.__shanghai.victory.active === false, null, {
    timeout: 5000,
  });
  const afterCelebration = await winPage.evaluate(() => ({
    game: !!window.__shanghai.game,
    remaining: window.__shanghai.game?.remaining,
    over: window.__shanghai.game?.over,
    won: window.__shanghai.game?.won,
    showTitle: window.__shanghai.renderer.showTitle,
    undoDisabled: document.getElementById('undoBtn').disabled,
    startOverDisabled: document.getElementById('startOverBtn').disabled,
    history: window.__shanghai.game?.history.length,
  }));
  check(
    'the completed board stays available after the dragon animation',
    afterCelebration.game === true &&
      afterCelebration.remaining === 0 &&
      afterCelebration.over === false &&
      afterCelebration.won === true &&
      afterCelebration.showTitle === false &&
      afterCelebration.undoDisabled === false &&
      afterCelebration.startOverDisabled === false &&
      afterCelebration.history === 1,
    JSON.stringify(afterCelebration),
  );
  const afterWinUndo = await winPage.evaluate(() => {
    document.getElementById('undoBtn').click();
    return {
      remaining: window.__shanghai.game.remaining,
      won: window.__shanghai.game.won,
      over: window.__shanghai.game.over,
      history: window.__shanghai.game.history.length,
    };
  });
  check(
    'Backup A Move restores the winning pair after a completed game',
    afterWinUndo.remaining === 2 &&
      afterWinUndo.won === false &&
      afterWinUndo.over === false &&
      afterWinUndo.history === 0,
    JSON.stringify(afterWinUndo),
  );
  await winPage.close();

  // Debug '-' removes the selected tile directly.
  const debugPage = await browser.newPage({ viewport: { width: 1100, height: 850 } });
  await debugPage.goto(origin, { waitUntil: 'networkidle' });
  await debugPage.waitForSelector('#loading-overlay', { state: 'detached' });
  await debugPage.locator('#gameCanvas').click({ position: { x: 256, y: 160 } });
  await debugPage.waitForFunction(() => window.__shanghai?.game, null, { timeout: 5000 });
  const debugBefore = await debugPage.evaluate(() => {
    const g = window.__shanghai.game;
    let slot = 0;
    for (let s = 1; s <= 144; s += 1) {
      if (g.present[s] && g.isFree(s)) {
        slot = s;
        break;
      }
    }
    g.pick(slot);
    return { slot, remaining: g.remaining, selected: g.first };
  });
  await debugPage.keyboard.press('-');
  const debugAfter = await debugPage.evaluate((slot) => {
    const g = window.__shanghai.game;
    return { present: g.present[slot], remaining: g.remaining, selected: g.first };
  }, debugBefore.slot);
  check(
    'the debug minus key removes the selected tile',
    debugBefore.slot > 0 &&
      debugBefore.remaining === 144 &&
      debugBefore.selected === debugBefore.slot &&
      debugAfter.present === false &&
      debugAfter.remaining === 143 &&
      debugAfter.selected === 0,
    JSON.stringify({ debugBefore, debugAfter }),
  );
  await debugPage.close();

  // Sidebar wheel scrolling and scrollbar overlay.
  const sidePage = await browser.newPage({ viewport: { width: 1100, height: 600 } });
  await sidePage.goto(origin, { waitUntil: 'networkidle' });
  await sidePage.waitForSelector('#loading-overlay', { state: 'detached' });
  await sidePage.mouse.move(1090, 300);
  await sidePage.waitForTimeout(450);
  const sideBefore = await sidePage.evaluate(() => {
    const scroller = document.querySelector('.side-panel-scroll');
    const wrap = document.querySelector('.side-panel-wrapper');
    const pane = document.querySelector('.side-panel');
    const sound = document.getElementById('soundBtn');
    const music = document.getElementById('musicBtn');
    return {
      scrollTop: scroller.scrollTop,
      scrollHeight: scroller.scrollHeight,
      clientHeight: scroller.clientHeight,
      after: getComputedStyle(wrap, '::after').display,
      beforePointer: getComputedStyle(pane, '::before').pointerEvents,
      paneWidth: getComputedStyle(pane).width,
      soundPressed: sound.getAttribute('aria-pressed'),
      soundState: document.getElementById('soundState').textContent,
      musicPressed: music.getAttribute('aria-pressed'),
      musicState: document.getElementById('musicState').textContent,
      labels: [...document.querySelectorAll('#guideBtn,#helpBtn,#strategyBtn,#rulesBtn')].map(
        (b) => b.textContent.trim(),
      ),
    };
  });
  await sidePage.mouse.move(1050, 400);
  await sidePage.mouse.wheel(0, 300);
  await sidePage.waitForTimeout(150);
  const sideAfter = await sidePage.evaluate(() => document.querySelector('.side-panel-scroll').scrollTop);
  check(
    'sidebar scrolls over empty space and hides its overlay handle when open',
    sideBefore.scrollHeight > sideBefore.clientHeight &&
      sideBefore.beforePointer === 'none' &&
      sideBefore.after === 'none' &&
      sideAfter > 0,
    JSON.stringify({ sideBefore, sideAfter }),
  );
  check(
    'sidebar width and toggle pattern match the shared controls',
    sideBefore.paneWidth === '180px' &&
      sideBefore.soundPressed === 'true' &&
      sideBefore.soundState === 'On' &&
      sideBefore.musicPressed === 'true' &&
      sideBefore.musicState === 'On' &&
      sideBefore.labels.every((label) => label.endsWith('...')),
    JSON.stringify(sideBefore),
  );
  await sidePage.close();

  // Mobile layout: full-height landscape board and top-left controls.
  const mobilePage = await browser.newPage({
    viewport: { width: 844, height: 390 },
    hasTouch: true,
    isMobile: true,
  });
  mobilePage.on('pageerror', (e) => errors.push(String(e)));
  await mobilePage.goto(origin, { waitUntil: 'networkidle' });
  await mobilePage.waitForSelector('#loading-overlay', { state: 'detached', timeout: 10000 });
  check('mobile controls are visible', await mobilePage.locator('.mobile-controls').isVisible());
  const mobileLayout = await mobilePage.evaluate(() => {
    const container = document.querySelector('.main-container').getBoundingClientRect();
    const wrapper = document.querySelector('.game-wrapper').getBoundingClientRect();
    return {
      viewportH: window.innerHeight,
      containerTop: container.top,
      containerBottom: container.bottom,
      wrapperTop: wrapper.top,
      wrapperBottom: wrapper.bottom,
      wrapperH: wrapper.height,
      bodyBg: getComputedStyle(document.body).backgroundColor,
      hasPrompt: !!document.getElementById('orientation-prompt'),
    };
  });
  check(
    'rotate prompt is removed',
    mobileLayout.hasPrompt === false,
    JSON.stringify(mobileLayout),
  );
  check(
    'mobile welcome screen uses the black backdrop',
    mobileLayout.bodyBg === 'rgb(0, 0, 0)',
    mobileLayout.bodyBg,
  );
  check(
    'mobile landscape game fills the viewport height',
    Math.abs(mobileLayout.wrapperH - mobileLayout.viewportH) <= 1 &&
      Math.abs(mobileLayout.wrapperTop - mobileLayout.containerTop) <= 1 &&
      Math.abs(mobileLayout.wrapperBottom - mobileLayout.containerBottom) <= 1,
    JSON.stringify(mobileLayout),
  );
  check(
    'mobile undo and menu buttons are visible',
    (await mobilePage.locator('#mobileUndo').isVisible()) &&
      (await mobilePage.locator('#mobileMenu').isVisible()),
  );
  const mobileMenuBox = await mobilePage.locator('#mobileMenu').boundingBox();
  const mobileUndoBox = await mobilePage.locator('#mobileUndo').boundingBox();
  check(
    'mobile menu and undo are stacked at the top left',
    !!mobileMenuBox &&
      !!mobileUndoBox &&
      mobileMenuBox.x < 100 &&
      mobileMenuBox.y < 100 &&
      Math.abs(mobileMenuBox.x - mobileUndoBox.x) <= 1 &&
      mobileMenuBox.y + mobileMenuBox.height < mobileUndoBox.y,
    JSON.stringify({ mobileMenuBox, mobileUndoBox }),
  );
  await mobilePage.locator('#mobileMenu').click();
  check(
    'mobile menu opens the side panel',
    await mobilePage.evaluate(() => document.body.classList.contains('mobile-controls-expanded')),
  );
  check(
    'mobile menu keeps the desktop width',
    (await mobilePage.evaluate(() => document.querySelector('.side-panel').offsetWidth)) === 180,
  );
  await mobilePage.touchscreen.tap(10, 10);
  await mobilePage.waitForTimeout(400);
  check(
    'tapping the board closes the mobile menu',
    !(await mobilePage.evaluate(() => document.body.classList.contains('mobile-controls-expanded'))),
  );
  await mobilePage.close();

  // Portrait phones use the same centred mobile layout.
  const portraitPage = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  portraitPage.on('pageerror', (e) => errors.push(String(e)));
  await portraitPage.goto(origin, { waitUntil: 'networkidle' });
  await portraitPage.waitForSelector('#loading-overlay', { state: 'detached', timeout: 10000 });
  const portraitLayout = await portraitPage.evaluate(() => {
    const container = document.querySelector('.main-container').getBoundingClientRect();
    const wrapper = document.querySelector('.game-wrapper').getBoundingClientRect();
    return {
      visible: getComputedStyle(document.getElementById('app')).visibility === 'visible',
      hasPrompt: !!document.getElementById('orientation-prompt'),
      topGap: wrapper.top - container.top,
      bottomGap: container.bottom - wrapper.bottom,
    };
  });
  check(
    'portrait phones show a vertically centred game without a rotate prompt',
    portraitLayout.visible &&
      portraitLayout.hasPrompt === false &&
      portraitLayout.topGap > 100 &&
      Math.abs(portraitLayout.topGap - portraitLayout.bottomGap) <= 1,
    JSON.stringify(portraitLayout),
  );
  await portraitPage.close();

  // PWA basics.
  const manifest = await page.evaluate(async () => {
    const r = await fetch('manifest.webmanifest');
    return r.ok ? await r.json() : null;
  });
  check(
    'manifest present with green theme and no forced orientation',
    !!manifest &&
      manifest.name === 'Shanghai 2.0' &&
      manifest.background_color === '#00a700' &&
      manifest.theme_color === '#00a700' &&
      manifest.orientation === undefined,
    JSON.stringify(manifest),
  );
  const sw = await page.evaluate(async () => {
    const r = await fetch('sw.js');
    return r.ok;
  });
  check('service worker file present', sw);

  check('no page errors', errors.length === 0, errors.join('\n'));
} finally {
  await browser.close();
  server.close();
}

if (failed) process.exit(1);
console.log('e2e passed');
