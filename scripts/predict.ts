import { BigNumber, BigNumberUtils } from '../src/utils/BigNumber';
import { loadGameConfig, getModuleConfig } from '../src/utils/Config';
import * as fs from 'fs';
import * as path from 'path';

/**
 * 宏观进度预测器 - 适配阶段8 (支持大爆炸与多维增长)
 */

const STATS = {
  AVG_STEPS_TO_FUSION: 112,
  AVG_ENERGY_PER_STEP: 4.64,
  AVG_MAX_EXP_AT_FUSION: 6.44
};

async function simulate() {
  await loadGameConfig();

  // 读取全局配置
  const globalMaxCfg = getModuleConfig(0, 'GlobalMaxTier');
  const ABSOLUTE_MAX_TIER = globalMaxCfg.baseCost.m || 5;
  
  const initialMaxTierCfg = getModuleConfig(0, 'InitialMaxTier');
  let currentMaxTier = initialMaxTierCfg.baseCost.m || 3;

  // 读取场外模拟配置 (Tier -1)
  const simCfg = getModuleConfig(-1, 'Simulation');
  const initialInterval = simCfg.baseCost.m * Math.pow(10, simCfg.baseCost.e) || 10;
  const logMult = simCfg.costMult || 1.125;

  let totalEnergy: BigNumber = { m: 0, e: 0 };
  let cumulativeEnergy: BigNumber = { m: 0, e: 0 };
  let tickRateExponent = 0;
  let currentTime = 0; 
  let isSupercritical = false;
  let bigBangCount = 0;
  const tierStockMults: Record<number, number> = {};

  interface BoardState {
    tier: number;
    stock: BigNumber;
    cumStock: BigNumber;
    fusionCount: number; 
    totalValue: BigNumber;
    unitExp: number;
    stockMultExp: number;
    fusionMultExp: number;
    autoOpLevel: number;
    autoFusionLevel: number;
    stepsTowardFusion: number;
    hasInitialTile: boolean;
  }

  const boards: BoardState[] = [];
  function addBoard(tier: number) {
    boards.push({
      tier: tier,
      stock: tier === 2 ? { m: 6, e: 0 } : { m: 0, e: 0 },
      cumStock: tier === 2 ? { m: 6, e: 0 } : { m: 0, e: 0 },
      fusionCount: 0,
      totalValue: tier === 2 ? { m: 2, e: 0 } : { m: 0, e: 0 },
      unitExp: 1,
      stockMultExp: 0,
      fusionMultExp: 0,
      autoOpLevel: 0,
      autoFusionLevel: 0,
      stepsTowardFusion: 0,
      hasInitialTile: tier === 2
    });
  }

  for (let i = 1; i <= currentMaxTier; i++) {
    addBoard(i);
  }

  function getUnitCost(tier: number, unitExp: number): BigNumber {
    const cfg = getModuleConfig(tier, 'Unit');
    return BigNumberUtils.multiply(cfg.baseCost, Math.pow(cfg.costMult, unitExp - 1));
  }

  function getStockMultCost(tier: number, stockMultExp: number): BigNumber {
    const cfg = getModuleConfig(tier, 'StockMult');
    return BigNumberUtils.multiply(cfg.baseCost, Math.pow(cfg.costMult, stockMultExp));
  }

  function getFusionMultCost(tier: number, fusionMultExp: number): BigNumber {
    const cfg = getModuleConfig(tier, 'FusionMult');
    return BigNumberUtils.multiply(cfg.baseCost, Math.pow(cfg.costMult, fusionMultExp));
  }

  function getAutoOpCost(tier: number, level: number): BigNumber {
    const cfg = getModuleConfig(tier, 'AutoOp');
    return BigNumberUtils.multiply(cfg.baseCost, Math.pow(cfg.costMult, level));
  }

  function getAutoFusionCost(tier: number): BigNumber {
    return getModuleConfig(tier, 'AutoFusion').unlockCost;
  }

  function getTickRateCost(exp: number): BigNumber {
    const cfg = getModuleConfig(0, 'TickRate');
    return BigNumberUtils.multiply(cfg.baseCost, Math.pow(cfg.costMult, exp));
  }

  const STEP_SIZE = 1; 
  let nextLogTime = initialInterval;
  let currentInterval = initialInterval;

  const csvRows: string[] = [];
  // 初始 Header (随着大爆炸会动态变长，但为了 CSV 兼容性，我们先预留足够的位置或者采用固定 Tiers)
  let header = 'Time(s),Energy,TotalGain,TickRate,MaxTier,BigBangs';
  for (let i = 1; i <= ABSOLUTE_MAX_TIER; i++) {
    header += `,T${i}_Stock,T${i}_Fusions`;
  }
  csvRows.push(header);

  console.log(`[Simulator] Starting simulation... Max possible tier: ${ABSOLUTE_MAX_TIER}`);

  try {
    // 模拟直到最终阶大爆炸或达到 30 天
    while (currentTime < 86400 * 30 && bigBangCount < (ABSOLUTE_MAX_TIER - currentMaxTier + 1)) { 
      const tickRateCfg = getModuleConfig(0, 'TickRate');
      const tickRate = Math.pow(tickRateCfg.effectBase, tickRateExponent);

      // 1. 存量生成 (Top-Down)
      for (let i = 0; i < boards.length; i++) {
        const b = boards[i];
        if (i < boards.length - 1) {
          const nextBoard = boards[i + 1];
          let sourceValue = nextBoard.totalValue;
          if (nextBoard.tier === 2 && BigNumberUtils.compare(sourceValue, { m: 2, e: 0 }) < 0 && (nextBoard.hasInitialTile || nextBoard.stock.m > 0)) {
            sourceValue = { m: 2, e: 0 };
          }
          
          const stockMultCfg = getModuleConfig(b.tier, 'StockMult');
          const tMult = tierStockMults[b.tier] || 1;
          const baseRate = BigNumberUtils.multiply(sourceValue, Math.pow(stockMultCfg.effectBase, b.stockMultExp) * tMult);
          const amountToAdd = BigNumberUtils.multiply(baseRate, tickRate * STEP_SIZE);
          
          if (amountToAdd.m > 0) {
            b.stock = BigNumberUtils.add(b.stock, amountToAdd);
            b.cumStock = BigNumberUtils.add(b.cumStock, amountToAdd);
          }
        }
      }

      // 2. 自动化操作与聚变 (Bottom-Up)
      for (let i = 0; i < boards.length; i++) {
        const b = boards[i];
        const autoOpCfg = getModuleConfig(b.tier, 'AutoOp');
        const unitCfg = getModuleConfig(b.tier, 'Unit');
        
        const level = Math.max(1, b.autoOpLevel);
        const freq = 5 * Math.pow(autoOpCfg.effectBase, level - 1) * tickRate;
        const unitValue = Math.pow(unitCfg.effectBase, b.unitExp);
        const unitBN = BigNumberUtils.fromNumber(unitValue);

        const maxMovesFromFreq = freq * STEP_SIZE;
        let actualMoves = 0;
        
        if (BigNumberUtils.compare(b.stock, unitBN) >= 0) {
          if (b.stock.e - unitBN.e > 12) {
            actualMoves = maxMovesFromFreq;
          } else {
            const stockNum = b.stock.m * Math.pow(10, b.stock.e - unitBN.e);
            actualMoves = Math.min(maxMovesFromFreq, Math.floor(stockNum / unitBN.m));
          }
        }

        if (actualMoves >= 1 || b.hasInitialTile) {
          if (actualMoves >= 1) {
            if (b.tier === 1) {
              const stepEnergy = BigNumberUtils.multiply(unitBN, actualMoves * STATS.AVG_ENERGY_PER_STEP);
              totalEnergy = BigNumberUtils.add(totalEnergy, stepEnergy);
              cumulativeEnergy = BigNumberUtils.add(cumulativeEnergy, stepEnergy);
            }
            
            const stockConsumed = BigNumberUtils.multiply(unitBN, actualMoves);
            b.stock = BigNumberUtils.add(b.stock, { m: -stockConsumed.m, e: stockConsumed.e });
            if (b.stock.m < 0) b.stock = { m: 0, e: 0 };
            
            b.stepsTowardFusion += actualMoves;
            b.hasInitialTile = true;
          }
          b.totalValue = BigNumberUtils.multiply(unitBN, 8);
        }

        // 检查聚变条件 (Supercritical 状态下不触发常规聚变)
        if (!isSupercritical && b.stepsTowardFusion >= STATS.AVG_STEPS_TO_FUSION) {
          const fusions = Math.floor(b.stepsTowardFusion / STATS.AVG_STEPS_TO_FUSION);
          b.stepsTowardFusion %= STATS.AVG_STEPS_TO_FUSION;
          b.fusionCount += fusions;
          
          if (i < boards.length - 1) {
            const fusionMultCfg = getModuleConfig(b.tier, 'FusionMult');
            const yieldPerFusion = STATS.AVG_MAX_EXP_AT_FUSION * Math.pow(fusionMultCfg.effectBase, b.fusionMultExp);
            const fusionYield = BigNumberUtils.multiply(BigNumberUtils.fromNumber(fusions), yieldPerFusion);
            
            boards[i+1].stock = BigNumberUtils.add(boards[i+1].stock, fusionYield);
            boards[i+1].cumStock = BigNumberUtils.add(boards[i+1].cumStock, fusionYield);
          }
          b.totalValue = { m: 0, e: 0 };
          b.hasInitialTile = false;
          if (BigNumberUtils.compare(b.stock, unitBN) >= 0) {
            b.hasInitialTile = true;
            b.totalValue = BigNumberUtils.multiply(unitBN, 8);
          }

          // 触发临界状态检查
          if (b.tier === currentMaxTier) {
            isSupercritical = true;
            console.log(`[Time: ${currentTime}s] Tier ${currentMaxTier} reached criticality!`);
          }
        }
      }

      // 3. 大爆炸检查
      if (isSupercritical) {
        const allReady = boards.every(b => b.stepsTowardFusion >= STATS.AVG_STEPS_TO_FUSION);
        if (allReady) {
          bigBangCount++;
          console.log(`[Time: ${currentTime}s] BIG BANG #${bigBangCount}! Unlocking Tier ${currentMaxTier + 1}`);
          
          // 大爆炸效果
          for (let t = 1; t <= currentMaxTier - 2; t++) {
            tierStockMults[t] = (tierStockMults[t] || 1) * 2;
          }
          currentMaxTier++;
          isSupercritical = false;
          totalEnergy = { m: 0, e: 0 };
          tickRateExponent = 0;
          
          // 重置所有棋盘
          boards.forEach(b => {
            b.stock = b.tier === 2 ? { m: 6, e: 0 } : { m: 0, e: 0 };
            b.stepsTowardFusion = 0;
            b.totalValue = b.tier === 2 ? { m: 2, e: 0 } : { m: 0, e: 0 };
            b.hasInitialTile = b.tier === 2;
          });
          
          // 如果还没到绝对上限，增加新棋盘
          if (currentMaxTier <= ABSOLUTE_MAX_TIER && boards.length < currentMaxTier) {
            addBoard(currentMaxTier);
          }
        }
      }

      // 4. 贪婪自动购买
      let bought = true;
      while (bought) {
        bought = false;
        let cheapest: BigNumber = { m: 9, e: 999 };
        let action: (() => void) | null = null;

        const trCost = getTickRateCost(tickRateExponent);
        if (BigNumberUtils.compare(cheapest, trCost) > 0) { cheapest = trCost; action = () => { totalEnergy = BigNumberUtils.add(totalEnergy, { m: -trCost.m, e: trCost.e }); tickRateExponent++; }; }

        for (const b of boards) {
          if (isSupercritical && b.stepsTowardFusion >= STATS.AVG_STEPS_TO_FUSION) continue;

          const uCost = getUnitCost(b.tier, b.unitExp);
          const unitValue = Math.pow(getModuleConfig(b.tier, 'Unit').effectBase, b.unitExp);
          const unitBN = BigNumberUtils.fromNumber(unitValue);
          const canAffordUnitUpgrade = BigNumberUtils.compare(b.stock, BigNumberUtils.multiply(unitBN, 50)) > 0;

          if (canAffordUnitUpgrade && BigNumberUtils.compare(cheapest, uCost) > 0) { cheapest = uCost; action = () => { totalEnergy = BigNumberUtils.add(totalEnergy, { m: -uCost.m, e: uCost.e }); b.unitExp++; }; }
          const sCost = getStockMultCost(b.tier, b.stockMultExp);
          if (BigNumberUtils.compare(cheapest, sCost) > 0) { cheapest = sCost; action = () => { totalEnergy = BigNumberUtils.add(totalEnergy, { m: -sCost.m, e: sCost.e }); b.stockMultExp++; }; }
          const fCost = getFusionMultCost(b.tier, b.fusionMultExp);
          if (BigNumberUtils.compare(cheapest, fCost) > 0) { cheapest = fCost; action = () => { totalEnergy = BigNumberUtils.add(totalEnergy, { m: -fCost.m, e: fCost.e }); b.fusionMultExp++; }; }
          const opCost = getAutoOpCost(b.tier, b.autoOpLevel);
          if (BigNumberUtils.compare(cheapest, opCost) > 0) { cheapest = opCost; action = () => { totalEnergy = BigNumberUtils.add(totalEnergy, { m: -opCost.m, e: opCost.e }); b.autoOpLevel++; }; }
          
          if (b.autoFusionLevel === 0 && b.tier < currentMaxTier) {
            const afCost = getAutoFusionCost(b.tier);
            if (BigNumberUtils.compare(cheapest, afCost) > 0) { cheapest = afCost; action = () => { totalEnergy = BigNumberUtils.add(totalEnergy, { m: -afCost.m, e: afCost.e }); b.autoFusionLevel = 1; }; }
          }
        }
        if (action && BigNumberUtils.compare(totalEnergy, cheapest) >= 0) { action(); bought = true; }
      }

      // 日志记录
      if (currentTime >= nextLogTime) {
        const trVal = Math.pow(getModuleConfig(0, 'TickRate').effectBase, tickRateExponent);
        let row = `${currentTime.toFixed(0)},${BigNumberUtils.format(totalEnergy)},${BigNumberUtils.format(cumulativeEnergy)},${trVal.toFixed(2)},${currentMaxTier},${bigBangCount}`;
        for (let i = 1; i <= ABSOLUTE_MAX_TIER; i++) {
          const b = boards.find(board => board.tier === i);
          if (b) {
            row += `,${BigNumberUtils.format(b.stock)},${b.fusionCount}`;
          } else {
            row += `,0,0`;
          }
        }
        csvRows.push(row);
        nextLogTime += currentInterval;
        currentInterval *= logMult;
      }
      currentTime += STEP_SIZE;
    }
  } catch (e) {
    console.error(`[Simulator] CRITICAL ERROR:`, e);
  }

  const outputPath = path.join(process.cwd(), 'simulation_phase8.csv');
  fs.writeFileSync(outputPath, csvRows.join('\n'));
  console.log(`\n[Done] Results saved to: ${outputPath} (Simulated ${currentTime}s, Big Bangs: ${bigBangCount})`);
}

simulate();
