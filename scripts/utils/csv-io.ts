import * as fs from 'fs';
import * as path from 'path';

export interface GameConfigRow {
  Tier: string;
  Type: string;
  UnlockCost: string;
  BaseCost: string;
  CostMult: string;
  EffectBase: string;
}

export function readGameConfig(filePath: string): GameConfigRow[] {
  const content = fs.readFileSync(filePath, 'utf-8');
  const lines = content.split('\n').filter(line => line.trim() !== '');
  const headers = lines[0].split(',').map(h => h.trim());
  
  return lines.slice(1).map(line => {
    const values = line.split(',');
    const row: any = {};
    headers.forEach((header, i) => {
      row[header] = values[i] ? values[i].trim() : '';
    });
    return row as GameConfigRow;
  });
}

export function writeGameConfig(filePath: string, rows: GameConfigRow[]) {
  const headers = ['Tier', 'Type', 'UnlockCost', 'BaseCost', 'CostMult', 'EffectBase'];
  const headerLine = headers.join(',');
  const content = [headerLine, ...rows.map(row => headers.map(h => (row as any)[h] ?? '').join(','))].join('\n');
  fs.writeFileSync(filePath, content);
}
