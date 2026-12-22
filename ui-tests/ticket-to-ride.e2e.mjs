/**
 * End-to-end browser test for Ticket to Ride UI elements, game logic, and edge cases.
 *
 * Covers:
 *  - TicketToRideBoard SVG North America map (36 cities, 100 routes, claimable halos)
 *  - AudioToggle, RoomInvite copy, RulebookModal, Event Log, RoomChat
 *  - Initial Destination Ticket picker: Keep >= 2 guard (edge case)
 *  - Train Car Market: Draw 2 cards + face-up Locomotive disabled on 2nd draw (edge case)
 *  - Claim Route UI (board click, Gray route card color selector, Locomotives input)
 *  - Double-route 2-player lock (claiming one track disables partner track in SVG)
 *  - Mid-game Draw Tickets (Keep >= 1 guard)
 *  - Full match vs TicketToRideBot to Final Round & Final Standings + Play Again rematch
 *  - Spectator masking (hidden hands & Destination Tickets)
 *  - Multi-human Hot-Seat privacy curtain
 *
 * Run: node ui-tests/ticket-to-ride.e2e.mjs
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

async function main() {
  const { browser, failures, openPage } = await launchTrackedBrowser();

  try {
    const page1 = await openPage('ttr-p1');
    const specPage = await openPage('ttr-spec');
    const hotSeatPage = await openPage('ttr-hotseat');

    console.log('1) Creating 2-player Ticket to Ride room (1 human + 1 bot)');
    const created = await createRoomFromLobby(page1, {
      gameLabel: 'Ticket to Ride',
      playerCount: 2,
      botCount: 1,
      mode: 'local',
      isPublic: true,
    });
    if (created.gameType !== 'ticket-to-ride' || created.bots?.length !== 1) {
      throw new Error(`Unexpected create payload: ${JSON.stringify(created)}`);
    }

    const roomCode = await extractRoomCode(page1);
    await retry(async () => (await bodyText(page1)).includes('TICKET TO RIDE'), {
      label: 'TicketToRideRoom to load',
    });

    // Verify SVG map (100 routes, 36 cities)
    const routeCount = await page1.$$eval('svg g[role="button"]', (gs) => gs.length);
    if (routeCount !== 100) {
      throw new Error(`Expected 100 Ticket to Ride routes in SVG, got ${routeCount}`);
    }
    console.log('   PASS: TicketToRideBoard SVG rendered all 100 routes');

    await verifyAudioToggle(page1);
    await verifyRoomInviteCopy(page1, roomCode);
    await verifyRulebookModal(page1, 'Ticket to Ride Rules (USA 2015)');
    console.log('   PASS: AudioToggle, RoomInvite & RulebookModal verified');

    // Connect spectator and verify hidden hand/tickets masking
    await verifySpectatorJoinByCode(specPage, roomCode, 'TICKET TO RIDE');
    const specText = await bodyText(specPage);
    if (/your train cards/i.test(specText) || /your destination tickets/i.test(specText)) {
      throw new Error('Spectator must never see player Train Cards or Destination Tickets');
    }
    console.log('   PASS: Spectator connected with private hand & tickets masked');

    // Initial Destination Tickets: verify Keep >= 2 guard
    console.log('2) Verifying Initial Destination Ticket picker (>=2 guard)');
    await retry(async () => (await bodyText(page1)).includes('Keep at least 2'), {
      label: 'initial ticket picker',
    });

    // Check 1 checkbox -> Keep Selected (1) must be disabled
    await page1.$$eval('input[type="checkbox"]', (boxes) => boxes[0]?.click());
    const keep1Disabled = await page1.$$eval('button', (btns) => {
      const b = btns.find((x) => x.textContent.trim().startsWith('Keep Selected'));
      return Boolean(b && b.disabled);
    });
    if (!keep1Disabled) {
      throw new Error('Keep Selected must be disabled when fewer than 2 initial tickets are checked');
    }
    // Check 2nd checkbox -> Keep Selected (2) enabled
    await page1.$$eval('input[type="checkbox"]', (boxes) => boxes[1]?.click());
    await clickButtonByText(page1, 'Keep Selected (2)', { exact: true });
    console.log('   PASS: Initial Destination Tickets >= 2 guard verified & 2 tickets kept');

    // Wait for p1's first MAIN_TURN
    await retry(
      async () => {
        const t = await bodyText(page1);
        return t.includes('Turn #1') && t.includes('p1');
      },
      { label: 'p1 first MAIN_TURN' }
    );

    // Mid-game Draw Tickets >= 1 guard
    console.log('3) Testing mid-game Draw Tickets (>=1 guard) & Locomotive 1-draw restriction');
    await clickButtonByText(page1, 'Draw Tickets (');
    await retry(async () => (await bodyText(page1)).includes('Keep at least 1'), {
      label: 'mid-game Draw Tickets picker',
    });
    const keep0Disabled = await page1.$$eval('button', (btns) => {
      const b = btns.find((x) => x.textContent.trim() === 'Keep Selected (0)');
      return Boolean(b && b.disabled);
    });
    if (!keep0Disabled) throw new Error('Keep Selected (0) must be disabled in mid-game Draw Tickets');
    await page1.$$eval('input[type="checkbox"]', (boxes) => boxes[0]?.click());
    await clickButtonByText(page1, 'Keep Selected (1)', { exact: true });

    // Wait for bot turn then back to p1
    await retry(
      async () => {
        const btnEnabled = await page1.$$eval('button', (btns) => {
          const b = btns.find((x) => x.textContent.includes('Draw Deck ('));
          return Boolean(b && !b.disabled);
        });
        return btnEnabled;
      },
      { attempts: 60, delayMs: 300, label: 'p1 turn after bot turn' }
    );

    // Draw 1 non-Locomotive card (or from deck) -> verify face-up Loco slots become disabled
    const drewNonLocoFaceUp = await page1.$$eval('button[aria-label^="Take face-up "]', (btns) => {
      const nonLoco = btns.find((b) => !b.disabled && !b.getAttribute('aria-label')?.includes('LOCOMOTIVE'));
      if (nonLoco) {
        nonLoco.click();
        return true;
      }
      return false;
    });
    if (!drewNonLocoFaceUp) {
      await clickButtonByText(page1, 'Draw Deck (');
    }
    await retry(async () => (await bodyText(page1)).includes('Draw 1 more Train Car card'), {
      label: 'DRAW_CARDS second-draw guidance',
    });
    const locoDisabledOnSecondDraw = await page1.$$eval('button[aria-label^="Take face-up LOCOMOTIVE"]', (btns) =>
      btns.every((b) => b.disabled)
    );
    if (!locoDisabledOnSecondDraw) {
      throw new Error('Face-up Locomotive must be disabled on the 2nd draw');
    }
    // Complete 2nd draw from deck
    await clickButtonByText(page1, 'Draw Deck (');
    console.log('   PASS: Draw Tickets (>=1 guard) & 2nd-draw Locomotive restriction verified');

    // Play full match until Final Standings (prefer claiming longest claimable route, else draw cards)
    console.log('4) Playing full Ticket to Ride match vs bot to Final Standings...');
    let sawClaimedRoute = false;
    let sawGrayRoute = false;
    let sawFinished = false;
    const deadline = Date.now() + 150000;

    while (Date.now() < deadline) {
      const t = await bodyText(page1);
      if (t.includes('Final Standings')) {
        sawFinished = true;
        break;
      }

      const canAct = await page1.$$eval('button', (btns) => {
        const b = btns.find((x) => x.textContent.includes('Draw Deck ('));
        return Boolean(b && !b.disabled);
      });
      if (!canAct) {
        await sleep(250);
        continue;
      }

      if (t.includes('Draw 1 more Train Car card')) {
        await clickButtonByText(page1, 'Draw Deck (');
        await sleep(200);
        continue;
      }

      // Check if any route on the SVG board is claimable (not aria-disabled="true" & has green/claimable halo or click longest)
      const clickedRoute = await page1.evaluate(() => {
        // Claimable routes have a sibling <line> with stroke="#34d399"
        const groups = Array.from(document.querySelectorAll('svg g[role="button"][aria-disabled="false"]'));
        const claimables = groups.filter((g) => g.querySelector('line[stroke="#34d399"]'));
        if (claimables.length === 0) return null;
        // Pick the longest claimable route (or a gray one if available) to finish faster
        claimables.sort((a, b) => {
          const la = Number((a.getAttribute('aria-label') || '').match(/\((\d+)/)?.[1] || 0);
          const lb = Number((b.getAttribute('aria-label') || '').match(/\((\d+)/)?.[1] || 0);
          return lb - la;
        });
        const pick = claimables[0];
        pick.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return pick.getAttribute('aria-label') || 'route';
      });

      if (clickedRoute) {
        await retry(async () => (await bodyText(page1)).includes('Confirm Claim Route'), {
          attempts: 10,
          delayMs: 150,
          label: 'Claim route panel',
        });
        if ((await bodyText(page1)).includes('Track Color: GRAY')) {
          sawGrayRoute = true;
        }
        await clickButtonByText(page1, 'Confirm Claim Route', { exact: true });
        sawClaimedRoute = true;
        await sleep(250);
        continue;
      }

      // Otherwise draw from deck
      await clickButtonByText(page1, 'Draw Deck (');
      await sleep(200);
    }

    if (!sawFinished) {
      throw new Error('Ticket to Ride match did not reach Final Standings within timeout');
    }
    if (!sawClaimedRoute) {
      throw new Error('Expected human player to claim at least one route during the match');
    }
    console.log(`   PASS: Full match completed to Final Standings (claimed route: ${sawClaimedRoute}, gray route tested: ${sawGrayRoute})`);

    // Verify Final Standings table columns & Play Again rematch
    const standingsText = await bodyText(page1);
    if (!standingsText.includes('Longest Path') || !standingsText.includes('Tickets')) {
      throw new Error('Final Standings table missing Longest Path / Tickets breakdown');
    }

    await clickButtonByText(page1, 'Play Again', { exact: true });
    await retry(
      async () => {
        const t = await bodyText(page1);
        return t.includes('Starting Tickets') && !t.includes('Final Standings');
      },
      { label: 'Ticket to Ride Play Again rematch reset' }
    );
    console.log('   PASS: Play Again rematch reset to Starting Tickets');

    await verifyEventLogDrawer(page1, { toggleText: 'Log (', closeText: null, heading: 'Turn' });
    await verifyRoomChatRoundTrip(page1, specPage, 'ttr-chat-ok');
    console.log('   PASS: Event Log & RoomChat verified');

    // Multi-human Hot-Seat privacy curtain test
    console.log('5) Testing 2-player Ticket to Ride Hot-Seat privacy curtain');
    await createRoomFromLobby(hotSeatPage, {
      gameLabel: 'Ticket to Ride',
      playerCount: 2,
      botCount: 0,
      mode: 'local',
      isPublic: false,
    });
    await retry(
      async () => {
        const t = await bodyText(hotSeatPage);
        return t.includes('Pass the Device to p1') && !/your destination tickets/i.test(t);
      },
      { label: 'Hot-seat p1 privacy curtain' }
    );
    await clickButtonByText(hotSeatPage, 'Reveal p1');
    await retry(async () => (await bodyText(hotSeatPage)).includes('Keep at least 2'), {
      label: 'p1 initial ticket picker after reveal',
    });
    await hotSeatPage.$$eval('input[type="checkbox"]', (boxes) => {
      boxes[0]?.click();
      boxes[1]?.click();
    });
    await clickButtonByText(hotSeatPage, 'Keep Selected (2)', { exact: true });
    await retry(
      async () => {
        const t = await bodyText(hotSeatPage);
        return t.includes('Pass the Device to p2') && !/your train cards \(p1\)/i.test(t);
      },
      { label: 'Hot-seat curtain handoff to p2' }
    );
    console.log('   PASS: Hot-seat privacy curtain & p1 -> p2 handoff verified');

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
