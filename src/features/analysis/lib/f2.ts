// GF(2) 多项式工具：系数打包在 bigint 的二进制位里，bit i 即 x^i 的系数。
// 用于对「邻格奇偶组合」规则做纯代数周期分析，无需逐代保存网格。

export type F2Poly = bigint;

export function polyDegree(p: F2Poly): number {
  if (p === 0n) return -1;
  return p.toString(2).length - 1;
}

export function polyDivMod(a: F2Poly, b: F2Poly): [F2Poly, F2Poly] {
  const db = polyDegree(b);
  let r = a;
  let q = 0n;
  let dr = polyDegree(r);
  while (dr >= db) {
    const shift = BigInt(dr - db);
    q ^= 1n << shift;
    r ^= b << shift;
    dr = polyDegree(r);
  }
  return [q, r];
}

export function polyMod(a: F2Poly, m: F2Poly): F2Poly {
  return polyDivMod(a, m)[1];
}

// GF(2) 下的乘法：逐位异或（无进位）。
export function polyXorMul(a: F2Poly, b: F2Poly): F2Poly {
  let result = 0n;
  let x = b;
  let bit = 0;
  while (x !== 0n) {
    if (x & 1n) result ^= a << BigInt(bit);
    x >>= 1n;
    bit += 1;
  }
  return result;
}

export function polyMulMod(a: F2Poly, b: F2Poly, m: F2Poly): F2Poly {
  return polyMod(polyXorMul(a, b), m);
}

export function polyGcd(a: F2Poly, b: F2Poly): F2Poly {
  let x = a;
  let y = b;
  while (y !== 0n) {
    [x, y] = [y, polyMod(x, y)];
  }
  return x;
}

// 模 m 下的幂（GF(2)[x]/m）。
export function polyPowMod(base: F2Poly, exp: bigint, m: F2Poly): F2Poly {
  let result = 1n;
  let b = polyMod(base, m);
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = polyMulMod(result, b, m);
    b = polyMulMod(b, b, m);
    e >>= 1n;
  }
  return result;
}

// Berlekamp–Massey：给定 GF(2) 序列，返回最短线性递推多项式 C(x)，常数项为 1。
// GF(2) 中所有非零标量都等于 1，因此更新式退化为异或。
export function berlekampMassey(sequence: number[]): F2Poly {
  let C = 1n;
  let B = 1n;
  let L = 0;
  let m = 1;
  for (let n = 0; n < sequence.length; n++) {
    let discrepancy = BigInt(sequence[n]);
    for (let i = 1; i <= L; i++) {
      if (((C >> BigInt(i)) & 1n) && sequence[n - i]) discrepancy ^= 1n;
    }
    if (discrepancy === 0n) {
      m += 1;
    } else {
      const T = C;
      C ^= B << BigInt(m);
      if (2 * L <= n) {
        L = n + 1 - L;
        B = T;
        m = 1;
      } else {
        m += 1;
      }
    }
  }
  return C;
}

// 最小公倍数（bigint）。
export function lcmBig(a: bigint, b: bigint): bigint {
  if (a === 0n || b === 0n) return 0n;
  return (a / gcdBig(a, b)) * b;
}

export function gcdBig(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    [x, y] = [y, x % y];
  }
  return x;
}

// Miller–Rabin 素性判定（确定性，针对当前可处理的比特宽度）。
export function isProbablePrime(n: bigint): boolean {
  if (n < 2n) return false;
  for (const p of [2n, 3n, 5n, 7n, 11n, 13n, 17n, 19n, 23n, 29n, 31n, 37n]) {
    if (n % p === 0n) return n === p;
  }
  let d = n - 1n;
  let s = 0n;
  while ((d & 1n) === 0n) { d >>= 1n; s += 1n; }
  const witnesses = [2n, 3n, 5n, 7n, 11n, 13n, 17n, 19n, 23n, 29n, 31n, 37n];
  outer: for (const a of witnesses) {
    if (a >= n) continue;
    let x = modPow(a, d, n);
    if (x === 1n || x === n - 1n) continue;
    for (let r = 1n; r < s; r++) {
      x = (x * x) % n;
      if (x === n - 1n) continue outer;
    }
    return false;
  }
  return true;
}

export function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  let result = 1n;
  let b = base % mod;
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % mod;
    b = (b * b) % mod;
    e >>= 1n;
  }
  return result;
}

// Pollard rho 整数分解，返回素因子（含重复）。超出 attemptBudget 时抛出由调用方降级。
export function factorInteger(n: bigint, attemptBudget = 200_000): bigint[] {
  const factors: bigint[] = [];
  function go(k: bigint) {
    if (k === 1n) return;
    if (isProbablePrime(k)) { factors.push(k); return; }
    if (k % 2n === 0n) { factors.push(2n); go(k / 2n); return; }
    let divisor = 0n;
    for (let c = 1n; c < 30n && divisor === 0n; c++) {
      let x = 2n;
      let y = 2n;
      let d = 1n;
      let attempts = 0;
      while (d === 1n && attempts < attemptBudget) {
        x = (x * x + c) % k;
        y = (y * y + c) % k;
        y = (y * y + c) % k;
        d = gcdBig(x > y ? x - y : y - x, k);
        attempts += 1;
      }
      if (d !== 1n && d !== k) { divisor = d; break; }
    }
    if (divisor === 0n) throw new Error('factor-budget-exceeded');
    go(divisor);
    go(k / divisor);
  }
  go(n);
  return factors.sort((a, b) => Number(a - b));
}
