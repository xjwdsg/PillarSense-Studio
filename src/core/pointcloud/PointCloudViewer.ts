import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js'
import type {
  BoundingBox3D,
  CameraView,
  ColorMode,
  GroundDisplayMode,
  GroundPlaneInfo,
  HighlightCondition,
  MeasureResult,
  PointCloudData,
  TransformMode
} from '@/types/lidar'
import { segmentGroundRansac, type RansacGroundResult } from './groundRansac'

export interface CloudZStats {
  totalCount: number
  visibleCount: number
  zMin: number
  zMax: number
  estimatedGroundZ: number
}

export interface ViewerCallbacks {
  onSelectBox?: (boxId: string | null) => void
  onTransformStart?: () => void
  onTransformBox?: (box: BoundingBox3D) => void
  onMeasureChange?: (result: MeasureResult | null, pickedCount: number) => void
  onCloudStatsChange?: (stats: CloudZStats) => void
  onFpsUpdate?: (fps: number) => void
}

interface BoxVisualEntry {
  data: BoundingBox3D
  group: THREE.Group
  mesh: THREE.Mesh
  wireframe: THREE.LineSegments
  arrow: THREE.Group
  labelSprite: THREE.Sprite
}

interface CameraAnimation {
  startPos: THREE.Vector3
  endPos: THREE.Vector3
  startTarget: THREE.Vector3
  endTarget: THREE.Vector3
  startTime: number
  durationMs: number
}

const CATEGORY_COLORS: Record<string, number> = {
  Car: 0x38bdf8,
  Truck: 0xf59e0b,
  Pedestrian: 0x4ade80,
  Cyclist: 0xc084fc
}

function getCategoryColor(label: string): number {
  return CATEGORY_COLORS[label] ?? 0x22d3ee
}

/** Turbo 风格彩虹色映射（适合按 Z 高度着色） */
function sampleHeightColor(t: number, out: [number, number, number]): void {
  const x = Math.max(0, Math.min(1, t))
  // 5 段工程彩虹色：深蓝 -> 青 -> 绿 -> 黄 -> 橙红
  let r = 0
  let g = 0
  let b = 0
  if (x < 0.25) {
    const k = x / 0.25
    r = 0.08 + 0.05 * k
    g = 0.25 + 0.55 * k
    b = 0.85 + 0.15 * k
  } else if (x < 0.5) {
    const k = (x - 0.25) / 0.25
    r = 0.13 + 0.15 * k
    g = 0.8 + 0.16 * k
    b = 1.0 - 0.65 * k
  } else if (x < 0.75) {
    const k = (x - 0.5) / 0.25
    r = 0.28 + 0.7 * k
    g = 0.96 - 0.12 * k
    b = 0.35 - 0.25 * k
  } else {
    const k = (x - 0.75) / 0.25
    r = 0.98
    g = 0.84 - 0.64 * k
    b = 0.1 + 0.08 * k
  }
  out[0] = r
  out[1] = g
  out[2] = b
}

/** 强度热力图映射（深灰蓝 -> 亮青 -> 琥珀黄 -> 白） */
function sampleIntensityColor(t: number, out: [number, number, number]): void {
  const x = Math.max(0, Math.min(1, t))
  if (x < 0.5) {
    const k = x / 0.5
    out[0] = 0.14 + 0.16 * k
    out[1] = 0.2 + 0.55 * k
    out[2] = 0.32 + 0.58 * k
  } else {
    const k = (x - 0.5) / 0.5
    out[0] = 0.3 + 0.7 * k
    out[1] = 0.75 + 0.2 * k
    out[2] = 0.9 - 0.55 * k
  }
}

function createLabelTexture(text: string, colorHex: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 64
  const ctx = canvas.getContext('2d')!
  ctx.clearRect(0, 0, canvas.width, canvas.height)

  const colorStr = '#' + colorHex.toString(16).padStart(6, '0')
  ctx.fillStyle = 'rgba(13, 17, 23, 0.82)'
  ctx.strokeStyle = colorStr
  ctx.lineWidth = 3

  const r = 10
  ctx.beginPath()
  ctx.roundRect(6, 10, canvas.width - 12, canvas.height - 20, r)
  ctx.fill()
  ctx.stroke()

  ctx.font = 'bold 22px Consolas, "JetBrains Mono", monospace'
  ctx.fillStyle = '#e6edf3'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 1)

  const texture = new THREE.CanvasTexture(canvas)
  texture.needsUpdate = true
  return texture
}

/**
 * 与 Vue 完全解耦的 Three.js 激光雷达点云 & 3D 标注框渲染核心类
 * 采用 Z-up 右手坐标系（X 前、Y 左、Z 上），与 KITTI / ROS / PCD 坐标约定一致
 */
export class PointCloudViewer {
  private container: HTMLElement
  private callbacks: ViewerCallbacks

  private renderer: THREE.WebGLRenderer
  private scene: THREE.Scene
  private camera: THREE.PerspectiveCamera
  private orbitControls: OrbitControls
  private transformControls: TransformControls
  private resizeObserver: ResizeObserver

  private pointsObject: THREE.Points | null = null
  private cloudData: PointCloudData | null = null
  private zMin = -1.5
  private zMax = 4.0
  private dataZMin = -2.0
  private dataZMax = 5.0
  private estimatedGroundZ = 0.0
  private zFilterRange: [number, number] | null = null
  private groundDisplayMode: GroundDisplayMode = 'show'
  private groundResult: RansacGroundResult | null = null
  private intensityMax = 1.0

  private colorMode: ColorMode = 'height'
  private pointSize = 0.08
  private highlightCondition: HighlightCondition | null = null

  private boxEntries = new Map<string, BoxVisualEntry>()
  private boxRoot = new THREE.Group()
  private gridHelper: THREE.GridHelper
  private rangeRingsGroup = new THREE.Group()
  private selectedBoxId: string | null = null
  private isDraggingTransform = false

  // 两点测距标尺状态
  private measureMode = false
  private measurePoints: THREE.Vector3[] = []
  private measureGroup = new THREE.Group()
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0)

  private raycaster = new THREE.Raycaster()
  private pointerDownPos = new THREE.Vector2()

  private cameraAnim: CameraAnimation | null = null
  private rafId = 0
  private frameCounter = 0
  private lastFpsTime = performance.now()
  private disposed = false

  constructor(container: HTMLElement, callbacks: ViewerCallbacks = {}) {
    this.container = container
    this.callbacks = callbacks

    const width = Math.max(container.clientWidth, 1)
    const height = Math.max(container.clientHeight, 1)

    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color(0x0b0f16)
    this.scene.fog = new THREE.FogExp2(0x0b0f16, 0.0045)

    // Z-up 相机配置
    this.camera = new THREE.PerspectiveCamera(55, width / height, 0.1, 600)
    this.camera.up.set(0, 0, 1)
    this.camera.position.set(-14, -18, 13)

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance'
    })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.setSize(width, height)
    container.appendChild(this.renderer.domElement)

    // 优先初始化变换控制器（先于 OrbitControls 绑定指针事件），确保拖拽标注框手柄时绝对不触发点云视角旋转/平移
    this.transformControls = new TransformControls(this.camera, this.renderer.domElement)
    this.transformControls.setMode('translate')
    this.transformControls.setSpace('local')
    this.transformControls.size = 0.85

    // 轨道控制器（仅在操作点云空白区域时生效）
    this.orbitControls = new OrbitControls(this.camera, this.renderer.domElement)
    this.orbitControls.enableDamping = true
    this.orbitControls.dampingFactor = 0.08
    this.orbitControls.maxDistance = 240
    this.orbitControls.target.set(10, 0, 0.5)
    this.orbitControls.update()

    const syncOrbitLock = (): void => {
      const interactingWithGizmo = this.isDraggingTransform || this.transformControls.axis !== null
      this.orbitControls.enabled = !interactingWithGizmo
    }

    this.transformControls.addEventListener('dragging-changed', (event) => {
      const nextDragging = Boolean(event.value)
      if (nextDragging && !this.isDraggingTransform) {
        this.callbacks.onTransformStart?.()
      }
      this.isDraggingTransform = nextDragging
      syncOrbitLock()
    })
    this.transformControls.addEventListener('change', () => {
      syncOrbitLock()
    })
    this.transformControls.addEventListener('objectChange', () => {
      this.emitSelectedBoxTransform()
    })
    this.scene.add(this.transformControls.getHelper())

    // 地面网格（旋转至 XY 平面，Z = 0）
    this.gridHelper = new THREE.GridHelper(120, 60, 0x2b3c54, 0x1a2332)
    this.gridHelper.rotation.x = Math.PI / 2
    this.gridHelper.position.z = -0.01
    this.scene.add(this.gridHelper)

    // 地面距离同心圆标尺（10m / 20m / 30m / 50m）
    this.buildRangeRings([10, 20, 30, 50])
    this.scene.add(this.rangeRingsGroup)

    // 坐标轴（红 X、绿 Y、蓝 Z）
    const axes = new THREE.AxesHelper(3.5)
    axes.position.z = 0.01
    this.scene.add(axes)

    // 自车传感器原点指示环
    const egoRingGeo = new THREE.RingGeometry(0.45, 0.58, 32)
    const egoRingMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.7
    })
    const egoRing = new THREE.Mesh(egoRingGeo, egoRingMat)
    egoRing.position.z = 0.02
    this.scene.add(egoRing)

    this.scene.add(this.boxRoot)
    this.scene.add(this.measureGroup)

    // 交互事件绑定
    this.renderer.domElement.addEventListener('pointerdown', this.handlePointerDown)
    this.renderer.domElement.addEventListener('pointerup', this.handlePointerUp)

    // 容器尺寸监听
    this.resizeObserver = new ResizeObserver(() => this.handleResize())
    this.resizeObserver.observe(container)

    this.animate()
  }

  private handleResize(): void {
    if (this.disposed) return
    const width = Math.max(this.container.clientWidth, 1)
    const height = Math.max(this.container.clientHeight, 1)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
    this.renderer.setSize(width, height)
  }

  private handlePointerDown = (e: PointerEvent): void => {
    this.pointerDownPos.set(e.clientX, e.clientY)
    if (this.transformControls.axis !== null) {
      this.orbitControls.enabled = false
    }
    // 用户手动操作相机时中断自动过渡动画
    if (e.button === 0 || e.button === 2) {
      this.cameraAnim = null
    }
  }

  private handlePointerUp = (e: PointerEvent): void => {
    if (e.button !== 0 || this.isDraggingTransform || this.transformControls.axis !== null) return
    const dx = e.clientX - this.pointerDownPos.x
    const dy = e.clientY - this.pointerDownPos.y
    if (Math.hypot(dx, dy) > 5) return // 拖拽操作不触发点选

    const rect = this.renderer.domElement.getBoundingClientRect()
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    )
    this.raycaster.setFromCamera(ndc, this.camera)

    // 测距模式下：优先吸附真实点云点，其次落到地面平面，不触发框选中
    if (this.measureMode) {
      this.pickMeasurePoint()
      return
    }

    const pickableMeshes: THREE.Object3D[] = []
    this.boxEntries.forEach((entry) => {
      if (entry.group.visible) {
        pickableMeshes.push(entry.mesh)
      }
    })

    const hits = this.raycaster.intersectObjects(pickableMeshes, false)
    if (hits.length > 0) {
      const boxId = hits[0].object.userData.boxId as string | undefined
      if (boxId) {
        this.selectBox(boxId)
        this.callbacks.onSelectBox?.(boxId)
        return
      }
    }

    // 点中空白处取消选中
    if (this.selectedBoxId !== null) {
      this.selectBox(null)
      this.callbacks.onSelectBox?.(null)
    }
  }

  /** 加载点云并创建 BufferGeometry + Points */
  public loadPointCloud(data: PointCloudData): void {
    if (this.pointsObject) {
      this.pointsObject.geometry.dispose()
      ;(this.pointsObject.material as THREE.Material).dispose()
      this.scene.remove(this.pointsObject)
      this.pointsObject = null
    }

    this.cloudData = data

    // 统计 Z 与 Intensity 范围用于归一化着色
    let minZ = Infinity
    let maxZ = -Infinity
    let maxI = 0.001
    for (let i = 0; i < data.count; i++) {
      const z = data.positions[i * 3 + 2]
      if (z < minZ) minZ = z
      if (z > maxZ) maxZ = z
      const intensity = data.intensities[i]
      if (intensity > maxI) maxI = intensity
    }
    this.zMin = Number.isFinite(minZ) ? Math.max(minZ, -3.0) : -1.5
    this.zMax = Number.isFinite(maxZ) ? Math.min(maxZ, 6.0) : 4.0
    if (this.zMax - this.zMin < 0.5) {
      this.zMax = this.zMin + 2.0
    }
    this.dataZMin = Number.isFinite(minZ) ? Math.floor(Math.max(minZ, -10) * 10) / 10 : -2.0
    this.dataZMax = Number.isFinite(maxZ) ? Math.ceil(Math.min(maxZ, 15) * 10) / 10 : 5.0
    if (this.dataZMax - this.dataZMin < 1.0) {
      this.dataZMax = this.dataZMin + 3.0
    }

    // 采样 15% 分位估计地面高度（同时兼容 KITTI z≈-1.73m 与 z≈0m 坐标系）
    const sampleStep = Math.max(1, Math.floor(data.count / 1000))
    const zSamples: number[] = []
    for (let i = 0; i < data.count; i += sampleStep) {
      zSamples.push(data.positions[i * 3 + 2])
    }
    zSamples.sort((a, b) => a - b)
    const p15 = zSamples.length > 0 ? zSamples[Math.floor(zSamples.length * 0.15)] : 0
    this.estimatedGroundZ = Number(p15.toFixed(2))
    this.zFilterRange = null
    this.groundResult = null

    // 让地面网格与距离同心圆自动贴合当前点云的地面高度（兼容 KITTI z≈-1.73m 与 z≈0m）
    this.gridHelper.position.z = this.estimatedGroundZ - 0.01
    this.rangeRingsGroup.position.z = this.estimatedGroundZ + 0.02

    // 若强度值大于 1（例如 0~255），自动按最大值归一化
    this.intensityMax = maxI > 1.5 ? maxI : 1.0

    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(data.positions, 3))
    const colors = new Float32Array(data.count * 3)
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    geometry.computeBoundingSphere()

    const material = new THREE.PointsMaterial({
      size: this.pointSize,
      vertexColors: true,
      sizeAttenuation: true,
      transparent: false
    })

    this.pointsObject = new THREE.Points(geometry, material)
    this.pointsObject.frustumCulled = false
    this.scene.add(this.pointsObject)

    // 若当前已开启地面暗灰或隐藏模式，自动对新帧执行 RANSAC 地面分割
    if (this.groundDisplayMode !== 'show') {
      this.ensureGroundSegmentation()
    }
    this.recomputeColors()
    this.applyVisibilityIndex()
  }

  private ensureGroundSegmentation(): RansacGroundResult | null {
    if (!this.cloudData) return null
    if (!this.groundResult) {
      this.groundResult = segmentGroundRansac(this.cloudData)
    }
    return this.groundResult
  }

  /**
   * 切换 RANSAC 自适应坡度地面显示模式：
   * - 'show': 正常显示全部点云
   * - 'dim': 地面点染成暗灰色，突出障碍物与目标轮廓
   * - 'hide': 隐藏地面点（仅渲染非地面障碍物点）
   */
  public setGroundDisplayMode(mode: GroundDisplayMode): GroundPlaneInfo | null {
    this.groundDisplayMode = mode
    let info: GroundPlaneInfo | null = null
    if (mode !== 'show') {
      const res = this.ensureGroundSegmentation()
      if (res) {
        info = {
          plane: res.plane,
          groundCount: res.groundCount,
          obstacleCount: res.obstacleCount,
          slopeDeg: res.slopeDeg,
          durationMs: res.durationMs
        }
      }
    }
    this.recomputeColors()
    this.applyVisibilityIndex()
    return info
  }

  /**
   * 高度裁剪（Z-Filter）：通过 BufferGeometry 索引缓冲零拷贝隐藏区间外点云
   * 传 null 恢复显示全部高度范围
   */
  public setZFilter(range: [number, number] | null): void {
    this.zFilterRange = range
    this.applyVisibilityIndex()
  }

  /** 联合应用 Z-Filter 与 RANSAC 隐藏地面到 BufferGeometry 索引缓冲 */
  private applyVisibilityIndex(): void {
    if (!this.pointsObject || !this.cloudData) return
    const geometry = this.pointsObject.geometry
    const { positions, count } = this.cloudData
    const hideGround = this.groundDisplayMode === 'hide' && this.groundResult !== null
    const groundMask = this.groundResult?.groundMask

    if (!this.zFilterRange && !hideGround) {
      geometry.setIndex(null)
      this.callbacks.onCloudStatsChange?.({
        totalCount: count,
        visibleCount: count,
        zMin: this.dataZMin,
        zMax: this.dataZMax,
        estimatedGroundZ: this.estimatedGroundZ
      })
      return
    }

    const minZ = this.zFilterRange ? this.zFilterRange[0] : -Infinity
    const maxZ = this.zFilterRange ? this.zFilterRange[1] : Infinity
    const indices = new Uint32Array(count)
    let visibleCount = 0

    for (let i = 0; i < count; i++) {
      if (hideGround && groundMask && groundMask[i] === 1) continue
      const z = positions[i * 3 + 2]
      if (z >= minZ && z <= maxZ) {
        indices[visibleCount++] = i
      }
    }

    geometry.setIndex(new THREE.BufferAttribute(indices.subarray(0, visibleCount), 1))
    this.callbacks.onCloudStatsChange?.({
      totalCount: count,
      visibleCount,
      zMin: this.dataZMin,
      zMax: this.dataZMax,
      estimatedGroundZ: this.estimatedGroundZ
    })
  }

  /** 切换点云着色模式 */
  public setColorMode(mode: ColorMode): void {
    this.colorMode = mode
    this.recomputeColors()
  }

  /** 调整点大小 */
  public setPointSize(size: number): void {
    this.pointSize = size
    if (this.pointsObject) {
      const mat = this.pointsObject.material as THREE.PointsMaterial
      mat.size = size
      mat.needsUpdate = true
    }
  }

  /** 按距离或高度条件高亮点云（传 null 清除高亮） */
  public highlightPoints(condition: HighlightCondition | null): void {
    this.highlightCondition = condition
    this.recomputeColors()
  }

  private recomputeColors(): void {
    if (!this.pointsObject || !this.cloudData) return
    const { positions, intensities, count } = this.cloudData
    const colorAttr = this.pointsObject.geometry.getAttribute('color') as THREE.BufferAttribute
    const colors = colorAttr.array as Float32Array

    const cond = this.highlightCondition
    const ox = cond?.origin?.[0] ?? 0
    const oy = cond?.origin?.[1] ?? 0
    const oz = cond?.origin?.[2] ?? 0
    const maxDistSq = cond?.maxDistance !== undefined ? cond.maxDistance * cond.maxDistance : Infinity
    const minDistSq = cond?.minDistance !== undefined ? cond.minDistance * cond.minDistance : 0
    const minZ = cond?.minZ ?? -Infinity
    const maxZ = cond?.maxZ ?? Infinity

    const zSpan = Math.max(0.001, this.zMax - this.zMin)
    const rgb: [number, number, number] = [0, 0, 0]
    const dimGround = this.groundDisplayMode === 'dim' && this.groundResult !== null
    const groundMask = this.groundResult?.groundMask

    for (let i = 0; i < count; i++) {
      const x = positions[i * 3]
      const y = positions[i * 3 + 1]
      const z = positions[i * 3 + 2]

      if (cond) {
        const dx = x - ox
        const dy = y - oy
        const dz = z - oz
        const dSq = dx * dx + dy * dy + dz * dz
        const matched = dSq <= maxDistSq && dSq >= minDistSq && z >= minZ && z <= maxZ
        if (matched) {
          // 高亮区域：醒目橙金色
          colors[i * 3] = 1.0
          colors[i * 3 + 1] = 0.52
          colors[i * 3 + 2] = 0.12
          continue
        }
      }

      // RANSAC 地面暗灰模式：将拟合出的路面点染成暗灰，目标轮廓瞬间突出
      if (dimGround && groundMask && groundMask[i] === 1) {
        colors[i * 3] = 0.18
        colors[i * 3 + 1] = 0.22
        colors[i * 3 + 2] = 0.29
        continue
      }

      if (this.colorMode === 'height') {
        sampleHeightColor((z - this.zMin) / zSpan, rgb)
      } else if (this.colorMode === 'intensity') {
        sampleIntensityColor(intensities[i] / this.intensityMax, rgb)
      } else {
        rgb[0] = 0.35
        rgb[1] = 0.76
        rgb[2] = 0.96
      }

      // 启用高亮条件时，非命中点适当压暗以增强对比度
      const dim = cond ? 0.28 : 1.0
      colors[i * 3] = rgb[0] * dim
      colors[i * 3 + 1] = rgb[1] * dim
      colors[i * 3 + 2] = rgb[2] * dim
    }

    colorAttr.needsUpdate = true
  }

  /** 全量同步 3D Bounding Box 列表 */
  public setBoxes(boxes: BoundingBox3D[]): void {
    const incomingIds = new Set(boxes.map((b) => b.id))

    // 移除已删除的框
    for (const [id, entry] of this.boxEntries.entries()) {
      if (!incomingIds.has(id)) {
        if (this.selectedBoxId === id) {
          this.transformControls.detach()
          this.selectedBoxId = null
        }
        this.disposeBoxEntry(entry)
        this.boxRoot.remove(entry.group)
        this.boxEntries.delete(id)
      }
    }

    // 新增或更新
    for (const box of boxes) {
      const existing = this.boxEntries.get(box.id)
      if (!existing) {
        const entry = this.createBoxEntry(box)
        this.boxEntries.set(box.id, entry)
        this.boxRoot.add(entry.group)
      } else {
        this.updateBoxEntry(existing, box)
      }
    }

    // 维持当前选中高亮与 TransformControls 绑定
    this.refreshSelectionVisuals()
  }

  private createBoxEntry(box: BoundingBox3D): BoxVisualEntry {
    const group = new THREE.Group()
    group.name = `bbox_${box.id}`
    group.position.set(box.center[0], box.center[1], box.center[2])
    group.rotation.set(0, 0, box.yaw)
    group.scale.set(box.size[0], box.size[1], box.size[2])
    group.visible = box.visible !== false

    const colorHex = getCategoryColor(box.label)

    // 1. 单位立方体半透明面（通过 group.scale 控制长宽高，方便 TransformControls 缩放）
    const boxGeo = new THREE.BoxGeometry(1, 1, 1)
    const boxMat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.16,
      depthWrite: false
    })
    const mesh = new THREE.Mesh(boxGeo, boxMat)
    mesh.userData.boxId = box.id
    group.add(mesh)

    // 2. 线框边框
    const edgesGeo = new THREE.EdgesGeometry(boxGeo)
    const edgesMat = new THREE.LineBasicMaterial({ color: colorHex })
    const wireframe = new THREE.LineSegments(edgesGeo, edgesMat)
    group.add(wireframe)

    // 3. 朝向箭头（指向局部 +X 前方）
    const arrow = new THREE.Group()
    const shaftGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0.65, 0, 0)
    ])
    const shaftMat = new THREE.LineBasicMaterial({ color: 0xfef08a })
    const shaft = new THREE.Line(shaftGeo, shaftMat)
    const headGeo = new THREE.ConeGeometry(0.08, 0.22, 8)
    headGeo.rotateZ(-Math.PI / 2)
    const headMat = new THREE.MeshBasicMaterial({ color: 0xfef08a })
    const head = new THREE.Mesh(headGeo, headMat)
    head.position.set(0.68, 0, 0)
    arrow.add(shaft, head)
    group.add(arrow)

    // 4. 类别标签 Sprite
    const texture = createLabelTexture(`${box.label} #${box.id}`, colorHex)
    const spriteMat = new THREE.SpriteMaterial({
      map: texture,
      depthTest: false,
      transparent: true
    })
    const labelSprite = new THREE.Sprite(spriteMat)
    this.updateLabelScale(labelSprite, box.size)
    group.add(labelSprite)

    return {
      data: { ...box },
      group,
      mesh,
      wireframe,
      arrow,
      labelSprite
    }
  }

  private updateLabelScale(sprite: THREE.Sprite, size: [number, number, number]): void {
    // 抵消父级 group.scale，使标签保持恒定清晰比例
    const sx = Math.max(size[0], 0.1)
    const sy = Math.max(size[1], 0.1)
    const sz = Math.max(size[2], 0.1)
    sprite.scale.set(2.2 / sx, 0.55 / sy, 1)
    sprite.position.set(0, 0, 0.5 + 0.55 / sz)
  }

  private updateBoxEntry(entry: BoxVisualEntry, box: BoundingBox3D): void {
    const labelChanged = entry.data.label !== box.label
    entry.data = { ...box }
    entry.group.visible = box.visible !== false

    if (labelChanged) {
      const spriteMat = entry.labelSprite.material as THREE.SpriteMaterial
      spriteMat.map?.dispose()
      spriteMat.map = createLabelTexture(`${box.label} #${box.id}`, getCategoryColor(box.label))
      spriteMat.needsUpdate = true
    }

    // 拖拽期间不覆盖当前正在变换的对象，避免反馈抖动
    if (!(this.isDraggingTransform && this.selectedBoxId === box.id)) {
      entry.group.position.set(box.center[0], box.center[1], box.center[2])
      entry.group.rotation.set(0, 0, box.yaw)
      entry.group.scale.set(
        Math.max(0.2, box.size[0]),
        Math.max(0.2, box.size[1]),
        Math.max(0.2, box.size[2])
      )
      this.updateLabelScale(entry.labelSprite, box.size)
      entry.group.updateMatrixWorld(true)
    }
  }

  private disposeBoxEntry(entry: BoxVisualEntry): void {
    entry.mesh.geometry.dispose()
    ;(entry.mesh.material as THREE.Material).dispose()
    entry.wireframe.geometry.dispose()
    ;(entry.wireframe.material as THREE.Material).dispose()
    const spriteMat = entry.labelSprite.material as THREE.SpriteMaterial
    spriteMat.map?.dispose()
    spriteMat.dispose()
  }

  /** 选中 3D 标注框并挂载 TransformControls */
  public selectBox(boxId: string | null): void {
    this.selectedBoxId = boxId
    this.refreshSelectionVisuals()
  }

  private refreshSelectionVisuals(): void {
    this.boxEntries.forEach((entry, id) => {
      const selected = id === this.selectedBoxId
      const baseColor = getCategoryColor(entry.data.label)
      const meshMat = entry.mesh.material as THREE.MeshBasicMaterial
      const wireMat = entry.wireframe.material as THREE.LineBasicMaterial

      // 选中时保留类别主色（提高不透明度）并高亮边框，切换类别时可直观看到颜色变化
      meshMat.opacity = selected ? 0.34 : 0.14
      meshMat.color.setHex(baseColor)
      wireMat.color.setHex(selected ? 0xfef08a : baseColor)
    })

    if (this.selectedBoxId) {
      const target = this.boxEntries.get(this.selectedBoxId)
      if (target && target.group.visible) {
        if (this.transformControls.object !== target.group) {
          this.transformControls.attach(target.group)
        }
        return
      }
    }
    this.transformControls.detach()
  }

  public setTransformMode(mode: TransformMode): void {
    this.transformControls.setMode(mode)
  }

  /** 显示/隐藏地面距离同心圆标尺（10m / 20m / 30m / 50m） */
  public setShowRangeRings(visible: boolean): void {
    this.rangeRingsGroup.visible = visible
  }

  private buildRangeRings(radii: number[]): void {
    const segments = 128
    for (const radius of radii) {
      const pts: THREE.Vector3[] = []
      for (let i = 0; i < segments; i++) {
        const theta = (i / segments) * Math.PI * 2
        pts.push(new THREE.Vector3(Math.cos(theta) * radius, Math.sin(theta) * radius, 0))
      }

      const ringGeo = new THREE.BufferGeometry().setFromPoints(pts)
      const ringMat = new THREE.LineBasicMaterial({
        color: radius === 50 ? 0x64748b : 0x38bdf8,
        transparent: true,
        opacity: radius === 10 ? 0.5 : radius === 20 ? 0.38 : 0.28
      })
      const ring = new THREE.LineLoop(ringGeo, ringMat)
      this.rangeRingsGroup.add(ring)

      // 在 +X 正前方与 +Y 左侧各放一个紧凑距离刻度标签（透视与 BEV 视角均清晰可读）
      const labelTexture = this.createRangeBadgeTexture(`${radius}m`)
      const positions: [number, number][] = [
        [radius, 0],
        [0, radius]
      ]
      for (const [lx, ly] of positions) {
        const spriteMat = new THREE.SpriteMaterial({
          map: labelTexture,
          transparent: true,
          depthTest: false
        })
        const sprite = new THREE.Sprite(spriteMat)
        sprite.position.set(lx, ly, 0.18)
        sprite.scale.set(2.4, 0.9, 1)
        sprite.renderOrder = 5
        this.rangeRingsGroup.add(sprite)
      }
    }
  }

  private createRangeBadgeTexture(text: string): THREE.CanvasTexture {
    const canvas = document.createElement('canvas')
    canvas.width = 128
    canvas.height = 48
    const ctx = canvas.getContext('2d')!
    ctx.clearRect(0, 0, canvas.width, canvas.height)

    ctx.fillStyle = 'rgba(13, 17, 23, 0.78)'
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.roundRect(12, 8, canvas.width - 24, canvas.height - 16, 8)
    ctx.fill()
    ctx.stroke()

    ctx.font = 'bold 20px Consolas, "JetBrains Mono", monospace'
    ctx.fillStyle = '#7dd3fc'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 1)

    const texture = new THREE.CanvasTexture(canvas)
    texture.needsUpdate = true
    return texture
  }

  /** 开启/关闭两点测距标尺模式 */
  public setMeasureMode(enabled: boolean): void {
    this.measureMode = enabled
    this.renderer.domElement.style.cursor = enabled ? 'crosshair' : ''
  }

  /** 清空当前测距线段与标记 */
  public clearMeasurement(): void {
    this.measurePoints = []
    this.clearMeasureVisuals()
    this.callbacks.onMeasureChange?.(null, 0)
  }

  private pickMeasurePoint(): void {
    let picked: THREE.Vector3 | null = null

    if (this.pointsObject) {
      this.raycaster.params.Points.threshold = Math.max(0.22, this.pointSize * 3.0)
      const pointHits = this.raycaster.intersectObject(this.pointsObject, false)
      if (pointHits.length > 0 && pointHits[0].index !== undefined) {
        const posAttr = this.pointsObject.geometry.getAttribute('position') as THREE.BufferAttribute
        const idx = pointHits[0].index
        picked = new THREE.Vector3(posAttr.getX(idx), posAttr.getY(idx), posAttr.getZ(idx))
      }
    }

    // 未命中点云时回退到 Z=0 地面交点
    if (!picked) {
      const planeHit = new THREE.Vector3()
      if (this.raycaster.ray.intersectPlane(this.groundPlane, planeHit)) {
        picked = planeHit
      }
    }

    if (!picked) return

    if (this.measurePoints.length >= 2) {
      this.measurePoints = [picked]
    } else {
      this.measurePoints.push(picked)
    }

    this.rebuildMeasureVisuals()

    if (this.measurePoints.length === 2) {
      const [a, b] = this.measurePoints
      const dx = b.x - a.x
      const dy = b.y - a.y
      const dz = b.z - a.z
      const result: MeasureResult = {
        start: [Number(a.x.toFixed(2)), Number(a.y.toFixed(2)), Number(a.z.toFixed(2))],
        end: [Number(b.x.toFixed(2)), Number(b.y.toFixed(2)), Number(b.z.toFixed(2))],
        distance: Number(a.distanceTo(b).toFixed(3)),
        horizontalDistance: Number(Math.hypot(dx, dy).toFixed(3)),
        dx: Number(dx.toFixed(3)),
        dy: Number(dy.toFixed(3)),
        dz: Number(dz.toFixed(3))
      }
      this.callbacks.onMeasureChange?.(result, 2)
    } else {
      this.callbacks.onMeasureChange?.(null, this.measurePoints.length)
    }
  }

  private clearMeasureVisuals(): void {
    while (this.measureGroup.children.length > 0) {
      const child = this.measureGroup.children[0]
      this.measureGroup.remove(child)
      if (child instanceof THREE.Mesh || child instanceof THREE.Line) {
        child.geometry.dispose()
        ;(child.material as THREE.Material).dispose()
      } else if (child instanceof THREE.Sprite) {
        const mat = child.material as THREE.SpriteMaterial
        mat.map?.dispose()
        mat.dispose()
      }
    }
  }

  private rebuildMeasureVisuals(): void {
    this.clearMeasureVisuals()
    if (this.measurePoints.length === 0) return

    // 绘制起点/终点发光球体标记
    const markerGeo = new THREE.SphereGeometry(0.16, 16, 16)
    this.measurePoints.forEach((pt, idx) => {
      const mat = new THREE.MeshBasicMaterial({
        color: idx === 0 ? 0x38bdf8 : 0xf97316,
        depthTest: false
      })
      const sphere = new THREE.Mesh(markerGeo.clone(), mat)
      sphere.position.copy(pt)
      sphere.renderOrder = 20
      this.measureGroup.add(sphere)
    })
    markerGeo.dispose()

    if (this.measurePoints.length === 2) {
      const [a, b] = this.measurePoints
      // 3D 空间连线
      const lineGeo = new THREE.BufferGeometry().setFromPoints([a, b])
      const lineMat = new THREE.LineBasicMaterial({
        color: 0xfef08a,
        depthTest: false
      })
      const line = new THREE.Line(lineGeo, lineMat)
      line.renderOrder = 19
      this.measureGroup.add(line)

      // 高度差辅助垂线（从 B 投影到 A 的高度平面）
      const proj = new THREE.Vector3(b.x, b.y, a.z)
      const auxGeo = new THREE.BufferGeometry().setFromPoints([a, proj, b])
      const auxMat = new THREE.LineDashedMaterial({
        color: 0x38bdf8,
        dashSize: 0.25,
        gapSize: 0.15,
        depthTest: false,
        transparent: true,
        opacity: 0.75
      })
      const auxLine = new THREE.Line(auxGeo, auxMat)
      auxLine.computeLineDistances()
      auxLine.renderOrder = 18
      this.measureGroup.add(auxLine)

      // 中点距离浮标
      const dist = a.distanceTo(b)
      const dz = b.z - a.z
      const labelText = `${dist.toFixed(2)}m (ΔZ ${dz >= 0 ? '+' : ''}${dz.toFixed(2)}m)`
      const texture = createLabelTexture(labelText, 0xfbbf24)
      const spriteMat = new THREE.SpriteMaterial({
        map: texture,
        depthTest: false,
        transparent: true
      })
      const sprite = new THREE.Sprite(spriteMat)
      const mid = a.clone().add(b).multiplyScalar(0.5)
      mid.z += 0.45
      sprite.position.copy(mid)
      sprite.scale.set(3.4, 0.85, 1)
      sprite.renderOrder = 21
      this.measureGroup.add(sprite)
    }
  }

  private emitSelectedBoxTransform(): void {
    if (!this.selectedBoxId) return
    const entry = this.boxEntries.get(this.selectedBoxId)
    if (!entry) return

    const pos = entry.group.position
    const scale = entry.group.scale
    // 约束绕 Z 轴偏航角（保持框水平贴合路面）
    const yaw = entry.group.rotation.z
    entry.group.rotation.set(0, 0, yaw)

    const clampedSize: [number, number, number] = [
      Math.max(0.2, Number(scale.x.toFixed(2))),
      Math.max(0.2, Number(scale.y.toFixed(2))),
      Math.max(0.2, Number(scale.z.toFixed(2)))
    ]
    this.updateLabelScale(entry.labelSprite, clampedSize)

    const updated: BoundingBox3D = {
      ...entry.data,
      center: [Number(pos.x.toFixed(2)), Number(pos.y.toFixed(2)), Number(pos.z.toFixed(2))],
      size: clampedSize,
      yaw: Number(yaw.toFixed(3))
    }
    entry.data = updated
    this.callbacks.onTransformBox?.(updated)
  }

  /** 返回当前视口中心（OrbitControls 目标点），用于就地新建标注框而不移动相机 */
  public getViewTarget(): [number, number, number] {
    const t = this.orbitControls.target
    return [Number(t.x.toFixed(2)), Number(t.y.toFixed(2)), Number(t.z.toFixed(2))]
  }

  /** 快捷视角切换：自由透视 / 俯视图(BEV) / 重置视角 */
  public setCameraView(view: CameraView): void {
    if (view === 'bev') {
      const currentTarget = this.orbitControls.target.clone()
      this.startCameraTransition(
        new THREE.Vector3(currentTarget.x - 0.01, currentTarget.y, 46),
        new THREE.Vector3(currentTarget.x, currentTarget.y, 0)
      )
    } else if (view === 'perspective' || view === 'reset') {
      this.startCameraTransition(new THREE.Vector3(-14, -18, 13), new THREE.Vector3(10, 0, 0.5))
    }
  }

  /** 相机平滑聚焦到指定 boxId 或三维坐标 [x, y, z] */
  public focusCamera(target: string | [number, number, number]): boolean {
    let center: THREE.Vector3 | null = null
    let radius = 4.5

    if (typeof target === 'string') {
      const entry = this.boxEntries.get(target)
      if (!entry) return false
      center = new THREE.Vector3(...entry.data.center)
      radius = Math.max(entry.data.size[0], entry.data.size[1], entry.data.size[2], 2.5)
      this.selectBox(target)
      this.callbacks.onSelectBox?.(target)
    } else {
      center = new THREE.Vector3(target[0], target[1], target[2])
    }

    const offset = new THREE.Vector3(-radius * 2.1, -radius * 1.9, radius * 1.65)
    this.startCameraTransition(center.clone().add(offset), center)
    return true
  }

  private startCameraTransition(endPos: THREE.Vector3, endTarget: THREE.Vector3, durationMs = 650): void {
    this.cameraAnim = {
      startPos: this.camera.position.clone(),
      endPos,
      startTarget: this.orbitControls.target.clone(),
      endTarget,
      startTime: performance.now(),
      durationMs
    }
  }

  private animate = (): void => {
    if (this.disposed) return
    this.rafId = requestAnimationFrame(this.animate)

    const now = performance.now()

    // 平滑相机动画（Cubic Ease-Out）
    if (this.cameraAnim) {
      const t = Math.min(1, (now - this.cameraAnim.startTime) / this.cameraAnim.durationMs)
      const ease = 1 - Math.pow(1 - t, 3)
      this.camera.position.lerpVectors(this.cameraAnim.startPos, this.cameraAnim.endPos, ease)
      this.orbitControls.target.lerpVectors(
        this.cameraAnim.startTarget,
        this.cameraAnim.endTarget,
        ease
      )
      if (t >= 1) {
        this.cameraAnim = null
      }
    }

    this.orbitControls.update()
    this.renderer.render(this.scene, this.camera)

    // 每 500ms 刷新一次 FPS
    this.frameCounter++
    if (now - this.lastFpsTime >= 500) {
      const fps = Math.round((this.frameCounter * 1000) / (now - this.lastFpsTime))
      this.callbacks.onFpsUpdate?.(fps)
      this.frameCounter = 0
      this.lastFpsTime = now
    }
  }

  public dispose(): void {
    this.disposed = true
    cancelAnimationFrame(this.rafId)
    this.resizeObserver.disconnect()
    this.renderer.domElement.removeEventListener('pointerdown', this.handlePointerDown)
    this.renderer.domElement.removeEventListener('pointerup', this.handlePointerUp)

    if (this.pointsObject) {
      this.pointsObject.geometry.dispose()
      ;(this.pointsObject.material as THREE.Material).dispose()
    }
    this.boxEntries.forEach((entry) => this.disposeBoxEntry(entry))
    this.boxEntries.clear()
    this.clearMeasureVisuals()

    this.transformControls.dispose()
    this.orbitControls.dispose()
    this.renderer.dispose()
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement)
    }
  }
}
