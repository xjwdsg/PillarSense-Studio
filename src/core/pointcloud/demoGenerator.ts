import type { BoundingBox3D, PointCloudData } from '@/types/lidar'

export interface DemoSceneResult {
  cloud: PointCloudData
  boxes: BoundingBox3D[]
  fileName: string
}

/** 轻量可复现伪随机数生成器（Mulberry32） */
function createRng(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * 生成约 40,000 点的模拟城市道路激光雷达点云场景：
 * - 多线束环形扫描地面 + 高反射率车道标线
 * - 道路两侧路缘石、护栏、建筑立面与行道树轮廓
 * - 2 辆车（Car #1, Car #2）与 1 名行人（Pedestrian #3）的立体点云轮廓
 * - 同步返回 3 个精准对齐的 3D 标注框
 */
export function generateDemoScene(): DemoSceneResult {
  const rand = createRng(20260401)
  const targetCapacity = 42000
  const posArr = new Float32Array(targetCapacity * 3)
  const intArr = new Float32Array(targetCapacity)
  let ptr = 0

  const pushPoint = (x: number, y: number, z: number, intensity: number) => {
    if (ptr >= targetCapacity) return
    posArr[ptr * 3] = x
    posArr[ptr * 3 + 1] = y
    posArr[ptr * 3 + 2] = z
    intArr[ptr] = Math.max(0, Math.min(1, intensity))
    ptr++
  }

  // 1. 地面同心扫描线（模拟 32 线机械激光雷达）~22,000 点
  const rings = 44
  for (let r = 0; r < rings; r++) {
    const radius = 2.6 + Math.pow(r / (rings - 1), 1.45) * 44
    const pointsInRing = Math.floor(240 + r * 12)
    for (let i = 0; i < pointsInRing; i++) {
      const angle = (i / pointsInRing) * Math.PI * 2 + (rand() - 0.5) * 0.005
      const x = Math.cos(angle) * radius + (rand() - 0.5) * 0.04
      const y = Math.sin(angle) * radius + (rand() - 0.5) * 0.04

      // 道路宽约 14m (|y| < 7)，人行道高出 0.16m
      const isRoad = Math.abs(y) < 7.2
      const baseZ = isRoad ? 0 : 0.16
      const z = baseZ + (rand() - 0.5) * 0.035

      // 车道标线（高反射强度）
      let intensity = isRoad ? 0.16 + rand() * 0.12 : 0.28 + rand() * 0.15
      if (isRoad) {
        const isCenterDashed = Math.abs(y) < 0.14 && Math.abs(((x % 6) + 6) % 6) < 2.8
        const isSideLine = Math.abs(Math.abs(y) - 3.6) < 0.12
        if (isCenterDashed || isSideLine) {
          intensity = 0.82 + rand() * 0.16
        }
      }

      pushPoint(x, y, z, intensity)
    }
  }

  // 2. 路缘石与两侧低矮护栏/建筑立面 ~9,500 点
  for (let i = 0; i < 4500; i++) {
    const side = i % 2 === 0 ? 1 : -1
    const x = (rand() - 0.45) * 70
    const y = side * (7.2 + rand() * 0.25)
    const z = rand() * 0.22
    pushPoint(x, y, z, 0.38 + rand() * 0.2)
  }

  // 道路两侧建筑立面 & 路灯柱
  for (let i = 0; i < 4200; i++) {
    const side = i % 2 === 0 ? 1 : -1
    const x = (rand() - 0.42) * 68
    const y = side * (12.5 + rand() * 3.5)
    const z = rand() * (3.2 + (Math.sin(x * 0.25) + 1) * 1.4)
    pushPoint(x, y, z, 0.35 + rand() * 0.3)
  }

  // 行道树（树干 + 树冠球体）
  const treePositions: [number, number][] = [
    [-12, 9.2],
    [4, 9.5],
    [20, 9.3],
    [-8, -9.4],
    [14, -9.2],
    [28, -9.5]
  ]
  for (const [tx, ty] of treePositions) {
    // 树干
    for (let i = 0; i < 120; i++) {
      const a = rand() * Math.PI * 2
      const rad = 0.15 + rand() * 0.08
      pushPoint(tx + Math.cos(a) * rad, ty + Math.sin(a) * rad, 0.16 + rand() * 2.1, 0.35 + rand() * 0.15)
    }
    // 树冠
    for (let i = 0; i < 420; i++) {
      const u = rand() * Math.PI * 2
      const v = Math.acos(2 * rand() - 1)
      const rad = 1.1 + rand() * 0.85
      const cx = tx + rad * Math.sin(v) * Math.cos(u)
      const cy = ty + rad * Math.sin(v) * Math.sin(u)
      const cz = 3.2 + rad * 0.85 * Math.cos(v)
      pushPoint(cx, cy, cz, 0.22 + rand() * 0.28)
    }
  }

  // 辅助函数：在局部坐标系生成一个车辆点云轮廓
  const addVehicle = (
    cx: number,
    cy: number,
    cz: number,
    length: number,
    width: number,
    height: number,
    yaw: number,
    pointCount: number
  ) => {
    const cos = Math.cos(yaw)
    const sin = Math.sin(yaw)

    const toWorld = (lx: number, ly: number, lz: number, intensity: number) => {
      const wx = cx + lx * cos - ly * sin
      const wy = cy + lx * sin + ly * cos
      const wz = cz + lz
      pushPoint(wx, wy, wz, intensity)
    }

    for (let i = 0; i < pointCount; i++) {
      const section = rand()
      let lx = 0
      let ly = 0
      let lz = 0
      let intensity = 0.55 + rand() * 0.35

      if (section < 0.58) {
        // 下半车身外壳（前/后/左/右表面）
        const face = Math.floor(rand() * 4)
        const halfL = length * 0.5
        const halfW = width * 0.5
        const bodyH = height * 0.52
        lz = -height * 0.5 + 0.22 + rand() * bodyH
        if (face === 0) {
          lx = halfL + (rand() - 0.5) * 0.04
          ly = (rand() - 0.5) * width
          // 车头灯/牌照区域高反射
          if (Math.abs(ly) > width * 0.26 && lz < -height * 0.1) intensity = 0.92 + rand() * 0.08
        } else if (face === 1) {
          lx = -halfL + (rand() - 0.5) * 0.04
          ly = (rand() - 0.5) * width
          if (Math.abs(ly) > width * 0.25) intensity = 0.88 + rand() * 0.1
        } else if (face === 2) {
          lx = (rand() - 0.5) * length
          ly = halfW + (rand() - 0.5) * 0.04
        } else {
          lx = (rand() - 0.5) * length
          ly = -halfW + (rand() - 0.5) * 0.04
        }
      } else if (section < 0.88) {
        // 上半乘员舱（收窄的梯形车顶与侧窗）
        const cabinL = length * 0.54
        const cabinW = width * 0.84
        const u = (rand() - 0.5) * cabinL - length * 0.05
        const v = (rand() - 0.5) * cabinW
        const topOrSide = rand()
        if (topOrSide < 0.45) {
          lx = u
          ly = v
          lz = height * 0.48 + (rand() - 0.5) * 0.03
        } else {
          lx = u
          ly = (rand() > 0.5 ? 1 : -1) * (cabinW * 0.5)
          lz = height * 0.05 + rand() * height * 0.43
        }
        intensity = 0.42 + rand() * 0.25
      } else {
        // 四个车轮轮廓
        const wheelX = (rand() > 0.5 ? 1 : -1) * length * 0.31
        const wheelY = (rand() > 0.5 ? 1 : -1) * width * 0.48
        const a = rand() * Math.PI * 2
        const r = 0.28 + rand() * 0.06
        lx = wheelX + Math.cos(a) * r
        ly = wheelY + (rand() - 0.5) * 0.16
        lz = -height * 0.5 + 0.32 + Math.sin(a) * r
        intensity = 0.18 + rand() * 0.15
      }

      toWorld(lx, ly, lz, intensity)
    }
  }

  // 辅助函数：生成行人点云轮廓
  const addPedestrian = (cx: number, cy: number, cz: number, height: number, pointCount: number) => {
    for (let i = 0; i < pointCount; i++) {
      const part = rand()
      let lx = 0
      let ly = 0
      let lz = 0
      let intensity = 0.45 + rand() * 0.35

      if (part < 0.2) {
        // 头部
        const a = rand() * Math.PI * 2
        const b = Math.acos(2 * rand() - 1)
        const r = 0.12
        lx = r * Math.sin(b) * Math.cos(a)
        ly = r * Math.sin(b) * Math.sin(a)
        lz = height * 0.4 + r * Math.cos(b)
      } else if (part < 0.65) {
        // 躯干
        const a = rand() * Math.PI * 2
        lx = Math.cos(a) * 0.18 + (rand() - 0.5) * 0.04
        ly = Math.sin(a) * 0.24 + (rand() - 0.5) * 0.04
        lz = -height * 0.05 + rand() * height * 0.38
        intensity = 0.65 + rand() * 0.25
      } else {
        // 双腿
        const leg = rand() > 0.5 ? 1 : -1
        const a = rand() * Math.PI * 2
        lx = Math.cos(a) * 0.07 + leg * 0.05
        ly = leg * 0.1 + Math.sin(a) * 0.07
        lz = -height * 0.5 + rand() * height * 0.46
      }

      pushPoint(cx + lx, cy + ly, cz + lz, intensity)
    }
  }

  // 3 个示例目标及其 3D 标注框
  const boxes: BoundingBox3D[] = [
    {
      id: 'car-1',
      label: 'Car',
      center: [10.8, -1.8, 0.82],
      size: [4.5, 1.92, 1.58],
      yaw: 0.06,
      visible: true,
      score: 0.96
    },
    {
      id: 'car-2',
      label: 'Car',
      center: [21.5, 2.2, 0.92],
      size: [4.85, 2.05, 1.78],
      yaw: Math.PI - 0.08,
      visible: true,
      score: 0.93
    },
    {
      id: 'ped-3',
      label: 'Pedestrian',
      center: [6.4, 4.9, 0.9],
      size: [0.75, 0.78, 1.76],
      yaw: -0.75,
      visible: true,
      score: 0.89
    }
  ]

  addVehicle(
    boxes[0].center[0],
    boxes[0].center[1],
    boxes[0].center[2],
    boxes[0].size[0],
    boxes[0].size[1],
    boxes[0].size[2],
    boxes[0].yaw,
    2400
  )
  addVehicle(
    boxes[1].center[0],
    boxes[1].center[1],
    boxes[1].center[2],
    boxes[1].size[0],
    boxes[1].size[1],
    boxes[1].size[2],
    boxes[1].yaw,
    2200
  )
  addPedestrian(boxes[2].center[0], boxes[2].center[1], boxes[2].center[2], boxes[2].size[2], 650)

  return {
    cloud: {
      positions: posArr.subarray(0, ptr * 3),
      intensities: intArr.subarray(0, ptr),
      count: ptr
    },
    boxes,
    fileName: 'demo_urban_road_40k.pcd (内置演示)'
  }
}
