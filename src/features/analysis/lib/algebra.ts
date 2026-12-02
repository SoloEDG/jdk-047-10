import {
  F2Poly,
  polyDegree,
  polyDivMod,
  polyGcd,
  polyPowMod,
  lcmBig,
  factorInteger,
} from './f2';

export interface AlgebraResult {
  /** 循环部分周期；含暂态而无法回到起点时，仍给出进入循环后的可核验周期。 */
  period: number | null;
  /** 暂态长度 a（最小多项式中 x^a 因子的幂）；为 0 表示无暂态、可回到起点。 */
  transient: number;
  factorComplete: boolean;
  detail: string;
}

function derivative(p: F2Poly): F2Poly {
  let result = 0n;
  for (let i = 1; i <= polyDegree(p); i += 2) {
    if ((p >> BigInt(i)) & 1n) result ^= 1n << BigInt(i - 1);
  }
  return result;
}

// GF(2) 开平方：q(x)^2 = q(x^2)，把第 2i 位搬到第 i 位。
function sqrtPoly(p: F2Poly): F2Poly {
  let result = 0n;
  for (let i = 0; i <= polyDegree(p); i += 2) {
    if ((p >> BigInt(i)) & 1n) result ^= 1n << BigInt(i / 2);
  }
  return result;
}

// 分离 x^a 暂态因子：minimal = x^a · q，q(0) = 1。
function splitTransient(minimal: F2Poly): { transient: number; cyclic: F2Poly } {
  let a = 0;
  let p = minimal;
  while ((p & 1n) === 0n && polyDegree(p) > 0) {
    a += 1;
    p >>= 1n;
  }
  return { transient: a, cyclic: p };
}

// 互异次数分解（DDF, GF(2)）：g_i 的全部不可约因子次数均为 i。
function distinctDegreeFactors(f: F2Poly): { degree: number; product: F2Poly }[] {
  const result: { degree: number; product: F2Poly }[] = [];
  let remaining = f;
  let xPower = 2n;
  let i = 1;
  while (remaining !== 1n && polyDegree(remaining) >= 2 * i) {
    xPower = polyPowMod(xPower, 2n, remaining);
    const g = polyGcd(remaining, xPower ^ 2n); // gcd(r, x^(2^i) - x)
    if (g !== 1n) {
      result.push({ degree: i, product: g });
      remaining = polyDivMod(remaining, g)[0];
    }
    i += 1;
  }
  if (polyDegree(remaining) > 0) result.push({ degree: polyDegree(remaining), product: remaining });
  return result;
}

// 同次数 d 的不可约因子积的阶（LCM）：整除 2^d - 1，用其素因子逐步约减。
function orderOfProduct(product: F2Poly, degree: number): { order: bigint; complete: boolean } {
  const mersenne = 2n ** BigInt(degree) - 1n;
  if (mersenne === 0n) return { order: 1n, complete: true };
  let primeFactors: bigint[];
  try {
    primeFactors = factorInteger(mersenne);
  } catch {
    return { order: mersenne, complete: false };
  }
  let order = mersenne;
  for (const q of primeFactors) {
    while (order % q === 0n && polyPowMod(2n, order / q, product) === 1n) order /= q;
  }
  return { order, complete: true };
}

// 由完整最小多项式 m = x^a · q（q(0)=1）求轨道结构。
// 先平方自由分解 q = ∏ r_k^{2^k}，再对每个无重 r_k 做 DDF，分组独立计算「阶 × 2^k」。
export function periodFromMinimalPolynomial(minimal: F2Poly): AlgebraResult {
  if (minimal === 1n || polyDegree(minimal) === 0) {
    return { period: 1, transient: 0, factorComplete: true, detail: '序列恒定，周期 1' };
  }
  const { transient, cyclic } = splitTransient(minimal);
  const detailParts: string[] = [];
  if (transient > 0) {
    detailParts.push(`最小多项式含暂态因子 x^${transient}：初始图案经过 ${transient} 代后进入循环，自身不恒等回归`);
  }
  if (polyDegree(cyclic) === 0) {
    detailParts.push('循环部分为静止态，周期 1');
    return { period: 1, transient, factorComplete: true, detail: detailParts.join('；') };
  }

  let period = 1n;
  let complete = true;

  // 平方自由分解：layers[k] = r_k（无重），对应幂 2^k。需要保留原始下标 k。
  const indexed = squareFreeDecompositionIndexed(cyclic);
  for (const { index: k, polynomial: rk } of indexed) {
    const ddf = distinctDegreeFactors(rk);
    for (const { degree, product } of ddf) {
      const { order, complete: orderComplete } = orderOfProduct(product, degree);
      if (!orderComplete) {
        complete = false;
        detailParts.push(`次数 ${degree} 因子的梅森数过大，阶未完全确定（保守上界 ${order.toString()}）`);
        continue;
      }
      const multiplicityPower = k === 0 ? 1n : 2n ** BigInt(k);
      const contribution = order * multiplicityPower;
      period = lcmBig(period, contribution);
      detailParts.push(
        `不可约次数 ${degree} 阶 ${order.toString()}` +
        (multiplicityPower > 1n ? ` × 2^${k}（平方重数）` : ''),
      );
    }
  }

  if (!complete) {
    return { period: null, transient, factorComplete: false, detail: detailParts.join('；') };
  }
  return {
    period: Number(period),
    transient,
    factorComplete: true,
    detail: detailParts.join('；') || '周期 1',
  };
}

// 与 squareFreeDecomposition 相同，但保留每个无重因子积对应的 2-幂下标。
function squareFreeDecompositionIndexed(f: F2Poly): { index: number; polynomial: F2Poly }[] {
  const result: { index: number; polynomial: F2Poly }[] = [];
  let current = f;
  let k = 0;
  let guard = 0;
  while (polyDegree(current) > 0 && guard < 64) {
    guard += 1;
    const d = derivative(current);
    if (d === 0n) {
      current = sqrtPoly(current);
      k += 1;
      continue;
    }
    const g = polyGcd(current, d);
    const squareFree = polyDivMod(current, g)[0];
    if (polyDegree(squareFree) > 0) result.push({ index: k, polynomial: squareFree });
    current = g;
    if (polyDegree(current) === 0) break;
  }
  return result;
}
