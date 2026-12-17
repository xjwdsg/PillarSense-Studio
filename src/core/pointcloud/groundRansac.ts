import type { PointCloudData } from '@/types/lidar'

export interface RansacGroundResult {
  /** 归一化平面方程系数 [a, b, c, d]，满足 a*x + b*y + c*z + d = 0 且 c > 0 */
  plane: [number, number, number, number]
  /** 每个点的地面标记：1 = 地面点，0 = 非地面障碍物点 */
  groundMask: Uint8Array
  groundCount: number
  obstacleCount: number
  /** 拟合路面的倾斜坡度（度） */
  slopeDeg: number
  /** 计算耗时（毫秒） */
  durationMs: number
}

export interface RansacOptions {
  iterations?: number
  distanceThreshold?: number
  /** 法向量 |nz| 下限（默认 0.90，允许最大约 25° 坡度，排除垂直墙面） */
  minNormalZ?: number
}

/**
 * 基于 RANSAC 的自适应坡度地面分割算法：
 * 1) 在低高度候选点中随机采样三点拟合平面 ax + by + cz + d = 0
 * 2) 约束法向量接近垂直（|c| >= minNormalZ），避免误把建筑立面当路面
 * 3) 对全量点云按点到平面垂直距离分类为地面点与非地面障碍物点
 */
export function segmentGroundRansac(
  cloud: PointCloudData,
  options: RansacOptions = {}
): RansacGroundResult {
  const t0 = performance.now()
  const { positions, count } = cloud
  const iterations = options.iterations ?? 80
  const distThresh = options.distanceThreshold ?? 0.22
  const minNormalZ = options.minNormalZ ?? 0.9

  const groundMask = new Uint8Array(count)
  if (count < 10) {
    return {
      plane: [0, 0, 1, 0],
      groundMask,
      groundCount: 0,
      obstacleCount: count,
      slopeDeg: 0,
      durationMs: 0
    }
  }

  // 第 1 步：估计点云低位分位点，筛选低处候选点并下采样至 ~2400 点用于高速 RANSAC 评分
  const zSampleStep = Math.max(1, Math.floor(count / 1200))
  const zSamples: number[] = []
  for (let i = 0; i < count; i += zSampleStep) {
    zSamples.push(positions[i * 3 + 2])
  }
  zSamples.sort((a, b) => a - b)
  const p35 = zSamples[Math.floor(zSamples.length * 0.35)]
  const candidateMaxZ = p35 + 0.75

  const candidateIndices: number[] = []
  const scanStep = Math.max(1, Math.floor(count / 3600))
  for (let i = 0; i < count; i += scanStep) {
    const z = positions[i * 3 + 2]
    if (z <= candidateMaxZ) {
      candidateIndices.push(i)
    }
  }

  // 若候选点过少，退回均匀采样全点云
  if (candidateIndices.length < 30) {
    candidateIndices.length = 0
    for (let i = 0; i < count; i += scanStep) {
      candidateIndices.push(i)
    }
  }

  const candLen = candidateIndices.length
  let bestA = 0
  let bestB = 0
  let bestC = 1
  let bestD = -p35
  let bestInliers = -1

  // 可复现轻量伪随机（LCG），确保同一帧结果稳定
  let seed = 133742
  const nextRandInt = (max: number): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed % max
  }

  // 第 2 步：RANSAC 迭代拟合最优路面平面
  for (let iter = 0; iter < iterations; iter++) {
    const i1 = candidateIndices[nextRandInt(candLen)]
    const i2 = candidateIndices[nextRandInt(candLen)]
    const i3 = candidateIndices[nextRandInt(candLen)]
    if (i1 === i2 || i2 === i3 || i1 === i3) continue

    const x1 = positions[i1 * 3]
    const y1 = positions[i1 * 3 + 1]
    const z1 = positions[i1 * 3 + 2]

    const ux = positions[i2 * 3] - x1
    const uy = positions[i2 * 3 + 1] - y1
    const uz = positions[i2 * 3 + 2] - z1

    const vx = positions[i3 * 3] - x1
    const vy = positions[i3 * 3 + 1] - y1
    const vz = positions[i3 * 3 + 2] - z1

    // 叉积求法向量 n = u × v
    let nx = uy * vz - uz * vy
    let ny = uz * vx - ux * vz
    let nz = ux * vy - uy * vx
    const norm = Math.hypot(nx, ny, nz)
    if (norm < 1e-4) continue

    nx /= norm
    ny /= norm
    nz /= norm

    // 统一法向量朝上（+Z）并拒绝过陡坡度/墙面
    if (nz < 0) {
      nx = -nx
      ny = -ny
      nz = -nz
    }
    if (nz < minNormalZ) continue

    const d = -(nx * x1 + ny * y1 + nz * z1)

    // 统计候选集内点数量
    let inliers = 0
    for (let k = 0; k < candLen; k++) {
      const idx = candidateIndices[k]
      const dist = Math.abs(
        nx * positions[idx * 3] + ny * positions[idx * 3 + 1] + nz * positions[idx * 3 + 2] + d
      )
      if (dist <= distThresh) {
        inliers++
      }
    }

    if (inliers > bestInliers) {
      bestInliers = inliers
      bestA = nx
      bestB = ny
      bestC = nz
      bestD = d
    }
  }

  // 第 3 步：对全量点云分类（地面点 = 1，非地面障碍物 = 0）
  let groundCount = 0
  for (let i = 0; i < count; i++) {
    const signedDist =
      bestA * positions[i * 3] + bestB * positions[i * 3 + 1] + bestC * positions[i * 3 + 2] + bestD
    // 地面平面上下 distThresh 范围内、或低于路面 0.5m 以内的噪点均归为地面
    if (signedDist <= distThresh && signedDist >= -0.6) {
      groundMask[i] = 1
      groundCount++
    }
  }

  const slopeDeg = Number(((Math.acos(Math.min(1, Math.max(-1, bestC))) * 180) / Math.PI).toFixed(2))
  const durationMs = Number((performance.now() - t0).toFixed(1))

  return {
    plane: [
      Number(bestA.toFixed(4)),
      Number(bestB.toFixed(4)),
      Number(bestC.toFixed(4)),
      Number(bestD.toFixed(4))
    ],
    groundMask,
    groundCount,
    obstacleCount: count - groundCount,
    slopeDeg,
    durationMs
  }
}
