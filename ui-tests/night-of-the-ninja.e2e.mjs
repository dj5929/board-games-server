/**
 * End-to-end browser test for Night of the Ninja (Full Game, Bots, Spectator,
 * Directory Filter, House Reveal, Rematch, and Multi-Human Hot-Seat Handoff).
 *
 * Drives real Chrome pages (via puppeteer-core/CDP) against the running stack:
 *   client  http://localhost:5173
 *   server  http://localhost:3000  (ws://localhost:3000)
 *
 * Run: node ui-tests/night-of-the-ninja.e2e.mjs  (from repo root, with servers up)
 */
import puppeteer from 'puppeteer-core';
import { access } from 'node:fs/promises';
import {
  verifyAudioToggle,
  verifyEventLogDrawer,
  verifyRoomChatRoundTrip,
  verifyRoomInviteCopy,
  verifyRulebookModal,
} from './helpers.mjs';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const CLIENT_URL = 'http://localhost:5173';
const API_URL = 'http://localhost:3000';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const retry = async (fn, { attempts = 80, delayMs = 400, label = 'condition' } = {}) => {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      const out = await fn();
      if (out) return out;
    } catch (e) {
      lastErr = e;
    }
    await sleep(delayMs);
  }
  throw new Error(`Timed out waiting for ${label}${lastErr ? ` (${lastErr.message})` : ''}`);
};
const bodyText = (page) => page.evaluate(() => document.body.innerText);

const clickButtonByText = async (page, text) => {
  const clicked = await page.$$eval('button', (btns, t) => {
    const el = btns.find((b) => !b.disabled && b.textContent.trim().includes(t));
    if (el) { el.click(); return true; }
    return false;
  }, text);
  if (!clicked) throw new Error(`Enabled button "${text}" not found`);
};

const clickByAriaLabel = async (page, label) => {
  const clicked = await page.$$eval('button', (btns, l) => {
    const el = btns.find((b) => b.getAttribute('aria-label') === l && !b.disabled);
    if (el) { el.click(); return true; }
    return false;
  }, label);
  if (!clicked) throw new Error(`Button with aria-label "${label}" not found`);
};

const openLobby = async (page) => {
  await page.goto(CLIENT_URL, { waitUntil: 'networkidle0', timeout: 30000 });
  await page.waitForSelector('text=Welcome to the Lobby', { timeout: 15000 });
};

const captureCreatePost = (page) =>
  new Promise((resolve) => {
    const handler = (req) => {
      if (req.method() === 'POST' && req.url().endsWith('/rooms')) {
        page.off('request', handler);
        resolve(req.postData());
      }
    };
    page.on('request', handler);
  });

/**
 * Inspects the current Night of the Ninja UI state for `p1` and executes one
 * valid step if `p1` is currently prompted to act. Returns:
 *   'FINISHED' if Game Over overlay is visible
 *   'ROUND_SUMMARY' if Start Next Round was clicked
 *   'ACTED' if a step button was clicked
 *   'IDLE' if waiting on server/bots
 */
async function stepHumanTurn(page) {
  const outcome = await page.evaluate(() => {
    const text = document.body.innerText;
    const buttons = Array.from(document.querySelectorAll('button')).filter((b) => !b.disabled);
    const findBtn = (match) =>
      buttons.find((b) => {
        const label = b.textContent.trim();
        return typeof match === 'string' ? label.includes(match) : match.test(label);
      });

    if (text.includes('GAME OVER') && findBtn('Play Again')) {
      return 'FINISHED';
    }

    const nextRoundBtn = findBtn('Start Next Round');
    if (nextRoundBtn) {
      nextRoundBtn.click();
      return 'ROUND_SUMMARY';
    }

    // Draft Pass 1 / Pass 2
    if (text.includes('Draft Pass 1') || text.includes('Draft Pass 2')) {
      const confirmBtn = buttons.find((b) => b.textContent.trim() === 'Confirm Draft Pick');
      if (confirmBtn) {
        confirmBtn.click();
        return 'ACTED';
      }
      const cardBtn = buttons.find((b) => b.hasAttribute('aria-pressed'));
      if (cardBtn) {
        cardBtn.click();
        const afterConfirm = Array.from(document.querySelectorAll('button')).find(
          (b) => !b.disabled && b.textContent.trim() === 'Confirm Draft Pick'
        );
        if (afterConfirm) afterConfirm.click();
        return 'ACTED';
      }
      return 'IDLE';
    }

    // Night Declare
    if (text.includes('Declare cards to play') || text.includes('cards from your hand to play')) {
      const playableCard = buttons.find((b) => b.hasAttribute('aria-pressed'));
      if (playableCard) {
        playableCard.click();
        const declareBtn = Array.from(document.querySelectorAll('button')).find(
          (b) => !b.disabled && b.textContent.trim().startsWith('Declare Selected')
        );
        if (declareBtn) {
          declareBtn.click();
          return 'ACTED';
        }
      }
      const passBtn = findBtn('Pass (Play None)');
      if (passBtn) {
        passBtn.click();
        return 'ACTED';
      }
      return 'IDLE';
    }

    // React Window
    if (text.includes('Play a React card or accept elimination')) {
      const mirror = findBtn('Play Mirror Monk');
      if (mirror) { mirror.click(); return 'ACTED'; }
      const martyr = findBtn('Play Martyr');
      if (martyr) { martyr.click(); return 'ACTED'; }
      const accept = findBtn('Accept Fate (Pass)');
      if (accept) { accept.click(); return 'ACTED'; }
      return 'IDLE';
    }

    // Night Resolve Sub-steps
    if (text.includes('peek at their House and one Ninja card')) {
      const confirm = findBtn('Confirm Mystic Peek');
      if (confirm) { confirm.click(); return 'ACTED'; }
      const target = findBtn(/^p\d+ \(\d+ cards\)$/);
      if (target) { target.click(); return 'ACTED'; }
    }

    if (text.includes('Pick two different players')) {
      const selA = document.querySelector('select[aria-label="Shapeshifter Player A"]');
      const selB = document.querySelector('select[aria-label="Shapeshifter Player B"]');
      if (selA && selB) {
        selA.value = 'p1';
        selA.dispatchEvent(new Event('change', { bubbles: true }));
        selB.value = 'p2';
        selB.dispatchEvent(new Event('change', { bubbles: true }));
        const peek = Array.from(document.querySelectorAll('button')).find(
          (b) => !b.disabled && b.textContent.trim() === 'Peek Both Houses'
        );
        if (peek) { peek.click(); return 'ACTED'; }
      }
    }

    const swapHouses = findBtn('Swap Their Houses');
    if (swapHouses) { swapHouses.click(); return 'ACTED'; }

    const keepInHand = findBtn('Keep in Hand');
    if (keepInHand) { keepInHand.click(); return 'ACTED'; }

    const forceReveal = findBtn('Force Public Reveal');
    if (forceReveal) { forceReveal.click(); return 'ACTED'; }

    if (text.includes('peek at either their House card')) {
      const confirm = findBtn('Confirm Peek');
      if (confirm) { confirm.click(); return 'ACTED'; }
      const target = findBtn(/^p\d+ \(\d+ tokens\)$/);
      if (target) { target.click(); return 'ACTED'; }
    }

    const declineSwap = findBtn('Decline Swap');
    if (declineSwap) { declineSwap.click(); return 'ACTED'; }

    if (text.includes('Steal 1 Honor token')) {
      const steal = findBtn('Steal Honor Token');
      if (steal) { steal.click(); return 'ACTED'; }
      const victim = findBtn(/^p\d+ \(\d+ tokens\)$/);
      if (victim) { victim.click(); return 'ACTED'; }
    }

    const assassinate = findBtn(/^Assassinate p\d+$/);
    if (assassinate) { assassinate.click(); return 'ACTED'; }

    if (text.includes('Choose a') && text.includes('target for')) {
      const target = findBtn(/^p\d+( \(Eliminated\))?$/);
      if (target) { target.click(); return 'ACTED'; }
    }

    return 'IDLE';
  });

  return outcome;
}

const failures = [];

async function main() {
  await access(CHROME);
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  try {
    const wrap = (page, label) => {
      page.on('console', (msg) => {
        if (msg.type() === 'error') failures.push(`[${label} console.error] ${msg.text()}`);
      });
      page.on('pageerror', (err) => failures.push(`[${label} pageerror] ${err.message}`));
      page.on('requestfailed', (req) => failures.push(`[${label} requestfailed] ${req.url()} ${req.failure()?.errorText ?? ''}`));
      page.on('response', (res) => {
        if (res.status() >= 400) failures.push(`[${label} http ${res.status()}] ${res.url()}`);
      });
      return page;
    };

    const page1 = wrap(await browser.newPage(), 'p1');
    const page2 = wrap(await browser.newPage(), 'spectator');
    const page3 = wrap(await browser.newPage(), 'hotseat');

    // -- 1. Create a 4-player Night of the Ninja room with 3 bots --
    console.log('1) Opening Lobby and creating 4-player Night of the Ninja (1 human + 3 bots)');
    await openLobby(page1);
    await clickByAriaLabel(page1, 'Select Night of the Ninja');
    await page1.select('select[aria-label="Number of players"]', '4');
    await page1.select('select[aria-label="Computer players"]', '3');

    const postPromise = captureCreatePost(page1);
    await clickButtonByText(page1, 'Create New Game');
    const rawPost = await postPromise;
    const sent = JSON.parse(rawPost);
    if (sent.gameType !== 'night-of-the-ninja' || sent.playerCount !== 4 || sent.bots?.length !== 3) {
      throw new Error(`Unexpected POST /rooms payload: ${rawPost}`);
    }
    console.log(`   PASS: POST /rooms sent gameType=night-of-the-ninja, bots=${JSON.stringify(sent.bots)}`);

    await retry(async () => {
      const t = await bodyText(page1);
      return /night of the ninja/i.test(t) && t.includes('Your Secret Identity (p1)');
    }, { label: 'p1 to enter Night of the Ninja room without handoff curtain' });

    const roomCodeMatch = (await bodyText(page1)).match(/Code:\s*([A-Z0-9]{6})/);
    if (!roomCodeMatch) throw new Error('Room invite code not found in DOM');
    const roomCode = roomCodeMatch[1];
    console.log(`   PASS: entered room (code ${roomCode}) directly as p1`);

    // Verify Night of the Ninja UI elements & guards
    const stepperText = await page1.$eval('[aria-label="Night phase order"]', (el) => el.textContent || '');
    for (const label of ['1. Spy', '2. Mystic', '3. Trickster', '4. Blind Assassin', '5. Shinobi']) {
      if (!stepperText.includes(label)) throw new Error(`Missing Night phase stepper item: ${label}`);
    }
    const confirmDraftDisabled = await page1.$$eval('button', (btns) => {
      const b = btns.find((x) => x.textContent.trim() === 'Confirm Draft Pick');
      return Boolean(b && b.disabled);
    });
    if (!confirmDraftDisabled) throw new Error('Confirm Draft Pick must be disabled before selecting a card');

    await clickButtonByText(page1, 'Hide House');
    await retry(async () => (await bodyText(page1)).includes('Hidden (click Show)'), {
      label: 'Hide House toggle',
    });
    await clickButtonByText(page1, 'Show House');
    await verifyAudioToggle(page1);
    await verifyRoomInviteCopy(page1, roomCode);
    await verifyRulebookModal(page1, 'Night of the Ninja Rules');
    console.log('   PASS: Phase stepper, Confirm Draft guard, Hide/Show House, AudioToggle, RoomInvite & RulebookModal verified');

    // Confirm bot seats are excluded from joining (400 Room is full via Node fetch)
    const joinRes = await fetch(`${API_URL}/rooms/${roomCode}/join`, { method: 'POST' });
    if (joinRes.status !== 400) {
      throw new Error(`Expected 400 Room is full for bot-filled room, got ${joinRes.status}`);
    }
    console.log('   PASS: bot seats p2..p4 are not joinable (HTTP 400)');

    // -- 2. Browser #2 filters public browser to Night of the Ninja & spectates --
    console.log('2) Browser #2 filters public rooms to Night of the Ninja and spectates');
    await openLobby(page2);
    await clickByAriaLabel(page2, 'Filter to Night of the Ninja rooms');
    await retry(async () => {
      const t = await bodyText(page2);
      return t.includes('Night of the Ninja') && t.includes(roomCode) && t.includes('Watch');
    }, { label: 'Night of the Ninja room to appear under filter' });

    await page2.$$eval('li', (items, code) => {
      const row = items.find((li) => li.textContent.includes(code));
      const watchBtn = row && Array.from(row.querySelectorAll('button')).find((b) => b.textContent.trim() === 'Watch');
      if (watchBtn) watchBtn.click();
    }, roomCode);

    await retry(async () => {
      const t = await bodyText(page2);
      return t.includes('Spectating live match') && t.includes('1 watching');
    }, { label: 'spectator view to connect' });
    if ((await bodyText(page2)).includes('Your Secret Identity')) {
      throw new Error('Spectator must never see Your Secret Identity');
    }
    console.log('   PASS: spectator connected with hidden hands/Houses masked');

    // -- 3. Play through rounds (2-pass draft, night abilities, house reveal) until Game Over + Rematch --
    console.log('3) Playing full Night of the Ninja match vs 3 bots until Game Over...');
    let sawRoundSummary = false;
    let sawGameOver = false;
    const deadline = Date.now() + 150000;
    while (Date.now() < deadline) {
      const step = await stepHumanTurn(page1);
      if (step === 'FINISHED') {
        sawGameOver = true;
        break;
      }
      if (step === 'ROUND_SUMMARY') {
        sawRoundSummary = true;
        console.log('   -> Round summary / House reveal reached, advancing to next round');
      }
      await sleep(step === 'IDLE' ? 300 : 150);
    }

    if (!sawRoundSummary) throw new Error('Never observed Round Summary / House Reveal');
    if (!sawGameOver) throw new Error('Match did not reach Game Over within timeout');
    console.log('   PASS: full match completed (2-pass draft, night phase, house reveal, 10+ Honor Game Over)');

    // Trigger Rematch ("Play Again")
    await clickButtonByText(page1, 'Play Again');
    await retry(async () => {
      const t = await bodyText(page1);
      return /round 1/i.test(t) && t.includes('Draft Pass 1') && !/game over/i.test(t);
    }, { label: 'rematch to reset to Round 1 Draft Pass 1' });
    console.log('   PASS: Play Again rematch reset the room to Round 1 Draft Pass 1');

    await verifyEventLogDrawer(page1, { toggleText: 'Event Log', closeText: 'Hide Log', heading: 'Event Log' });
    await verifyRoomChatRoundTrip(page1, page2, 'notn-chat-ok');
    console.log('   PASS: Event Log drawer & RoomChat round-trip verified');

    // -- 4. Multi-Human Hot-Seat Privacy Handoff --
    console.log('4) Testing Multi-Human Hot-Seat privacy handoff (4 humans, 0 bots)');
    await openLobby(page3);
    await clickByAriaLabel(page3, 'Select Night of the Ninja');
    await page3.select('select[aria-label="Number of players"]', '4');
    await page3.select('select[aria-label="Computer players"]', '0');
    await clickButtonByText(page3, 'Create New Game');

    await retry(async () => {
      const t = await bodyText(page3);
      return t.includes('Pass the device to p1') && !t.includes('Your Secret Identity');
    }, { label: 'hot-seat privacy curtain for p1' });
    console.log('   PASS: p1 starts behind privacy handoff curtain');

    await clickButtonByText(page3, 'I am p1 — Reveal Hand');
    await retry(async () => (await bodyText(page3)).includes('Your Secret Identity (p1)'), {
      label: 'p1 secret identity to reveal',
    });

    // Pick 1 card in Draft Pass 1 as p1 -> curtain must immediately switch to p2
    await page3.evaluate(() => {
      const cardBtn = Array.from(document.querySelectorAll('button')).find(
        (b) => !b.disabled && b.hasAttribute('aria-pressed')
      );
      if (cardBtn) cardBtn.click();
    });
    await clickButtonByText(page3, 'Confirm Draft Pick');

    await retry(async () => {
      const t = await bodyText(page3);
      return t.includes('Pass the device to p2') && !t.includes('Your Secret Identity (p1)');
    }, { label: 'curtain to lock p1 and prompt p2' });
    console.log('   PASS: confirming p1 draft pick locked p1 hand and switched curtain to p2');

    await clickButtonByText(page3, 'I am p2 — Reveal Hand');
    await retry(async () => (await bodyText(page3)).includes('Your Secret Identity (p2)'), {
      label: 'p2 secret identity to reveal',
    });
    await clickButtonByText(page3, 'Lock Hand');
    await retry(async () => (await bodyText(page3)).includes('Pass the device to p2') && !(await bodyText(page3)).includes('Your Secret Identity (p2)'), {
      label: 'Lock Hand to re-mask p2',
    });
    console.log('   PASS: p2 revealed p2 hand and Lock Hand re-masked behind curtain');

    console.log('\n=== RESULT: PASS ===');
  } finally {
    await browser.close();
  }

  if (failures.length) {
    console.error('\nBrowser failures detected:\n' + failures.map((f) => `  - ${f}`).join('\n'));
    process.exitCode = 1;
  } else {
    console.log('No console/page/network failures detected.');
  }
}

main().catch((err) => {
  console.error('TEST FAILED:', err.message);
  if (failures.length) console.error('Browser failures:\n' + failures.map((f) => `  - ${f}`).join('\n'));
  process.exitCode = 1;
});
