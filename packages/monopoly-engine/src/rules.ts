import type { PlayerId, PropertyId } from '@packages/engine-core';
import { BOARD_SPACES, BOARD_SPACES_MAP, type IBoardSpace } from './board';
import type { IMonopolyPlayer, IMonopolyState } from './types';

export function getMortgageValue(space: Pick<IBoardSpace, 'price'> | undefined): number {
  return Math.floor((space?.price ?? 0) / 2);
}

export function getUnmortgageCost(space: Pick<IBoardSpace, 'price'> | undefined): number {
  return Math.floor(getMortgageValue(space) * 1.1);
}

export function getColorGroupSpaces(space: Pick<IBoardSpace, 'colorGroup'>): IBoardSpace[] {
  return space.colorGroup
    ? BOARD_SPACES.filter(s => s.colorGroup === space.colorGroup)
    : [];
}

export function isPropertyOwnedBy(state: Readonly<IMonopolyState>, playerId: PlayerId | string, propertyId: PropertyId): boolean {
  return state.ownership[propertyId] === playerId;
}

export function canMortgageProperty(
  state: Readonly<IMonopolyState>,
  playerId: PlayerId | string,
  propertyId: PropertyId
): boolean {
  const space = BOARD_SPACES_MAP.get(propertyId);
  if (!space || space.type !== 'PROPERTY') return false;
  if (!isPropertyOwnedBy(state, playerId, propertyId)) return false;
  if (state.mortgagedProperties[propertyId]) return false;
  const groupSpaces = getColorGroupSpaces(space);
  return !groupSpaces.some(s => (state.buildings[s.id] || 0) > 0);
}

export function canUnmortgageProperty(
  state: Readonly<IMonopolyState>,
  playerId: PlayerId | string,
  propertyId: PropertyId
): boolean {
  const space = BOARD_SPACES_MAP.get(propertyId);
  if (!space || space.type !== 'PROPERTY') return false;
  if (!isPropertyOwnedBy(state, playerId, propertyId)) return false;
  if (!state.mortgagedProperties[propertyId]) return false;
  const player = state.players.find(p => p.id === playerId);
  return Boolean(player && player.money >= getUnmortgageCost(space));
}

export function canBuyHouse(
  state: Readonly<IMonopolyState>,
  playerId: PlayerId | string,
  propertyId: PropertyId
): boolean {
  const space = BOARD_SPACES_MAP.get(propertyId);
  if (!space || space.type !== 'PROPERTY' || !space.colorGroup || !space.housePrice) return false;
  if (!isPropertyOwnedBy(state, playerId, propertyId)) return false;
  const player = state.players.find(p => p.id === playerId);
  if (!player) return false;
  const groupSpaces = getColorGroupSpaces(space);
  if (groupSpaces.length === 0 || !groupSpaces.every(s => state.ownership[s.id] === playerId)) return false;
  if (groupSpaces.some(s => state.mortgagedProperties[s.id])) return false;
  const currentBuildings = state.buildings[space.id] || 0;
  if (currentBuildings >= 5 || player.money < space.housePrice) return false;
  const minBuildings = Math.min(...groupSpaces.map(s => state.buildings[s.id] || 0));
  if (currentBuildings > minBuildings) return false;

  if (currentBuildings === 4) {
    const totalHotels = Object.values(state.buildings).filter(b => b === 5).length;
    if (totalHotels >= 12) return false;
  } else {
    const totalHouses = Object.values(state.buildings)
      .reduce((acc, b) => acc + (b > 0 && b < 5 ? b : 0), 0);
    if (totalHouses >= 32) return false;
  }
  return true;
}

export function canSellHouse(
  state: Readonly<IMonopolyState>,
  playerId: PlayerId | string,
  propertyId: PropertyId
): boolean {
  const space = BOARD_SPACES_MAP.get(propertyId);
  if (!space || space.type !== 'PROPERTY' || !space.colorGroup || !space.housePrice) return false;
  if (!isPropertyOwnedBy(state, playerId, propertyId)) return false;
  const groupSpaces = getColorGroupSpaces(space);
  if (groupSpaces.length === 0 || !groupSpaces.every(s => state.ownership[s.id] === playerId)) return false;
  const currentBuildings = state.buildings[space.id] || 0;
  if (currentBuildings <= 0) return false;
  const maxBuildings = Math.max(...groupSpaces.map(s => state.buildings[s.id] || 0));
  return currentBuildings >= maxBuildings;
}

export function canBuyPropertyAt(
  state: Readonly<IMonopolyState>,
  playerId: PlayerId | string,
  propertyId: PropertyId
): boolean {
  const space = BOARD_SPACES_MAP.get(propertyId);
  if (!space || space.type !== 'PROPERTY' || !space.price) return false;
  if (state.ownership[propertyId]) return false;
  const player = state.players.find(p => p.id === playerId);
  return Boolean(player && player.money >= space.price);
}

export function canBuyPropertyOnCurrentSpace(
  state: Readonly<IMonopolyState>,
  playerId: PlayerId | string
): boolean {
  const player: IMonopolyPlayer | undefined = state.players.find(p => p.id === playerId);
  if (!player) return false;
  const space = BOARD_SPACES[player.position];
  if (!space || space.type !== 'PROPERTY') return false;
  return canBuyPropertyAt(state, playerId, space.id);
}
