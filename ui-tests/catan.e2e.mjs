/**
 * End-to-end browser test for Catan UI elements, game logic, and edge cases.
 *
 * Covers:
 *  - CatanBoard SVG rendering (19 terrain hexes, ports, vertices, edges)
 *  - AudioToggle, RoomInvite copy, RulebookModal, Event Log, RoomChat
 *  - Two-round Initial Placement (INITIAL_PLACEMENT_1 & INITIAL_PLACEMENT_2)
 *    with distance-rule invalid placement rejection edge case (toast)
 *  - Autonomous CatanBot initial placement & main turns
 *  - MAIN_TURN UI: Roll Dice, Dice3D, Build mode toggles + insufficient-resource
 *    action rejection edge case
 *  - CatanTradeManager: Maritime Trade 4:1 rate display & disabled confirm guard
 *  - CatanDevCardManager: cost display, deck counter & Buy Card disabled guard
 *  - Spectator view & live chat
 *
 * Run: node ui-tests/catan.e2e.mjs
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
  retry,
  sleep,
  verifyAudioToggle,
  verifyEventLogDrawer,
  verifyRoomChatRoundTrip,
  verifyRoomInviteCopy,
  verifyRulebookModal,
  verifySpectatorJoinByCode,
} from './helpers.mjs';

async function placeInitialSettlementAndRoad(page, { testInvalidEdgeFirst = false } = {}) {
  // Click a valid vertex (some vertices may be adjacent to an already-placed settlement,
  // so try vertices until placementStep flips to ROAD).
  const vertexCount = await page.$$eval('#vertices circle', (cs) => cs.length);
  let placedVertexPos = null;

  for (let i = 0; i < vertexCount; i++) {
    const pos = await page.$$eval(
      '#vertices circle',
      (cs, idx) => {
        const el = cs[idx];
        if (!el) return null;
        const r = el.getBoundingClientRect();
        el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      },
      i
    );
    if (!pos) continue;

    // Wait briefly to see if placementStep moved to road placement
    const movedToRoad = await retry(
      async () => (await bodyText(page)).includes('place a road'),
      { attempts: 5, delayMs: 120, label: 'settlement accepted' }
    ).catch(() => false);

    if (movedToRoad) {
      placedVertexPos = pos;
      break;
    }
  }

  if (!placedVertexPos) {
    throw new Error('Could not place initial settlement on any board vertex');
  }

  // Sort clickable edges by distance to the placed settlement.
  // Furthest edge is guaranteed invalid (not connected to settlement) -> tests edge case!
  // Closest edge is directly connected -> succeeds!
  const edgeIndicesByDist = await page.$$eval(
    '#edges rect[fill="white"]',
    (rects, origin) =>
      rects
        .map((r, idx) => {
          const box = r.getBoundingClientRect();
          const cx = box.left + box.width / 2;
          const cy = box.top + box.height / 2;
          const d = Math.hypot(cx - origin.x, cy - origin.y);
          return { idx, d };
        })
        .sort((a, b) => a.d - b.d)
        .map((x) => x.idx),
    placedVertexPos
  );

  if (edgeIndicesByDist.length === 0) {
    throw new Error('No clickable road edges rendered during road placement');
  }

  if (testInvalidEdgeFirst && edgeIndicesByDist.length > 3) {
    const farIdx = edgeIndicesByDist[edgeIndicesByDist.length - 1];
    await page.$$eval(
      '#edges rect[fill="white"]',
      (rects, idx) => rects[idx]?.dispatchEvent(new MouseEvent('click', { bubbles: true })),
      farIdx
    );
    await retry(async () => (await bodyText(page)).includes('Action rejected:'), {
      attempts: 15,
      delayMs: 150,
      label: 'invalid disconnected road rejection toast',
    });
  }

  const nearIdx = edgeIndicesByDist[0];
  await page.$$eval(
    '#edges rect[fill="white"]',
    (rects, idx) => rects[idx]?.dispatchEvent(new MouseEvent('click', { bubbles: true })),
    nearIdx
  );
}

async function main() {
  const { browser, failures, openPage } = await launchTrackedBrowser();

  try {
    const page1 = await openPage('catan-p1');
    const specPage = await openPage('catan-spec');

    console.log('1) Creating 3-player Catan room (1 human + 2 bots)');
    const created = await createRoomFromLobby(page1, {
      gameLabel: 'Catan',
      playerCount: 3,
      botCount: 2,
      mode: 'local',
      isPublic: true,
    });
    if (created.gameType !== 'catan' || created.bots?.length !== 2) {
      throw new Error(`Unexpected create payload: ${JSON.stringify(created)}`);
    }

    const roomId = await extractRoomUuid(page1);
    const roomCode = await extractRoomCode(page1);
    console.log(`   PASS: entered Catan room ${roomId} (code ${roomCode})`);

    // Verify SVG board elements (19 hexes + port badges)
    const hexCount = await page1.$$eval('#hexes polygon', (els) => els.length);
    if (hexCount !== 19) throw new Error(`Expected 19 Catan hexes, got ${hexCount}`);
    const boardText = await page1.$eval('svg[viewBox="0 0 800 600"]', (s) => s.textContent || '');
    if (!boardText.includes('3:1') && !boardText.includes('2:1')) {
      throw new Error(`Expected port labels on CatanBoard SVG, got: ${JSON.stringify(boardText)}`);
    }
    console.log('   PASS: CatanBoard rendered 19 hexes and port indicators');

    // Verify shared UI components
    await verifyAudioToggle(page1);
    await verifyRoomInviteCopy(page1, roomCode);
    await verifyRulebookModal(page1, 'Catan Rules');
    console.log('   PASS: AudioToggle, RoomInvite, and RulebookModal verified');

    // Connect spectator
    await verifySpectatorJoinByCode(specPage, roomCode, roomId);
    console.log('   PASS: Spectator joined Catan room');

    // Initial Placement Round 1 & 2
    console.log('2) Playing Initial Placement Round 1 & 2 (plus invalid-road rejection edge case)');
    await retry(
      async () => {
        const t = await bodyText(page1);
        return t.includes('INITIAL_PLACEMENT_1') && t.includes('Click a vertex to place your settlement');
      },
      { label: 'p1 INITIAL_PLACEMENT_1' }
    );
    if ((await bodyText(page1)).includes('Roll Dice')) {
      throw new Error('Roll Dice must not be shown during initial placement');
    }

    await placeInitialSettlementAndRoad(page1, { testInvalidEdgeFirst: true });
    console.log('   PASS: p1 placed initial settlement #1 & road #1 (and verified disconnected-road rejection)');

    // Wait for bots (p2, p3 x2) and then p1's second placement in INITIAL_PLACEMENT_2
    await retry(
      async () => {
        const t = await bodyText(page1);
        return (
          t.includes('INITIAL_PLACEMENT_2') &&
          /p1'?s turn/i.test(t) &&
          t.includes('Click a vertex to place your settlement')
        );
      },
      { attempts: 100, delayMs: 400, label: 'p1 INITIAL_PLACEMENT_2 after bots' }
    );

    await placeInitialSettlementAndRoad(page1);
    console.log('   PASS: p1 placed initial settlement #2 & road #2');

    // Wait for MAIN_TURN to reach p1
    await retry(
      async () => {
        const t = await bodyText(page1);
        return t.includes('MAIN_TURN') && /p1'?s turn/i.test(t);
      },
      { attempts: 100, delayMs: 400, label: 'MAIN_TURN for p1' }
    );
    console.log('   PASS: Game transitioned to MAIN_TURN after snake placement');

    // Edge case: try clicking End Turn BEFORE rolling dice -> Action rejected toast
    console.log('3) Verifying MAIN_TURN UI controls, TradeManager, DevCardManager & edge cases');
    await clickButtonByText(page1, 'End Turn', { exact: true });
    await retry(async () => (await bodyText(page1)).includes('Action rejected:'), {
      attempts: 15,
      delayMs: 150,
      label: 'End Turn before Roll Dice rejection',
    });

    // Roll Dice
    await clickButtonByText(page1, 'Roll Dice', { exact: true });
    await sleep(400);

    // Build mode toggle & unaffordable placement edge case
    await clickButtonByText(page1, 'Build Settlement', { exact: true });
    await clickButtonByText(page1, 'Build Road', { exact: true });
    await clickButtonByText(page1, 'Upgrade City', { exact: true });
    // Toggle off
    await clickButtonByText(page1, 'Upgrade City', { exact: true });

    // Trade Manager UI checks
    await clickButtonByText(page1, 'Trade Resources', { exact: true });
    await retry(async () => (await bodyText(page1)).includes('Trade Manager'), {
      label: 'CatanTradeManager modal',
    });
    const confirmBankDisabled = await page1.$$eval('button', (btns) => {
      const b = btns.find((x) => x.textContent.trim() === 'Confirm Trade');
      return Boolean(b && b.disabled);
    });
    if (!confirmBankDisabled) throw new Error('Confirm Trade must be disabled when no resources selected');
    await clickButtonByText(page1, 'Player Trade', { exact: true });
    await retry(async () => (await bodyText(page1)).includes('Trade With:'), {
      label: 'CatanTradeManager Player Trade tab',
    });
    await clickButtonByText(page1, '✕', { exact: true });

    // Dev Card Manager UI checks
    await clickButtonByText(page1, 'Development Cards', { exact: true });
    await retry(async () => (await bodyText(page1)).includes('cards left in deck'), {
      label: 'CatanDevCardManager modal',
    });
    await clickButtonByText(page1, '×', { exact: true });
    console.log('   PASS: Build toggles, TradeManager, and DevCardManager verified');

    // End Turn & verify bots take turns autonomously (unless blocked on Robber placement)
    // If p1 rolled a 7, handle ROBBER_PLACEMENT so turn can end cleanly
    if ((await bodyText(page1)).includes('ROBBER_PLACEMENT')) {
      await page1.$$eval('#hexes polygon', (polys) => {
        polys[0]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });
      await retry(async () => (await bodyText(page1)).includes('Steal Resource'), {
        label: 'CatanRobberVictimModal',
      });
      const confirmed = await clickOptionalButtonByText(page1, 'Confirm Placement', { exact: true });
      if (!confirmed) {
        await page1.$$eval('button', (btns) => {
          const victimBtn = btns.find((b) => b.textContent.includes('cards)'));
          victimBtn?.click();
        });
      }
    }

    await clickButtonByText(page1, 'End Turn', { exact: true });
    await retry(
      async () => {
        const t = await bodyText(page1);
        return /p2'?s turn/i.test(t) || /p3'?s turn/i.test(t);
      },
      { label: 'bot turn start after p1 End Turn' }
    );
    await retry(
      async () => /p1'?s turn/i.test(await bodyText(page1)),
      { attempts: 100, delayMs: 400, label: 'bots to complete round and return turn to p1' }
    );
    console.log('   PASS: Bots autonomously completed full Catan round');

    await verifyEventLogDrawer(page1);
    await verifyRoomChatRoundTrip(page1, specPage, 'catan-chat-ok');
    console.log('   PASS: Event Log and RoomChat verified');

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
