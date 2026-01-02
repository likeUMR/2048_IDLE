import { Pool } from './Pool';
import { Direction } from './core/GameEngine';
import { BigNumber, BigNumberUtils } from './utils/BigNumber';
import { loadGameConfig, getModuleConfig } from './utils/Config';

const viewport = document.getElementById('viewport');
if (!viewport) throw new Error('Viewport not found');

// Global state
let tickRateExponent = 0;
(window as any).globalTickRate = 1;
(window as any).isGlobalAutoPlayEnabled = true;

const sharedEnergy: { value: BigNumber } = { value: { m: 0, e: 0 } };

function getTickRateUpgradeCost(): BigNumber {
  const cfg = getModuleConfig(0, 'TickRate');
  return BigNumberUtils.multiply(cfg.baseCost, Math.pow(cfg.costMult, tickRateExponent));
}

function updateGlobalTickRateUI() {
  const tickRateValEl = document.getElementById('tick-rate-val');
  const tickRateCostEl = document.getElementById('tick-rate-cost');
  const upgradeBtn = document.getElementById('upgrade-tick-rate') as HTMLButtonElement;
  const autoPlayBtn = document.getElementById('toggle-global-auto-buy') as HTMLButtonElement;
  
  const tickRate = Math.pow(1.125, tickRateExponent);
  (window as any).globalTickRate = tickRate;
  if (tickRateValEl) tickRateValEl.textContent = tickRate.toFixed(2);
  const cost = getTickRateUpgradeCost();
  if (tickRateCostEl) tickRateCostEl.textContent = BigNumberUtils.format(cost);
  if (upgradeBtn) {
    const canAfford = BigNumberUtils.compare(sharedEnergy.value, cost) >= 0;
    upgradeBtn.disabled = !canAfford;
    upgradeBtn.style.opacity = canAfford ? '1' : '0.5';
  }
  if (autoPlayBtn) {
    autoPlayBtn.textContent = `Auto Play: ${(window as any).isGlobalAutoPlayEnabled ? 'ON' : 'OFF'}`;
    autoPlayBtn.style.backgroundColor = (window as any).isGlobalAutoPlayEnabled ? '#776e65' : '#8f7a66';
  }
}

const autoPlayBtn = document.getElementById('toggle-global-auto-buy');
if (autoPlayBtn) {
  autoPlayBtn.addEventListener('click', () => {
    (window as any).isGlobalAutoPlayEnabled = !(window as any).isGlobalAutoPlayEnabled;
    updateGlobalTickRateUI();
    pools.forEach(p => p.updateDisplay({ m: 0, e: 0 })); 
  });
}

function performGlobalAutoBuy() {
  if (!(window as any).isGlobalAutoPlayEnabled) return;
  let boughtAnything = true;
  while (boughtAnything) {
    boughtAnything = false;
    let cheapestCost: BigNumber = { m: 9, e: 999 };
    let bestAction: (() => void) | null = null;

    const trCost = getTickRateUpgradeCost();
    if (BigNumberUtils.compare(cheapestCost, trCost) > 0) {
      cheapestCost = trCost;
      bestAction = () => {
        if (BigNumberUtils.compare(sharedEnergy.value, trCost) >= 0) {
          sharedEnergy.value = BigNumberUtils.add(sharedEnergy.value, { m: -trCost.m, e: trCost.e });
          tickRateExponent++;
          boughtAnything = true;
        }
      };
    }

    for (const pool of pools) {
      const engine = pool.getEngine();
      const upgrades = [
        { cost: engine.getUpgradeCost(), act: () => engine.upgradeUnit() },
        { cost: engine.getStockMultUpgradeCost(), act: () => engine.upgradeStockMult() },
        { cost: engine.getFusionMultUpgradeCost(), act: () => engine.upgradeFusionMult() },
        { cost: engine.getAutoOpUpgradeCost(), act: () => engine.upgradeAutoOp() },
        { cost: engine.getAutoFusionLevel() === 0 ? engine.getAutoFusionUpgradeCost() : { m: 9, e: 999 }, act: () => engine.upgradeAutoFusion() }
      ];
      for (const up of upgrades) {
        if (BigNumberUtils.compare(cheapestCost, up.cost) > 0) {
          cheapestCost = up.cost;
          bestAction = () => { if (up.act()) boughtAnything = true; };
        }
      }
    }

    if (bestAction && BigNumberUtils.compare(sharedEnergy.value, cheapestCost) >= 0) bestAction();
    else boughtAnything = false;
  }
}

const pools: Pool[] = [];

async function start() {
  await loadGameConfig();
  
  for (let i = 1; i <= 5; i++) {
    const pool = new Pool(i, viewport, sharedEnergy);
    pools.push(pool);
  }

  pools.forEach((pool, index) => {
    pool.setupFusion((maxExp) => {
      if (index < pools.length - 1) {
        const nextPool = pools[index + 1];
        const fusionMult = pool.getEngine().getFusionMultiplier();
        nextPool.getEngine().addStock({ m: maxExp * fusionMult, e: 0 });
      }
    });
  });

  requestAnimationFrame(gameLoop);
  setInterval(updateGlobalScoreUI, 200);
}

start();

window.addEventListener('keydown', (e) => {
  const key = e.key.toLowerCase();
  if (['w','a','s','d'].includes(key)) {
    const activePool = pools.find(p => p.isActive());
    if (activePool) activePool.handleInput(({w:'up',s:'down',a:'left',d:'right'} as any)[key]);
  }
});

viewport.addEventListener('wheel', (e) => {
  if (Math.abs(e.deltaY) > 0) { viewport.scrollLeft += e.deltaY * 1.5; e.preventDefault(); }
}, { passive: false });

const scoreHistory: { timestamp: number; score: BigNumber }[] = [];
function updateGlobalScoreUI() {
  const now = Date.now();
  const currentEnergy = sharedEnergy.value;
  if (scoreHistory.length > 0 && BigNumberUtils.compare(currentEnergy, scoreHistory[scoreHistory.length - 1].score) < 0) scoreHistory.length = 0;
  scoreHistory.push({ timestamp: now, score: currentEnergy });
  while (scoreHistory.length > 0 && scoreHistory[0].timestamp < now - 5000) scoreHistory.shift();
  let rate: BigNumber = { m: 0, e: 0 };
  if (scoreHistory.length > 1) {
    const oldest = scoreHistory[0]; const latest = scoreHistory[scoreHistory.length - 1];
    const timeDelta = (latest.timestamp - oldest.timestamp) / 1000;
    if (timeDelta > 0) {
      const delta = BigNumberUtils.add(latest.score, { m: -oldest.score.m, e: oldest.score.e });
      if (delta.m > 0) rate = BigNumberUtils.fromNumber( (delta.m * Math.pow(10, delta.e)) / timeDelta );
    }
  }
  const globalScoreEl = document.getElementById('global-score');
  const globalRateEl = document.getElementById('global-score-rate');
  if (globalScoreEl) globalScoreEl.textContent = `Energy: ${BigNumberUtils.format(currentEnergy)}`;
  if (globalRateEl) globalRateEl.textContent = `(+${BigNumberUtils.format(rate)}/s)`;
  updateGlobalTickRateUI();
}

let lastTickTime = Date.now();
function gameLoop() {
  const now = Date.now();
  const deltaMs = now - lastTickTime;
  
  // 固定逻辑频率为 20Hz (50ms)，如果太快则跳过，太慢则补足
  if (deltaMs >= 50) {
    lastTickTime = now;
    const tickRate = (window as any).globalTickRate || 1;
    // 实际经过的游戏秒数 = 现实秒数 * 时间流速
    const gameSecondsElapsed = (deltaMs / 1000) * tickRate;

    for (let i = 0; i < pools.length; i++) {
      let baseRate: BigNumber = { m: 0, e: 0 };
      if (i < pools.length - 1) baseRate = pools[i + 1].getEngine().getTotalValue();
      
      // 增加存量 = 基础产率 * 游戏时间步长
      if (baseRate.m > 0) {
        const stockToAdd = BigNumberUtils.multiply(baseRate, gameSecondsElapsed);
        pools[i].getEngine().addStock(stockToAdd);
      }
      
      // 界面显示的增速 = 基础产率 * 时间流速
      const displayRate = BigNumberUtils.multiply(baseRate, tickRate);
      pools[i].updateDisplay(displayRate);
    }
    performGlobalAutoBuy();
  }
  requestAnimationFrame(gameLoop);
}

const upgradeBtn = document.getElementById('upgrade-tick-rate');
if (upgradeBtn) {
  upgradeBtn.addEventListener('click', () => {
    const cost = getTickRateUpgradeCost();
    if (BigNumberUtils.compare(sharedEnergy.value, cost) >= 0) {
      sharedEnergy.value = BigNumberUtils.add(sharedEnergy.value, { m: -cost.m, e: cost.e });
      tickRateExponent++;
      updateGlobalTickRateUI();
    }
  });
}
