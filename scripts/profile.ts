import { GameEngine, Direction } from '../src/core/GameEngine';
import { BigNumberUtils } from '../src/utils/BigNumber';
import { performance } from 'perf_hooks';

/**
 * 离线采样器：用于统计随机策略下的期望产出
 */

async function profile(iterations: number = 10) {
  console.log(`[Profiler] Starting sync-safe profiling with ${iterations} iterations...`);
  const globalStartTime = performance.now();
  const MAX_RUNTIME = 10000; // 强制单次测试总时长不超过10秒

  let totalSteps = 0;
  let totalEnergyNormalized = 0;
  let totalMaxExponent = 0;
  const directions: Direction[] = ['up', 'down', 'left', 'right'];
  
  for (let i = 0; i < iterations; i++) {
    const engine = new GameEngine(1); 
    engine.addStock({ m: 1, e: 20 }); 
    
    let steps = 0;
    // 使用 isGameOver() 检查棋盘是否塞满，而不是 isOver() (后者需要存量为0)
    while (!engine.isGameOver()) {
      const dir = directions[Math.floor(Math.random() * 4)];
      if (engine.move(dir)) {
        steps++;
      }

      // 同步超时检查：防止单局逻辑异常导致卡死
      if (steps > 20000) {
        console.warn(`  [Warn] Iteration ${i+1} hit step limit (20000)`);
        break;
      }
      
      // 总体时间检查
      if (performance.now() - globalStartTime > MAX_RUNTIME) {
        console.error(`\n[ERROR] Profiling exceeded MAX_RUNTIME (${MAX_RUNTIME}ms)! Aborting.`);
        printResults(i, totalSteps, totalEnergyNormalized, totalMaxExponent, performance.now() - globalStartTime);
        process.exit(1);
      }
    }
    
    const energy = engine.getEnergy();
    const unitValue = Math.pow(2, engine.getSpawnExponent());
    const normalizedEnergy = (energy.m * Math.pow(10, energy.e)) / unitValue;
    
    totalSteps += steps;
    totalEnergyNormalized += normalizedEnergy;
    totalMaxExponent += engine.getMaxExponent();

    if (iterations <= 10) {
      console.log(`  Iter ${i+1} finished: ${steps} steps`);
    }
  }
  
  const totalDuration = performance.now() - globalStartTime;
  printResults(iterations, totalSteps, totalEnergyNormalized, totalMaxExponent, totalDuration);
}

function printResults(iterations: number, totalSteps: number, totalEnergy: number, totalMaxExp: number, duration: number) {
  if (iterations === 0) return;
  const avgSteps = totalSteps / iterations;
  const avgEnergyPerStep = (totalEnergy / totalSteps);
  const avgMaxExp = totalMaxExp / iterations;
  
  console.log('\n------------------------------------');
  console.log(`[Performance] Total Time: ${duration.toFixed(2)}ms`);
  console.log(`[Performance] Speed: ${(totalSteps / duration).toFixed(2)} steps/ms`);
  console.log(`Average Steps to Fusion: ${avgSteps.toFixed(2)}`);
  console.log(`Average Energy/Step Ratio: ${avgEnergyPerStep.toFixed(4)}`);
  console.log(`Average Max Exponent: ${avgMaxExp.toFixed(2)}`);
  console.log('------------------------------------');
}

const count = process.argv[2] ? parseInt(process.argv[2]) : 10;
profile(count).catch(console.error);
