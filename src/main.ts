import { Pool } from './Pool';
import { Direction } from './core/GameEngine';
import { BigNumber, BigNumberUtils } from './utils/BigNumber';

const viewport = document.getElementById('viewport');
if (!viewport) throw new Error('Viewport not found');

// Global Tick Rate state
let tickRateExponent = 0;
(window as any).globalTickRate = 1;

function getTickRateUpgradeCost(): BigNumber {
  // Cost = 500 * 10^exponent
  return { m: 5, e: 2 + tickRateExponent };
}

function updateGlobalTickRateUI() {
  const tickRateValEl = document.getElementById('tick-rate-val');
  const tickRateCostEl = document.getElementById('tick-rate-cost');
  const upgradeBtn = document.getElementById('upgrade-tick-rate') as HTMLButtonElement;
  
  const tickRate = Math.pow(1.125, tickRateExponent);
  (window as any).globalTickRate = tickRate;
  
  if (tickRateValEl) tickRateValEl.textContent = tickRate.toFixed(2);
  
  const cost = getTickRateUpgradeCost();
  if (tickRateCostEl) tickRateCostEl.textContent = BigNumberUtils.format(cost);
  
  const tier1Engine = pools[0].getEngine();
  const currentEnergy = tier1Engine.getEnergy();
  
  if (upgradeBtn) {
    const canAfford = BigNumberUtils.compare(currentEnergy, cost) >= 0;
    upgradeBtn.disabled = !canAfford;
    upgradeBtn.style.opacity = canAfford ? '1' : '0.5';
  }
}

const upgradeBtn = document.getElementById('upgrade-tick-rate');
if (upgradeBtn) {
  upgradeBtn.addEventListener('click', () => {
    const cost = getTickRateUpgradeCost();
    const tier1Engine = pools[0].getEngine();
    if (tier1Engine.spendEnergy(cost)) {
      tickRateExponent++;
      updateGlobalTickRateUI();
    }
  });
}

// Create multiple pools (e.g., first 5 elements)
const pools: Pool[] = [];
for (let i = 1; i <= 5; i++) {
  const pool = new Pool(i, viewport);
  pools.push(pool);
}

// Setup Fusion linkage
pools.forEach((pool, index) => {
  pool.setupFusion((maxExp) => {
    // If there is a next tier board, add stock to it
    if (index < pools.length - 1) {
      const nextPool = pools[index + 1];
      const fusionMult = pool.getEngine().getFusionMultiplier();
      const amountToAdd = maxExp * fusionMult;
      nextPool.getEngine().addStock({ m: amountToAdd, e: 0 });
    }
  });
});

// Global Keyboard controls
window.addEventListener('keydown', (event) => {
  const key = event.key.toLowerCase();
  if (['w', 'a', 's', 'd'].includes(key)) {
    const directionMap: Record<string, Direction> = {
      w: 'up',
      s: 'down',
      a: 'left',
      d: 'right',
    };
    
    // Find the active pool and move it
    const activePool = pools.find(p => p.isActive());
    if (activePool) {
      activePool.handleInput(directionMap[key]);
    }
  }
});

// Horizontal scroll with wheel
viewport.addEventListener('wheel', (e) => {
  if (Math.abs(e.deltaY) > 0) {
    const speed = 1.5;
    viewport.scrollLeft += e.deltaY * speed;
    e.preventDefault();
  }
}, { passive: false });

// Tracking for Global Score rate (5s moving average)
const scoreHistory: { timestamp: number; score: BigNumber }[] = [];

function updateGlobalScoreUI() {
  const tier1Engine = pools[0].getEngine();
  const currentEnergy = tier1Engine.getEnergy();
  const now = Date.now();
  
  scoreHistory.push({ timestamp: now, score: currentEnergy });
  while (scoreHistory.length > 0 && scoreHistory[0].timestamp < now - 5000) {
    scoreHistory.shift();
  }
  
  let rate: BigNumber = { m: 0, e: 0 };
  if (scoreHistory.length > 1) {
    const oldest = scoreHistory[0];
    const latest = scoreHistory[scoreHistory.length - 1];
    const timeDelta = (latest.timestamp - oldest.timestamp) / 1000;
    
    if (timeDelta > 0) {
      const deltaEnergy = BigNumberUtils.add(latest.score, { m: -oldest.score.m, e: oldest.score.e });
      rate = { m: deltaEnergy.m / timeDelta, e: deltaEnergy.e };
      if (rate.m !== 0 && Math.abs(rate.m) < 1) {
        rate.m *= 10;
        rate.e -= 1;
      }
    }
  }

  const globalScoreEl = document.getElementById('global-score');
  const globalRateEl = document.getElementById('global-score-rate');
  
  if (globalScoreEl) globalScoreEl.textContent = `Total Energy: ${BigNumberUtils.format(currentEnergy)}`;
  if (globalRateEl) globalRateEl.textContent = `(+${BigNumberUtils.format(rate)}/s)`;
  
  updateGlobalTickRateUI();
}

// Game Loop for stock generation
let lastStockTick = Date.now();
function gameLoop() {
  const now = Date.now();
  const tickRate = (window as any).globalTickRate || 1;
  const elapsed = now - lastStockTick;
  
  // Base interval is 1000ms. With tickRate, it's 1000/tickRate
  if (elapsed >= 1000 / tickRate) {
    lastStockTick = now;
    for (let i = 0; i < pools.length; i++) {
      const currentPool = pools[i];
      const currentEngine = currentPool.getEngine();
      
      let rate: BigNumber = { m: 0, e: 0 };
      if (i < pools.length - 1) {
        const nextPool = pools[i + 1];
        rate = nextPool.getEngine().getTotalValue();
      }
      
      if (rate.m > 0) {
        currentEngine.addStock(rate);
      }
      currentPool.updateDisplay(rate);
    }
  }
  requestAnimationFrame(gameLoop);
}
requestAnimationFrame(gameLoop);

setInterval(() => {
  updateGlobalScoreUI();
}, 200);
