import { BigNumber, BigNumberUtils } from '../src/utils/BigNumber';
import { loadGameConfig, getModuleConfig } from '../src/utils/Config';
import * as fs from 'fs';
import * as path from 'path';

/**
 * 宏观进度预测器 - 适配阶段7 (完整分层统计版)
 */

const STATS = {
  AVG_STEPS_TO_FUSION: 112,
  AVG_ENERGY_PER_STEP: 4.64,
  AVG_MAX_EXP_AT_FUSION: 6.44
};

async function simulate() {
  await loadGameConfig();

  // 读取全局配置
  const maxTierCfg = getModuleConfig(0, 'MaxTier');
  const MAX_TIER = Math.floor(maxTierCfg.baseCost.m * Math.pow(10, maxTierCfg.baseCost.e)) || 5;

  // 读取场外模拟配置 (Tier -1)
  const simCfg = getModuleConfig(-1, 'Simulation');
  const initialInterval = simCfg.baseCost.m * Math.pow(10, simCfg.baseCost.e) || 10;
  const logMult = simCfg.costMult || 1.125;

  let totalEnergy: BigNumber = { m: 0, e: 0 };
  let cumulativeEnergy: BigNumber = { m: 0, e: 0 };
  let tickRateExponent = 0;
  let currentTime = 0; 

  interface BoardState {
    tier: number;
    stock: BigNumber;
    cumStock: BigNumber; // 累计获得的存量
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
  for (let i = 1; i <= MAX_TIER; i++) {
    boards.push({
      tier: i,
      stock: i === 2 ? { m: 6, e: 0 } : { m: 0, e: 0 },
      cumStock: i === 2 ? { m: 6, e: 0 } : { m: 0, e: 0 },
      fusionCount: 0,
      totalValue: i === 2 ? { m: 2, e: 0 } : { m: 0, e: 0 },
      unitExp: 1,
      stockMultExp: 0,
      fusionMultExp: 0,
      autoOpLevel: 0,
      autoFusionLevel: 0,
      stepsTowardFusion: 0,
      hasInitialTile: i === 2
    });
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
  // 动态生成 Header
  let header = 'Time(s),Energy,TotalGain,TickRate';
  for (let i = 1; i <= MAX_TIER; i++) {
    header += `,T${i}_CumStock,T${i}_Stock,T${i}_Fusions`;
  }
  csvRows.push(header);

  console.log(`[Simulator] Starting simulation for ${MAX_TIER} tiers...`);

  try {
    // 模拟直到最高阶棋盘完成第一次聚变
    while (currentTime < 86400 * 30 && boards[MAX_TIER - 1].fusionCount === 0) { 
      const tickRateCfg = getModuleConfig(0, 'TickRate');
      const tickRate = Math.pow(tickRateCfg.effectBase, tickRateExponent);

      // 1. 存量生成 (Top-Down)
      for (let i = 0; i < boards.length; i++) {
        const b = boards[i];
        if (i < boards.length - 1) {
          const nextBoard = boards[i + 1];
          let sourceValue = nextBoard.totalValue;
          // Tier 2 初始保底
          if (nextBoard.tier === 2 && BigNumberUtils.compare(sourceValue, { m: 2, e: 0 }) < 0 && (nextBoard.hasInitialTile || nextBoard.stock.m > 0)) {
            sourceValue = { m: 2, e: 0 };
          }
          
          const stockMultCfg = getModuleConfig(b.tier, 'StockMult');
          const baseRate = BigNumberUtils.multiply(sourceValue, Math.pow(stockMultCfg.effectBase, b.stockMultExp));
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
        
        // 自动操作：即使没有显式解锁，只要全局开启了 Auto Play (模拟器默认开启)
        // 频率至少按 1 级计算
        const level = Math.max(1, b.autoOpLevel);
        const freq = 5 * Math.pow(autoOpCfg.effectBase, level - 1) * tickRate;
        const unitValue = Math.pow(unitCfg.effectBase, b.unitExp);
        const unitBN = BigNumberUtils.fromNumber(unitValue);

        const maxMovesFromFreq = freq * STEP_SIZE;
        let actualMoves = 0;
        
        // 只有存量足够产生至少一个 Unit 值的 Tile 时才进行操作
        if (BigNumberUtils.compare(b.stock, unitBN) >= 0) {
          // 优化大数计算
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
          // 棋盘总量更新：用于提供给下一阶的存量增长基数
          b.totalValue = BigNumberUtils.multiply(unitBN, 8);
        }

        // 检查聚变条件
        if (b.stepsTowardFusion >= STATS.AVG_STEPS_TO_FUSION) {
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
          // 聚变后状态重置
          b.totalValue = { m: 0, e: 0 };
          b.hasInitialTile = false;
          // 如果聚变后仍有存量，立即补发 Tile 维持产出
          if (BigNumberUtils.compare(b.stock, unitBN) >= 0) {
            b.hasInitialTile = true;
            b.totalValue = BigNumberUtils.multiply(unitBN, 8);
          }
        }
      }

      // 3. 贪婪自动购买
      let bought = true;
      while (bought) {
        bought = false;
        let cheapest: BigNumber = { m: 9, e: 999 };
        let action: (() => void) | null = null;

        // Tick Rate 升级
        const trCost = getTickRateCost(tickRateExponent);
        if (BigNumberUtils.compare(cheapest, trCost) > 0) { cheapest = trCost; action = () => { totalEnergy = BigNumberUtils.add(totalEnergy, { m: -trCost.m, e: trCost.e }); tickRateExponent++; }; }

        for (const b of boards) {
          // Unit 升级策略：只有当产出能支撑 50 次移动时才升级，防止死锁
          const uCost = getUnitCost(b.tier, b.unitExp);
          const unitValue = Math.pow(getModuleConfig(b.tier, 'Unit').effectBase, b.unitExp);
          const unitBN = BigNumberUtils.fromNumber(unitValue);
          const canAffordUnitUpgrade = BigNumberUtils.compare(b.stock, BigNumberUtils.multiply(unitBN, 50)) > 0;

          if (canAffordUnitUpgrade && BigNumberUtils.compare(cheapest, uCost) > 0) { cheapest = uCost; action = () => { totalEnergy = BigNumberUtils.add(totalEnergy, { m: -uCost.m, e: uCost.e }); b.unitExp++; }; }
          
          // 其他升级
          const sCost = getStockMultCost(b.tier, b.stockMultExp);
          if (BigNumberUtils.compare(cheapest, sCost) > 0) { cheapest = sCost; action = () => { totalEnergy = BigNumberUtils.add(totalEnergy, { m: -sCost.m, e: sCost.e }); b.stockMultExp++; }; }
          const fCost = getFusionMultCost(b.tier, b.fusionMultExp);
          if (BigNumberUtils.compare(cheapest, fCost) > 0) { cheapest = fCost; action = () => { totalEnergy = BigNumberUtils.add(totalEnergy, { m: -fCost.m, e: fCost.e }); b.fusionMultExp++; }; }
          const opCost = getAutoOpCost(b.tier, b.autoOpLevel);
          if (BigNumberUtils.compare(cheapest, opCost) > 0) { cheapest = opCost; action = () => { totalEnergy = BigNumberUtils.add(totalEnergy, { m: -opCost.m, e: opCost.e }); b.autoOpLevel++; }; }
          
          if (b.autoFusionLevel === 0) {
            const afCost = getAutoFusionCost(b.tier);
            if (BigNumberUtils.compare(cheapest, afCost) > 0) { cheapest = afCost; action = () => { totalEnergy = BigNumberUtils.add(totalEnergy, { m: -afCost.m, e: afCost.e }); b.autoFusionLevel = 1; }; }
          }
        }
        if (action && BigNumberUtils.compare(totalEnergy, cheapest) >= 0) { action(); bought = true; }
      }

      // 日志记录
      if (currentTime >= nextLogTime) {
        const trVal = Math.pow(getModuleConfig(0, 'TickRate').effectBase, tickRateExponent);
        let row = `${currentTime.toFixed(0)},${BigNumberUtils.format(totalEnergy)},${BigNumberUtils.format(cumulativeEnergy)},${trVal.toFixed(2)}`;
        for (const b of boards) {
          row += `,${BigNumberUtils.format(b.cumStock)},${BigNumberUtils.format(b.stock)},${b.fusionCount}`;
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

  const outputPath = path.join(process.cwd(), 'simulation_phase7.csv');
  fs.writeFileSync(outputPath, csvRows.join('\n'));
  console.log(`\n[Done] Results saved to: ${outputPath} (Simulated ${currentTime}s, T${MAX_TIER} Fusions: ${boards[MAX_TIER-1].fusionCount})`);
}

simulate();
