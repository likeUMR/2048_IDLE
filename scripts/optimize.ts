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
    bigBangRatio: 1.5,
    maxManualActions: 500,
};

const TARGET = {
    ...BASE_TARGET,
    firstBigBang: BASE_TARGET.firstTierUnlock * (1 + BASE_TARGET.tierUnlockRatio) 
};

const PUBLIC_DIR = path.join(process.cwd(), 'public');
const CONFIG_PATH = path.join(PUBLIC_DIR, 'game_config.csv');
const OPT_DIR = path.join(process.cwd(), 'scripts', 'opt_tmp');
const OPT_CONFIG_PATH = path.join(OPT_DIR, 'game_config.csv');

function modifyRow(r: GameConfigRow, field: keyof GameConfigRow, mult: number) {
    if (r[field]) {
        let val = parseFloat(r[field]);
        if (field.includes('Mult')) {
            val = val * mult;
            if (val < 1 && field === 'CostMult') val = 1;
        } else if (field === 'EffectBase') {
            // EffectBase: Higher is Better. Speed up means increase EffectBase.
            val = val * (1 / mult);
        } else {
            // Costs
            val = val * mult;
            if (val < 1) val = 1;
        }
        (r as any)[field] = val.toPrecision(5);
    }
}

function enforceConstraints(rows: GameConfigRow[]): GameConfigRow[] {
    const types = ['StockMult', 'FusionMult', 'Unit', 'AutoOp', 'AutoFusion', 'AutoBuy'];
    const costFields: (keyof GameConfigRow)[] = ['UnlockCost', 'BaseCost'];

    for (let t = 2; t <= 8; t++) {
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
    const tier1Rows = rows.filter(r => r.Tier === '1');
    
    // We want to simulate/optimize up to Tier 8
    for (let t = 2; t <= 8; t++) {
        // Check if Tier T exists
        if (!newRows.some(r => r.Tier === t.toString())) {
            // Clone Tier 1
            tier1Rows.forEach(r => {
                const newRow = { ...r, Tier: t.toString() };
                
                // Pre-calculate values based on Tier 1 as starting point
                if (newRow.BaseCost) {
                    const base = parseFloat(r.BaseCost);
                    newRow.BaseCost = (base * Math.pow(1.5, t - 1)).toPrecision(4);
                }
                if (newRow.UnlockCost) {
                    const base = parseFloat(r.UnlockCost);
                    newRow.UnlockCost = (base * Math.pow(2, t - 1)).toPrecision(4);
                }
                
                // Apply a VERY STRONG structural gradient for higher tiers (Tier 4+) 
                // to force them to be much harder.
                if (t >= 4) {
                    if (newRow.CostMult) {
                        let costMult = parseFloat(newRow.CostMult);
                        // Much tougher scaling: increase CostMult by 50% per tier above 3
                        costMult = costMult * Math.pow(1.5, t - 3);
                        newRow.CostMult = costMult.toPrecision(5);
                    }
                    if (newRow.EffectBase) {
                        let effectBase = parseFloat(newRow.EffectBase);
                        // CRITICAL: Reduce growth efficiency for higher tiers to prevent exponential runaway.
                        // Tier 1-3 might be 1.5-2.0, but Tier 4+ should be much lower.
                        effectBase = 1.1 + (0.4 / (t - 2)); // T4=1.3, T5=1.23, T6=1.2, T7=1.18...
                        newRow.EffectBase = effectBase.toPrecision(5);
                    }
                    if (newRow.BaseCost) {
                        let base = parseFloat(newRow.BaseCost);
                        // Exponentially higher base costs
                        base = base * Math.pow(5, t - 3);
                        newRow.BaseCost = base.toPrecision(5);
                    }
                    if (newRow.UnlockCost) {
                        let unlock = parseFloat(newRow.UnlockCost);
                        // Much higher unlock costs
                        unlock = unlock * Math.pow(10, t - 3);
                        newRow.UnlockCost = unlock.toPrecision(5);
                    }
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
        pools: [
            { tier: 1, stock: { m: 0, e: 0 }, spawnExponent: 1, stockMultExponent: 0, fusionMultExponent: 0, autoOpLevel: 0, autoFusionLevel: 0, autoBuyLevel: 0, stepsTowardFusion: 0, totalValue: { m: 0, e: 0 } },
            { tier: 2, stock: { m: 0, e: 0 }, spawnExponent: 1, stockMultExponent: 0, fusionMultExponent: 0, autoOpLevel: 0, autoFusionLevel: 0, autoBuyLevel: 0, stepsTowardFusion: 0, totalValue: { m: 0, e: 0 } },
            { tier: 3, stock: { m: 0, e: 0 }, spawnExponent: 1, stockMultExponent: 0, fusionMultExponent: 0, autoOpLevel: 0, autoFusionLevel: 0, autoBuyLevel: 0, stepsTowardFusion: 0, totalValue: { m: 0, e: 0 } }
        ]
    };

    // Simulate 3 days. Use small step to capture early dynamics.
    const result = await SimulationEngine.simulate(initialState, 3600 * 24 * 3, 1.0, undefined, { stepSize: 5, isSkipping: false });
    return result;
}

function calculateLoss(result: SimResult): number {
    let loss = 0;

    // 1. Big Bangs - Main target
    const bigBangs = result.timeline.filter(e => e.type === 'BIG_BANG').sort((a, b) => a.time - b.time);
    
    let lastExpectedTime = 0;
    let currentInterval = TARGET.firstBigBang;
    
    let lastActualTime = 0;

    for (let i = 0; i < 5; i++) {
        const expectedInterval = currentInterval;
        const actualTime = (bigBangs[i] && bigBangs[i].time) || (3600 * 24 * 3); // Penalty for not reaching BB
        const actualInterval = actualTime - lastActualTime;

        // Symmetric log-loss for intervals
        const ratio = actualInterval / expectedInterval;
        let deviation = Math.pow(Math.log10(ratio), 2) * 1000000; // Increased weight (100x)
        
        // Asymmetric: Being too slow is 2x worse
        if (ratio > 1) deviation *= 2;
        
        loss += deviation;

        lastActualTime = actualTime;
        currentInterval *= TARGET.bigBangRatio;
    }
    
    // 2. Manual Actions - secondary target, log-based to avoid dominating
    if (result.manualActions > TARGET.maxManualActions) {
        loss += Math.pow(Math.log10(result.manualActions / TARGET.maxManualActions), 2) * 100000;
    }

    return loss;
}

async function generateReport(result: SimResult) {
    console.log("\n=== SIMULATION REPORT ===");
    
    console.log("\nBig Bang Timing:");
    const bigBangs = result.timeline.filter(e => e.type === 'BIG_BANG').sort((a,b) => a.time - b.time);
    let lastTime = 0;
    let currentTargetInterval = TARGET.firstBigBang;
    
    bigBangs.forEach((e, i) => {
        const interval = (e.time - lastTime) / 60;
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
            // If same time, prioritize lower tiers for fusion to avoid "high tier before low tier" appearance if they happen in same step
            if (a.type === 'FIRST_FUSION' && b.type === 'FIRST_FUSION') return (a.tier || 0) - (b.tier || 0);
            return 0;
        })
        .map(e => {
            return `${e.time.toFixed(1)},${e.type},${e.tier || ''}`;
        });
    fs.writeFileSync(reportPath, 'Time,Event,Tier\n' + timelineRows.join('\n'));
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
        // More aggressive multipliers for large deviations
        const multiplier = isTooSlow ? Math.max(0.2, 1 / Math.pow(worstRatio, 0.5)) : Math.min(5.0, 1 / Math.pow(worstRatio, 0.5));

        const tiersToModify: number[] = [];
        if (worstBottleneckTier - 3 === 1) {
            tiersToModify.push(1, 2, 3);
        } else {
            tiersToModify.push(worstBottleneckTier - 1); 
        }
        
        for (const t of tiersToModify) {
            if (t < 1 || t > 8) continue;
            const relevantRows = newRows.filter(r => r.Tier === t.toString());
            relevantRows.forEach(row => {
                if (['StockMult', 'FusionMult', 'Unit', 'AutoOp'].includes(row.Type)) {
                    // Small probability to modify each parameter
                    if (Math.random() < 0.4) modifyRow(row, 'BaseCost', multiplier);
                    if (Math.random() < 0.3) modifyRow(row, 'CostMult', Math.pow(multiplier, 0.5));
                    if (Math.random() < 0.3) modifyRow(row, 'EffectBase', multiplier); 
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
        val += (Math.random() > 0.5 ? 0.1 : -0.1);
        if (val < 1.1) val = 1.1;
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
    
    // Wipe tiers > 3 to allow regeneration with the new 1.5x scaling logic
    currentRows = currentRows.filter(r => parseInt(r.Tier || '0') <= 3);
    
    // Expand config to include explicit tiers
    currentRows = expandConfigRows(currentRows);
    currentRows = enforceConstraints(currentRows);
    
    let bestResult = await runSim(currentRows);
    let bestLoss = calculateLoss(bestResult);
    
    console.log(`Initial Loss: ${bestLoss.toFixed(4)}`);

    for (let i = 0; i < 100; i++) {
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
