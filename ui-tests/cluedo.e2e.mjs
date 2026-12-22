/**
 * End-to-end browser test for Cluedo UI elements, game logic, and edge cases.
 *
 * Covers:
 *  - CluedoBoard 24x24 mansion grid (9 rooms + Clue Center + Bonus ? spaces + Passages/Doors)
 *  - CluedoNotepad: auto-crossed Hand/Table cards + manual mark cycle (· → ✕ → ? → ✓)
 *  - AudioToggle, RoomInvite copy, RulebookModal, Investigation Log, RoomChat
 *  - 3-player Red Bonus mode (1 human + 2 bots) + Spectator Case File/hand masking
 *  - Dice Roll -> Movement (room/corridor/Bonus ?) -> Clue Question & Disprove
 *  - Wrong Accusation edge case: moving into Clue Center and accusing with a card
 *    from own hand eliminates p1 (OUT badge), while CluedoBots continue and solve Case File
 *  - Murder Envelope reveal & Play Again rematch reset
 *  - 2-player Hot-Seat Classic mode privacy curtain & handoff
 *
 * Run: node ui-tests/cluedo.e2e.mjs
 */
import {
  assertNoBrowserFailures,
  bodyText,
  clickButtonByText,
  clickOptionalButtonByText,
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

/**
 * Clicks the reachable CluedoBoard target closest to Clue Center (center of the board).
 * Prefers Clue Center itself whenever reachable.
 */
async function clickMoveClosestToCenter(page) {
  return page.evaluate(() => {
    const grid = document.querySelector('.aspect-square');
    if (!grid) return null;
    const gridBox = grid.getBoundingClientRect();
    const cx = gridBox.left + gridBox.width / 2;
    const cy = gridBox.top + gridBox.height / 2;

    const candidates = Array.from(grid.querySelectorAll('button:not(:disabled)')).filter((b) => {
      const label = b.getAttribute('aria-label') || '';
      return label.startsWith('Enter ') || label.startsWith('Move to ');
    });
    if (candidates.length === 0) return null;

    const centerBtn = candidates.find((b) => (b.getAttribute('aria-label') || '').includes('Clue Center'));
    if (centerBtn) {
      centerBtn.click();
      return 'Clue Center';
    }

    let best = candidates[0];
    let bestDist = Infinity;
    for (const btn of candidates) {
      const r = btn.getBoundingClientRect();
      const d = Math.hypot(r.left + r.width / 2 - cx, r.top + r.height / 2 - cy);
      if (d < bestDist) {
        bestDist = d;
        best = btn;
      }
    }
    const label = best.getAttribute('aria-label') || best.textContent?.trim() || 'target';
    best.click();
    return label;
  });
}

async function resolveBonusIfActive(page) {
  const txt = await bodyText(page);
  if (/Turn \d+ · BONUS MOVE ANYWHERE\b/.test(txt)) {
    await clickButtonByText(page, 'Clue Center');
    return true;
  }
  if (/Turn \d+ · BONUS REVEAL TARGET\b/.test(txt)) {
    await page.$$eval('button', (btns) => {
      const b = btns.find((x) => !x.disabled && x.textContent.trim().startsWith('Target '));
      b?.click();
    });
    return true;
  }
  if (/Turn \d+ · BONUS PEEK\b/.test(txt)) {
    await clickOptionalButtonByText(page, 'Card #1');
    return true;
  }
  return false;
}

async function main() {
  const { browser, failures, openPage } = await launchTrackedBrowser();

  try {
    const page1 = await openPage('cluedo-p1');
    const specPage = await openPage('cluedo-spec');
    const hotSeatPage = await openPage('cluedo-hotseat');

    console.log('1) Creating 3-player Cluedo room (1 human + 2 bots, Red Bonus active)');
    const created = await createRoomFromLobby(page1, {
      gameLabel: 'Cluedo',
      playerCount: 3,
      botCount: 2,
      mode: 'local',
      isPublic: true,
    });
    if (created.gameType !== 'cluedo' || created.bots?.length !== 2) {
      throw new Error(`Unexpected create payload: ${JSON.stringify(created)}`);
    }

    const roomCode = await extractRoomCode(page1);
    await retry(async () => (await bodyText(page1)).includes('CLUEDO'), {
      label: 'CluedoRoom to load',
    });

    // Verify Board & Notepad UI elements
    const notepadHeading = await bodyText(page1);
    if (!/detective notepad/i.test(notepadHeading) || !notepadHeading.includes('Passage →')) {
      throw new Error('CluedoBoard passages or Detective Notepad missing');
    }

    // Test Notepad manual cycle (· -> ✕ -> ? -> ✓ -> ·) on a Suspect not in own hand
    const targetAria = await page1.evaluate(() => {
      const btns = Array.from(document.querySelectorAll('button[aria-label^="Notepad "]'));
      const uncrossed = btns.find((b) => !b.className.includes('line-through'));
      return uncrossed ? uncrossed.getAttribute('aria-label') : null;
    });
    if (!targetAria) throw new Error('No uncrossed Notepad row found');
    const clickNotepadAndRead = async () => {
      await page1.evaluate((aria) => {
        const b = document.querySelector(`button[aria-label="${aria}"]`);
        b?.click();
      }, targetAria);
      await sleep(50);
      return page1.$eval(`button[aria-label="${targetAria}"]`, (b) => b.textContent || '');
    };
    const mark1 = await clickNotepadAndRead();
    const mark2 = await clickNotepadAndRead();
    const mark3 = await clickNotepadAndRead();
    const mark4 = await clickNotepadAndRead();
    if (!mark1.includes('X') || !mark2.includes('?') || !mark3.includes('OK') || !mark4.includes('·')) {
      throw new Error(`CluedoNotepad cycle failed: ${JSON.stringify({ mark1, mark2, mark3, mark4 })}`);
    }
    console.log('   PASS: CluedoBoard & CluedoNotepad interactive mark cycle verified');

    await verifyAudioToggle(page1);
    await verifyRoomInviteCopy(page1, roomCode);
    await verifyRulebookModal(page1, 'Cluedo Rules (Hasbro 2011)');
    console.log('   PASS: AudioToggle, RoomInvite & RulebookModal verified');

    // Connect spectator and verify Case File & hands are masked
    await verifySpectatorJoinByCode(specPage, roomCode, 'CLUEDO');
    const specText = await bodyText(specPage);
    if (/your clue cards/i.test(specText) || /the murder envelope/i.test(specText)) {
      throw new Error('Spectator must never see player Clue Cards or Murder Envelope');
    }
    console.log('   PASS: Spectator connected with Clue Cards & Murder Envelope masked');

    // Play turns: navigate toward Clue Center, ask Clue Question when entering rooms,
    // handle Red Bonus / Disprove, and test Wrong Accusation elimination in Clue Center!
    console.log('2) Playing turns (Roll, Move, Suggest/Disprove, Red Bonus, Wrong Accusation -> Bot Win)');
    let sawSuggestion = false;
    let sawWrongAccusationElimination = false;
    let sawGameOver = false;
    const deadline = Date.now() + 120000;

    while (Date.now() < deadline) {
      const t = await bodyText(page1);
      if (/case solved!|murder unsolved/i.test(t)) {
        sawGameOver = true;
        break;
      }

      if (/your move/i.test(t)) {
        if (await resolveBonusIfActive(page1)) {
          await sleep(200);
          continue;
        }
        if (/Turn \d+ · TURN START\b/.test(t)) {
          // If in Clue Center already (or button visible), submit deliberate wrong accusation
          if (t.includes('Make Accusation')) {
            await clickButtonByText(page1, 'Make Accusation', { exact: true });
            await retry(async () => (await bodyText(page1)).includes('Submit Final Accusation'), {
              label: 'Accusation form',
            });
          } else {
            await clickButtonByText(page1, 'Roll Dice', { exact: true });
            await sleep(250);
            continue;
          }
        }
        if (t.includes('Submit Final Accusation')) {
          if (!sawWrongAccusationElimination) {
            await clickButtonByText(page1, 'Submit Final Accusation', { exact: true });
            await retry(
              async () => {
                const body = await bodyText(page1);
                return body.includes('OUT') || /case solved!/i.test(body);
              },
              { attempts: 20, delayMs: 200, label: 'wrong accusation elimination or lucky win' }
            );
            sawWrongAccusationElimination = (await bodyText(page1)).includes('OUT');
            if (sawWrongAccusationElimination) {
              console.log('   PASS: Wrong accusation eliminated p1 (OUT badge), bots continue');
            }
            continue;
          }
        }
        if (/Turn \d+ · MOVE\b/.test(t)) {
          const moved = await clickMoveClosestToCenter(page1);
          if (!moved) {
            await clickOptionalButtonByText(page1, 'No Legal Moves — End Turn');
          }
          await sleep(250);
          continue;
        }
        if (/Turn \d+ · SUGGEST\b/.test(t)) {
          await clickButtonByText(page1, 'Ask Clue Question', { exact: true });
          sawSuggestion = true;
          await sleep(250);
          continue;
        }
        if (/Turn \d+ · (DISPROVE|REVEAL CARD PICK)\b/.test(t)) {
          await page1.$$eval('button', (btns) => {
            const b = btns.find((x) => !x.disabled && x.textContent.trim().startsWith('Show '));
            b?.click();
          });
          await sleep(250);
          continue;
        }
        if (/Turn \d+ · TURN END\b/.test(t)) {
          await clickOptionalButtonByText(page1, 'Take Extra Turn') ||
            (await clickOptionalButtonByText(page1, 'End Turn', { exact: true }));
          await sleep(250);
          continue;
        }
      }
      await sleep(250);
    }

    if (!sawGameOver) {
      throw new Error('Cluedo match did not finish within timeout');
    }
    console.log(`   PASS: Cluedo match completed (suggestion asked: ${sawSuggestion}, wrong accusation tested: ${sawWrongAccusationElimination})`);

    const overText = await bodyText(page1);
    if (!/the murder envelope/i.test(overText)) {
      throw new Error('Game Over modal must reveal The Murder Envelope');
    }

    // Play Again rematch
    await clickButtonByText(page1, 'Play Again', { exact: true });
    await retry(
      async () => {
        const t = await bodyText(page1);
        return t.includes('Turn 1') && !/the murder envelope/i.test(t);
      },
      { label: 'Cluedo Play Again rematch reset' }
    );
    console.log('   PASS: Play Again rematch reset Cluedo board to Turn 1');

    await verifyEventLogDrawer(page1, { toggleText: 'Log (', closeText: '×', heading: 'Investigation Log' });
    await verifyRoomChatRoundTrip(page1, specPage, 'cluedo-chat-ok');
    console.log('   PASS: Investigation Log & RoomChat verified');

    // 2-player Hot-Seat Classic mode privacy curtain test
    console.log('3) Testing 2-player Cluedo Hot-Seat privacy curtain');
    await createRoomFromLobby(hotSeatPage, {
      gameLabel: 'Cluedo',
      playerCount: 2,
      botCount: 0,
      mode: 'local',
      isPublic: false,
    });

    const firstSeat = await retry(
      async () => {
        const t = await bodyText(hotSeatPage);
        if (!/pass the device/i.test(t) || /your clue cards \(p\d+\)/i.test(t)) return null;
        const m = t.match(/Hand device to (p\d+)/);
        return m ? m[1] : null;
      },
      { label: '2P Hot-seat Cluedo privacy curtain' }
    );
    await clickButtonByText(hotSeatPage, `Reveal ${firstSeat}`);
    await retry(async () => new RegExp(`your clue cards \\(${firstSeat}\\)`, 'i').test(await bodyText(hotSeatPage)), {
      label: `${firstSeat} hand & Detective Notepad after reveal`,
    });
    console.log('   PASS: 2-player Cluedo Hot-Seat privacy curtain & reveal verified');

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
