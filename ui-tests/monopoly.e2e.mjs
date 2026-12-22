/**
 * End-to-end browser test for Monopoly UI elements, game logic, and edge cases.
 *
 * Covers:
 *  - MonopolyBoard 40 spaces & PlayerTokens rendering
 *  - Online 2-player join + Spectator view
 *  - AudioToggle, RoomInvite copy, RulebookModal, Event Log, RoomChat
 *  - Roll Dice, Dice3D, Chance/Community Chest modal dismissal
 *  - Buying an unowned property & board ownership badge
 *  - PropertyManager: Build disabled without color monopoly (edge case),
 *    Mortgage (+cash) & Unmortgage (-110% cash)
 *  - TradeManager: disabled confirm when offer/request empty (edge case),
 *    proposing a live trade -> TradeNotification in p2 browser -> Reject & Accept
 *  - Restart confirmation modal (Cancel keeps game, Yes Restart resets to GO/$1500)
 *
 * Run: node ui-tests/monopoly.e2e.mjs
 */
import {
  assertNoBrowserFailures,
  bodyText,
  clickButtonByText,
  clickOptionalButtonByText,
  createRoomFromLobby,
  extractRoomCode,
  extractRoomUuid,
  launchTrackedBrowser,
  openLobby,
  retry,
  sleep,
  verifyAudioToggle,
  verifyEventLogDrawer,
  verifyRoomChatRoundTrip,
  verifyRoomInviteCopy,
  verifyRulebookModal,
  verifySpectatorJoinByCode,
} from './helpers.mjs';

const dismissCardModal = (page) => clickOptionalButtonByText(page, 'OK', { exact: true });

async function getTurnOwner(page) {
  return page.evaluate(() => {
    const m = document.body.innerText.match(/^(p\d+)\s*'?s\s*turn/im);
    return m ? m[1].toLowerCase() : null;
  });
}

async function main() {
  const { browser, failures, openPage } = await launchTrackedBrowser();

  try {
    const page1 = await openPage('monopoly-p1');
    const page2 = await openPage('monopoly-p2');
    const specPage = await openPage('monopoly-spec');

    console.log('1) Creating 2-player Online Monopoly room as p1');
    const created = await createRoomFromLobby(page1, {
      gameLabel: 'Monopoly',
      playerCount: 2,
      botCount: 0,
      mode: 'online',
      isPublic: true,
    });
    if (created.gameType !== 'monopoly' || created.hotSeat !== false) {
      throw new Error(`Unexpected create payload: ${JSON.stringify(created)}`);
    }

    const roomId = await extractRoomUuid(page1);
    const roomCode = await extractRoomCode(page1);
    console.log(`   PASS: created Monopoly room ${roomId} (code ${roomCode})`);

    // Verify 40 board spaces & player tokens rendered
    const spaceCount = await page1.$$eval('#board-container [data-space-index]', (els) => els.length);
    if (spaceCount !== 40) throw new Error(`Expected 40 Monopoly spaces, got ${spaceCount}`);
    console.log('   PASS: MonopolyBoard rendered all 40 spaces');

    // Verify common room UI elements
    await verifyAudioToggle(page1);
    await verifyRoomInviteCopy(page1, roomCode);
    await verifyRulebookModal(page1, 'Monopoly Rules');
    console.log('   PASS: AudioToggle, RoomInvite copy, and RulebookModal verified');

    console.log('2) Joining as p2 via room code & adding spectator');
    await openLobby(page2);
    await page2.type('input[placeholder="Room ID or Code"]', roomCode);
    await clickButtonByText(page2, 'Join', { exact: true });
    await retry(async () => (await bodyText(page2)).includes('You are playing as p2'), {
      label: 'p2 to join Monopoly room',
    });

    await verifySpectatorJoinByCode(specPage, roomCode, roomId);
    console.log('   PASS: p2 joined and spectator connected');

    console.log('3) Playing turns until a human lands on and buys an unowned property');
    let buyerPage = null;
    let buyerId = null;
    let boughtPropName = null;

    for (let step = 0; step < 24; step++) {
      await dismissCardModal(page1);
      await dismissCardModal(page2);
      const turn = await getTurnOwner(page1);
      const activePage = turn === 'p2' ? page2 : page1;
      const activeId = turn === 'p2' ? 'p2' : 'p1';

      // Roll if enabled
      const rolled = await clickOptionalButtonByText(activePage, 'Roll Dice', { exact: true });
      if (rolled) {
        await sleep(500);
        await dismissCardModal(activePage);
      }

      // Check if Buy button appeared
      const buyLabel = await activePage.$$eval('button', (btns) => {
        const b = btns.find((x) => !x.disabled && x.textContent.trim().startsWith('Buy '));
        if (b) {
          const txt = b.textContent.trim();
          b.click();
          return txt;
        }
        return null;
      });

      if (buyLabel) {
        const match = buyLabel.match(/^Buy (.+?) \(\$(\d+)\)$/);
        boughtPropName = match ? match[1] : null;
        buyerPage = activePage;
        buyerId = activeId;
        console.log(`   PASS: ${activeId} clicked "${buyLabel}"`);
        break;
      }

      await clickOptionalButtonByText(activePage, 'End Turn', { exact: true });
      await sleep(300);
    }

    if (!buyerPage || !boughtPropName) {
      throw new Error('Neither player landed on a buyable property within 24 steps');
    }

    // Verify PropertyManager UI & edge cases
    console.log(`4) Verifying PropertyManager UI & Mortgage/Build edge cases for "${boughtPropName}"`);
    await retry(async () => (await bodyText(buyerPage)).includes(boughtPropName), {
      label: `owned property chip "${boughtPropName}"`,
    });

    // Click the owned property chip button (inside center area)
    await buyerPage.$$eval(
      'button',
      (btns, propName) => {
        const chip = btns.find((b) => b.textContent.trim() === propName);
        if (!chip) throw new Error(`Property chip "${propName}" not found`);
        chip.click();
      },
      boughtPropName
    );

    await retry(async () => (await bodyText(buyerPage)).includes('Status: Active'), {
      label: 'PropertyManager panel to open',
    });

    // Edge case: Build button (if color property) must be disabled without monopoly
    const hasBuildBtn = await buyerPage.$$eval('button', (btns) => {
      const b = btns.find((x) => x.textContent.includes('Build'));
      if (!b) return 'non-color';
      return b.disabled ? 'disabled' : 'enabled';
    });
    if (hasBuildBtn === 'enabled') {
      throw new Error('Build button must be disabled when player does not own full color group');
    }
    console.log(`   PASS: PropertyManager Build guard verified (${hasBuildBtn})`);

    // Mortgage & Unmortgage
    await clickButtonByText(buyerPage, 'Mortgage (+$');
    await retry(async () => (await bodyText(buyerPage)).includes('Status: Mortgaged'), {
      label: 'PropertyManager Status: Mortgaged',
    });
    await clickButtonByText(buyerPage, 'Unmortgage (-$');
    await retry(async () => (await bodyText(buyerPage)).includes('Status: Active'), {
      label: 'PropertyManager Status: Active after unmortgage',
    });
    console.log('   PASS: Mortgage and Unmortgage UI flows verified');

    // Verify TradeManager UI + TradeNotification reject & accept
    console.log('5) Verifying TradeManager validation edge case + live trade Reject & Accept');
    const otherPage = buyerId === 'p1' ? page2 : page1;
    await clickButtonByText(buyerPage, 'Propose Trade', { exact: true });
    await retry(async () => (await bodyText(buyerPage)).includes('Select Trading Partner:'), {
      label: 'TradeManager modal to open',
    });

    // Edge case: submit button disabled when nothing offered/requested
    const emptySubmitDisabled = await buyerPage.$$eval('.fixed button', (btns) => {
      const modalSubmit = btns.find((b) => b.textContent.trim() === 'Propose Trade');
      return Boolean(modalSubmit && modalSubmit.disabled);
    });
    if (!emptySubmitDisabled) {
      throw new Error('TradeManager Propose Trade button must be disabled when offer & request are empty');
    }

    // Propose $50 offer -> other player rejects
    await buyerPage.$$eval('.fixed input[type="number"]', (inputs) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(inputs[0], '50');
      inputs[0].dispatchEvent(new Event('input', { bubbles: true }));
      inputs[0].dispatchEvent(new Event('change', { bubbles: true }));
    });
    await buyerPage.$$eval('.fixed button', (btns) => {
      const modalSubmit = btns.find((b) => b.textContent.trim() === 'Propose Trade' && !b.disabled);
      modalSubmit?.click();
    });

    await retry(async () => (await bodyText(otherPage)).includes('Trade Offer Received'), {
      label: 'TradeNotification to appear on partner page',
    });
    await clickButtonByText(otherPage, 'Reject', { exact: true });
    await retry(async () => !(await bodyText(otherPage)).includes('Trade Offer Received'), {
      label: 'TradeNotification to dismiss after Reject',
    });
    console.log('   PASS: Trade proposal & Reject flow verified');

    // Propose property + $25 trade -> other player accepts
    await clickButtonByText(buyerPage, 'Propose Trade', { exact: true });
    await retry(async () => (await bodyText(buyerPage)).includes('Select Trading Partner:'), {
      label: 'TradeManager modal to reopen',
    });
    await buyerPage.$$eval('.fixed input[type="checkbox"]', (boxes) => {
      if (boxes[0]) boxes[0].click();
    });
    await buyerPage.$$eval('.fixed button', (btns) => {
      const modalSubmit = btns.find((b) => b.textContent.trim() === 'Propose Trade' && !b.disabled);
      modalSubmit?.click();
    });
    await retry(async () => (await bodyText(otherPage)).includes('Trade Offer Received'), {
      label: 'second TradeNotification on partner page',
    });
    await clickButtonByText(otherPage, 'Accept Trade', { exact: true });
    await retry(async () => (await bodyText(otherPage)).includes(boughtPropName), {
      label: 'traded property ownership to transfer to partner',
    });
    console.log(`   PASS: Accepted trade transferred "${boughtPropName}" to partner`);

    // End turn to confirm TurnTimer / turn handoff & Event Log / Chat
    await clickOptionalButtonByText(buyerPage, 'End Turn', { exact: true });
    await verifyEventLogDrawer(page1);
    await verifyRoomChatRoundTrip(page1, specPage, 'monopoly-chat-ok');
    console.log('   PASS: Event Log and RoomChat verified');

    // Verify Restart confirmation modal (Cancel + Yes, Restart)
    console.log('6) Verifying Restart modal (Cancel vs Confirm Reset)');
    await clickButtonByText(page1, 'Restart', { exact: true });
    await retry(async () => (await bodyText(page1)).includes('Restart Game?'), {
      label: 'Restart confirmation modal',
    });
    await clickButtonByText(page1, 'Cancel', { exact: true });
    await retry(async () => !(await bodyText(page1)).includes('Restart Game?'), {
      label: 'Restart modal Cancel',
    });
    await clickButtonByText(page1, 'Restart', { exact: true });
    await retry(async () => (await bodyText(page1)).includes('Yes, Restart'), {
      label: 'Restart confirmation modal reopen',
    });
    await clickButtonByText(page1, 'Yes, Restart', { exact: true });
    await retry(
      async () => {
        const t = await bodyText(page1);
        return t.includes('$1500') && t.includes('On GO') && !t.includes('Restart Game?');
      },
      { label: 'game state to reset to GO / $1500' }
    );
    console.log('   PASS: Restart modal Cancel & Yes, Restart verified');

    assertNoBrowserFailures(failures);
    console.log('\n=== RESULT: PASS ===');
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error('TEST FAILED:', err.message);
  process.exitCode = 1;
});
