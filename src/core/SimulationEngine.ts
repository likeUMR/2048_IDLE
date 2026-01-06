import { BigNumber, BigNumberUtils } from '../utils/BigNumber';
import { getModuleConfig, getShopConfig } from '../utils/Config';
import { AchievementManager } from './AchievementManager';

const STATS = {
  AVG_STEPS_TO_FUSION: 112,
  AVG_ENERGY_PER_STEP: 4.64,
  AVG_MAX_EXP_AT_FUSION: 6.44
};

export interface SimState {
  energy: BigNumber;
  tickRateExponent: number;
  pools: SimPoolState[];
  ftlCoins: number;
  shopUpgrades: Record<string, number>;
  currentMaxUnlockedTier: number;
  isSupercritical: boolean;
  tierStockMults: Record<number, number>;
  tierFusionMults: Record<number, number>;
}

export interface SimPoolState {
  tier: number;
  stock: BigNumber;
  spawnExponent: number;
  stockMultExponent: number;
  fusionMultExponent: number;
  autoOpLevel: number;
  autoFusionLevel: number;
  autoBuyLevel: number;
  stepsTowardFusion: number;
  totalValue: BigNumber;
  isCritical?: boolean;
}

export interface SimControl {
  stepSize: number;
  isSkipping: boolean;
}

export interface SimProgressInfo {
  progress: number;
  currentStep: number;
  totalSteps: number;
  remainingSimTime: number;
}

export interface TimelineEvent {
  type: 'TIER_UNLOCK' | 'BIG_BANG' | 'FIRST_FUSION';
  tier?: number;
  time: number;
  runIndex: number;
}

export interface SimResult {
  finalState: SimState;
  gains: {
    energy: BigNumber;
    fusions: number[];
    bigBangs: number;
    upgrades: number;
    totalTime: number;
  };
  timeline: TimelineEvent[];
  manualActions: number;
}

export class SimulationEngine {
  public static async simulate(
    initialState: SimState,
    durationSeconds: number,
    offlineMult: number = 1.0,
    onProgress?: (info: SimProgressInfo) => void,
    control: SimControl = { stepSize: 1, isSkipping: false }
  ): Promise<SimResult> {
    const state = JSON.parse(JSON.stringify(initialState)) as SimState;
    const tickRateCfg = getModuleConfig(0, 'TickRate');
    
    const result: SimResult = {
      finalState: state,
      gains: {
        energy: { m: 0, e: 0 },
        fusions: new Array(state.currentMaxUnlockedTier + 1).fill(0),
        bigBangs: 0,
        upgrades: 0,
        totalTime: durationSeconds
      },
      timeline: [],
      manualActions: 0
    };

    let runIndex = 0;
    // We need to track which tiers have fused in the *current run*.
    // Using a simple set of fused tiers for current run.
    let fusedTiersInRun = new Set<number>();

    // Initial tier unlocks
    for (let i = 1; i <= state.currentMaxUnlockedTier; i++) {
      result.timeline.push({ type: 'TIER_UNLOCK', tier: i, time: 0, runIndex });
    }

    let remainingSeconds = durationSeconds;
    let totalStepsDone = 0;
    let lastReportTime = Date.now();

    // Ensure initial totalValue for pools if they have automation/stock
    state.pools.forEach(p => {
      const uCfg = getModuleConfig(p.tier, 'Unit');
      const unitBase = (uCfg.effectBase || 2) + (AchievementManager.getInstance().getModifiers().unitBaseAdd || 0);
      const unitValue = Math.pow(unitBase, p.spawnExponent);
      const unitBN = BigNumberUtils.fromNumber(unitValue);
      // If pool has automation or is Tier 2, assume it's "active" and providing value
      if ((p.autoOpLevel > 0 || p.tier === 2) && BigNumberUtils.compare(p.totalValue, {m:0, e:0}) === 0) {
        p.totalValue = BigNumberUtils.multiply(unitBN, 8);
      }
    });

    while (remainingSeconds > 0) {
      const elapsedTime = durationSeconds - remainingSeconds;
      if (control.isSkipping) {
        control.stepSize = Math.max(control.stepSize, remainingSeconds / 10);
      }

      const currentStepSize = Math.min(control.stepSize, remainingSeconds);
      const tickRate = Math.pow(tickRateCfg.effectBase, state.tickRateExponent);
      const effectiveTickRate = tickRate * offlineMult;

      // 1. Stock Generation (Top-Down)
      for (let i = 0; i < state.pools.length; i++) {
        const p = state.pools[i];
        if (i < state.pools.length - 1) {
          const nextP = state.pools[i+1];
          let sourceValue = nextP.totalValue;
          
          if ((nextP.tier === 2 || nextP.tier === state.currentMaxUnlockedTier) && BigNumberUtils.compare(sourceValue, { m: 2, e: 0 }) < 0) {
            sourceValue = { m: 2, e: 0 };
          }

          const smCfg = getModuleConfig(p.tier, 'StockMult');
          const stockMultBase = (smCfg.effectBase || 2) + (AchievementManager.getInstance().getModifiers().stockMultBaseAdd || 0);
          const shopStockMult = Math.pow(2, state.shopUpgrades['stockMult'] || 0);
          const tierStockMult = state.tierStockMults[p.tier] || AchievementManager.getInstance().getModifiers().tierStockMults[p.tier] || 1;
          const globalProductionMult = AchievementManager.getInstance().getModifiers().globalProductionMult || 1;
          
          const multiplier = Math.pow(stockMultBase, p.stockMultExponent) * shopStockMult * tierStockMult * globalProductionMult;
          const amountToAdd = BigNumberUtils.multiply(sourceValue, multiplier * effectiveTickRate * currentStepSize);
          
          p.stock = BigNumberUtils.add(p.stock, amountToAdd);
        }
      }

      // 2. Automation & Fusion (Bottom-Up)
      const shopEnergyMult = Math.pow(2, state.shopUpgrades['energyMult'] || 0);
      const achEnergyMult = AchievementManager.getInstance().getModifiers().energyTotalMult || 1;
      const totalEnergyMult = shopEnergyMult * achEnergyMult;

      // Calculate total manual capacity (max 1.0 actions per second shared across all manual pools)
      // T2 is now included in manual capacity if it's not automated
      const manualPools = state.pools.filter(p => p.autoOpLevel === 0);
      const manualCapacityPerPool = manualPools.length > 0 ? (1.0 / manualPools.length) : 0;

      for (let i = 0; i < state.pools.length; i++) {
        const p = state.pools[i];
        const isManualOp = p.autoOpLevel === 0;
        
        const autoOpCfg = getModuleConfig(p.tier, 'AutoOp');
        const manualFreq = manualCapacityPerPool * effectiveTickRate;
        const autoOpFreq = p.autoOpLevel === 0 ? manualFreq : 5 * Math.pow(autoOpCfg.effectBase || 1.125, Math.max(0, p.autoOpLevel - 1)) * effectiveTickRate;
        
        const uCfg = getModuleConfig(p.tier, 'Unit');
        const unitBase = (uCfg.effectBase || 2) + (AchievementManager.getInstance().getModifiers().unitBaseAdd || 0);
        const unitValue = Math.pow(unitBase, p.spawnExponent);
        const unitBN = BigNumberUtils.fromNumber(unitValue);

        const maxMoves = autoOpFreq * currentStepSize;
        let actualMoves = 0;

        if (BigNumberUtils.compare(p.stock, unitBN) >= 0) {
          if (p.stock.e - unitBN.e > 12) {
            actualMoves = maxMoves;
          } else {
            const stockNum = p.stock.m * Math.pow(10, p.stock.e - unitBN.e);
            actualMoves = Math.min(maxMoves, Math.floor(stockNum / unitBN.m));
          }
        }

        if (actualMoves > 0) {
          if (isManualOp) {
            result.manualActions += actualMoves / 5;
          }

          const globalProductionMult = AchievementManager.getInstance().getModifiers().globalProductionMult || 1;
          if (p.tier === 1) {
            const energyGain = BigNumberUtils.multiply(unitBN, actualMoves * STATS.AVG_ENERGY_PER_STEP * totalEnergyMult * globalProductionMult);
            state.energy = BigNumberUtils.add(state.energy, energyGain);
            result.gains.energy = BigNumberUtils.add(result.gains.energy, energyGain);
          }

          const stockConsumed = BigNumberUtils.multiply(unitBN, actualMoves);
          p.stock = BigNumberUtils.add(p.stock, { m: -stockConsumed.m, e: stockConsumed.e });
          if (p.stock.m < 0) p.stock = { m: 0, e: 0 };

          p.stepsTowardFusion += actualMoves;
          // Keep totalValue stable while simulation is running and board is "active"
          p.totalValue = BigNumberUtils.multiply(unitBN, 8);
        } else if (p.tier === 2 && BigNumberUtils.compare(p.stock, unitBN) < 0) {
            // Tier 2 baseline even if stock is low
            p.totalValue = { m: 2, e: 0 };
        }

        // Fusion check
        if (p.stepsTowardFusion >= STATS.AVG_STEPS_TO_FUSION) {
          const fusions = Math.floor(p.stepsTowardFusion / STATS.AVG_STEPS_TO_FUSION);
          p.stepsTowardFusion %= STATS.AVG_STEPS_TO_FUSION;
          
          if (!p.isCritical) {
            p.isCritical = true;
          }
          
          // Track fusion event if it's the first time in this run
          if (!fusedTiersInRun.has(p.tier)) {
            fusedTiersInRun.add(p.tier);
            result.timeline.push({ type: 'FIRST_FUSION', tier: p.tier, time: elapsedTime, runIndex });
          }
          
          if (!result.gains.fusions[p.tier]) {
            // This was the old global first fusion tracking, keep it for legacy if needed, 
            // but we rely on timeline now.
            result.gains.fusions[p.tier] = 0;
          }
          result.gains.fusions[p.tier] += fusions;

          if (i < state.pools.length - 1) {
            const fmCfg = getModuleConfig(p.tier, 'FusionMult');
            const fusionMultBase = (fmCfg.effectBase || 2) + (AchievementManager.getInstance().getModifiers().fusionMultBaseAdd || 0);
            const shopFusionMult = Math.pow(2, state.shopUpgrades['fusionMult'] || 0);
            const tierFusionMult = state.tierFusionMults[p.tier] || AchievementManager.getInstance().getModifiers().tierFusionMults[p.tier] || 1;
            const yieldPerFusion = STATS.AVG_MAX_EXP_AT_FUSION * Math.pow(fusionMultBase, p.fusionMultExponent) * shopFusionMult * tierFusionMult;
            const fusionYield = BigNumberUtils.multiply(BigNumberUtils.fromNumber(fusions), yieldPerFusion);
            
            state.pools[i+1].stock = BigNumberUtils.add(state.pools[i+1].stock, fusionYield);
          }
        }
      }

      // 3. Supercritical & Big Bang Check
      if (!state.isSupercritical && state.pools[state.pools.length - 1].isCritical) {
        state.isSupercritical = true;
      }

      if (state.isSupercritical) {
        const allTiersReady = state.pools.every(p => p.isCritical);
        if (allTiersReady) {
          const globalMaxCfg = getModuleConfig(0, 'GlobalMaxTier');
          const globalMax = (globalMaxCfg.baseCost.m * Math.pow(10, globalMaxCfg.baseCost.e)) || 5;
          if (state.currentMaxUnlockedTier < globalMax) {
            this.performSimBigBang(state);
            runIndex++;
            fusedTiersInRun.clear(); // Reset fusion tracking for new run
            
            result.gains.bigBangs++;
            result.timeline.push({ type: 'BIG_BANG', time: elapsedTime, runIndex: runIndex - 1 }); // End of previous run
            result.timeline.push({ type: 'TIER_UNLOCK', tier: state.currentMaxUnlockedTier, time: elapsedTime, runIndex });
            
            if (result.gains.fusions.length <= state.currentMaxUnlockedTier) {
              const newFusions = new Array(state.currentMaxUnlockedTier + 1).fill(0);
              result.gains.fusions.forEach((val, idx) => newFusions[idx] = val);
              result.gains.fusions = newFusions;
            }
          }
        }
      }

      // 4. Auto-buy
      const upgradesBefore = state.tickRateExponent + state.pools.reduce((acc, p) => acc + p.spawnExponent + p.stockMultExponent + p.fusionMultExponent + p.autoOpLevel + (p.autoFusionLevel?1:0) + (p.autoBuyLevel?1:0), 0);
      const manualBuyActions = this.performSimAutoBuy(state);
      result.manualActions += manualBuyActions;
      
      const upgradesAfter = state.tickRateExponent + state.pools.reduce((acc, p) => acc + p.spawnExponent + p.stockMultExponent + p.fusionMultExponent + p.autoOpLevel + (p.autoFusionLevel?1:0) + (p.autoBuyLevel?1:0), 0);
      result.gains.upgrades += (upgradesAfter - upgradesBefore);

      remainingSeconds -= currentStepSize;
      totalStepsDone++;

      const now = Date.now();
      if (now - lastReportTime > 50) {
        if (onProgress) {
          onProgress({
            progress: (durationSeconds - remainingSeconds) / durationSeconds,
            currentStep: totalStepsDone,
            totalSteps: totalStepsDone + Math.ceil(remainingSeconds / control.stepSize),
            remainingSimTime: remainingSeconds
          });
        }
        await new Promise(resolve => setTimeout(resolve, 0));
        lastReportTime = Date.now();
      }
    }

    if (onProgress) {
      onProgress({
        progress: 1.0,
        currentStep: totalStepsDone,
        totalSteps: totalStepsDone,
        remainingSimTime: 0
      });
    }
    return result;
  }

  private static performSimBigBang(state: SimState) {
    const currentMax = state.currentMaxUnlockedTier;
    state.currentMaxUnlockedTier++;
    for (let t = 1; t <= currentMax - 2; t++) {
      state.tierFusionMults[t] = (state.tierFusionMults[t] || AchievementManager.getInstance().getModifiers().tierFusionMults[t] || 1) * 1.2;
    }
    state.isSupercritical = false;
    state.energy = { m: 0, e: 0 };
    state.tickRateExponent = 0;
    state.pools.forEach(p => {
      p.stock = p.tier === 2 ? { m: 6, e: 0 } : { m: 0, e: 0 };
      p.stepsTowardFusion = 0;
      p.totalValue = p.tier === 2 ? { m: 2, e: 0 } : { m: 0, e: 0 };
      p.isCritical = false;
      // Reset upgrades!
      p.spawnExponent = 1;
      p.stockMultExponent = 0;
      p.fusionMultExponent = 0;
      p.autoOpLevel = 0; 
      p.autoFusionLevel = 0;
      p.autoBuyLevel = 0;
    });
    state.pools.push({
      tier: state.currentMaxUnlockedTier,
      stock: state.currentMaxUnlockedTier === 2 ? { m: 6, e: 0 } : { m: 0, e: 0 },
      spawnExponent: 1,
      stockMultExponent: 0,
      fusionMultExponent: 0,
      autoOpLevel: 0, // Should be 0, not 1
      autoFusionLevel: 0, // Should be 0, not 1
      autoBuyLevel: 0, // Should be 0, not 1
      stepsTowardFusion: 0,
      totalValue: { m: 0, e: 0 },
      isCritical: false
    });
  }

  private static performSimAutoBuy(state: SimState): number {
    let manualActions = 0;
    let bought = true;
    while (bought) {
      bought = false;
      let cheapest: BigNumber = { m: 9, e: 999 };
      let action: (() => void) | null = null;
      let isManual = false;

      const trCfg = getModuleConfig(0, 'TickRate');
      const trCost = BigNumberUtils.multiply(trCfg.baseCost, Math.pow(trCfg.costMult, state.tickRateExponent));
      if (BigNumberUtils.compare(cheapest, trCost) > 0) {
        cheapest = trCost;
        action = () => { state.energy = BigNumberUtils.add(state.energy, { m: -trCost.m, e: trCost.e }); state.tickRateExponent++; };
        isManual = true; // Tick rate is always manual unless there's an upgrade for it (not in current SimState)
      }

      for (const p of state.pools) {
        if (state.isSupercritical && p.stepsTowardFusion >= STATS.AVG_STEPS_TO_FUSION) continue;
        
        const poolIsManual = p.autoBuyLevel === 0;

        const isMaxTier = p.tier === state.currentMaxUnlockedTier;
        const uCfg = getModuleConfig(p.tier, 'Unit');
        const uCost = BigNumberUtils.multiply(uCfg.baseCost, Math.pow(uCfg.costMult, p.spawnExponent - 1));
        if (BigNumberUtils.compare(cheapest, uCost) > 0) {
          cheapest = uCost;
          action = () => { state.energy = BigNumberUtils.add(state.energy, { m: -uCost.m, e: uCost.e }); p.spawnExponent++; };
          isManual = poolIsManual;
        }
        const smCfg = getModuleConfig(p.tier, 'StockMult');
        const smCost = BigNumberUtils.multiply(smCfg.baseCost, Math.pow(smCfg.costMult, p.stockMultExponent));
        if (BigNumberUtils.compare(cheapest, smCost) > 0) {
          cheapest = smCost;
          action = () => { state.energy = BigNumberUtils.add(state.energy, { m: -smCost.m, e: smCost.e }); p.stockMultExponent++; };
          isManual = poolIsManual;
        }
        const fmCfg = getModuleConfig(p.tier, 'FusionMult');
        const fmCost = BigNumberUtils.multiply(fmCfg.baseCost, Math.pow(fmCfg.costMult, p.fusionMultExponent));
        if (BigNumberUtils.compare(cheapest, fmCost) > 0) {
          cheapest = fmCost;
          action = () => { state.energy = BigNumberUtils.add(state.energy, { m: -fmCost.m, e: fmCost.e }); p.fusionMultExponent++; };
          isManual = poolIsManual;
        }
        const aoCfg = getModuleConfig(p.tier, 'AutoOp');
        const aoCost = BigNumberUtils.multiply(aoCfg.baseCost, Math.pow(aoCfg.costMult, p.autoOpLevel));
        if (BigNumberUtils.compare(cheapest, aoCost) > 0) {
          cheapest = aoCost;
          action = () => { state.energy = BigNumberUtils.add(state.energy, { m: -aoCost.m, e: aoCost.e }); p.autoOpLevel++; };
          isManual = poolIsManual;
        }
        if (p.autoFusionLevel === 0 && !isMaxTier) {
          const afCfg = getModuleConfig(p.tier, 'AutoFusion');
          const afCost = afCfg.unlockCost;
          if (BigNumberUtils.compare(cheapest, afCost) > 0) {
            cheapest = afCost;
            action = () => { state.energy = BigNumberUtils.add(state.energy, { m: -afCost.m, e: afCost.e }); p.autoFusionLevel = 1; };
            isManual = poolIsManual;
          }
        }
        // Unlock AutoBuy itself is always manual
        if (p.autoBuyLevel === 0) {
          const abCfg = getModuleConfig(p.tier, 'AutoBuy');
          const abCost = abCfg.unlockCost;
          if (BigNumberUtils.compare(cheapest, abCost) > 0) {
            cheapest = abCost;
            action = () => { state.energy = BigNumberUtils.add(state.energy, { m: -abCost.m, e: abCost.e }); p.autoBuyLevel = 1; };
            isManual = true;
          }
        }
      }
      if (action && BigNumberUtils.compare(state.energy, cheapest) >= 0) {
        // Prevent infinite loop if cost is 0 or extremely small
        if (cheapest.m <= 0 && cheapest.e <= 0) {
          bought = false;
          break;
        }
        action();
        if (isManual) manualActions++;
        bought = true;
      }
    }
    return manualActions;
  }
}
