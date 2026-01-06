import { Pool } from './Pool';
import { BigNumber, BigNumberUtils } from './utils/BigNumber';
import { loadGameConfig, getModuleConfig, getShopConfig, getTickerConfigs } from './utils/Config';
import { AchievementManager } from './core/AchievementManager';
import { SaveManager, GameState } from './utils/SaveManager';
import { SimulationEngine, SimState } from './core/SimulationEngine';

const viewport = document.getElementById('viewport') as HTMLElement;
if (!viewport) throw new Error('Viewport not found');

// Save/Settings state
let saveInterval = 30000;
let lastSaveTime = Date.now();

// Shop state
let ftlCoins = 0;
let isAutoPlayUnlocked = true;
const shopUpgrades: Record<string, number> = {};

// Global state
let tickRateExponent = 0;
(window as any).globalTickRate = 1;
(window as any).isGlobalAutoPlayEnabled = true;
(window as any).currentMaxUnlockedTier = 3;
(window as any).isSupercritical = false;

const sharedEnergy: { value: BigNumber } = { value: { m: 200, e: 0 } };

function getFullState(): GameState {
  const achManager = AchievementManager.getInstance();
  return {
    energy: sharedEnergy.value,
    tickRateExponent: tickRateExponent,
    isGlobalAutoPlayEnabled: (window as any).isGlobalAutoPlayEnabled,
    currentMaxUnlockedTier: (window as any).currentMaxUnlockedTier,
    isSupercritical: (window as any).isSupercritical,
    ftlCoins: ftlCoins,
    shopUpgrades: { ...shopUpgrades },
    isAutoPlayUnlocked: isAutoPlayUnlocked,
    pools: pools.map(p => p.exportState()),
    achievements: achManager.exportState(),
    fusionCounts: achManager.getFusionCounts(),
    modifiers: achManager.getRawModifiers(), // Save raw modifiers without dynamic achievement bonus
    settings: {
      saveInterval: saveInterval / 1000
    },
    version: '1.2.0',
    lastSaveTime: Date.now()
  };
}

function loadFromState(state: GameState) {
  sharedEnergy.value = state.energy;
  tickRateExponent = state.tickRateExponent;
  (window as any).isGlobalAutoPlayEnabled = state.isGlobalAutoPlayEnabled;
  
  const initialMaxTierCfg = getModuleConfig(0, 'InitialMaxTier');
  const initialMaxTier = initialMaxTierCfg.baseCost.m || 3;
  (window as any).currentMaxUnlockedTier = Math.max(state.currentMaxUnlockedTier || 0, initialMaxTier);
  
  (window as any).isSupercritical = state.isSupercritical || false;
  saveInterval = (state.settings?.saveInterval || 30) * 1000;
  
  ftlCoins = state.ftlCoins || 0;
  isAutoPlayUnlocked = state.isAutoPlayUnlocked !== undefined ? state.isAutoPlayUnlocked : true;
  
  Object.keys(shopUpgrades).forEach(key => delete shopUpgrades[key]);
  if (state.shopUpgrades) {
    Object.assign(shopUpgrades, state.shopUpgrades);
  }
  
  // Dev mode: Auto play is always unlocked initially, but we allow shop levels to overwrite it if they exist
  if (shopUpgrades['autoPlay'] === undefined) {
    shopUpgrades['autoPlay'] = 1;
  }

  const achManager = AchievementManager.getInstance();
  if (state.achievements) achManager.importState(state.achievements);
  if (state.fusionCounts) achManager.importFusionCounts(state.fusionCounts);
  if (state.modifiers) {
    Object.keys(state.modifiers).forEach(key => {
      achManager.setModifier(key as any, state.modifiers[key]);
    });
  }
  
  applyShopModifiers();

  pools.length = 0;
  viewport.innerHTML = '';
  for (let i = 1; i <= (window as any).currentMaxUnlockedTier; i++) {
    const pool = new Pool(i, viewport, sharedEnergy);
    pools.push(pool);
  }
  
  setupFusionChain();

  state.pools.forEach((pState, index) => {
    if (pools[index]) {
      pools[index].importState(pState);
    }
  });

  const saveIntervalInput = document.getElementById('save-interval-input') as HTMLInputElement;
  if (saveIntervalInput) saveIntervalInput.value = (saveInterval / 1000).toString();

  updateGlobalScoreUI();
}

async function runSimulation(durationSeconds: number, isOffline: boolean = true) {
  const overlay = document.getElementById('offline-overlay');
  const title = document.getElementById('offline-title');
  const timeDesc = document.getElementById('offline-time-desc');
  const progressBar = document.getElementById('offline-progress-bar');
  const currentTicksEl = document.getElementById('offline-current-ticks');
  const totalTicksEl = document.getElementById('offline-total-ticks');
  const timeRemainingEl = document.getElementById('offline-time-remaining');
  const progressContainer = document.getElementById('offline-progress-container');
  const resultContainer = document.getElementById('offline-result-container');
  const gainsList = document.getElementById('offline-gains-list');
  const closeBtn = document.getElementById('offline-close-btn');
  const speedUpBtn = document.getElementById('offline-speed-up-btn');
  const skipBtn = document.getElementById('offline-skip-btn');

  if (overlay) overlay.style.display = 'flex';
  if (title) title.textContent = isOffline ? 'Offline Progress Simulation' : 'Fast Forwarding Time';
  if (progressContainer) progressContainer.style.display = 'block';
  if (resultContainer) resultContainer.style.display = 'none';

  if (timeDesc) {
    const hours = Math.floor(durationSeconds / 3600);
    const minutes = Math.floor((durationSeconds % 3600) / 60);
    const seconds = Math.floor(durationSeconds % 60);
    timeDesc.textContent = isOffline ? `You were away for ${hours}h ${minutes}m ${seconds}s` : `Simulating ${hours}h ${minutes}m ${seconds}s`;
  }

  const achManager = AchievementManager.getInstance();
  const initialState: SimState = {
    energy: sharedEnergy.value,
    tickRateExponent: tickRateExponent,
    ftlCoins: ftlCoins,
    shopUpgrades: shopUpgrades,
    currentMaxUnlockedTier: (window as any).currentMaxUnlockedTier,
    isSupercritical: (window as any).isSupercritical,
    tierStockMults: { ...achManager.getModifiers().tierStockMults },
    tierFusionMults: { ...achManager.getModifiers().tierFusionMults },
    pools: pools.map(p => {
      const engine = p.getEngine();
      return {
        tier: engine.getTier(),
        stock: engine.getStock(),
        spawnExponent: engine.getSpawnExponent(),
        stockMultExponent: engine.getStockMultExponent(),
        fusionMultExponent: engine.getFusionMultExponent(),
        autoOpLevel: engine.getAutoOpLevel(),
        autoFusionLevel: engine.getAutoFusionLevel(),
        autoBuyLevel: engine.getAutoBuyLevel(),
        stepsTowardFusion: (p as any).stepsTowardFusion || 0,
        totalValue: engine.getTotalValue()
      };
    })
  };

  let offlineMult = 0.333;
  const level = shopUpgrades['offlineRate'] || 0;
  if (level === 1) offlineMult = 0.666;
  if (level >= 2) offlineMult = 1.0;

  const control: any = { stepSize: 1, isSkipping: false };

  const speedUpHandler = () => {
    control.stepSize *= 2;
  };
  const skipHandler = () => {
    control.isSkipping = true;
  };

  if (speedUpBtn) speedUpBtn.addEventListener('click', speedUpHandler);
  if (skipBtn) skipBtn.addEventListener('click', skipHandler);

  const result = await SimulationEngine.simulate(
    initialState, 
    durationSeconds, 
    isOffline ? offlineMult : 1.0,
    (info) => {
      if (progressBar) progressBar.style.width = `${info.progress * 100}%`;
      if (currentTicksEl) currentTicksEl.textContent = info.currentStep.toLocaleString();
      if (totalTicksEl) totalTicksEl.textContent = info.totalSteps.toLocaleString();
      if (timeRemainingEl) timeRemainingEl.textContent = info.remainingSimTime.toFixed(2);
    },
    control
  );

  if (speedUpBtn) speedUpBtn.removeEventListener('click', speedUpHandler);
  if (skipBtn) skipBtn.removeEventListener('click', skipHandler);

  const resultState = result.finalState;
  sharedEnergy.value = resultState.energy;
  tickRateExponent = resultState.tickRateExponent;
  (window as any).currentMaxUnlockedTier = resultState.currentMaxUnlockedTier;
  (window as any).isSupercritical = resultState.isSupercritical;
  
  if (result.gains.bigBangs > 0) {
    Object.keys(resultState.tierStockMults).forEach(tier => {
      achManager.setModifier('tierStockMults', { ...achManager.getModifiers().tierStockMults, [tier]: resultState.tierStockMults[Number(tier)] });
    });
  }

  if (pools.length < resultState.currentMaxUnlockedTier) {
    viewport.innerHTML = '';
    pools.length = 0;
    for (let i = 1; i <= resultState.currentMaxUnlockedTier; i++) {
      const pool = new Pool(i, viewport, sharedEnergy);
      pools.push(pool);
    }
    setupFusionChain();
  }

  resultState.pools.forEach((simP, index) => {
    if (pools[index]) {
      const engine = pools[index].getEngine();
      engine.importState({
        stock: simP.stock,
        spawnExponent: simP.spawnExponent,
        stockMultExponent: simP.stockMultExponent,
        fusionMultExponent: simP.fusionMultExponent,
        autoOpLevel: simP.autoOpLevel,
        autoFusionLevel: simP.autoFusionLevel,
        autoBuyLevel: simP.autoBuyLevel,
        grid: (engine.exportState() as any).grid
      });
    }
  });

  updateGlobalTickRateUI();
  updateGlobalScoreUI();
  
  if (title) title.textContent = 'Simulation Complete';
  if (progressContainer) progressContainer.style.display = 'none';
  if (resultContainer) resultContainer.style.display = 'flex';
  if (gainsList) {
    let html = `
      <div style="color: #e24c4c; font-weight: bold; margin-bottom: 1vh; border-bottom: 1px solid rgba(226,76,76,0.3); padding-bottom: 0.5vh;">GAINS SUMMARY</div>
      <div>⚡ Energy Gained: <span style="color: #4CAF50; font-weight: bold;">${BigNumberUtils.format(result.gains.energy)}</span></div>
      <div>📦 Upgrades Purchased: <span style="color: #8f7a66; font-weight: bold;">${result.gains.upgrades}</span></div>
      <div>💥 Big Bangs Triggered: <span style="color: #e24c4c; font-weight: bold;">${result.gains.bigBangs}</span></div>
      <div style="margin-top: 1vh; color: #776e65; font-weight: bold; font-size: 1.6vh;">Fusions by Tier:</div>
      <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 0.5vh; font-size: 1.6vh;">
    `;
    result.gains.fusions.forEach((count, tier) => {
      if (tier === 0 || count === 0) return;
      html += `<div>T${tier}: <span style="color: #8f7a66;">${count}</span></div>`;
    });
    html += `</div>`;
    gainsList.innerHTML = html;
  }

  if (closeBtn) {
    const handleClose = () => {
      if (overlay) overlay.style.display = 'none';
      closeBtn.removeEventListener('click', handleClose);
      lastSaveTime = Date.now();
      SaveManager.save(getFullState());
    };
    closeBtn.addEventListener('click', handleClose);
  }
}

function applyShopModifiers() {
  const achManager = AchievementManager.getInstance();
  const shopConfigs = getShopConfig();
  
  shopConfigs.forEach(item => {
    const level = shopUpgrades[item.id] || 0;
    if (item.type === 'multiplier') {
      const multiplier = Math.pow(item.valuePerLevel, level);
      const modifierKey = `shop${item.id.charAt(0).toUpperCase() + item.id.slice(1)}`;
      achManager.setModifier(modifierKey as any, multiplier);
    } else if (item.id === 'autoPlay') {
      isAutoPlayUnlocked = level >= 1;
    }
  });
  
  const autoPlayBtn = document.getElementById('toggle-global-auto-buy');
  if (autoPlayBtn) {
    autoPlayBtn.style.display = isAutoPlayUnlocked ? 'block' : 'none';
  }
}

function setupShop() {
  const watchAdBtn = document.getElementById('watch-ad-btn');
  if (watchAdBtn) {
    watchAdBtn.addEventListener('click', () => {
      ftlCoins += 10;
      updateShopUI();
      SaveManager.save(getFullState());
    });
  }
  updateShopUI();
}

function updateShopUI() {
  const coinsVal = document.getElementById('ftl-coins-val');
  if (coinsVal) coinsVal.textContent = ftlCoins.toString();

  const container = document.getElementById('shop-items-container');
  if (!container) return;

  const shopConfigs = getShopConfig();

  container.innerHTML = shopConfigs.map(item => {
    const level = shopUpgrades[item.id] || 0;
    const isMaxed = item.maxLevel !== 9999 && level >= item.maxLevel;
    const cost = Math.floor(item.baseCost * Math.pow(item.costMult, level));
    const canAfford = ftlCoins >= cost;
    
    let currentBonus = "1x";
    let nextBonus = "1x";
    if (item.type === 'multiplier') {
      currentBonus = `${Math.pow(item.valuePerLevel, level).toFixed(2)}x`;
      nextBonus = isMaxed ? "MAX" : `${Math.pow(item.valuePerLevel, level + 1).toFixed(2)}x`;
    } else {
      currentBonus = level >= 1 ? "Unlocked" : "Locked";
      nextBonus = level >= 1 ? "MAX" : "Unlocked";
    }
    const maxBonus = (item.maxLevel === 9999) ? "∞" : (item.type === 'multiplier' ? `${Math.pow(item.valuePerLevel, item.maxLevel).toFixed(2)}x` : "Unlocked");

    return `
      <div style="background: rgba(143, 122, 102, 0.1); border: 2px solid #8f7a66; padding: 2.5vh; border-radius: 8px; display: flex; flex-direction: column; justify-content: space-between; transition: all 0.2s;">
        <div>
          <div style="font-weight: bold; font-size: 2.2vh; color: #776e65; margin-bottom: 1vh;">${item.name}</div>
          <div style="font-size: 1.6vh; color: #8f7a66; margin-bottom: 2vh;">${item.description}</div>
          <div style="background: rgba(255,255,255,0.3); padding: 1vh; border-radius: 4px; margin-bottom: 2vh; font-size: 1.4vh; color: #776e65;">
            <div>Level: ${level}${item.maxLevel === 9999 ? '' : ` / ${item.maxLevel}`}</div>
            <div>Current: <span style="font-weight: bold; color: #e24c4c;">${currentBonus}</span></div>
            ${!isMaxed ? `<div>Next: <span style="font-weight: bold; color: #4CAF50;">${nextBonus}</span></div>` : ''}
            ${item.maxLevel !== 9999 ? `<div>Max: <span style="font-weight: bold;">${maxBonus}</span></div>` : ''}
          </div>
        </div>
        <div style="margin-top: auto;">
          <button class="buy-shop-item-btn" data-id="${item.id}" 
            ${(canAfford && !isMaxed) ? '' : 'disabled'}
            style="width: 100%; padding: 1.5vh; font-size: 1.8vh; background-color: ${isMaxed ? '#776e65' : (canAfford ? '#4CAF50' : '#8f7a66')}; border: none; color: white; border-radius: 4px; cursor: ${canAfford ? 'pointer' : 'not-allowed'}; opacity: ${canAfford ? '1' : '0.6'}; font-weight: bold;">
            ${isMaxed ? 'MAXED OUT' : `BUY FOR ${cost} FTL`}
          </button>
        </div>
      </div>
    `;
  }).join('');

  container.querySelectorAll('.buy-shop-item-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-id');
      const item = shopConfigs.find(i => i.id === id);
      if (item) {
        const level = shopUpgrades[item.id] || 0;
        const cost = Math.floor(item.baseCost * Math.pow(item.costMult, level));
        if (ftlCoins >= cost && (item.maxLevel === 9999 || level < item.maxLevel)) {
          if (item.id.startsWith('timeWarp')) {
            const duration = item.valuePerLevel;
            ftlCoins -= cost;
            runSimulation(duration, false);
            updateShopUI();
            SaveManager.save(getFullState());
            return;
          }
          ftlCoins -= cost;
          shopUpgrades[item.id] = level + 1;
          applyShopModifiers();
          updateShopUI();
          SaveManager.save(getFullState());
        }
      }
    });
  });
}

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
  
  const isBigBangShowing = document.getElementById('big-bang-overlay')!.style.display === 'flex';
  
  if (upgradeBtn) {
    const canAfford = BigNumberUtils.compare(sharedEnergy.value, cost) >= 0;
    upgradeBtn.disabled = !canAfford || isBigBangShowing;
    upgradeBtn.style.opacity = (canAfford && !isBigBangShowing) ? '1' : '0.5';
    upgradeBtn.style.borderColor = (canAfford && !isBigBangShowing) ? '#4CAF50' : '#776e65';
    upgradeBtn.style.backgroundColor = (canAfford && !isBigBangShowing) ? '#e7f3e8' : '#f9f6f2';
  }
  if (autoPlayBtn) {
    autoPlayBtn.textContent = `Auto Play: ${(window as any).isGlobalAutoPlayEnabled ? 'ON' : 'OFF'}`;
    autoPlayBtn.style.backgroundColor = (window as any).isGlobalAutoPlayEnabled ? '#e7f3e8' : '#f9f6f2';
    autoPlayBtn.style.borderColor = (window as any).isGlobalAutoPlayEnabled ? '#4CAF50' : '#776e65';
    autoPlayBtn.disabled = isBigBangShowing;
    autoPlayBtn.style.opacity = isBigBangShowing ? '0.5' : '1';
  }
}

const autoPlayBtn = document.getElementById('toggle-global-auto-buy');
if (autoPlayBtn) {
  autoPlayBtn.addEventListener('click', () => {
    if (document.getElementById('big-bang-overlay')!.style.display === 'flex') return;
    (window as any).isGlobalAutoPlayEnabled = !(window as any).isGlobalAutoPlayEnabled;
    updateGlobalTickRateUI();
    pools.forEach(p => p.updateDisplay({ m: 0, e: 0 })); 
  });
}

function performGlobalAutoBuy() {
  const offlineOverlay = document.getElementById('offline-overlay');
  if (offlineOverlay && offlineOverlay.style.display !== 'none') return;
  if (!(window as any).isGlobalAutoPlayEnabled || document.getElementById('big-bang-overlay')!.style.display === 'flex') return;
  
  // Auto Big Bang Trigger
  const maxTier = (window as any).currentMaxUnlockedTier;
  const isSupercritical = (window as any).isSupercritical;
  if (isSupercritical) {
    const allCritical = pools.every(p => p.getEngine().isGameOver());
    if (allCritical) {
      const globalMaxCfg = getModuleConfig(0, 'GlobalMaxTier');
      const globalMax = (globalMaxCfg.baseCost.m * Math.pow(10, globalMaxCfg.baseCost.e)) || 5;
      if (maxTier < globalMax) {
        performBigBang();
        return;
      }
    }
  }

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
      if (pool.getEngine().isGameOver() && (window as any).isSupercritical) continue;

      const engine = pool.getEngine();
      const isMaxTier = engine.getTier() === (window as any).currentMaxUnlockedTier;
      const upgrades = [
        { cost: engine.getUpgradeCost(), act: () => engine.upgradeUnit() },
        { cost: engine.getStockMultUpgradeCost(), act: () => engine.upgradeStockMult() },
        { cost: engine.getFusionMultUpgradeCost(), act: () => engine.upgradeFusionMult() },
        { cost: engine.getAutoOpUpgradeCost(), act: () => engine.upgradeAutoOp() },
        { cost: (engine.getAutoFusionLevel() === 0 && !isMaxTier) ? engine.getAutoFusionUpgradeCost() : { m: 9, e: 999 }, act: () => engine.upgradeAutoFusion() },
        { cost: engine.getAutoBuyLevel() === 0 ? engine.getAutoBuyUpgradeCost() : { m: 9, e: 999 }, act: () => engine.upgradeAutoBuy() }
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

function setupFusionChain() {
  pools.forEach((pool, index) => {
    pool.setupFusion((maxExp) => {
      if (index < pools.length - 1) {
        const nextPool = pools[index + 1];
        const fusionMult = pool.getEngine().getFusionMultiplier();
        nextPool.getEngine().addStock({ m: maxExp * fusionMult, e: 0 });
      }
    });
  });
}

function setupSettings() {
  const saveBtn = document.getElementById('save-settings-btn');
  const deleteBtn = document.getElementById('delete-save-btn');
  const saveIntervalInput = document.getElementById('save-interval-input') as HTMLInputElement;

  if (saveBtn) {
    saveBtn.addEventListener('click', () => {
      const val = parseInt(saveIntervalInput.value);
      if (val >= 5 && val <= 300) {
        saveInterval = val * 1000;
        alert(`Save interval set to ${val}s`);
        SaveManager.save(getFullState());
      } else {
        alert('Please enter a value between 5 and 300.');
      }
    });
  }

  if (deleteBtn) {
    deleteBtn.addEventListener('click', () => {
      if (confirm('Are you SURE you want to delete your save? This will reset EVERYTHING and reload the page.')) {
        SaveManager.deleteSave();
        location.reload();
      }
    });
  }
}

function setupAchievementNotifications() {
  const achManager = AchievementManager.getInstance();
  const container = document.createElement('div');
  container.id = 'achievement-notification-container';
  container.style.cssText = `position: fixed; right: 2vh; top: 2vh; z-index: 1000; pointer-events: none;`;
  document.body.appendChild(container);

  achManager.onUnlock((ach) => {
    const notification = document.createElement('div');
    notification.style.cssText = `background-color: #333; color: #fff; padding: 1.5vh 2vw; margin-bottom: 1vh; border-left: 0.5vh solid #e24c4c; box-shadow: 0 0.4vh 1.5vh rgba(0,0,0,0.3); transform: translateX(120%); transition: transform 0.5s cubic-bezier(0.175, 0.885, 0.32, 1.275); min-width: 20vh; pointer-events: auto;`;
    notification.innerHTML = `
      <div style="font-weight: bold; color: #e24c4c; font-size: 1.2vh; margin-bottom: 0.5vh; text-transform: uppercase;">Achievement Unlocked!</div>
      <div style="font-size: 1.8vh; font-weight: bold; margin-bottom: 0.2vh;">${ach.name}</div>
      <div style="font-size: 1.4vh; color: #ccc;">${ach.description}</div>
    `;
    container.appendChild(notification);
    setTimeout(() => { notification.style.transform = 'translateX(0)'; }, 100);
    setTimeout(() => {
      notification.style.transform = 'translateX(120%)';
      setTimeout(() => { notification.remove(); }, 500);
    }, 5000);
    renderAchievementPage();
  });
}

function renderAchievementPage() {
  const page = document.getElementById('page-achievements');
  if (!page) return;
  const achManager = AchievementManager.getInstance();
  const achievements = achManager.getAchievements();
  const unlockedCount = achievements.filter(a => a.unlocked).length;
  const achBonus = achManager.getAchievementEnergyMult();
  const bonusCfg = getModuleConfig(0, 'AchievementBonus');
  const bonusPerAch = bonusCfg.baseCost.m || 1.05;
  
  page.innerHTML = `
    <div style="width: 95%; max-width: 120vh; margin: 2vh auto;">
      <div style="background: rgba(187, 173, 160, 0.1); padding: 2vh; border-radius: 1vh; margin-bottom: 3vh; text-align: center;">
        <h2 style="color: #776e65; margin-bottom: 1vh;">Achievements Progress</h2>
        <div style="font-size: 2vh; color: #8f7a66;">Unlocked: ${unlockedCount} / ${achievements.length}</div>
        <div style="font-size: 2.4vh; color: #e24c4c; font-weight: bold; margin-top: 1vh;">Global Energy Bonus: x${achBonus.toFixed(2)}</div>
        <div style="font-size: 1.4vh; color: #776e65;">(Each achievement grants x${bonusPerAch.toFixed(2)} bonus)</div>
        <div style="font-size: 1.4vh; color: #e24c4c; font-weight: bold; margin-top: 1vh;">⭐ Starred achievements grant additional permanent rewards! (Hover to view)</div>
      </div>
      <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(min(25vh, 80vw), 1fr)); gap: 2vh; margin-top: 2vh;">
        ${achievements.map((ach, index) => `
          <div class="achievement-card" style="background: ${ach.unlocked ? 'rgba(143, 122, 102, 0.2)' : 'rgba(0,0,0,0.05)'}; border: 0.2vh solid ${ach.unlocked ? (ach.isStarred ? '#ffd700' : '#8f7a66') : '#ccc'}; padding: 3vh 2vh 2vh 2vh; border-radius: 1vh; opacity: ${ach.unlocked ? 1 : 0.6}; position: relative; transition: all 0.3s; height: 12vh; box-sizing: border-box; display: flex; flex-direction: column; cursor: help;">
            <!-- Floating ID Badge -->
            <div style="position: absolute; top: 0.5vh; left: 0.5vh; background: #776e65; color: white; padding: 0.2vh 0.6vw; border-radius: 0.4vh; font-size: 1vh; font-weight: bold; border: 0.1vh solid #5d544c; z-index: 10; opacity: 0.8;">#${index + 1}</div>
            
            <!-- Floating Star -->
            ${ach.isStarred ? '<div style="position: absolute; top: 0.2vh; right: 0.5vh; font-size: 2vh; z-index: 10;">⭐</div>' : ''}
            
            <div style="font-weight: bold; font-size: 1.8vh; color: ${ach.unlocked ? '#776e65' : '#999'}; margin-bottom: 0.5vh; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${ach.name}</div>
            <div style="font-size: 1.4vh; color: ${ach.unlocked ? '#8f7a66' : '#aaa'}; line-height: 1.4; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;">${ach.description}</div>
            
            <!-- Hover Bonus Tooltip -->
            ${ach.bonusText ? `
              <div class="bonus-tooltip" style="position: absolute; bottom: 110%; left: 50%; transform: translateX(-50%); background: #333; color: #fff; padding: 1vh 1.5vw; border-radius: 0.5vh; font-size: 1.4vh; width: 90%; text-align: center; pointer-events: none; opacity: 0; transition: opacity 0.2s; z-index: 100; box-shadow: 0 0.5vh 1.5vh rgba(0,0,0,0.3); border: 0.1vh solid #ffd700;">
                <div style="color: #ffd700; font-weight: bold; margin-bottom: 0.5vh; font-size: 1.2vh;">REWARD</div>
                ${ach.bonusText}
                <div style="position: absolute; top: 100%; left: 50%; transform: translateX(-50%); width: 0; height: 0; border-left: 0.8vh solid transparent; border-right: 0.8vh solid transparent; border-top: 0.8vh solid #333;"></div>
              </div>
            ` : ''}
          </div>
        `).join('')}
      </div>
    </div>
    <style>
      .achievement-card:hover .bonus-tooltip { opacity: 1 !important; }
      .achievement-card:hover { transform: translateY(-2px); box-shadow: 0 4px 12px rgba(0,0,0,0.1); }
    </style>
  `;
}

function setupTicker() {
  const configs = getTickerConfigs();
  if (configs.length === 0) return;
  
  const tickerContent = document.getElementById('ticker-content');
  const tickerContainer = document.getElementById('ticker-container');
  if (!tickerContent || !tickerContainer) return;

  const fullText = configs.map(c => c.message).join('\u00A0'.repeat(80));
  tickerContent.textContent = fullText + '\u00A0'.repeat(80) + fullText;

  let pos = tickerContainer.offsetWidth;
  
  function animateTicker() {
    if (!tickerContent) return;
    pos -= 0.4; // Reduced speed (2/5 of 1)
    if (pos < -tickerContent.offsetWidth / 2) {
      pos = 0;
    }
    tickerContent.style.transform = `translateX(${pos}px)`;
    requestAnimationFrame(animateTicker);
  }
  
  animateTicker();
}

async function start() {
  await loadGameConfig();
  const initialMaxTierCfg = getModuleConfig(0, 'InitialMaxTier');
  (window as any).currentMaxUnlockedTier = initialMaxTierCfg.baseCost.m || 3;

  // Dev mode: Auto play is always unlocked initially
  if (shopUpgrades['autoPlay'] === undefined) {
    shopUpgrades['autoPlay'] = 1;
  }

  setupTicker();
  setupAchievementNotifications();
  setupSettings();
  setupBigBangUI();
  setupShop();
  
  for (let i = 1; i <= (window as any).currentMaxUnlockedTier; i++) {
    const pool = new Pool(i, viewport, sharedEnergy);
    pools.push(pool);
  }
  setupFusionChain();

  const savedState = SaveManager.load();
  if (savedState) {
    loadFromState(savedState);
    if (savedState.lastSaveTime) {
      const deltaSeconds = Math.floor((Date.now() - savedState.lastSaveTime) / 1000);
      if (deltaSeconds > 60) {
        await runSimulation(deltaSeconds, true);
      }
    }
  }

  requestAnimationFrame(gameLoop);
  setInterval(updateGlobalScoreUI, 200);
  
  setInterval(() => {
    const now = Date.now();
    const timeSinceLastSave = now - lastSaveTime;
    const countdownEl = document.getElementById('save-countdown');
    if (countdownEl) {
      const remaining = Math.max(0, (saveInterval - timeSinceLastSave) / 1000);
      countdownEl.textContent = `${remaining.toFixed(2)}s`;
    }
    if (timeSinceLastSave >= saveInterval) {
      SaveManager.save(getFullState());
      lastSaveTime = now;
      console.log('Game autosaved.');
    }
  }, 50);
}

function setupBigBangUI() {
  const overlay = document.createElement('div');
  overlay.id = 'big-bang-overlay';
  overlay.style.cssText = `position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0,0,0,0.85); display: none; flex-direction: column; align-items: center; justify-content: center; z-index: 2000; color: white; text-align: center; padding: 2vh;`;
  overlay.innerHTML = `
    <h1 id="big-bang-title" style="font-size: 6vh; color: #e24c4c; margin-bottom: 2vh; text-shadow: 0 0 2vh #e24c4c;">BIG BANG</h1>
    <div id="big-bang-desc" style="font-size: 2.4vh; max-width: 80vw; margin-bottom: 4vh; line-height: 1.6;"></div>
    <button id="big-bang-action-btn" style="padding: 2vh 5vw; font-size: 3vh; background: #e24c4c; color: white; border: none; border-radius: 1vh; cursor: pointer; font-weight: bold; box-shadow: 0 0 3vh rgba(226,76,76,0.5);">RESET & ASCEND</button>
  `;
  document.body.appendChild(overlay);
  document.getElementById('big-bang-action-btn')?.addEventListener('click', () => {
    const isWin = document.getElementById('big-bang-title')!.textContent === 'VICTORY';
    if (isWin) {
      AchievementManager.getInstance().unlock('global_victory');
      AchievementManager.getInstance().setModifier('globalProductionMult', 1.5);
      document.getElementById('big-bang-overlay')!.style.display = 'none';
    } else {
      performBigBang();
    }
  });
}

function performBigBang() {
  const currentMax = (window as any).currentMaxUnlockedTier;
  const globalMaxCfg = getModuleConfig(0, 'GlobalMaxTier');
  const globalMax = globalMaxCfg.baseCost.m || 5;
  AchievementManager.getInstance().unlock(`big_bang_${currentMax}`);
  if (currentMax < globalMax) (window as any).currentMaxUnlockedTier++;
  const achManager = AchievementManager.getInstance();
  const mods = achManager.getModifiers();
  for (let t = 1; t <= currentMax - 2; t++) mods.tierFusionMults[t] = (mods.tierFusionMults[t] || 1) * 1.2;
  (window as any).isSupercritical = false;
  sharedEnergy.value = { m: 0, e: 0 };
  tickRateExponent = 0;
  pools.length = 0;
  viewport.innerHTML = '';
  for (let i = 1; i <= (window as any).currentMaxUnlockedTier; i++) {
    const pool = new Pool(i, viewport, sharedEnergy);
    pools.push(pool);
  }
  setupFusionChain();
  document.getElementById('big-bang-overlay')!.style.display = 'none';
  SaveManager.save(getFullState());
  updateGlobalScoreUI();
}

function checkSupercritical() {
  const maxTier = (window as any).currentMaxUnlockedTier;
  const isSupercritical = (window as any).isSupercritical;
  if (!isSupercritical) {
    const maxPool = pools.find(p => p.getEngine().getTier() === maxTier);
    if (maxPool && maxPool.getEngine().isGameOver()) {
      (window as any).isSupercritical = true;
      console.log('System entering supercritical state!');
    }
  } else {
    const allCritical = pools.every(p => p.getEngine().isGameOver());
    if (allCritical) {
      const globalMaxCfg = getModuleConfig(0, 'GlobalMaxTier');
      const globalMax = globalMaxCfg.baseCost.m || 5;
      const overlay = document.getElementById('big-bang-overlay')!;
      const title = document.getElementById('big-bang-title')!;
      const desc = document.getElementById('big-bang-desc')!;
      const btn = document.getElementById('big-bang-action-btn') as HTMLButtonElement;
      if (maxTier >= globalMax) {
        title.textContent = 'VICTORY';
        desc.textContent = 'You have unlocked all elements and achieved cosmic stability. Congratulations!';
        btn.textContent = 'CONTINUE EXPLORING';
      } else {
        title.textContent = 'BIG BANG';
        desc.textContent = `All systems have reached criticality. Initiate Big Bang to unlock Tier ${maxTier + 1} and permanently double Stock Multiplier for Tiers 1 to ${maxTier - 1}.`;
        btn.textContent = 'RESET & ASCEND';
      }
      overlay.style.display = 'flex';
    }
  }
}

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
  if (globalScoreEl) globalScoreEl.textContent = BigNumberUtils.format(currentEnergy);
  if (globalRateEl) globalRateEl.textContent = BigNumberUtils.format(rate);
  updateGlobalTickRateUI();
}

function setupTabs() {
  const buttons = document.querySelectorAll('.tab-btn');
  const pages = document.querySelectorAll('.page');
  buttons.forEach(btn => {
    btn.addEventListener('click', () => {
      const pageId = btn.getAttribute('data-page');
      buttons.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      pages.forEach(p => {
        p.classList.remove('active');
        if (p.id === `page-${pageId}`) {
          p.classList.add('active');
          if (pageId === 'achievements') { AchievementManager.getInstance().unlock('visit_achievements'); renderAchievementPage(); }
          if (pageId === 'shop') updateShopUI();
        }
      });
    });
  });
}

let lastTickTime = Date.now();
function gameLoop() {
  const now = Date.now();
  const loopDelta = now - lastTickTime;
  if (loopDelta >= 50) {
    lastTickTime = now;
    const tickRate = (window as any).globalTickRate || 1;
    const gameSecondsElapsed = (loopDelta / 1000) * tickRate;
    
    // Calculate manual capacity shared across all pools with autoOpLevel === 0
    const manualPools = pools.filter(p => p.getEngine().getAutoOpLevel() === 0);
    const manualCapacityPerPool = manualPools.length > 0 ? (1.0 / manualPools.length) : 0;

    for (let i = 0; i < pools.length; i++) {
      let baseRate: BigNumber = { m: 0, e: 0 };
      const pool = pools[i];
      const engine = pool.getEngine();
      
      // Update AutoPlayer frequency
      const isBoardCritical = engine.isGameOver();
      const isSupercritical = (window as any).isSupercritical;
      const autoOpLevel = engine.getAutoOpLevel();
      const globalAutoPlay = (window as any).isGlobalAutoPlayEnabled;
      const autoPlayer = (pool as any).autoPlayer;
      
      const effectiveAutoOp = !(isBoardCritical && isSupercritical) && (globalAutoPlay || (autoOpLevel > 0 && autoPlayer.active));
      if (effectiveAutoOp) {
        let freq;
        if (autoOpLevel === 0) {
          freq = manualCapacityPerPool;
        } else {
          const aoCfg = getModuleConfig(engine.getTier(), 'AutoOp');
          freq = 5 * Math.pow(aoCfg.effectBase || 1.125, autoOpLevel - 1);
        }
        autoPlayer.setFrequency(1000 / (freq * tickRate));
        if (!autoPlayer.active) autoPlayer.start();
        
        if (engine.getGrid().availableCells().length === 16 && engine.getStock().m > 0) {
          engine.addRandomTile();
        }
      } else {
        autoPlayer.stop();
      }

      if (i < pools.length - 1) {
        // Normal chain: get stock from the tier above
        baseRate = pools[i + 1].getEngine().getTotalValue();
        if (baseRate.m > 0) {
          const stockToAdd = BigNumberUtils.multiply(baseRate, gameSecondsElapsed);
          engine.addStock(stockToAdd);
        }
      }
      
      const displayRate = BigNumberUtils.multiply(baseRate, tickRate);
      pools[i].updateDisplay(displayRate);
    }
    performGlobalAutoBuy();
    checkSupercritical();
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

(window as any).hardReset = () => {
  if (confirm('Are you SURE you want to delete your save? This will reset EVERYTHING and reload the page.')) {
    SaveManager.deleteSave();
    location.reload();
  }
};

(window as any).testSupercritical = () => {
  const maxTier = (window as any).currentMaxUnlockedTier;
  const maxPool = pools.find(p => p.getEngine().getTier() === maxTier);
  if (maxPool) {
    maxPool.getEngine().fillWithAlternatingTiles();
    console.log(`Filled Tier ${maxTier} board. System should enter supercritical.`);
  }
};

(window as any).testBigBang = () => {
  pools.forEach(p => p.getEngine().fillWithAlternatingTiles());
  console.log("Filled ALL boards. System should be ready for Big Bang.");
};

function logAvailableCommands() {
  console.log("%c--- Cosmic Alchemist: Debug Commands ---", "color: #e24c4c; font-weight: bold; font-size: 1.2em;");
  console.log("%chardReset()%c - Deletes all progress and reloads the game.", "color: #8f7a66; font-weight: bold;", "color: inherit;");
  console.log("%ctestSupercritical()%c - Fills the highest tier board to trigger supercritical state.", "color: #8f7a66; font-weight: bold;", "color: inherit;");
  console.log("%ctestBigBang()%c - Fills ALL boards to trigger immediate Big Bang/Victory.", "color: #8f7a66; font-weight: bold;", "color: inherit;");
  console.log("-----------------------------------------");
}

start().then(() => {
  setupTabs();
  logAvailableCommands();
});
