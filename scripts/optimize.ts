import { SimulationEngine, SimState, SimResult, TimelineEvent } from '../src/core/SimulationEngine';
import { AchievementManager } from '../src/core/AchievementManager';
import { loadGameConfig, resetConfigStorage } from '../src/utils/Config';
import { readGameConfig, writeGameConfig, GameConfigRow } from './utils/csv-io';
import { BigNumberUtils } from '../src/utils/BigNumber';
import * as path from 'path';
import * as fs from 'fs';

// Optimization Targets
const BASE_TARGET = {
    firstTierUnlock: 300,        // 5 minutes to unlock T3 (relative to start)
    tierUnlockRatio: 2.0,       // 2x longer per tier
    bigBangRatio: 1.8,
    maxManualActions: 500,
};

const TARGET = {
    ...BASE_TARGET,
    firstBigBang: 900 // 15 minutes for the first Big Bang (unlocks T4)
};

const PUBLIC_DIR = path.join(process.cwd(), 'public');
const CONFIG_PATH = path.join(PUBLIC_DIR, 'game_config.csv');
const OPT_DIR = path.join(process.cwd(), 'scripts', 'opt_tmp');
const OPT_CONFIG_PATH = path.join(OPT_DIR, 'game_config.csv');

function modifyRow(r: GameConfigRow, field: keyof GameConfigRow, mult: number) {
    if (r[field]) {
        let val = parseFloat(r[field]);
        
        // --- ULTIMATE OVER-CORRECTION (Nuclear Logic) ---
        if (mult > 1.5) {
            // If the game is too fast, apply a massive power-scale correction
            // We use mult^2 as an exponent for the value itself if deviation is large
            const intensity = Math.log10(mult);
            const power = 1.0 + intensity * 2.0; // mult 10 -> pow 3, mult 100 -> pow 5
            
            if (field === 'CostMult' || field === 'BaseCost' || field === 'UnlockCost') {
                val = Math.pow(val, power);
            } else if (field === 'EffectBase') {
                val = 1.0 + (val - 1.0) / Math.pow(mult, 3.0);
            }
        } else {
            // Standard adjustment
            if (field === 'EffectBase') {
                const factor = Math.pow(1 / mult, 0.3); 
                val = 1 + (val - 1) * factor;
            } else {
                val = val * mult;
            }
        }

        if (field === 'EffectBase') {
            if (val < 1.001) val = 1.001;
            if (val > 2.0) val = 2.0; 
            (r as any)[field] = val.toPrecision(5);
        } else {
            if (val < 1) val = 1;
            // High-precision scientific notation for astronomical values
            (r as any)[field] = val > 1e12 ? val.toExponential(3) : val.toPrecision(5);
        }
    }
}

function enforceConstraints(rows: GameConfigRow[]): GameConfigRow[] {
    const types = ['StockMult', 'FusionMult', 'Unit', 'AutoOp', 'AutoFusion', 'AutoBuy'];
    const costFields: (keyof GameConfigRow)[] = ['UnlockCost', 'BaseCost'];

    for (let t = 2; t <= 10; t++) {
        for (const type of types) {
            const current = rows.find(r => r.Tier === t.toString() && r.Type === type);
            const prev = rows.find(r => r.Tier === (t - 1).toString() && r.Type === type);

            if (current && prev) {
                for (const field of costFields) {
                    if (current[field] && prev[field]) {
                        const currentVal = parseFloat(current[field]);
                        const prevVal = parseFloat(prev[field]);
                        // Enforce: Higher Tier must be at least as expensive as previous Tier
                        if (currentVal < prevVal) {
                            (current as any)[field] = (prevVal * 1.5).toPrecision(4);
                        }
                    }
                }
            }
        }
    }
    return rows;
}

if (!fs.existsSync(OPT_DIR)) fs.mkdirSync(OPT_DIR);

// Copy other required configs to OPT_DIR
['shop_config.csv', 'achievements_config.csv', 'ticker_config.csv'].forEach(file => {
    fs.copyFileSync(path.join(PUBLIC_DIR, file), path.join(OPT_DIR, file));
});

// UTILS: Check if a row is mutable structure-wise
function isMutable(row: GameConfigRow): boolean {
    // Ban structural/global logic params
    if (['-1', ''].includes(row.Tier)) {
        if (['InitialMaxTier', 'GlobalMaxTier', 'AchievementBonus', 'Simulation'].includes(row.Type)) return false;
    }
    // Allow TickRate (Tier empty/0 usually), and standard modules
    if (['TickRate', 'StockMult', 'FusionMult', 'Unit', 'AutoOp', 'AutoFusion', 'AutoBuy'].includes(row.Type)) return true;
    return false;
}

// Expand config to include explicit rows for higher tiers to allow independent tuning
function expandConfigRows(rows: GameConfigRow[]): GameConfigRow[] {
    const newRows = [...rows];
    
    // We want to simulate/optimize up to Tier 10
    for (let t = 2; t <= 10; t++) {
        // Check if Tier T exists
        if (!newRows.some(r => r.Tier === t.toString())) {
            // Clone the PREVIOUS tier (t-1)
            const prevTierRows = newRows.filter(r => r.Tier === (t - 1).toString());
            
            prevTierRows.forEach(r => {
                const newRow = { ...r, Tier: t.toString() };
                
                // --- HYPER AGGRESSIVE "OVER-CORRECTION" SCALING LOGIC ---
                // Base cost growth: Square the growth factor for high tiers
                let baseCostScale = 100 * Math.pow(4.0, t - 2); 
                if (t === 3) baseCostScale = 10.0;
                if (t === 4) baseCostScale = 2.0; // Tier 4 compression to fix BB2

                // Unlock cost growth: Astronomical squaring
                let unlockCostScale = 1000 * Math.pow(10.0, t - 2); 
                if (t === 4) unlockCostScale = 10.0; // Tier 4 compression to fix BB2
                
                if (newRow.BaseCost) {
                    const prevBase = parseFloat(r.BaseCost);
                    newRow.BaseCost = (prevBase * baseCostScale).toPrecision(4);
                }
                if (newRow.UnlockCost) {
                    const prevUnlock = parseFloat(r.UnlockCost);
                    newRow.UnlockCost = (prevUnlock * unlockCostScale).toPrecision(4);
                }
                
                // Hyper-aggressive increase CostMult (The core of the "too fast" fix)
                if (newRow.CostMult) {
                    let costMult = parseFloat(r.CostMult);
                    let multGrowth = 2.0; 
                    
                    if (t === 3 || t === 4) multGrowth = 1.1;
                    
                    // T5+ Hyper-exponential growth: Square the growth rate
                    if (t >= 5) {
                        multGrowth = 10.0 * Math.pow(5.0, t - 5);
                        // User requested "square it if it's not enough"
                        // For T8+ we go for the "square of square" approach
                        if (t >= 8) multGrowth = Math.pow(multGrowth, 1.5);
                    }
                    
                    newRow.CostMult = (costMult * multGrowth).toPrecision(5);
                }

                // Aggressive return decay
                if (newRow.EffectBase) {
                    let effectBase = parseFloat(r.EffectBase);
                    // Force returns to drop to near-zero very fast
                    const decay = Math.pow(0.2, t - 1); 
                    let newEffect = 1.0 + (effectBase - 1.0) * Math.max(0.0001, decay);
                    if (newEffect < 1.001) newEffect = 1.001;
                    newRow.EffectBase = newEffect.toPrecision(5);
                }
                
                newRows.push(newRow);
            });
        }
    }
    return newRows;
}

async function runSim(configRows: GameConfigRow[]): Promise<SimResult> {
    if (!fs.existsSync(OPT_DIR)) fs.mkdirSync(OPT_DIR);
    
    // Write to opt config
    writeGameConfig(OPT_CONFIG_PATH, configRows);
    
    // VERIFICATION: Read back and check one value
    const t1Unit = configRows.find(r => r.Tier === '1' && r.Type === 'Unit');
    console.log(`  [SIM] Testing with T1 Unit BaseCost: ${t1Unit?.BaseCost}`);
    
    // Reset and Load from OPT_DIR
    AchievementManager.resetInstance();
    resetConfigStorage();
    await loadGameConfig(OPT_DIR);

    const initialState: SimState = {
        energy: { m: 200, e: 0 }, // Initial energy (Enough for T1 AutoOp + Unit)
        tickRateExponent: 0,
        ftlCoins: 0,
        shopUpgrades: {},
        currentMaxUnlockedTier: 3, // Start from Tier 3 unlocked
        isSupercritical: false,
        tierStockMults: {},
        tierFusionMults: {},
        pools: [
            { tier: 1, stock: { m: 0, e: 0 }, spawnExponent: 1, stockMultExponent: 0, fusionMultExponent: 0, autoOpLevel: 0, autoFusionLevel: 0, autoBuyLevel: 0, stepsTowardFusion: 0, totalValue: { m: 0, e: 0 } },
            { tier: 2, stock: { m: 0, e: 0 }, spawnExponent: 1, stockMultExponent: 0, fusionMultExponent: 0, autoOpLevel: 0, autoFusionLevel: 0, autoBuyLevel: 0, stepsTowardFusion: 0, totalValue: { m: 0, e: 0 } },
            { tier: 3, stock: { m: 0, e: 0 }, spawnExponent: 1, stockMultExponent: 0, fusionMultExponent: 0, autoOpLevel: 0, autoFusionLevel: 0, autoBuyLevel: 0, stepsTowardFusion: 0, totalValue: { m: 0, e: 0 } }
        ]
    };

    // Simulate 7 days. Use small step to capture early dynamics.
    const result = await SimulationEngine.simulate(initialState, 3600 * 24 * 7, 1.0, undefined, { stepSize: 10, isSkipping: false });
    return result;
}

function calculateLoss(result: SimResult): number {
    let loss = 0;
    const bigBangs = result.timeline.filter(e => e.type === 'BIG_BANG').sort((a, b) => a.time - b.time);
    
    let lastActualTime = 0;
    let currentTargetInterval = TARGET.firstBigBang;

    for (let i = 0; i < 7; i++) {
        const actualTime = (bigBangs[i] && bigBangs[i].time) || (3600 * 24 * 7); 
        const actualInterval = Math.max(1, actualTime - lastActualTime);
        
        const ratio = actualInterval / currentTargetInterval;
        
        // User requested: Focus ONLY on interval deviations (Ratio)
        // We use (ratio - 1)^2 but with massive weights for being too fast
        let deviation = Math.pow(ratio - 1.0, 2);
        
        if (ratio < 1.0) {
            // Extremely heavy penalty for being too fast (BB happens too early)
            deviation *= 1000; 
        } else {
            // Still penalized for being too slow, but less than being too fast
            deviation *= 10;
        }
        
        loss += deviation;

        lastActualTime = actualTime;
        currentTargetInterval *= TARGET.bigBangRatio;
    }
    
    return loss;
}

async function generateReport(result: SimResult) {
    console.log("\n=== SIMULATION REPORT ===");
    
    console.log("\nBig Bang Timing:");
    const bigBangs = result.timeline.filter(e => e.type === 'BIG_BANG').sort((a,b) => a.time - b.time);
    const targetTimes: Record<number, number> = {};
    const intervals: Record<number, number> = {};
    
    let lastTime = 0;
    let currentTargetInterval = TARGET.firstBigBang;
    let cumulativeTarget = 0;
    
    bigBangs.forEach((e, i) => {
        cumulativeTarget += currentTargetInterval;
        targetTimes[i] = cumulativeTarget;
        
        const interval = (e.time - lastTime) / 60;
        intervals[i] = interval;
        const targetInt = currentTargetInterval / 60;
        console.log(`  Big Bang ${i+1}: ${ (e.time / 60).toFixed(2) } min (Interval: ${interval.toFixed(2)} min, Target: ${targetInt.toFixed(2)} min, Ratio: ${(interval/targetInt).toFixed(2)}x)`);
        
        lastTime = e.time;
        currentTargetInterval *= TARGET.bigBangRatio;
    });
    
    const reportPath = path.join(process.cwd(), 'simulation_phase7.csv');
    // Filter out TIER_UNLOCK and sort by time
    const timelineRows = result.timeline
        .filter(e => e.type !== 'TIER_UNLOCK')
        .sort((a,b) => {
            if (a.time !== b.time) return a.time - b.time;
            if (a.type === 'FIRST_FUSION' && b.type === 'FIRST_FUSION') return (a.tier || 0) - (b.tier || 0);
            return 0;
        })
        .map(e => {
            let targetStr = "";
            let intervalStr = "";
            if (e.type === 'BIG_BANG') {
                const idx = bigBangs.indexOf(e);
                if (idx !== -1) {
                    targetStr = (targetTimes[idx] / 60).toFixed(2);
                    intervalStr = intervals[idx].toFixed(2);
                }
            }
            return `${(e.time / 60).toFixed(2)},${e.type},${e.tier || ''},${targetStr},${intervalStr}`;
        });
    fs.writeFileSync(reportPath, 'Time(min),Event,Tier,TargetTime(min),Interval(min)\n' + timelineRows.join('\n'));
    console.log(`Report saved to ${reportPath}`);
}

function guidedMutate(rows: GameConfigRow[], result: SimResult): GameConfigRow[] {
    const newRows = JSON.parse(JSON.stringify(rows)) as GameConfigRow[];
    
    // 1. Analyze Bottlenecks using Big Bang INTERVALS
    const bigBangs = result.timeline.filter(e => e.type === 'BIG_BANG').sort((a, b) => a.time - b.time);
    
    const candidates: { tier: number, ratio: number, deviation: number }[] = [];
    let lastActualTime = 0;
    let currentTargetInterval = TARGET.firstBigBang;
    
    for (let i = 0; i < bigBangs.length; i++) {
        const actualInterval = Math.max(1, bigBangs[i].time - lastActualTime);
        const ratio = actualInterval / currentTargetInterval;
        const deviation = Math.pow(Math.log10(ratio), 2);
        
        if (ratio > 1.05 || ratio < 0.95) {
            candidates.push({ tier: i + 4, ratio, deviation });
        }
        
        lastActualTime = bigBangs[i].time;
        currentTargetInterval *= TARGET.bigBangRatio;
    }

    if (candidates.length === 0) return randomMutate(rows);
    
    console.log(`Bottlenecks detected: ${candidates.map(c => `Interval ${c.tier-3}(${c.ratio.toFixed(2)}x)`).join(', ')}`);

    for (const picked of candidates) {
        const worstBottleneckTier = picked.tier;
        const worstRatio = picked.ratio;
        
        const isTooSlow = worstRatio > 1;
        
        // --- OVER-CORRECTION LOGIC ---
        // If too fast (ratio < 1), we "square" the adjustment to force a massive cost hike
        // If too slow (ratio > 1), we apply a smoother decrease
        let multiplier = 1.0;
        if (isTooSlow) {
            multiplier = Math.max(0.5, 1 / Math.pow(worstRatio, 1.2));
        } else {
            // "Squaring" effect: the smaller the ratio, the more massive the cost increase
            // e.g. ratio 0.5 (2x too fast) -> multiplier 4.0
            // ratio 0.25 (4x too fast) -> multiplier 16.0
            multiplier = Math.min(100.0, 1 / Math.pow(worstRatio, 2.0));
            
            // If even squaring isn't enough (very small ratio), cube it
            if (worstRatio < 0.3) {
                multiplier = Math.min(1000.0, 1 / Math.pow(worstRatio, 3.0));
            }
        }

        const tiersToModify: number[] = [];
        if (worstBottleneckTier - 3 === 1) {
            tiersToModify.push(1, 2, 3);
        } else {
            // Focus on the specific tier and its immediate predecessor
            tiersToModify.push(worstBottleneckTier - 1);
            if (worstBottleneckTier > 4) tiersToModify.push(worstBottleneckTier - 2);
        }
        
        for (const t of tiersToModify) {
            if (t < 1 || t > 10) continue;
            const relevantRows = newRows.filter(r => r.Tier === t.toString());
            relevantRows.forEach(row => {
                if (['StockMult', 'FusionMult', 'Unit', 'AutoOp'].includes(row.Type)) {
                    // Less randomness, more focus on BaseCost for large adjustments
                    modifyRow(row, 'BaseCost', multiplier);
                    if (Math.random() < 0.4) modifyRow(row, 'CostMult', Math.pow(multiplier, 0.5));
                    if (Math.random() < 0.2) modifyRow(row, 'EffectBase', multiplier); 
                }
            });
        }
    }

    return enforceConstraints(newRows);
}

function randomMutate(rows: GameConfigRow[]): GameConfigRow[] {
    const newRows = JSON.parse(JSON.stringify(rows)) as GameConfigRow[];
    const candidates = newRows.filter(isMutable);
    const row = candidates[Math.floor(Math.random() * candidates.length)];
    
    const params = ['UnlockCost', 'BaseCost', 'CostMult', 'EffectBase'];
    const param = params[Math.floor(Math.random() * params.length)];
    
    if (!row[param as keyof GameConfigRow]) return randomMutate(rows);

    let val = parseFloat(row[param as keyof GameConfigRow]);
    
    if (param.includes('Mult')) {
        val += (Math.random() > 0.5 ? 0.05 : -0.05); // Smaller steps
        if (val < 1.01) val = 1.01;
    } else if (param === 'EffectBase') {
        val += (Math.random() > 0.5 ? 0.05 : -0.05);
        if (val < 1.05) val = 1.05;
    } else {
        val *= (Math.random() > 0.5 ? 1.1 : 0.9);
        if (val < 1) val = 1;
        val = Math.round(val);
    }
    
    (row as any)[param] = val.toString();
    return enforceConstraints(newRows);
}

async function optimize() {
    console.log("Starting Smart Optimization...");
    let currentRows = readGameConfig(CONFIG_PATH);
    
    // Ensure T3-T10 exist if they don't, but don't wipe existing ones
    currentRows = expandConfigRows(currentRows);
    currentRows = enforceConstraints(currentRows);
    
    let bestResult = await runSim(currentRows);
    let bestLoss = calculateLoss(bestResult);
    
    console.log(`Initial Loss: ${bestLoss.toFixed(4)}`);

    for (let i = 0; i < 30; i++) {
        const candidateRows = guidedMutate(currentRows, bestResult);
        const result = await runSim(candidateRows);
        const loss = calculateLoss(result);

        if (loss < bestLoss) {
            console.log(`Iteration ${i}: Loss improved ${bestLoss.toFixed(2)} -> ${loss.toFixed(2)} (BBs: ${result.timeline.filter(e => e.type === 'BIG_BANG').length}, MaxTier: ${result.finalState.pools.length})`);
            bestLoss = loss;
            currentRows = candidateRows;
            bestResult = result;
            writeGameConfig(CONFIG_PATH, currentRows); // Save checkpoint
        } else {
            if (i % 5 === 0) console.log(`Iteration ${i}: No improvement (Loss: ${loss.toFixed(2)}, Current Best: ${bestLoss.toFixed(2)})`);
        }
    }

    console.log("Optimization Finished.");
    console.log(`Final Loss: ${bestLoss.toFixed(4)}`);
    
    writeGameConfig(CONFIG_PATH, currentRows);
    await generateReport(bestResult);

    // Cleanup
    if (fs.existsSync(OPT_DIR)) {
        fs.readdirSync(OPT_DIR).forEach(file => fs.unlinkSync(path.join(OPT_DIR, file)));
        fs.rmdirSync(OPT_DIR);
    }
    
    console.log("Updated public/game_config.csv with best parameters.");
}

optimize().catch(err => {
    console.error(err);
    if (fs.existsSync(OPT_DIR)) {
        fs.readdirSync(OPT_DIR).forEach(file => fs.unlinkSync(path.join(OPT_DIR, file)));
        fs.rmdirSync(OPT_DIR);
    }
});
