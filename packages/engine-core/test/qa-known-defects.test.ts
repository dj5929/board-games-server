import { describe, expect, it } from 'vitest';
import { isGameType } from '../src';

/**
 * BUG-001 (Low/Medium): `isGameType` uses the `in` operator on a plain object,
 * so inherited Object.prototype property names are accepted as valid game types.
 * This breaks the type-guard contract for untrusted input such as POST /rooms
 * and GET /rooms?gameType=...; callers then index GAME_CONFIGS with a function
 * or object and read undefined config fields.
 *
 * Expected behavior: only own, configured game ids (`monopoly`, `catan`,
 * `scotland-yard`, `night-of-the-ninja`) should return true.
 */
describe('KNOWN DEFECT BUG-001: isGameType must not accept Object.prototype keys', () => {
  it.each(['toString', 'constructor', 'hasOwnProperty', '__proto__', 'valueOf'])(
    'rejects inherited prototype key %s',
    (key) => {
      expect(isGameType(key)).toBe(false);
    }
  );
});
