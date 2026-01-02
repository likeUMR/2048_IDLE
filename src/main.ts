import { Pool } from './Pool';
import { Direction } from './core/GameEngine';
import { BigNumber, BigNumberUtils } from './utils/BigNumber';

const viewport = document.getElementById('viewport');
if (!viewport) throw new Error('Viewport not found');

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
      nextPool.getEngine().addStock({ m: maxExp, e: 0 });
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

// Horizontal scroll with wheel - optimized for smoothness
viewport.addEventListener('wheel', (e) => {
  if (Math.abs(e.deltaY) > 0) {
    // Standardize scroll speed across browsers
    const speed = 1.5;
    viewport.scrollLeft += e.deltaY * speed;
    e.preventDefault();
  }
}, { passive: false });

// Tracking for Global Score rate (5s moving average)
const scoreHistory: { timestamp: number; score: BigNumber }[] = [];

function updateGlobalScoreUI() {
  const tier1Engine = pools[0].getEngine();
  const currentScore = tier1Engine.getScore();
  const now = Date.now();
  
  // Record current score
  scoreHistory.push({ timestamp: now, score: currentScore });
  
  // Keep only last 5 seconds of history
  while (scoreHistory.length > 0 && scoreHistory[0].timestamp < now - 5000) {
    scoreHistory.shift();
  }
  
  // Calculate Rate: (Latest - Oldest) / TimeDelta
  let rate: BigNumber = { m: 0, e: 0 };
  if (scoreHistory.length > 1) {
    const oldest = scoreHistory[0];
    const latest = scoreHistory[scoreHistory.length - 1];
    const timeDelta = (latest.timestamp - oldest.timestamp) / 1000;
    
    if (timeDelta > 0) {
      // Delta = LatestScore - OldestScore
      const deltaScore = BigNumberUtils.add(latest.score, { m: -oldest.score.m, e: oldest.score.e });
      // Rate = Delta / timeDelta
      rate = { m: deltaScore.m / timeDelta, e: deltaScore.e };
      // Normalize if m < 1 (except if 0)
      if (rate.m !== 0 && Math.abs(rate.m) < 1) {
        rate.m *= 10;
        rate.e -= 1;
      }
    }
  }

  const globalScoreEl = document.getElementById('global-score');
  const globalRateEl = document.getElementById('global-score-rate');
  
  if (globalScoreEl) globalScoreEl.textContent = `Total Score: ${BigNumberUtils.format(currentScore)}`;
  if (globalRateEl) globalRateEl.textContent = `(+${BigNumberUtils.format(rate)}/s)`;
}

// Game Loop for stock generation (1s)
setInterval(() => {
  for (let i = 0; i < pools.length; i++) {
    const currentPool = pools[i];
    const currentEngine = currentPool.getEngine();
    
    let rate: BigNumber = { m: 0, e: 0 };
    if (i < pools.length - 1) {
      const nextPool = pools[i + 1]; // Higher tier
      rate = nextPool.getEngine().getTotalValue();
    }
    
    if (rate.m > 0) {
      currentEngine.addStock(rate);
    }
    
    // Explicitly update display with the rate we just calculated
    currentPool.updateDisplay(rate);
  }
}, 1000);

// Global UI update loop (faster than 1s for smoother score rate)
setInterval(() => {
  updateGlobalScoreUI();
}, 200);
