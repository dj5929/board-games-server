import puppeteer from 'puppeteer-core';
import { access } from 'node:fs/promises';

export const CHROME_PATHS = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
];
export const CLIENT_URL = 'http://localhost:5173';
export const API_URL = 'http://localhost:3000';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function retry(fn, { attempts = 80, delayMs = 400, label = 'condition' } = {}) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      const out = await fn();
      if (out) return out;
    } catch (err) {
      lastErr = err;
    }
    await sleep(delayMs);
  }
  throw new Error(`Timed out waiting for ${label}${lastErr ? ` (${lastErr.message})` : ''}`);
}

export async function findBrowserExecutable() {
  for (const p of CHROME_PATHS) {
    try {
      await access(p);
      return p;
    } catch {
      // try next browser binary
    }
  }
  throw new Error(`No supported browser executable found in: ${CHROME_PATHS.join(', ')}`);
}

export async function launchTrackedBrowser() {
  const executablePath = await findBrowserExecutable();
  const browser = await puppeteer.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });
  const cdp = await browser.target().createCDPSession();
  await cdp.send('Browser.grantPermissions', {
    origin: CLIENT_URL,
    permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'],
  });
  const failures = [];

  const openPage = async (label = 'page') => {
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 960 });
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        failures.push(`[${label} console.error] ${msg.text()}`);
      }
    });
    page.on('pageerror', (err) => {
      failures.push(`[${label} pageerror] ${err.message}`);
    });
    page.on('requestfailed', (req) => {
      failures.push(`[${label} requestfailed] ${req.url()} ${req.failure()?.errorText ?? ''}`);
    });
    page.on('response', (res) => {
      if (res.status() >= 400) {
        failures.push(`[${label} http ${res.status()}] ${res.url()}`);
      }
    });
    return page;
  };

  return { browser, failures, openPage };
}

export function assertNoBrowserFailures(failures) {
  if (failures.length > 0) {
    throw new Error(`Browser failures detected:\n${failures.map((f) => `  - ${f}`).join('\n')}`);
  }
}

export const bodyText = (page) => page.evaluate(() => document.body.innerText);

export async function clickButtonByText(page, text, { exact = false } = {}) {
  const clicked = await page.$$eval(
    'button',
    (btns, t, isExact) => {
      const el = btns.find((b) => {
        if (b.disabled) return false;
        const label = b.textContent?.trim() ?? '';
        return isExact ? label === t : label.includes(t);
      });
      if (el) {
        el.click();
        return true;
      }
      return false;
    },
    text,
    exact
  );
  if (!clicked) throw new Error(`Enabled button "${text}" not found`);
}

export async function clickOptionalButtonByText(page, text, { exact = false } = {}) {
  return page.$$eval(
    'button',
    (btns, t, isExact) => {
      const el = btns.find((b) => {
        if (b.disabled) return false;
        const label = b.textContent?.trim() ?? '';
        return isExact ? label === t : label.includes(t);
      });
      if (el) {
        el.click();
        return true;
      }
      return false;
    },
    text,
    exact
  );
}

export async function clickByAriaLabel(page, label) {
  const clicked = await page.$$eval(
    'button',
    (btns, l) => {
      const el = btns.find((b) => !b.disabled && b.getAttribute('aria-label') === l);
      if (el) {
        el.click();
        return true;
      }
      return false;
    },
    label
  );
  if (!clicked) throw new Error(`Enabled button with aria-label "${label}" not found`);
}

export async function openLobby(page) {
  await page.evaluate(() => {
    try { sessionStorage.removeItem('bgs_active_session'); } catch {}
  }).catch(() => {});
  await page.goto(CLIENT_URL, { waitUntil: 'networkidle0', timeout: 30000 });
  await page.waitForSelector('text=Welcome to the Lobby', { timeout: 15000 });
}

export function captureCreateRoomPost(page) {
  return new Promise((resolve) => {
    const handler = (req) => {
      if (req.method() === 'POST' && req.url().endsWith('/rooms')) {
        page.off('request', handler);
        resolve(req.postData());
      }
    };
    page.on('request', handler);
  });
}

export async function createRoomFromLobby(
  page,
  {
    gameLabel,
    playerCount,
    botCount = 0,
    mode = 'local',
    isPublic = true,
  }
) {
  await openLobby(page);
  if (mode === 'online') {
    await clickButtonByText(page, 'Online', { exact: true });
  } else {
    await clickButtonByText(page, 'Hot Seat (Local)', { exact: true });
  }
  await clickByAriaLabel(page, `Select ${gameLabel}`);
  await page.select('select[aria-label="Number of players"]', String(playerCount));
  await page.select('select[aria-label="Computer players"]', String(botCount));

  const currentlyChecked = await page.$eval('input[aria-label="Public room"]', (el) => el.checked);
  if (currentlyChecked !== isPublic) {
    await page.$eval('input[aria-label="Public room"]', (el) => el.click());
  }

  const postPromise = captureCreateRoomPost(page);
  await clickButtonByText(page, 'Create New Game');
  const rawPost = await postPromise;
  return JSON.parse(rawPost);
}

export async function extractRoomCode(page) {
  return retry(
    async () => {
      const t = await bodyText(page);
      const m = t.match(/Code:\s*([A-Z0-9]{6})/);
      return m ? m[1] : null;
    },
    { label: 'room invite code in DOM' }
  );
}

export async function extractRoomUuid(page) {
  return retry(
    async () => {
      const t = await bodyText(page);
      const m = t.match(/Room:\s*([0-9a-f-]{36})/);
      return m ? m[1] : null;
    },
    { label: 'room UUID in DOM' }
  );
}

export async function verifyAudioToggle(page) {
  const before = await page.$eval('[data-testid="audio-toggle"]', (btn) => btn.getAttribute('aria-label'));
  await page.$eval('[data-testid="audio-toggle"]', (btn) => btn.click());
  const after = await page.$eval('[data-testid="audio-toggle"]', (btn) => btn.getAttribute('aria-label'));
  if (before === after) {
    throw new Error(`AudioToggle aria-label did not toggle (remained "${before}")`);
  }
  await page.$eval('[data-testid="audio-toggle"]', (btn) => btn.click());
}

export async function verifyRoomInviteCopy(page, roomCode) {
  await page.bringToFront();
  await page.focus(`button[aria-label="Copy room invite link for code ${roomCode}"]`);
  await page.keyboard.press('Enter');
  await retry(
    async () => (await bodyText(page)).includes('Copied!'),
    { attempts: 20, delayMs: 100, label: 'RoomInvite Copied! feedback' }
  );
}

export async function verifyRulebookModal(page, expectedHeadingSubstring) {
  await clickButtonByText(page, 'Rules', { exact: true });
  await retry(
    async () => (await bodyText(page)).toUpperCase().includes(expectedHeadingSubstring.toUpperCase()),
    { label: `rulebook modal (${expectedHeadingSubstring})` }
  );
  await clickButtonByText(page, 'Close', { exact: true });
  await retry(
    async () => !(await bodyText(page)).toUpperCase().includes(expectedHeadingSubstring.toUpperCase()),
    { label: 'rulebook modal to close' }
  );
}

export async function verifyEventLogDrawer(page, { toggleText = 'Event Log', closeText = 'Hide Events', heading = 'Event Log' } = {}) {
  await clickButtonByText(page, toggleText);
  await retry(
    async () => (await bodyText(page)).toLowerCase().includes(heading.toLowerCase()),
    { label: `${heading} drawer to open` }
  );
  if (closeText) {
    await clickButtonByText(page, closeText);
  } else {
    await clickButtonByText(page, toggleText);
  }
}

export async function verifyRoomChatRoundTrip(pageA, pageB, messageText) {
  await clickButtonByText(pageA, 'Chat');
  await pageA.waitForSelector('input[aria-label="Chat message"]', { timeout: 5000 });
  await pageA.type('input[aria-label="Chat message"]', messageText);
  await pageA.keyboard.press('Enter');

  await retry(
    async () => (await bodyText(pageA)).includes(messageText),
    { label: `sender chat echo "${messageText}"` }
  );
  if (pageB) {
    await clickButtonByText(pageB, 'Chat');
    await retry(
      async () => (await bodyText(pageB)).includes(messageText),
      { label: `receiver chat delivery "${messageText}"` }
    );
    await clickByAriaLabel(pageB, 'Close chat');
  }
  await clickByAriaLabel(pageA, 'Close chat');
}

export async function verifySpectatorJoinByCode(page, roomCode, expectedRoomFragment) {
  await openLobby(page);
  await page.type('input[placeholder="Room ID or Code to watch"]', roomCode);
  await clickButtonByText(page, 'Spectate', { exact: true });
  await retry(
    async () => {
      const t = await bodyText(page);
      return t.toLowerCase().includes('spectator') && (!expectedRoomFragment || t.includes(expectedRoomFragment));
    },
    { label: `spectator view for ${roomCode}` }
  );
}
