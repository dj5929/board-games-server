import { IGameEngine, playerId } from '@packages/engine-core';
import type {
  HouseCard,
  NightOfTheNinjaAction,
  NightOfTheNinjaEvent,
  NightOfTheNinjaPlayer,
  NightOfTheNinjaState,
  NinjaCard,
  PlayerPrivateKnowledge,
  ResolutionSubStep,
  ResolveCardPayload
} from '@packages/night-of-the-ninja-engine';
import type { IBotStrategy } from './IBotStrategy';

type NightOfTheNinjaEngineType = IGameEngine<
  NightOfTheNinjaState,
  NightOfTheNinjaAction,
  NightOfTheNinjaEvent
>;

/**
 * Heuristic Night of the Ninja bot. Produces a single legal action per tick
 * for the acting player using only public state and that player's private
 * hand/knowledge (never peeking at hidden opponent Houses or hands).
 */
export class NightOfTheNinjaBot
  implements IBotStrategy<NightOfTheNinjaState, NightOfTheNinjaAction, NightOfTheNinjaEvent>
{
  decide(
    state: NightOfTheNinjaState,
    actingPlayerId: string,
    engine: NightOfTheNinjaEngineType
  ): NightOfTheNinjaAction {
    const pid = playerId(actingPlayerId);
    const player = state.players.find(p => p.id === pid);
    if (!player) {
      return { type: 'PASS_REACT', playerId: pid };
    }

    const candidate = this.chooseAction(state, player);
    if (engine.isValidAction(state, candidate)) {
      return candidate;
    }

    // Safety fallback if a heuristic choice wasn't legal for an edge case.
    for (const fallback of this.fallbacks(state, player)) {
      if (engine.isValidAction(state, fallback)) {
        return fallback;
      }
    }

    return candidate;
  }

  private chooseAction(
    state: NightOfTheNinjaState,
    player: NightOfTheNinjaPlayer
  ): NightOfTheNinjaAction {
    const pid = player.id;
    const knowledge = state.privateKnowledge[pid];

    switch (state.phase) {
      case 'DRAFT_PASS_1':
      case 'DRAFT_PASS_2': {
        const selectable = state.phase === 'DRAFT_PASS_1' ? player.hand : player.hand.slice(1);
        const myHouse = this.getKnownHouse(player, knowledge, player);
        const best = [...selectable].sort(
          (a, b) => this.scoreDraftCard(b, myHouse) - this.scoreDraftCard(a, myHouse)
        )[0];
        if (best) {
          return { type: 'DRAFT_PICK', playerId: pid, cardId: best.id };
        }
        break;
      }

      case 'NIGHT_DECLARE': {
        const matching = player.hand.filter(c => c.category === state.nightStep);
        if (matching.length === 0) {
          return { type: 'DECLARE_NIGHT_CARDS', playerId: pid, cardIds: [] };
        }
        const myHouse = this.getKnownHouse(player, knowledge, player);
        const livingOthers = state.players.filter(p => p.id !== pid && p.isAlive);
        const allLivingKnownAllies =
          livingOthers.length > 0 &&
          livingOthers.every(o =>
            this.isKnownAlly(myHouse, this.getKnownHouse(player, knowledge, o))
          );

        const toDeclare = matching.filter(card => {
          const isForcedKill =
            card.category === 'BLIND_ASSASSIN' || card.tricksterKind === 'JUDGE';
          if (isForcedKill && (livingOthers.length === 0 || allLivingKnownAllies)) {
            return false;
          }
          return true;
        });

        return {
          type: 'DECLARE_NIGHT_CARDS',
          playerId: pid,
          cardIds: toDeclare.map(c => c.id)
        };
      }

      case 'NIGHT_RESOLVE': {
        const sub = state.currentResolution;
        if (sub && sub.actorId === pid) {
          const payload = this.chooseResolvePayload(state, player, knowledge, sub);
          if (payload) {
            return { type: 'RESOLVE_CARD_ACTION', playerId: pid, payload };
          }
        }
        break;
      }

      case 'REACT_WINDOW': {
        const mirrorMonk = player.hand.find(c => c.specialKind === 'MIRROR_MONK');
        if (mirrorMonk) {
          return { type: 'PLAY_REACT', playerId: pid, cardId: mirrorMonk.id };
        }
        const martyr = player.hand.find(c => c.specialKind === 'MARTYR');
        if (martyr) {
          return { type: 'PLAY_REACT', playerId: pid, cardId: martyr.id };
        }
        return { type: 'PASS_REACT', playerId: pid };
      }

      case 'ROUND_SUMMARY':
        return { type: 'NEXT_ROUND', playerId: pid };

      case 'FINISHED':
        break;
    }

    return { type: 'FORCE_TIMEOUT_STEP', playerId: pid };
  }

  private chooseResolvePayload(
    state: NightOfTheNinjaState,
    player: NightOfTheNinjaPlayer,
    knowledge: PlayerPrivateKnowledge | undefined,
    sub: ResolutionSubStep
  ): ResolveCardPayload | null {
    const pid = player.id;
    const myHouse = this.getKnownHouse(player, knowledge, player);
    const others = state.players.filter(p => p.id !== pid);
    const livingOthers = others.filter(p => p.isAlive);

    switch (sub.kind) {
      case 'SELECT_TARGET': {
        if (sub.card.category === 'SPY') {
          const target = this.pickInfoTarget(player, knowledge, others);
          return target ? { subType: 'SELECT_TARGET', targetId: target.id } : null;
        }
        if (sub.card.tricksterKind === 'TROUBLEMAKER') {
          const unrevealed = others.filter(o => !o.houseRevealed);
          const target =
            this.pickInfoTarget(player, knowledge, unrevealed) ??
            this.pickAttackTarget(player, knowledge, myHouse, unrevealed) ??
            others[0];
          return target ? { subType: 'SELECT_TARGET', targetId: target.id } : null;
        }
        const target = this.pickAttackTarget(player, knowledge, myHouse, livingOthers);
        return target ? { subType: 'SELECT_TARGET', targetId: target.id } : null;
      }

      case 'MYSTIC_PICK': {
        const withCards = others.filter(o => o.handCount > 0);
        const target =
          this.pickInfoTarget(player, knowledge, withCards) ??
          this.pickInfoTarget(player, knowledge, others) ??
          others[0];
        if (!target) return null;
        return target.handCount > 0
          ? { subType: 'MYSTIC_PICK', targetId: target.id, cardIndex: 0 }
          : { subType: 'MYSTIC_PICK', targetId: target.id };
      }

      case 'SHAPESHIFTER_PICK': {
        const selfRank = this.houseRankScore(myHouse);
        const shouldConsiderSelf = !player.knowsOwnHouse || selfRank >= 4;
        if (shouldConsiderSelf && others.length > 0) {
          const partner = this.pickInfoTarget(player, knowledge, others) ?? others[0]!;
          return { subType: 'SHAPESHIFTER_PICK', targetAId: pid, targetBId: partner.id };
        }
        if (others.length >= 2) {
          return { subType: 'SHAPESHIFTER_PICK', targetAId: others[0]!.id, targetBId: others[1]!.id };
        }
        const fallbackA = state.players[0];
        const fallbackB = state.players[1];
        return fallbackA && fallbackB
          ? { subType: 'SHAPESHIFTER_PICK', targetAId: fallbackA.id, targetBId: fallbackB.id }
          : null;
      }

      case 'SHAPESHIFTER_DECIDE': {
        const targetA = state.players.find(p => p.id === sub.targetAId);
        const targetB = state.players.find(p => p.id === sub.targetBId);
        if (!targetA || !targetB) {
          return { subType: 'SHAPESHIFTER_DECIDE', swap: false };
        }
        const houseA = this.getKnownHouse(player, knowledge, targetA);
        const houseB = this.getKnownHouse(player, knowledge, targetB);
        if (sub.targetAId === pid || sub.targetBId === pid) {
          const ownHouse = sub.targetAId === pid ? houseA : houseB;
          const otherHouse = sub.targetAId === pid ? houseB : houseA;
          const swap = this.houseRankScore(otherHouse) < this.houseRankScore(ownHouse);
          return { subType: 'SHAPESHIFTER_DECIDE', swap };
        }
        return { subType: 'SHAPESHIFTER_DECIDE', swap: false };
      }

      case 'GRAVE_DIGGER_PICK': {
        const sorted = [...sub.options].sort(
          (a, b) => this.scoreDraftCard(b, myHouse) - this.scoreDraftCard(a, myHouse)
        );
        const picked = sorted[0];
        if (!picked) return null;
        const canPlayImmediately = picked.category !== 'REACT' && picked.category !== 'REVEAL';
        return {
          subType: 'GRAVE_DIGGER_PICK',
          cardId: picked.id,
          playImmediately: canPlayImmediately
        };
      }

      case 'TROUBLEMAKER_DECIDE': {
        const target = state.players.find(p => p.id === sub.targetId);
        const targetHouse = target ? this.getKnownHouse(player, knowledge, target) : null;
        const reveal = Boolean(targetHouse && this.isKnownEnemy(myHouse, targetHouse));
        return { subType: 'TROUBLEMAKER_DECIDE', reveal };
      }

      case 'SPIRIT_MERCHANT_PICK': {
        const withTokens = others
          .filter(o => o.honorTokenCount > 0)
          .sort((a, b) => b.honorTokenCount - a.honorTokenCount);
        const tokenTarget = withTokens[0];
        if (tokenTarget) {
          const knownIndices = new Set(
            (knowledge?.knownHonorTokens[tokenTarget.id] ?? []).map(r => r.tokenIndex)
          );
          let tokenIndex = 0;
          for (let i = 0; i < tokenTarget.honorTokenCount; i++) {
            if (!knownIndices.has(i)) {
              tokenIndex = i;
              break;
            }
          }
          return {
            subType: 'SPIRIT_MERCHANT_PICK',
            targetId: tokenTarget.id,
            mode: 'HONOR_TOKEN',
            tokenIndex
          };
        }
        const houseTarget = this.pickInfoTarget(player, knowledge, others) ?? others[0];
        return houseTarget
          ? { subType: 'SPIRIT_MERCHANT_PICK', targetId: houseTarget.id, mode: 'HOUSE' }
          : null;
      }

      case 'SPIRIT_MERCHANT_DECIDE': {
        const peeked = (knowledge?.knownHonorTokens[sub.targetId] ?? []).find(
          r => r.tokenIndex === sub.targetTokenIndex
        );
        if (!peeked || player.honorTokens.length === 0) {
          return { subType: 'SPIRIT_MERCHANT_DECIDE', swap: false };
        }
        let minIdx = -1;
        let minVal = Infinity;
        player.honorTokens.forEach((val, idx) => {
          if (typeof val === 'number' && val < minVal) {
            minVal = val;
            minIdx = idx;
          }
        });
        if (minIdx >= 0 && peeked.value > minVal) {
          return { subType: 'SPIRIT_MERCHANT_DECIDE', swap: true, actorTokenIndex: minIdx };
        }
        return { subType: 'SPIRIT_MERCHANT_DECIDE', swap: false };
      }

      case 'THIEF_STEAL': {
        const victims = others
          .filter(o => o.honorTokenCount > player.honorTokenCount)
          .sort((a, b) => b.honorTokenCount - a.honorTokenCount);
        const victim = victims[0];
        if (!victim) return null;

        let bestIdx = 0;
        let bestKnownVal = -1;
        for (const rec of knowledge?.knownHonorTokens[victim.id] ?? []) {
          if (rec.tokenIndex < victim.honorTokenCount && rec.value > bestKnownVal) {
            bestKnownVal = rec.value;
            bestIdx = rec.tokenIndex;
          }
        }
        return { subType: 'THIEF_STEAL', targetId: victim.id, tokenIndex: bestIdx };
      }

      case 'SHINOBI_DECIDE': {
        const target = state.players.find(p => p.id === sub.targetId);
        const targetHouse = target ? this.getKnownHouse(player, knowledge, target) : null;
        const kill = targetHouse
          ? myHouse
            ? this.isKnownEnemy(myHouse, targetHouse)
            : targetHouse.house === 'RONIN'
          : false;
        return { subType: 'SHINOBI_DECIDE', kill };
      }
    }
  }

  private pickInfoTarget(
    player: NightOfTheNinjaPlayer,
    knowledge: PlayerPrivateKnowledge | undefined,
    candidates: readonly NightOfTheNinjaPlayer[]
  ): NightOfTheNinjaPlayer | undefined {
    const unknownAlive = candidates.find(
      o => o.isAlive && !this.getKnownHouse(player, knowledge, o)
    );
    if (unknownAlive) return unknownAlive;
    const unknownAny = candidates.find(o => !this.getKnownHouse(player, knowledge, o));
    if (unknownAny) return unknownAny;
    return candidates.find(o => o.isAlive) ?? candidates[0];
  }

  private pickAttackTarget(
    player: NightOfTheNinjaPlayer,
    knowledge: PlayerPrivateKnowledge | undefined,
    myHouse: HouseCard | null,
    candidates: readonly NightOfTheNinjaPlayer[]
  ): NightOfTheNinjaPlayer | undefined {
    if (candidates.length === 0) return undefined;
    return [...candidates].sort((a, b) => {
      const scoreA = this.attackPriority(player, knowledge, myHouse, a);
      const scoreB = this.attackPriority(player, knowledge, myHouse, b);
      return scoreB - scoreA;
    })[0];
  }

  private attackPriority(
    player: NightOfTheNinjaPlayer,
    knowledge: PlayerPrivateKnowledge | undefined,
    myHouse: HouseCard | null,
    target: NightOfTheNinjaPlayer
  ): number {
    const targetHouse = this.getKnownHouse(player, knowledge, target);
    if (this.isKnownEnemy(myHouse, targetHouse)) {
      const rankBonus = targetHouse?.rank ? (6 - targetHouse.rank) * 5 : 10;
      return 100 + rankBonus + target.honorTokenCount * 2;
    }
    if (!targetHouse) {
      return 50 + target.honorTokenCount * 2;
    }
    // Known ally is lowest priority.
    return 10 - this.houseRankScore(targetHouse);
  }

  private scoreDraftCard(card: NinjaCard, myHouse: HouseCard | null): number {
    switch (card.category) {
      case 'REVEAL':
        return myHouse?.house === 'RONIN' ? 70 : 95;
      case 'REACT':
        return card.specialKind === 'MIRROR_MONK' ? 90 : 82;
      case 'SHINOBI':
        return 85 - (card.initiative ?? 6) * 3;
      case 'BLIND_ASSASSIN':
        return 78 - (card.initiative ?? 6) * 3;
      case 'TRICKSTER':
        switch (card.tricksterKind) {
          case 'THIEF':
            return 76;
          case 'JUDGE':
            return 74;
          case 'GRAVE_DIGGER':
            return 70;
          case 'SPIRIT_MERCHANT':
            return 66;
          case 'TROUBLEMAKER':
            return 60;
          case 'SHAPESHIFTER':
            return 58;
          default:
            return 55;
        }
      case 'MYSTIC':
        return 54 - (card.initiative ?? 6) * 2;
      case 'SPY':
        return 46 - (card.initiative ?? 6) * 2;
    }
  }

  private getKnownHouse(
    player: NightOfTheNinjaPlayer,
    knowledge: PlayerPrivateKnowledge | undefined,
    target: NightOfTheNinjaPlayer
  ): HouseCard | null {
    if (target.houseRevealed && target.houseCard) return target.houseCard;
    if (target.id === player.id && player.knowsOwnHouse && player.houseCard) return player.houseCard;
    return knowledge?.knownHouses[target.id] ?? null;
  }

  private isKnownEnemy(myHouse: HouseCard | null, targetHouse: HouseCard | null): boolean {
    if (!myHouse || !targetHouse) return false;
    if (myHouse.house === 'RONIN') return true;
    return targetHouse.house !== myHouse.house;
  }

  private isKnownAlly(myHouse: HouseCard | null, targetHouse: HouseCard | null): boolean {
    if (!myHouse || !targetHouse) return false;
    if (myHouse.house === 'RONIN') return false;
    return targetHouse.house === myHouse.house;
  }

  private houseRankScore(house: HouseCard | null): number {
    if (!house) return 6;
    return house.rank ?? 5.5;
  }

  private fallbacks(
    state: NightOfTheNinjaState,
    player: NightOfTheNinjaPlayer
  ): NightOfTheNinjaAction[] {
    const pid = player.id;
    const actions: NightOfTheNinjaAction[] = [];
    if (state.phase === 'DRAFT_PASS_1' && player.hand[0]) {
      actions.push({ type: 'DRAFT_PICK', playerId: pid, cardId: player.hand[0].id });
    }
    if (state.phase === 'DRAFT_PASS_2' && (player.hand[1] ?? player.hand[0])) {
      actions.push({ type: 'DRAFT_PICK', playerId: pid, cardId: (player.hand[1] ?? player.hand[0])!.id });
    }
    if (state.phase === 'NIGHT_DECLARE') {
      actions.push({ type: 'DECLARE_NIGHT_CARDS', playerId: pid, cardIds: [] });
    }
    if (state.phase === 'REACT_WINDOW') {
      actions.push({ type: 'PASS_REACT', playerId: pid });
    }
    if (state.phase === 'ROUND_SUMMARY') {
      actions.push({ type: 'NEXT_ROUND', playerId: pid });
    }
    actions.push({ type: 'FORCE_TIMEOUT_STEP', playerId: pid });
    return actions;
  }
}
