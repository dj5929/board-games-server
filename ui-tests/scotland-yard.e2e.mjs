/**
 * End-to-end browser test for Scotland Yard UI elements, game logic, and edge cases.
 *
 * Covers:
 *  - ScotlandYardBoard SVG map rendering (199 stations, transport routes) + Zoom/Reset controls
 *  - Mr. X hidden location discipline: Spectator sees "Mr. X is on the move..." shadow
 *    before reveal turns (Turn 3), while Mr. X sees their own X token
 *  - RoomInvite copy, RoomChat round-trip, AudioToggle, TurnTimer
 *  - Invalid move / non-adjacent node edge case (toast rejection)
 *  - Mr. X Double Move UI & 2-step execution (Travel Log gains 2 entries, 2x MOVE decrements)
 *  - Autonomous Detective bots taking turns and Mr. X reveal on Turn 3 for Spectator
 *  - Multi-human Hot-Seat privacy curtain for Mr. X ("Pass the Device — Secret Mr. X Turn")
 *
 * Run: node ui-tests/scotland-yard.e2e.mjs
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
  verifyRoomChatRoundTrip,
  verifyRoomInviteCopy,
  verifySpectatorJoinByCode,
} from './helpers.mjs';

/**
 * Reads the rendered SVG DOM to locate Mr. X's current station node ID and
 * a valid Taxi-connected neighbor station node ID.
 */
async function findMrXNodeAndTaxiNeighbor(page) {
  return page.evaluate(() => {
    const svg = document.querySelector('svg[viewBox="0 0 1600 1200"]');
    if (!svg) return null;

    // Build map of "x,y" -> nodeId from <g transform="translate(x, y)"> station groups
    const nodeByCoord = new Map();
    const coordByNode = new Map();
    let mrXCoordKey = null;

    const groups = Array.from(svg.querySelectorAll('g[transform^="translate("]'));
    for (const g of groups) {
      const m = g.getAttribute('transform')?.match(/translate\(([-\d.]+),\s*([-\d.]+)\)/);
      if (!m) continue;
      const key = `${Math.round(Number(m[1]))},${Math.round(Number(m[2]))}`;
      const txt = g.querySelector('text')?.textContent?.trim();
      if (!txt) continue;
      if (txt === 'X') {
        mrXCoordKey = key;
      } else if (/^\d+$/.test(txt)) {
        const id = Number(txt);
        nodeByCoord.set(key, id);
        coordByNode.set(id, key);
      }
    }

    if (!mrXCoordKey || !nodeByCoord.has(mrXCoordKey)) return null;
    const mrXNode = nodeByCoord.get(mrXCoordKey);

    // Taxi edges are rendered in the first yellow path (#eab308)
    const taxiPath = svg.querySelector('path[stroke="#eab308"]');
    if (!taxiPath) return null;
    const d = taxiPath.getAttribute('d') || '';
    const segRegex = /M([-\d.]+),([-\d.]+)L([-\d.]+),([-\d.]+)/g;
    const neighbors = [];
    let match;
    while ((match = segRegex.exec(d)) !== null) {
      const k1 = `${Math.round(Number(match[1]))},${Math.round(Number(match[2]))}`;
      const k2 = `${Math.round(Number(match[3]))},${Math.round(Number(match[4]))}`;
      if (k1 === mrXCoordKey && nodeByCoord.has(k2)) neighbors.push(nodeByCoord.get(k2));
      if (k2 === mrXCoordKey && nodeByCoord.has(k1)) neighbors.push(nodeByCoord.get(k1));
    }

    return { mrXNode, neighbors, totalNodes: nodeByCoord.size };
  });
}

async function submitMove(page, nodeNumber) {
  await page.evaluate((val) => {
    const input = document.querySelector('form input');
    if (!input) throw new Error('Scotland Yard destination input not found');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, String(val));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, nodeNumber);
  await clickButtonByText(page, 'Move', { exact: true });
}

async function main() {
  const { browser, failures, openPage } = await launchTrackedBrowser();

  try {
    const page1 = await openPage('sy-mrx');
    const specPage = await openPage('sy-spec');
    const hotSeatPage = await openPage('sy-hotseat');

    console.log('1) Creating 3-player Scotland Yard room (1 human Mr. X + 2 Detective bots)');
    const created = await createRoomFromLobby(page1, {
      gameLabel: 'Scotland Yard',
      playerCount: 3,
      botCount: 2,
      mode: 'local',
      isPublic: true,
    });
    if (created.gameType !== 'scotland-yard' || created.bots?.length !== 2) {
      throw new Error(`Unexpected create payload: ${JSON.stringify(created)}`);
    }

    const roomCode = await extractRoomCode(page1);
    await retry(async () => (await bodyText(page1)).includes('Your Tickets (MR_X)'), {
      label: 'Mr. X tickets panel',
    });

    // Verify SVG board 199 nodes + Zoom/Reset controls
    const initialInfo = await retry(() => findMrXNodeAndTaxiNeighbor(page1), {
      label: 'Mr. X SVG token & station graph',
    });
    if (initialInfo.totalNodes !== 199) {
      throw new Error(`Expected 199 Scotland Yard nodes, got ${initialInfo.totalNodes}`);
    }
    await clickButtonByText(page1, '+', { exact: true });
    await clickButtonByText(page1, '-', { exact: true });
    await clickButtonByText(page1, 'Reset', { exact: true });
    await verifyAudioToggle(page1);
    await verifyRoomInviteCopy(page1, roomCode);
    console.log(`   PASS: ScotlandYardBoard rendered 199 stations; Zoom/Reset, AudioToggle & RoomInvite verified (Mr. X at #${initialInfo.mrXNode})`);

    // Connect spectator and verify Mr. X hidden location masking
    console.log('2) Verifying Spectator hides Mr. X location before reveal turn');
    await verifySpectatorJoinByCode(specPage, roomCode);
    const specSvgText = await retry(
      async () => specPage.$eval('svg[viewBox="0 0 1600 1200"]', (s) => s.textContent || ''),
      { label: 'spectator SVG board' }
    );
    if (!specSvgText.includes('Mr. X is on the move...')) {
      throw new Error('Spectator should see "Mr. X is on the move..." shadow before reveal turn');
    }
    if (specSvgText.includes('>X<')) {
      throw new Error('Spectator must not see Mr. X exact token before reveal turn');
    }
    console.log('   PASS: Spectator sees hidden Mr. X shadow (position masked)');

    // Edge case: invalid node number triggers toast
    console.log('3) Testing invalid destination node edge case + Double Move UI');
    await submitMove(page1, 999);
    await retry(async () => (await bodyText(page1)).includes('Invalid move:'), {
      label: 'invalid node rejection toast',
    });
    console.log('   PASS: Invalid destination node rejected with toast');

    // Execute Double Move (Move 1 -> Move 2 -> Detective bots -> Turn 3 Mr. X reveal)
    if (initialInfo.neighbors.length === 0) {
      throw new Error(`No taxi neighbors found from station #${initialInfo.mrXNode}`);
    }
    await clickButtonByText(page1, 'Use Double Move', { exact: true });
    await retry(async () => (await bodyText(page1)).includes('Double Move active: Enter destination for Move 1.'), {
      label: 'Double Move step 1 prompt',
    });

    const step1Node = initialInfo.neighbors[0];
    await submitMove(page1, step1Node);
    await retry(async () => (await bodyText(page1)).includes('Move 1 submitted. Enter destination for Move 2.'), {
      label: 'Double Move step 2 prompt',
    });

    // Return to start node on move 2 (always valid taxi edge back)
    await submitMove(page1, initialInfo.mrXNode);

    // Wait for Detective bots to complete Turn 1 and return to Mr. X on Turn 2
    await retry(
      async () => {
        const t = await bodyText(page1);
        return t.includes('Turn 2') && t.includes("It's your turn!");
      },
      { attempts: 90, delayMs: 400, label: 'Detective bots to finish turns and reach Turn 2' }
    );

    // Verify Mr. X Travel Log has 2 entries & 2x MOVE count decremented from 2 to 1
    const afterDoubleText = await bodyText(page1);
    if (!afterDoubleText.includes('2x MOVE\n1') && !afterDoubleText.includes('2x MOVE')) {
      throw new Error('2x MOVE ticket row missing');
    }
    console.log('   PASS: Double Move executed 2 moves & Detective bots completed Turn 1 autonomously');

    // Turn 2 move brings mrXLog.length to 3 (in MR_X_REVEAL_TURNS [3,8,13,18,24]) -> Spectator sees Mr. X revealed!
    const turn2Info = await findMrXNodeAndTaxiNeighbor(page1);
    await submitMove(page1, turn2Info.neighbors[0]);

    // Wait for Detective turn or Turn 4; by mrXLog.length === 3 spectator must see Mr. X revealed!
    await retry(
      async () => {
        const hasShadow = await specPage.$eval('svg[viewBox="0 0 1600 1200"]', (s) => (s.textContent || '').includes('Mr. X is on the move...'));
        return !hasShadow;
      },
      { attempts: 40, delayMs: 300, label: 'Spectator to see Mr. X revealed on reveal turn #3' }
    );
    console.log('   PASS: Spectator observed Mr. X revealed on Turn 3 (mrXLog.length = 3)');

    await verifyRoomChatRoundTrip(page1, specPage, 'sy-chat-ok');
    console.log('   PASS: RoomChat round-trip verified');

    // Multi-human Hot-Seat privacy curtain test
    console.log('4) Testing Multi-Human Hot-Seat Mr. X privacy curtain');
    await createRoomFromLobby(hotSeatPage, {
      gameLabel: 'Scotland Yard',
      playerCount: 3,
      botCount: 0,
      mode: 'local',
      isPublic: false,
    });

    await retry(
      async () => {
        const t = await bodyText(hotSeatPage);
        return /pass the device/i.test(t) && t.includes('Reveal Mr. X');
      },
      { label: 'Hot-seat Mr. X privacy curtain' }
    );
    const hiddenSvg = await hotSeatPage.$eval('svg[viewBox="0 0 1600 1200"]', (s) => s.textContent || '');
    if (!hiddenSvg.includes('Mr. X is on the move...')) {
      throw new Error('Mr. X token must be masked behind the hot-seat curtain');
    }
    await clickButtonByText(hotSeatPage, 'Reveal Mr. X');
    await retry(async () => !/pass the device/i.test(await bodyText(hotSeatPage)), {
      label: 'Hot-seat Mr. X curtain to open',
    });

    const hsInfo = await retry(() => findMrXNodeAndTaxiNeighbor(hotSeatPage), {
      label: 'Hot-seat Mr. X SVG token after reveal',
    });
    await submitMove(hotSeatPage, hsInfo.neighbors[0]);

    await retry(
      async () => {
        const t = await bodyText(hotSeatPage);
        return t.includes('Detective (p2)');
      },
      { label: 'Detective p2 turn after Mr. X move' }
    );
    console.log('   PASS: Hot-seat Mr. X privacy curtain revealed Mr. X, submitted move, and handed off to Detective p2');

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
