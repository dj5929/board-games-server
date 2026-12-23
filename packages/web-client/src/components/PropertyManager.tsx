import type { IMonopolyState } from '@packages/monopoly-engine';
import {
  BOARD_SPACES,
  canBuyHouse,
  canMortgageProperty,
  canSellHouse,
  canUnmortgageProperty,
  getColorGroupSpaces,
  getMortgageValue,
  getUnmortgageCost,
} from '@packages/monopoly-engine';
import type { PropertyId } from '@packages/engine-core';

interface Props {
  propertyId: string;
  state: IMonopolyState;
  activePlayerId: string;
  isMyTurn: boolean;
  onAction: (actionType: string, propertyId: string) => void;
  onClose: () => void;
}

export function PropertyManager({ propertyId, state, activePlayerId, isMyTurn, onAction, onClose }: Props) {
  const space = BOARD_SPACES.find((s) => s.id === propertyId);
  const activePlayer = state.players.find((p) => p.id === activePlayerId);

  if (!space || !activePlayer || space.type !== 'PROPERTY') {
    return null;
  }

  const pId = propertyId as PropertyId;
  const isMortgaged = !!state.mortgagedProperties[pId];
  const buildings = state.buildings[pId] || 0;
  
  // Presentation/affordance values come from shared engine legality helpers.
  const mortgageValue = getMortgageValue(space);
  const unmortgageCost = getUnmortgageCost(space);
  const groupSpaces = getColorGroupSpaces(space);
  const groupHasBuildings = groupSpaces.some(s => (state.buildings[s.id] || 0) > 0);

  const canMortgage = canMortgageProperty(state, activePlayerId, pId);
  const canUnmortgage = canUnmortgageProperty(state, activePlayerId, pId);
  const ownsAll = groupSpaces.length > 0 && groupSpaces.every(s => state.ownership[s.id] === activePlayerId);
  const anyMortgaged = groupSpaces.some(s => state.mortgagedProperties[s.id]);
  const canBuyHouseNow = canBuyHouse(state, activePlayerId, pId);
  const canSellHouseNow = canSellHouse(state, activePlayerId, pId);

  return (
    <div className="bg-gray-800 border border-gray-600 rounded-xl p-4 shadow-2xl mt-2 w-full max-w-sm animate-fade-in-up">
      <div className="flex justify-between items-center mb-3">
        <h4 className="text-lg font-bold text-white">{space.name}</h4>
        <button onClick={onClose} className="text-gray-400 hover:text-white transition-colors">
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      <div className="flex justify-between text-sm text-gray-300 mb-4 border-b border-gray-700 pb-2">
        <span>Status: {isMortgaged ? <span className="text-red-400 font-bold">Mortgaged</span> : <span className="text-green-400">Active</span>}</span>
        <span>Buildings: {buildings === 5 ? 'Hotel' : buildings}</span>
      </div>

      <div className="grid grid-cols-2 gap-2">
        {!isMortgaged ? (
          <button 
            onClick={() => onAction('MORTGAGE_PROPERTY', propertyId)}
            disabled={!isMyTurn || !canMortgage}
            className="col-span-2 bg-red-900/50 hover:bg-red-800 text-red-200 border border-red-700 font-bold py-2 px-3 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed text-sm"
            title={groupHasBuildings ? "Sell all buildings in color group first" : ""}
          >
            Mortgage (+${mortgageValue})
          </button>
        ) : (
          <button 
            onClick={() => onAction('UNMORTGAGE_PROPERTY', propertyId)}
            disabled={!isMyTurn || !canUnmortgage}
            className="col-span-2 bg-green-900/50 hover:bg-green-800 text-green-200 border border-green-700 font-bold py-2 px-3 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed text-sm"
          >
            Unmortgage (-${unmortgageCost})
          </button>
        )}

        {space.housePrice && (
          <>
            <button 
              onClick={() => onAction('BUY_HOUSE', propertyId)}
              disabled={!isMyTurn || !canBuyHouseNow}
              className="bg-blue-900/50 hover:bg-blue-800 text-blue-200 border border-blue-700 font-bold py-2 px-3 rounded-lg transition-colors disabled:opacity-30 disabled:cursor-not-allowed text-sm flex flex-col items-center"
              title={!ownsAll ? "Must own full color group" : anyMortgaged ? "Cannot build if group has mortgages" : ""}
            >
              <span>Build</span>
              <span className="text-xs font-normal">${space.housePrice}</span>
            </button>
            <button 
              onClick={() => onAction('SELL_HOUSE', propertyId)}
              disabled={!isMyTurn || !canSellHouseNow}
              className="bg-orange-900/50 hover:bg-orange-800 text-orange-200 border border-orange-700 font-bold py-2 px-3 rounded-lg transition-colors disabled:opacity-30 disabled:cursor-not-allowed text-sm flex flex-col items-center"
            >
              <span>Demolish</span>
              <span className="text-xs font-normal">+${Math.floor(space.housePrice / 2)}</span>
            </button>
          </>
        )}
      </div>
    </div>
  );
}
