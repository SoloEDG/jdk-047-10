import type { Grid, Rule } from '../../../shared/types';

// 位打包网格：每行一个 bigint 位掩码（棋盘边长 ≤ 64，一个 64 位整数恰好容纳一行）。
export type PackedGrid = bigint[];

export interface AffineDesc {
  self: boolean;
  constant: 0 | 1;
  /** 系数为 1 的邻格偏移（环绕邻域）。 */
  offsets: ReadonlyArray<readonly [number, number]>;
}

export function pack(grid: Grid, size: number): PackedGrid {
  const rows: bigint[] = [];
  for (let y = 0; y < size; y++) {
    let mask = 0n;
    for (let x = 0; x < size; x++) {
      if (grid[y * size + x] === 1) mask |= 1n << BigInt(x);
    }
    rows.push(mask);
  }
  return rows;
}

export function unpack(rows: PackedGrid, size: number): Grid {
  const grid = Array<number>(size * size).fill(0);
  for (let y = 0; y < size; y++) {
    const mask = rows[y];
    for (let x = 0; x < size; x++) {
      if ((mask >> BigInt(x)) & 1n) grid[y * size + x] = 1;
    }
  }
  return grid;
}

function rotateLeft(mask: bigint, amount: number, size: number): bigint {
  const a = ((amount % size) + size) % size;
  if (a === 0) return mask;
  const full = (1n << BigInt(size)) - 1n;
  return ((mask << BigInt(a)) | (mask >> BigInt(size - a))) & full;
}

function rotateRows(rows: PackedGrid, dy: number, size: number): PackedGrid {
  const shift = ((dy % size) + size) % size;
  if (shift === 0) return rows;
  const out = new Array<bigint>(size);
  for (let y = 0; y < size; y++) out[(y + shift) % size] = rows[y];
  return out;
}

// 平移 (dx, dy)：新网格在 (x+dx, y+dy) 处保留原值。
function translate(rows: PackedGrid, dx: number, dy: number, size: number): PackedGrid {
  const shiftedY = rotateRows(rows, dy, size);
  return shiftedY.map(mask => rotateLeft(mask, dx, size));
}

// 检测规则函数 f(邻域 9 位) 是否为 GF(2) 仿射：f(u) = c ⊕ self·中心 ⊕ Σ a_i·邻格。
// 遍历全部 512 种邻域配置验证，避免只凭出生/存活表外观猜测。
export function detectAffine(rule: Rule): AffineDesc | null {
  const offsets: [number, number][] = [];
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx !== 0 || dy !== 0) offsets.push([dx, dy]);
    }
  }
  const valueAt = (bits: number, index: number) => (bits >> index) & 1;
  const output = (bits: number): 0 | 1 => {
    const center = valueAt(bits, 8);
    let count = 0;
    for (let i = 0; i < 8; i++) count += valueAt(bits, i);
    const table = center === 1 ? rule.survive : rule.birth;
    return table.includes(count) ? 1 : 0;
  };
  const constant = output(0);
  const neighborCoeffs: boolean[] = [];
  for (let i = 0; i < 8; i++) neighborCoeffs.push(output(1 << i) !== constant);
  const self = output(1 << 8) !== constant;
  for (let bits = 0; bits < 512; bits++) {
    let predicted = constant;
    for (let i = 0; i < 8; i++) if (neighborCoeffs[i] && valueAt(bits, i)) predicted ^= 1;
    if (self && valueAt(bits, 8)) predicted ^= 1;
    if (predicted !== output(bits)) return null;
  }
  return {
    self,
    constant: constant as 0 | 1,
    offsets: offsets.filter((_, i) => neighborCoeffs[i]),
  };
}

// 单步仿射演化（环绕边界）。
export function applyAffine(rows: PackedGrid, size: number, desc: AffineDesc): PackedGrid {
  const full = (1n << BigInt(size)) - 1n;
  const out = new Array<bigint>(size).fill(desc.constant ? full : 0n);
  for (const [dx, dy] of desc.offsets) {
    const moved = translate(rows, dx, dy, size);
    for (let y = 0; y < size; y++) out[y] ^= moved[y];
  }
  if (desc.self) {
    for (let y = 0; y < size; y++) out[y] ^= rows[y];
  }
  return out;
}

// Frobenius 快速幂：在 GF(2) 上 L = XOR 平移算子，故 L^(2^k)(v) 等于各平移复合 2^k 次后作用于 v，
// 只需把偏移乘上 2^k（模边长）再异或，无需任何矩阵或中间全部代网格。
function applyPowerOfTwo(rows: PackedGrid, size: number, desc: AffineDesc, k: number): PackedGrid {
  const factor = 2 ** k;
  const out = new Array<bigint>(size).fill(0n);
  for (const [dx, dy] of desc.offsets) {
    const moved = translate(rows, (dx * factor) % size, (dy * factor) % size, size);
    for (let y = 0; y < size; y++) out[y] ^= moved[y];
  }
  if (desc.self) {
    // 自反映射的 2^k 次复合仍是自身。
    for (let y = 0; y < size; y++) out[y] ^= rows[y];
  }
  return out;
}

// 直接跳到第 p 代：只保留起点网格，按 p 的二进制位逐段核对，返回 T^p(v0)。
export function jumpAffine(initial: PackedGrid, size: number, desc: AffineDesc, p: number): PackedGrid {
  let v = initial.map(row => row);
  // c_k = (I + L + ... + L^(2^k-1)) c 的递推：c_{k+1} = c_k ⊕ L^(2^k) c_k。
  let constantTrack = new Array<bigint>(size).fill(desc.constant ? (1n << BigInt(size)) - 1n : 0n);
  let remaining = p;
  let k = 0;
  while (remaining > 0) {
    if (remaining & 1) {
      const moved = applyPowerOfTwo(v, size, desc, k);
      v = moved.map((row, y) => row ^ constantTrack[y]);
    }
    // 预备下一位所需的幂轨道（无论当前位是否命中都要推进）。
    if (remaining > 1) {
      const nextConstant = applyPowerOfTwo(constantTrack, size, desc, k);
      constantTrack = constantTrack.map((row, y) => row ^ nextConstant[y]);
    }
    remaining = Math.floor(remaining / 2);
    k += 1;
  }
  return v;
}

// ---------- 增广 Krylov 最小多项式（正确处理不可逆 / 暂态） ----------
// 把仿射映射 v → Lv + c 提升为增广空间 (v, 1) 上的纯线性映射 A：A(v,1)=(Lv+c,1)。
// 用位打包的 GF(2) 高斯消元求 w0=(seed,1) 关于 A 的完整最小多项式 m_w(x)，
// 它同时包含暂态因子 x^a 与循环因子 q(x)；这是线性 CA 轨道结构的可靠代数依据。

// 把网格 + 增广常数位打包为单个 GF(2) 位向量（第 N 位为常数 1）。
function toAugmentedVector(rows: PackedGrid, size: number, constant: 0 | 1): bigint {
  let vector = constant === 1 ? 1n << BigInt(size * size) : 0n;
  for (let y = 0; y < size; y++) {
    vector |= rows[y] << BigInt(y * size);
  }
  return vector;
}

// 增广线性映射 A 作用于位向量：前 N 位走 applyAffine（含常数），常数位保持。
function applyAugmented(vector: bigint, size: number, desc: AffineDesc): bigint {
  const rows: PackedGrid = new Array<bigint>(size);
  for (let y = 0; y < size; y++) {
    const start = BigInt(y * size);
    rows[y] = (vector >> start) & ((1n << BigInt(size)) - 1n);
  }
  const next = applyAffine(rows, size, desc);
  const constantBit = (vector >> BigInt(size * size)) & 1n;
  let result = constantBit << BigInt(size * size);
  for (let y = 0; y < size; y++) result |= next[y] << BigInt(y * size);
  return result;
}

// Krylov 消元：返回 w0 关于 A 的最小多项式（首一，GF(2)，bigint 位打包，bit i 为 x^i 系数）。
// 维护 Krylov 序列 w_i = A^i w0；每条主元行同时记录「该向量 = Σ p_j w_j」中的多项式 p。
// 当某 w_k 落入已张成空间时，依赖关系 w_k + Σ p_j w_j = 0 即给出首一最小多项式。
export function krylovMinimalPolynomial(initial: PackedGrid, size: number, desc: AffineDesc): bigint {
  const pivotRows = new Map<number, { vector: bigint; polynomial: bigint }>();
  let current = toAugmentedVector(initial, size, 1);
  const dimension = size * size + 1;
  for (let step = 0; step < dimension; step++) {
    let residual = current;
    let relation = 1n << BigInt(step); // w_step 对应单项式 x^step。
    while (residual !== 0n) {
      const pivot = highestBit(residual);
      const row = pivotRows.get(pivot);
      if (!row) break;
      residual ^= row.vector;
      relation ^= row.polynomial;
    }
    if (residual === 0n) {
      // 依赖成立：relation 是首一多项式（最高项 x^step 不会被消去，因为行下标 < step）。
      return relation;
    }
    const pivot = highestBit(residual);
    pivotRows.set(pivot, { vector: residual, polynomial: relation });
    current = applyAugmented(current, size, desc);
  }
  // 增广空间维数内必然出现依赖；兜底（理论不可达）。
  return 1n << BigInt(dimension);
}

function highestBit(value: bigint): number {
  return value.toString(2).length - 1;
}

