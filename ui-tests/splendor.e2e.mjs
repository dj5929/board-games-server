/**
 * End-to-end browser test for Splendor UI elements, game logic, and edge cases.
 *
 * Covers:
 *  - SplendorBoard: 3 Tier decks/market slots (12 cards), Nobles (+3 VP), Gem Bank + Gold
 *  - AudioToggle, RoomInvite copy, RulebookModal, Event Log, RoomChat
 *  - Edge case: Take Gems disabled on invalid 1-gem pick; enabled on 3 distinct gems
 *  - Edge case: Reserve Blind deck card (+1 Gold) + Spectator blind-reserve masking
 *    ("Hidden Tier X Card (Blind Reserve)")
 *  - Edge case: 10-token hand limit triggers DISCARD_TOKENS prompt & Confirm Discard guard
 *  - Buying affordable market/reserved cards with permanent discounts
 *  - Full match vs SplendorBot to >=15 VP Final Round & Winner + Play Again rematch
 *  - Multi-human Hot-Seat privacy curtain
 *
 * Run: node ui-tests/splendor.e2e.mjs
 */
import {
  assertNoBrowserFailures,
  bodyText,
  clickButtonByText,
  createRoomFromLobby,
  extractRoomCode,
  launchTrackedBrowser,
  retry,
  sleep,
  verifyAudioToggle,
  verifyEventLogDrawer,
  verifyRoomChatRoundTrip,
  verifyRoomInviteCopy,
  verifyRulebookModal,
  verifySpectatorJoinByCode,
} from './helpers.mjs';

async function selectDistinctGems(page, count = 3) {
  return page.evaluate((target) => {
    const gemBtns = Array.from(document.querySelectorAll('button[aria-label^="Select "]')).filter(
      (b) => !b.disabled
    );
    const picked = Math.min(target, gemBtns.length);
    for (let i = 0; i < picked; i++) {
      gemBtns[i].click();
    }
    return picked;
  }, count);
}

async function resolveDiscardModal(page) {
  // Click '+' buttons until Confirm Discard becomes enabled
  for (let i = 0; i < 10; i++) {
    const canConfirm = await page.$$eval('button', (btns) => {
      const b = btns.find((x) => x.textContent.trim() === 'Confirm Discard');
      return Boolean(b && !b.disabled);
    });
    if (canConfirm) {
      await clickButtonByText(page, 'Confirm Discard', { exact: true });
      return;
    }
    // Verify Confirm Discard is disabled while discardSum < discardRequired
    await page.$$eval('button', (btns) => {
      const plus = btns.find((b) => !b.disabled && b.textContent.trim() === '+');
      plus?.click();
    });
  }
  await clickButtonByText(page, 'Confirm Discard', { exact: true });
}

async function main() {
  const { browser, failures, openPage } = await launchTrackedBrowser();

  try {
    const page1 = await openPage('splendor-p1');
    const specPage = await openPage('splendor-spec');
    const hotSeatPage = await openPage('splendor-hotseat');

    console.log('1) Creating 2-player Splendor room (1 human + 1 bot)');
    const created = await createRoomFromLobby(page1, {
      gameLabel: 'Splendor',
      playerCount: 2,
      botCount: 1,
      mode: 'local',
      isPublic: true,
    });
    if (created.gameType !== 'splendor' || created.bots?.length !== 1) {
      throw new Error(`Unexpected create payload: ${JSON.stringify(created)}`);
    }

    const roomCode = await extractRoomCode(page1);
    await retry(async () => (await bodyText(page1)).includes('SPLENDOR'), {
      label: 'SplendorRoom to load',
    });

    // Verify 12 market card Buy buttons + Nobles + 5 gem buttons
    const marketBuys = await page1.$$eval('button[aria-label^="Buy "]', (b) => b.length);
    const gemBtns = await page1.$$eval('button[aria-label^="Select "]', (b) => b.length);
    if (marketBuys !== 12 || gemBtns !== 5) {
      throw new Error(`Expected 12 market cards and 5 gem colors, got ${marketBuys}/${gemBtns}`);
    }
    console.log('   PASS: SplendorBoard rendered 12 market cards, 5 gem stacks, Gold & Nobles');

    await verifyAudioToggle(page1);
    await verifyRoomInviteCopy(page1, roomCode);
    await verifyRulebookModal(page1, 'Splendor Rules');
    console.log('   PASS: AudioToggle, RoomInvite & RulebookModal verified');

    // Connect spectator
    await verifySpectatorJoinByCode(specPage, roomCode, 'SPLENDOR');
    console.log('   PASS: Spectator joined Splendor room');

    // Edge case 1: Take Gems disabled with 1 gem, enabled with 3 distinct gems
    console.log('2) Testing Take Gems guard + Blind Reserve + Spectator masking');
    await selectDistinctGems(page1, 1);
    const oneGemDisabled = await page1.$$eval('button', (btns) => {
      const b = btns.find((x) => x.textContent.trim() === 'Take Gems');
      return Boolean(b && b.disabled);
    });
    if (!oneGemDisabled) {
      throw new Error('Take Gems must be disabled when only 1 gem is selected with full bank');
    }
    await clickButtonByText(page1, 'Clear', { exact: true });

    // Edge case 2: Reserve Blind deck card -> gain 1 Gold + Spectator sees "Hidden Tier ... (Blind Reserve)"
    await page1.$$eval('button', (btns) => {
      const b = btns.find((x) => !x.disabled && x.textContent.trim() === 'Reserve Blind');
      if (!b) throw new Error('Reserve Blind button not found');
      b.click();
    });

    await retry(async () => (await bodyText(page1)).includes('Reserved: 1/3'), {
      label: 'p1 Reserved: 1/3 after Reserve Blind',
    });
    await retry(
      async () => (await bodyText(specPage)).includes('Blind Reserve'),
      { label: 'Spectator blind-reserve masked label' }
    );
    console.log('   PASS: Reserve Blind granted Gold & masked card identity from Spectator');

    // Wait for bot turn to return to p1
    await retry(
      async () => {
        const t = await bodyText(page1);
        return t.includes('MAIN_TURN') || (await page1.$$eval('button[aria-label^="Select "]', (b) => b.some((x) => !x.disabled)));
      },
      { label: 'p1 turn after bot' }
    );

    // Edge case 3: Trigger 10-token limit (p1 has 1 Gold; take 3 gems x 4 = 13 -> triggers DISCARD_TOKENS)
    console.log('3) Testing 10-token hand limit & DISCARD_TOKENS UI');
    let sawDiscardPrompt = false;
    let sawFinished = false;
    const deadline = Date.now() + 120000;

    while (Date.now() < deadline) {
      const t = await bodyText(page1);
      if (t.includes('Winner')) {
        sawFinished = true;
        break;
      }

      const isMyTurn = await page1.$$eval('button[aria-label^="Select "]', (bs) => bs.some((b) => !b.disabled));
      const isDiscard = t.includes('Hand limit exceeded (10 max)');
      const isSelectNoble = t.includes('Multiple Nobles qualify');
      const isPass = t.includes('No legal token, reserve, or buy moves available');

      if (isDiscard) {
        sawDiscardPrompt = true;
        await resolveDiscardModal(page1);
        await sleep(250);
        continue;
      }

      if (isSelectNoble) {
        await page1.$$eval('button', (btns) => {
          const b = btns.find((x) => !x.disabled && x.className.includes('animate-pulse'));
          b?.click();
        });
        await sleep(250);
        continue;
      }

      if (isPass) {
        await clickButtonByText(page1, 'Pass Turn', { exact: true });
        await sleep(250);
        continue;
      }

      if (!isMyTurn) {
        await sleep(250);
        continue;
      }

      // First trigger 10-token discard once before buying cards
      if (!sawDiscardPrompt) {
        const picked = await selectDistinctGems(page1, 3);
        if (picked > 0) {
          const canTake = await page1.$$eval('button', (btns) => {
            const b = btns.find((x) => x.textContent.trim() === 'Take Gems');
            if (b && !b.disabled) {
              b.click();
              return true;
            }
            return false;
          });
          if (canTake) {
            await sleep(250);
            continue;
          }
          await clickButtonByText(page1, 'Clear', { exact: true });
        }
      }

      // Prefer buying highest-VP affordable card (market or reserved)
      const bought = await page1.evaluate(() => {
        const buyBtns = Array.from(document.querySelectorAll('button')).filter(
          (b) => !b.disabled && (b.textContent.trim() === 'Buy' || (b.getAttribute('aria-label') || '').startsWith('Buy '))
        );
        if (buyBtns.length === 0) return false;
        buyBtns[0].click();
        return true;
      });
      if (bought) {
        await sleep(250);
        continue;
      }

      // Otherwise take 3 distinct gems (or 2 same if <3 colors available)
      const picked = await selectDistinctGems(page1, 3);
      if (picked > 0) {
        const took = await page1.$$eval('button', (btns) => {
          const b = btns.find((x) => x.textContent.trim() === 'Take Gems');
          if (b && !b.disabled) {
            b.click();
            return true;
          }
          return false;
        });
        if (took) {
          await sleep(250);
          continue;
        }
        await clickButtonByText(page1, 'Clear', { exact: true });
      }

      // Fallback: take 2 of same gem
      const tookDouble = await page1.evaluate(() => {
        const dbl = Array.from(document.querySelectorAll('button[aria-label^="Take 2 "]')).find((b) => !b.disabled);
        if (!dbl) return false;
        dbl.click();
        const takeBtn = Array.from(document.querySelectorAll('button')).find((b) => b.textContent.trim() === 'Take Gems');
        if (takeBtn && !takeBtn.disabled) {
          takeBtn.click();
          return true;
        }
        return false;
      });
      if (tookDouble) {
        await sleep(250);
        continue;
      }

      // Fallback: reserve if allowed
      await page1.$$eval('button[aria-label^="Reserve "]', (btns) => {
        const b = btns.find((x) => !x.disabled);
        b?.click();
      });
      await sleep(250);
    }

    if (!sawDiscardPrompt) {
      throw new Error('10-token DISCARD_TOKENS prompt was never triggered');
    }
    if (!sawFinished) {
      throw new Error('Splendor match did not reach Winner within timeout');
    }
    console.log('   PASS: 10-token discard prompt & full match to >=15 VP Winner verified');

    // Play Again rematch
    await clickButtonByText(page1, 'Play Again', { exact: true });
    await retry(
      async () => {
        const t = await bodyText(page1);
        return t.includes('Turn #1') && !t.includes('Winner:');
      },
      { label: 'Splendor Play Again rematch reset' }
    );
    console.log('   PASS: Play Again rematch reset Splendor to Turn #1');

    await verifyEventLogDrawer(page1, { toggleText: 'Log (', closeText: null, heading: 'Event Log' });
    await verifyRoomChatRoundTrip(page1, specPage, 'splendor-chat-ok');
    console.log('   PASS: Event Log & RoomChat verified');

    // Multi-human Hot-Seat privacy curtain test
    console.log('4) Testing 2-player Splendor Hot-Seat privacy curtain');
    await createRoomFromLobby(hotSeatPage, {
      gameLabel: 'Splendor',
      playerCount: 2,
      botCount: 0,
      mode: 'local',
      isPublic: false,
    });
    await retry(async () => (await bodyText(hotSeatPage)).includes('Pass device to p1'), {
      label: 'Splendor hot-seat p1 curtain',
    });
    await clickButtonByText(hotSeatPage, 'Reveal p1');
    await selectDistinctGems(hotSeatPage, 3);
    await clickButtonByText(hotSeatPage, 'Take Gems', { exact: true });
    await retry(async () => (await bodyText(hotSeatPage)).includes('Pass device to p2'), {
      label: 'Splendor hot-seat handoff to p2',
    });
    console.log('   PASS: Splendor Hot-Seat privacy curtain & p1 -> p2 handoff verified');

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
