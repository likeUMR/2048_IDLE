import { BigNumber } from './BigNumber';

export interface GameState {
  energy: BigNumber;
  tickRateExponent: number;
  isGlobalAutoPlayEnabled: boolean;
  currentMaxUnlockedTier: number;
  isSupercritical: boolean;
  ftlCoins: number;
  shopUpgrades: Record<string, number>;
  isAutoPlayUnlocked: boolean;
  pools: any[];
  achievements: { id: string, unlocked: boolean }[];
  fusionCounts: Record<number, number>;
  modifiers: any;
  settings: {
    saveInterval: number;
  };
  lastSaveTime: number; // For offline progress
  version: string;
}

export class SaveManager {
  private static readonly SAVE_KEY = '2048_idle_save_data';
  private static readonly VERSION = '1.2.0';

  public static save(state: GameState): void {
    state.version = this.VERSION;
    localStorage.setItem(this.SAVE_KEY, JSON.stringify(state));
  }

  public static load(): GameState | null {
    const data = localStorage.getItem(this.SAVE_KEY);
    if (!data) return null;
    try {
      const state = JSON.parse(data);
      // Migration for versions
      if (state.version === '1.0.0' || state.version === '1.1.0') {
        state.ftlCoins = state.ftlCoins || 0;
        state.shopUpgrades = state.shopUpgrades || {};
        state.isAutoPlayUnlocked = state.isAutoPlayUnlocked !== undefined ? state.isAutoPlayUnlocked : true;
        
        if (state.version === '1.0.0') {
          state.currentMaxUnlockedTier = state.pools.length;
          state.isSupercritical = false;
          state.modifiers = {
            stockMultBaseAdd: 0,
            stockMultTotalMult: 1,
            fusionMultBaseAdd: 0,
            fusionMultTotalMult: 1,
            unitBaseAdd: 0,
            unitTotalMult: 1,
            energyTotalMult: 1,
            tierStockMults: {},
            shopStockMult: 1,
            shopFusionMult: 1,
            shopEnergyMult: 1,
          };
        }
      }
      return state;
    } catch (e) {
      console.error('Failed to parse save data', e);
      return null;
    }
  }

  public static deleteSave(): void {
    localStorage.removeItem(this.SAVE_KEY);
  }
}
