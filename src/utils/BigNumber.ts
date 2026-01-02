export interface BigNumber {
  m: number; // mantissa, 1 <= m < 10
  e: number; // exponent (base 10)
}

export class BigNumberUtils {
  static fromNumber(n: number): BigNumber {
    if (n === 0) return { m: 0, e: 0 };
    const e = Math.floor(Math.log10(Math.abs(n)));
    const m = n / Math.pow(10, e);
    return { m, e };
  }

  static fromExponent(exp: number): BigNumber {
    // 2^exp = 10^(exp * log10(2))
    const logValue = exp * Math.log10(2);
    const e = Math.floor(logValue);
    const m = Math.pow(10, logValue - e);
    return { m, e };
  }

  static add(a: BigNumber, b: BigNumber): BigNumber {
    if (a.m === 0) return { ...b };
    if (b.m === 0) return { ...a };

    const maxE = Math.max(a.e, b.e);
    const minE = Math.min(a.e, b.e);
    
    // If the difference is too large, adding the smaller one won't change the larger one
    if (maxE - minE > 15) {
      return a.e > b.e ? { ...a } : { ...b };
    }

    const mSum = a.m * Math.pow(10, a.e - maxE) + b.m * Math.pow(10, b.e - maxE);
    
    // Normalize
    let newM = mSum;
    let newE = maxE;
    if (newM >= 10) {
      newM /= 10;
      newE += 1;
    } else if (newM < 1 && newM > 0) {
      newM *= 10;
      newE -= 1;
    }
    
    return { m: newM, e: newE };
  }

  static compare(a: BigNumber, b: BigNumber): number {
    if (a.m === 0 && b.m === 0) return 0;
    if (a.m === 0) return -1;
    if (b.m === 0) return 1;
    
    if (a.e > b.e) return 1;
    if (a.e < b.e) return -1;
    if (a.m > b.m) return 1;
    if (a.m < b.m) return -1;
    return 0;
  }

  static multiply(a: BigNumber, factor: number): BigNumber {
    if (a.m === 0 || factor === 0) return { m: 0, e: 0 };
    let newM = a.m * factor;
    let newE = a.e;
    
    // Normalize
    while (Math.abs(newM) >= 10) {
      newM /= 10;
      newE += 1;
    }
    while (Math.abs(newM) < 1 && newM !== 0) {
      newM *= 10;
      newE -= 1;
    }
    return { m: newM, e: newE };
  }

  static format(bn: BigNumber): string {
    if (bn.m === 0) return "0";
    if (bn.e < 6 && bn.e > -3) {
      const val = bn.m * Math.pow(10, bn.e);
      // For small numbers, show integer or few decimals
      return val.toLocaleString(undefined, { maximumFractionDigits: 2 });
    }
    return `${bn.m.toFixed(2)}e${bn.e}`;
  }
}
