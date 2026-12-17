import { acceptHMRUpdate, defineStore } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'
import type {
  BackendStatus,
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
import type { FolderFrameEntry } from '@/types/electron'
import type { PointCloudViewer } from '@/core/pointcloud/PointCloudViewer'
import { parsePointCloudFile } from '@/core/pointcloud/parsers'
import {
  buildDefaultAnnotationFileName,
  parseAnnotationsFile,
  serializeAnnotationsToJson,
  serializeAnnotationsToKitti
} from '@/core/pointcloud/annotationFormats'

export const useSceneStore = defineStore('scene', () => {
  // 使用 shallowRef 持有 Three.js 实例与原始点云数据，避免 Vue 深度响应式代理
  const viewer = shallowRef<PointCloudViewer | null>(null)
  const currentCloud = shallowRef<PointCloudData | null>(null)
  const isDetecting = ref<boolean>(false)

  const fileName = ref<string>('未加载点云')
  const pointCount = ref<number>(0)
  const visiblePointCount = ref<number>(0)
  const fps = ref<number>(0)

  // 高度裁剪（Z-Filter / 一键去地面）
  const zBounds = ref<[number, number]>([-2.0, 5.0])
  const estimatedGroundZ = ref<number>(0.0)
  const zFilterMin = ref<number>(-2.0)
  const zFilterMax = ref<number>(5.0)
  const isGroundRemoved = ref<boolean>(false)
  const groundDisplayMode = ref<GroundDisplayMode>('show')
  const groundPlaneInfo = ref<GroundPlaneInfo | null>(null)

  const zFilterActive = computed(
    () =>
      zFilterMin.value > zBounds.value[0] + 0.01 ||
      zFilterMax.value < zBounds.value[1] - 0.01
  )

  const colorMode = ref<ColorMode>('height')
  const pointSize = ref<number>(0.08)
  const cameraView = ref<CameraView>('perspective')
  const transformMode = ref<TransformMode>('translate')
  const highlightCondition = ref<HighlightCondition | null>(null)
  const measureMode = ref<boolean>(false)
  const measurePointCount = ref<number>(0)
  const measureResult = ref<MeasureResult | null>(null)
  const showRangeRings = ref<boolean>(true)

  const boxes = ref<BoundingBox3D[]>([])
  const selectedBoxId = ref<string | null>(null)
  const lastError = ref<string | null>(null)
  const lastNotice = ref<string | null>(null)
  let noticeTimer: ReturnType<typeof setTimeout> | null = null

  // 撤销 / 重做历史栈（最多保留 50 步）
  const MAX_HISTORY = 50
  const undoStack = ref<BoundingBox3D[][]>([])
  const redoStack = ref<BoundingBox3D[][]>([])
  let lastContinuousEditTime = 0
  let lastContinuousEditKey = ''

  const canUndo = computed(() => undoStack.value.length > 0)
  const canRedo = computed(() => redoStack.value.length > 0)

  function cloneBoxes(list: BoundingBox3D[]): BoundingBox3D[] {
    return list.map((b) => ({
      ...b,
      center: [b.center[0], b.center[1], b.center[2]],
      size: [b.size[0], b.size[1], b.size[2]]
    }))
  }

  function recordHistorySnapshot(): void {
    undoStack.value.push(cloneBoxes(boxes.value))
    if (undoStack.value.length > MAX_HISTORY) {
      undoStack.value.shift()
    }
    redoStack.value = []
  }

  function clearHistory(): void {
    undoStack.value = []
    redoStack.value = []
    lastContinuousEditTime = 0
    lastContinuousEditKey = ''
  }

  function undo(): void {
    const prev = undoStack.value.pop()
    if (!prev) return
    redoStack.value.push(cloneBoxes(boxes.value))
    boxes.value = prev
    if (selectedBoxId.value && !boxes.value.some((b) => b.id === selectedBoxId.value)) {
      selectedBoxId.value = null
    }
    viewer.value?.setBoxes(boxes.value)
    viewer.value?.selectBox(selectedBoxId.value)
    showNotice('已撤销上一步操作')
  }

  function redo(): void {
    const next = redoStack.value.pop()
    if (!next) return
    undoStack.value.push(cloneBoxes(boxes.value))
    boxes.value = next
    if (selectedBoxId.value && !boxes.value.some((b) => b.id === selectedBoxId.value)) {
      selectedBoxId.value = null
    }
    viewer.value?.setBoxes(boxes.value)
    viewer.value?.selectBox(selectedBoxId.value)
    showNotice('已重做操作')
  }

  function showNotice(msg: string): void {
    lastNotice.value = msg
    if (noticeTimer) clearTimeout(noticeTimer)
    noticeTimer = setTimeout(() => {
      lastNotice.value = null
    }, 3500)
  }

  const backendStatus = ref<BackendStatus>({
    mode: 'mock',
    connected: false,
    port: null,
    baseUrl: null,
    message: 'Mock 模式（本地模拟 Agent）'
  })

  // 多帧序列 & 每帧独立标注缓存
  const frames = ref<FolderFrameEntry[]>([])
  const folderName = ref<string>('')
  const currentFrameIndex = ref<number>(-1)
  const isLoadingFrame = ref<boolean>(false)
  const isPlaying = ref<boolean>(false)
  const playbackFps = ref<number>(4)
  const frameBoxesCache = ref<Record<string, BoundingBox3D[]>>({})
  let playbackTimer: ReturnType<typeof setInterval> | null = null
  let isSwitchingFrame = false

  const totalFrames = computed(() => frames.value.length)
  const hasPrevFrame = computed(() => currentFrameIndex.value > 0)
  const hasNextFrame = computed(
    () => currentFrameIndex.value >= 0 && currentFrameIndex.value < frames.value.length - 1
  )
  const annotatedFrameCount = computed(() => {
    let count = 0
    for (const f of frames.value) {
      if ((frameBoxesCache.value[f.filePath]?.length ?? 0) > 0) {
        count++
      }
    }
    return count
  })
  const prevFrameBoxCount = computed(() => {
    if (currentFrameIndex.value <= 0) return 0
    const prev = frames.value[currentFrameIndex.value - 1]
    return prev ? (frameBoxesCache.value[prev.filePath]?.length ?? 0) : 0
  })

  // 当前帧标注发生任何改动时，自动实时同步到该帧的独立缓存
  watch(
    boxes,
    () => {
      if (isSwitchingFrame || currentFrameIndex.value < 0) return
      const frame = frames.value[currentFrameIndex.value]
      if (!frame) return
      frameBoxesCache.value[frame.filePath] = cloneBoxes(boxes.value)
    },
    { deep: true }
  )

  function stopPlayback(): void {
    isPlaying.value = false
    if (playbackTimer) {
      clearInterval(playbackTimer)
      playbackTimer = null
    }
  }

  function clearMultiFrameSequence(): void {
    stopPlayback()
    frames.value = []
    folderName.value = ''
    currentFrameIndex.value = -1
    frameBoxesCache.value = {}
  }

  const selectedBox = computed(
    () => boxes.value.find((b) => b.id === selectedBoxId.value) ?? null
  )

  function registerViewer(instance: PointCloudViewer | null): void {
    viewer.value = instance
    if (instance) {
      instance.setColorMode(colorMode.value)
      instance.setPointSize(pointSize.value)
      instance.setTransformMode(transformMode.value)
      instance.setMeasureMode(measureMode.value)
      instance.setShowRangeRings(showRangeRings.value)
      if (groundDisplayMode.value !== 'show') {
        groundPlaneInfo.value = instance.setGroundDisplayMode(groundDisplayMode.value)
      }
      instance.setBoxes(boxes.value)
      instance.selectBox(selectedBoxId.value)
    }
  }

  function applyPointCloud(
    cloud: PointCloudData,
    name: string,
    initialBoxes?: BoundingBox3D[],
    options?: { resetCamera?: boolean }
  ): void {
    currentCloud.value = cloud
    fileName.value = name
    pointCount.value = cloud.count
    highlightCondition.value = null
    lastError.value = null

    viewer.value?.highlightPoints(null)
    viewer.value?.clearMeasurement()
    viewer.value?.loadPointCloud(cloud)

    if (initialBoxes) {
      clearHistory()
      boxes.value = initialBoxes.map((b) => ({ ...b, visible: b.visible !== false }))
      selectedBoxId.value = null
      viewer.value?.setBoxes(boxes.value)
      viewer.value?.selectBox(null)
    }
    if (options?.resetCamera !== false) {
      viewer.value?.setCameraView('reset')
      cameraView.value = 'perspective'
    }
  }

  async function loadDemoScene(): Promise<void> {
    clearMultiFrameSequence()
    lastError.value = null
    try {
      const demoFileName = 'SUSTech_000950.pcd'
      let buffer: Uint8Array | null = null
      if (window.electronAPI?.loadDemoPointCloud) {
        const res = await window.electronAPI.loadDemoPointCloud()
        if (!res.canceled && res.buffer) {
          buffer = res.buffer
        }
      }
      if (!buffer) {
        const resp = await fetch(`./demo/${demoFileName}`)
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status}`)
        }
        buffer = new Uint8Array(await resp.arrayBuffer())
      }
      const cloud = parsePointCloudFile(demoFileName, buffer)
      applyPointCloud(cloud, `${demoFileName} (内置实测演示帧)`, [])
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      lastError.value = `加载演示点云失败：${msg}`
    }
  }

  async function openLocalPointCloud(): Promise<void> {
    lastError.value = null
    try {
      if (!window.electronAPI) {
        throw new Error('当前运行在非 Electron 浏览器环境，请使用桌面端打开本地文件或加载演示场景')
      }
      const res = await window.electronAPI.openPointCloudFile()
      if (res.canceled) return

      // 多选多个文件时自动以多帧时间轴模式载入
      if (res.files && res.files.length > 1) {
        clearMultiFrameSequence()
        frames.value = res.files
        folderName.value = `已选 ${res.files.length} 个文件`
        await goToFrame(0, true)
        showNotice(`已载入 ${res.files.length} 帧点云，可使用底部时间轴或 ←/→ 切帧`)
        return
      }

      if (!res.buffer || !res.fileName) return

      const cloud = parsePointCloudFile(res.fileName, res.buffer)
      clearMultiFrameSequence()
      applyPointCloud(cloud, res.fileName, [])
    } catch (err) {
      lastError.value = err instanceof Error ? err.message : String(err)
    }
  }

  async function openPointCloudFolder(): Promise<void> {
    lastError.value = null
    try {
      if (!window.electronAPI?.openPointCloudFolder) {
        throw new Error('当前环境不支持原生文件夹选择，请在 Electron 桌面端使用')
      }
      const res = await window.electronAPI.openPointCloudFolder()
      if (res.canceled) return
      if (!res.files || res.files.length === 0) {
        lastError.value = '所选文件夹中未找到 .pcd / .bin / .npy 点云文件'
        return
      }

      clearMultiFrameSequence()
      frames.value = res.files
      folderName.value = res.folderName ?? ''
      await goToFrame(0, true)
      showNotice(`已载入文件夹「${folderName.value}」，共 ${frames.value.length} 帧点云`)
    } catch (err) {
      lastError.value = err instanceof Error ? err.message : String(err)
    }
  }

  async function goToFrame(index: number, resetCamera = false): Promise<void> {
    if (frames.value.length === 0 || isLoadingFrame.value) return
    const clamped = Math.max(0, Math.min(frames.value.length - 1, index))
    if (clamped === currentFrameIndex.value && !resetCamera) return

    // 切帧前保存当前帧标注
    if (currentFrameIndex.value >= 0) {
      const prevFrame = frames.value[currentFrameIndex.value]
      if (prevFrame) {
        frameBoxesCache.value[prevFrame.filePath] = cloneBoxes(boxes.value)
      }
    }

    const target = frames.value[clamped]
    if (!target || !window.electronAPI?.readPointCloudFile) return

    isLoadingFrame.value = true
    isSwitchingFrame = true
    try {
      const res = await window.electronAPI.readPointCloudFile(target.filePath)
      if (!res.buffer) {
        throw new Error(`无法读取点云帧: ${target.fileName}`)
      }
      const cloud = parsePointCloudFile(target.fileName, res.buffer)
      const cachedBoxes = cloneBoxes(frameBoxesCache.value[target.filePath] ?? [])
      currentFrameIndex.value = clamped
      applyPointCloud(cloud, target.fileName, cachedBoxes, { resetCamera })
    } catch (err) {
      stopPlayback()
      lastError.value = err instanceof Error ? err.message : String(err)
    } finally {
      isSwitchingFrame = false
      isLoadingFrame.value = false
    }
  }

  async function prevFrame(): Promise<void> {
    if (!hasPrevFrame.value) return
    await goToFrame(currentFrameIndex.value - 1, false)
  }

  async function nextFrame(): Promise<void> {
    if (!hasNextFrame.value) return
    await goToFrame(currentFrameIndex.value + 1, false)
  }

  function startPlaybackTimer(): void {
    if (playbackTimer) clearInterval(playbackTimer)
    const intervalMs = Math.max(80, Math.round(1000 / playbackFps.value))
    playbackTimer = setInterval(() => {
      if (isLoadingFrame.value) return
      if (currentFrameIndex.value < frames.value.length - 1) {
        void goToFrame(currentFrameIndex.value + 1, false)
      } else {
        stopPlayback()
      }
    }, intervalMs)
  }

  function togglePlayback(): void {
    if (frames.value.length <= 1) return
    if (isPlaying.value) {
      stopPlayback()
      return
    }
    // 如果停在最后一帧，重新从第 0 帧开始播放
    if (currentFrameIndex.value >= frames.value.length - 1) {
      void goToFrame(0, false)
    }
    isPlaying.value = true
    startPlaybackTimer()
  }

  function setPlaybackFps(fpsVal: number): void {
    playbackFps.value = fpsVal
    if (isPlaying.value) {
      startPlaybackTimer()
    }
  }

  /** 一键复制上一帧的标注框到当前帧（支持 Ctrl+Z 撤销） */
  function copyPrevFrameBoxes(): void {
    if (currentFrameIndex.value <= 0) return
    const prev = frames.value[currentFrameIndex.value - 1]
    if (!prev) return
    const prevBoxes = frameBoxesCache.value[prev.filePath] ?? []
    if (prevBoxes.length === 0) {
      showNotice('上一帧暂无标注框可复制')
      return
    }
    replaceBoxes(cloneBoxes(prevBoxes))
    showNotice(`已复制上一帧的 ${prevBoxes.length} 个标注框，可直接微调`)
  }

  function setColorMode(mode: ColorMode): void {
    colorMode.value = mode
    viewer.value?.setColorMode(mode)
  }

  function setPointSize(size: number): void {
    pointSize.value = size
    viewer.value?.setPointSize(size)
  }

  function setCameraView(view: CameraView): void {
    cameraView.value = view === 'reset' ? 'perspective' : view
    viewer.value?.setCameraView(view)
  }

  function setTransformMode(mode: TransformMode): void {
    transformMode.value = mode
    viewer.value?.setTransformMode(mode)
  }

  function setMeasureMode(enabled: boolean): void {
    measureMode.value = enabled
    viewer.value?.setMeasureMode(enabled)
    if (enabled) {
      selectBox(null)
    }
  }

  function toggleMeasureMode(): void {
    setMeasureMode(!measureMode.value)
  }

  function clearMeasurement(): void {
    measurePointCount.value = 0
    measureResult.value = null
    viewer.value?.clearMeasurement()
  }

  function toggleRangeRings(): void {
    showRangeRings.value = !showRangeRings.value
    viewer.value?.setShowRangeRings(showRangeRings.value)
  }

  function setMeasureState(result: MeasureResult | null, pickedCount: number): void {
    measureResult.value = result
    measurePointCount.value = pickedCount
  }

  function setHighlightCondition(condition: HighlightCondition | null): void {
    highlightCondition.value = condition
    viewer.value?.highlightPoints(condition)
  }

  function selectBox(boxId: string | null): void {
    selectedBoxId.value = boxId
    viewer.value?.selectBox(boxId)
  }

  function focusBox(boxId: string): boolean {
    const target = boxes.value.find((b) => b.id === boxId)
    if (!target) return false
    if (target.visible === false) {
      target.visible = true
      viewer.value?.setBoxes(boxes.value)
    }
    selectedBoxId.value = boxId
    return viewer.value?.focusCamera(boxId) ?? false
  }

  function focusPosition(position: [number, number, number]): void {
    viewer.value?.focusCamera(position)
  }

  function updateBoxFromViewer(updated: BoundingBox3D): void {
    const idx = boxes.value.findIndex((b) => b.id === updated.id)
    if (idx !== -1) {
      boxes.value[idx] = { ...updated }
    }
  }

  function updateBoxProperties(
    boxId: string,
    patch: Partial<Pick<BoundingBox3D, 'label' | 'center' | 'size' | 'yaw'>>,
    options?: { skipHistory?: boolean }
  ): void {
    const idx = boxes.value.findIndex((b) => b.id === boxId)
    if (idx === -1) return

    if (!options?.skipHistory) {
      // 对连续滑块/数值微调按 450ms 合并为单次撤销记录；类别切换立即记录
      const now = Date.now()
      const editKey = `${boxId}:${Object.keys(patch).sort().join(',')}`
      if (patch.label !== undefined || editKey !== lastContinuousEditKey || now - lastContinuousEditTime > 450) {
        recordHistorySnapshot()
      }
      lastContinuousEditKey = editKey
      lastContinuousEditTime = now
    }

    const current = boxes.value[idx]
    const nextSize: [number, number, number] = patch.size
      ? [
          Math.max(0.2, Number(patch.size[0].toFixed(2))),
          Math.max(0.2, Number(patch.size[1].toFixed(2))),
          Math.max(0.2, Number(patch.size[2].toFixed(2)))
        ]
      : current.size

    const nextCenter: [number, number, number] = patch.center
      ? [
          Number(patch.center[0].toFixed(2)),
          Number(patch.center[1].toFixed(2)),
          Number(patch.center[2].toFixed(2))
        ]
      : current.center

    const nextYaw = patch.yaw !== undefined ? Number(patch.yaw.toFixed(4)) : current.yaw

    boxes.value[idx] = {
      ...current,
      label: patch.label ?? current.label,
      center: nextCenter,
      size: nextSize,
      yaw: nextYaw
    }
    viewer.value?.setBoxes(boxes.value)
  }

  function addBoxes(newBoxes: BoundingBox3D[]): void {
    if (newBoxes.length === 0) return
    recordHistorySnapshot()
    for (const box of newBoxes) {
      const idx = boxes.value.findIndex((b) => b.id === box.id)
      const normalized = { ...box, visible: box.visible !== false }
      if (idx !== -1) {
        boxes.value[idx] = normalized
      } else {
        boxes.value.push(normalized)
      }
    }
    viewer.value?.setBoxes(boxes.value)
  }

  function replaceBoxes(newBoxes: BoundingBox3D[]): void {
    recordHistorySnapshot()
    boxes.value = newBoxes.map((b) => ({ ...b, visible: b.visible !== false }))
    if (selectedBoxId.value && !boxes.value.some((b) => b.id === selectedBoxId.value)) {
      selectedBoxId.value = null
    }
    viewer.value?.setBoxes(boxes.value)
  }

  function toggleBoxVisibility(boxId: string): void {
    const box = boxes.value.find((b) => b.id === boxId)
    if (!box) return
    recordHistorySnapshot()
    box.visible = box.visible === false ? true : false
    if (!box.visible && selectedBoxId.value === boxId) {
      selectedBoxId.value = null
    }
    viewer.value?.setBoxes(boxes.value)
  }

  function deleteBox(boxId: string): void {
    if (!boxes.value.some((b) => b.id === boxId)) return
    recordHistorySnapshot()
    boxes.value = boxes.value.filter((b) => b.id !== boxId)
    if (selectedBoxId.value === boxId) {
      selectedBoxId.value = null
    }
    viewer.value?.setBoxes(boxes.value)
    showNotice(`已删除标注框 #${boxId}（Ctrl+Z 可撤销）`)
  }

  function clearAllBoxes(): void {
    const count = boxes.value.length
    if (count === 0) return
    recordHistorySnapshot()
    boxes.value = []
    selectedBoxId.value = null
    viewer.value?.setBoxes([])
    viewer.value?.selectBox(null)
    showNotice(`已清空当前帧全部 ${count} 个标注框（Ctrl+Z 可撤销）`)
  }

  function modifyBox(
    boxId: string,
    patch: Partial<Pick<BoundingBox3D, 'label' | 'center' | 'size' | 'yaw'>>
  ): void {
    updateBoxProperties(boxId, patch)
  }

  function setBoxVisibility(boxIds: string[] | 'all', visible: boolean): void {
    if (boxes.value.length === 0) return
    recordHistorySnapshot()
    const targetSet = boxIds === 'all' ? null : new Set(boxIds)
    for (const box of boxes.value) {
      if (targetSet === null || targetSet.has(box.id)) {
        box.visible = visible
        if (!visible && selectedBoxId.value === box.id) {
          selectedBoxId.value = null
        }
      }
    }
    viewer.value?.setBoxes(boxes.value)
  }

  function deleteBoxes(boxIds: string[] | 'all'): void {
    if (boxIds === 'all') {
      clearAllBoxes()
      return
    }
    const targetSet = new Set(boxIds)
    const before = boxes.value.length
    const next = boxes.value.filter((b) => !targetSet.has(b.id))
    if (next.length === before) return
    recordHistorySnapshot()
    boxes.value = next
    if (selectedBoxId.value && targetSet.has(selectedBoxId.value)) {
      selectedBoxId.value = null
    }
    viewer.value?.setBoxes(boxes.value)
  }

  function createQuickBox(): void {
    const idx = boxes.value.length + 1
    const viewTarget = viewer.value?.getViewTarget() ?? [10, 0, 0.85]
    const newBox: BoundingBox3D = {
      id: `box-${idx}`,
      label: 'Car',
      center: [viewTarget[0], viewTarget[1], Math.max(0.85, viewTarget[2])],
      size: [4.2, 1.85, 1.55],
      yaw: 0,
      visible: true
    }
    addBoxes([newBox])
    // 仅选中新框并挂载拖拽手柄，不移动 3D 点云底图视角
    selectBox(newBox.id)
  }

  function setCloudStats(stats: {
    totalCount: number
    visibleCount: number
    zMin: number
    zMax: number
    estimatedGroundZ: number
  }): void {
    const boundsChanged =
      stats.zMin !== zBounds.value[0] ||
      stats.zMax !== zBounds.value[1] ||
      stats.totalCount !== pointCount.value

    pointCount.value = stats.totalCount
    visiblePointCount.value = stats.visibleCount
    estimatedGroundZ.value = stats.estimatedGroundZ

    if (boundsChanged) {
      zBounds.value = [stats.zMin, stats.zMax]
      // 新点云载入时若未处于去地面锁定状态，重置滑块到完整范围
      if (!isGroundRemoved.value) {
        zFilterMin.value = stats.zMin
        zFilterMax.value = stats.zMax
      } else {
        const minZ = Number((stats.estimatedGroundZ + 0.25).toFixed(2))
        const maxZ = Math.min(stats.zMax, Number((stats.estimatedGroundZ + 3.0).toFixed(2)))
        zFilterMin.value = minZ
        zFilterMax.value = Math.max(minZ + 0.5, maxZ)
        viewer.value?.setZFilter([zFilterMin.value, zFilterMax.value])
      }
    }
  }

  function setZFilter(minZ: number, maxZ: number): void {
    const clampedMin = Math.max(zBounds.value[0], Math.min(minZ, maxZ - 0.1))
    const clampedMax = Math.min(zBounds.value[1], Math.max(maxZ, clampedMin + 0.1))
    zFilterMin.value = Number(clampedMin.toFixed(2))
    zFilterMax.value = Number(clampedMax.toFixed(2))
    isGroundRemoved.value = false

    if (
      zFilterMin.value <= zBounds.value[0] + 0.01 &&
      zFilterMax.value >= zBounds.value[1] - 0.01
    ) {
      viewer.value?.setZFilter(null)
    } else {
      viewer.value?.setZFilter([zFilterMin.value, zFilterMax.value])
    }
  }

  function setGroundDisplayMode(mode: GroundDisplayMode): void {
    groundDisplayMode.value = mode
    isGroundRemoved.value = mode === 'hide'
    const info = viewer.value?.setGroundDisplayMode(mode) ?? null
    if (info) {
      groundPlaneInfo.value = info
    } else if (mode === 'show') {
      groundPlaneInfo.value = null
    }
  }

  /** 一键循环切换 RANSAC 地面模式：正常 -> 地面暗灰 -> 隐藏地面 -> 正常 */
  function cycleGroundDisplayMode(): void {
    const order: GroundDisplayMode[] = ['show', 'dim', 'hide']
    const next = order[(order.indexOf(groundDisplayMode.value) + 1) % order.length]
    setGroundDisplayMode(next)
  }

  function toggleRemoveGround(): void {
    if (groundDisplayMode.value === 'hide') {
      setGroundDisplayMode('show')
    } else {
      setGroundDisplayMode('hide')
    }
  }

  function resetZFilter(): void {
    zFilterMin.value = zBounds.value[0]
    zFilterMax.value = zBounds.value[1]
    isGroundRemoved.value = false
    viewer.value?.setZFilter(null)
  }

  function setFps(value: number): void {
    fps.value = value
  }

  async function runAutoDetect(): Promise<void> {
    if (!currentCloud.value || isDetecting.value) return
    lastError.value = null
    isDetecting.value = true

    try {
      const { positions, intensities, count } = currentCloud.value
      // 打包为小端序 Float32 二进制流: [x0, y0, z0, i0, x1, y1, z1, i1, ...]
      const packed = new Float32Array(count * 4)
      for (let i = 0; i < count; i++) {
        packed[i * 4] = positions[i * 3]
        packed[i * 4 + 1] = positions[i * 3 + 1]
        packed[i * 4 + 2] = positions[i * 3 + 2]
        packed[i * 4 + 3] = intensities[i]
      }

      const baseUrl = backendStatus.value.baseUrl ?? 'http://127.0.0.1:8080'
      const response = await fetch(`${baseUrl}/api/detect/pointcloud`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: packed.buffer
      })

      if (!response.ok) {
        throw new Error(`一键标注接口返回错误 (HTTP ${response.status})`)
      }

      const detectedBoxes = (await response.json()) as BoundingBox3D[]
      replaceBoxes(detectedBoxes)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      lastError.value = `一键 AI 标注失败：${msg}（请确认 Spring Boot 后端已在 127.0.0.1:8080 启动）`
    } finally {
      isDetecting.value = false
    }
  }

  async function exportAnnotations(format: 'json' | 'kitti'): Promise<void> {
    lastError.value = null
    try {
      const content =
        format === 'json'
          ? serializeAnnotationsToJson(boxes.value, fileName.value)
          : serializeAnnotationsToKitti(boxes.value)
      const defaultFileName = buildDefaultAnnotationFileName(fileName.value, format)

      if (window.electronAPI) {
        const res = await window.electronAPI.saveAnnotationsFile({
          defaultFileName,
          content,
          format
        })
        if (res.canceled) return
        showNotice(`已导出 ${boxes.value.length} 个标注框至 ${res.fileName ?? defaultFileName}`)
        return
      }

      // 非 Electron 浏览器环境兜底下载
      const blob = new Blob([content], { type: 'text/plain;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = defaultFileName
      a.click()
      URL.revokeObjectURL(url)
      showNotice(`已导出 ${boxes.value.length} 个标注框至 ${defaultFileName}`)
    } catch (err) {
      lastError.value = `导出标注失败：${err instanceof Error ? err.message : String(err)}`
    }
  }

  async function importAnnotations(): Promise<void> {
    lastError.value = null
    try {
      if (window.electronAPI) {
        const res = await window.electronAPI.openAnnotationsFile()
        if (res.canceled || !res.fileName || res.content === undefined) return
        const imported = parseAnnotationsFile(res.fileName, res.content)
        replaceBoxes(imported)
        showNotice(`已从 ${res.fileName} 导入 ${imported.length} 个标注框`)
        return
      }

      // 非 Electron 浏览器环境兜底文件选择
      const input = document.createElement('input')
      input.type = 'file'
      input.accept = '.json,.txt'
      input.onchange = async () => {
        const file = input.files?.[0]
        if (!file) return
        try {
          const text = await file.text()
          const imported = parseAnnotationsFile(file.name, text)
          replaceBoxes(imported)
          showNotice(`已从 ${file.name} 导入 ${imported.length} 个标注框`)
        } catch (err) {
          lastError.value = `导入标注失败：${err instanceof Error ? err.message : String(err)}`
        }
      }
      input.click()
    } catch (err) {
      lastError.value = `导入标注失败：${err instanceof Error ? err.message : String(err)}`
    }
  }

  async function syncBackendStatus(): Promise<void> {
    if (!window.electronAPI) return
    try {
      backendStatus.value = await window.electronAPI.getBackendStatus()
      window.electronAPI.onBackendStatusChanged?.((nextStatus) => {
        backendStatus.value = nextStatus
      })
    } catch {
      // keep default mock status
    }
  }

  return {
    viewer,
    currentCloud,
    fileName,
    pointCount,
    visiblePointCount,
    zBounds,
    estimatedGroundZ,
    zFilterMin,
    zFilterMax,
    zFilterActive,
    isGroundRemoved,
    groundDisplayMode,
    groundPlaneInfo,
    fps,
    colorMode,
    pointSize,
    cameraView,
    transformMode,
    highlightCondition,
    measureMode,
    measurePointCount,
    measureResult,
    showRangeRings,
    boxes,
    selectedBoxId,
    selectedBox,
    canUndo,
    canRedo,
    frames,
    folderName,
    currentFrameIndex,
    totalFrames,
    hasPrevFrame,
    hasNextFrame,
    annotatedFrameCount,
    prevFrameBoxCount,
    isLoadingFrame,
    isPlaying,
    playbackFps,
    lastError,
    lastNotice,
    isDetecting,
    backendStatus,
    registerViewer,
    applyPointCloud,
    loadDemoScene,
    openLocalPointCloud,
    openPointCloudFolder,
    goToFrame,
    prevFrame,
    nextFrame,
    togglePlayback,
    stopPlayback,
    setPlaybackFps,
    copyPrevFrameBoxes,
    runAutoDetect,
    exportAnnotations,
    importAnnotations,
    recordHistorySnapshot,
    undo,
    redo,
    setColorMode,
    setPointSize,
    setCameraView,
    setTransformMode,
    setMeasureMode,
    toggleMeasureMode,
    clearMeasurement,
    setMeasureState,
    toggleRangeRings,
    setHighlightCondition,
    selectBox,
    focusBox,
    focusPosition,
    updateBoxFromViewer,
    updateBoxProperties,
    addBoxes,
    replaceBoxes,
    toggleBoxVisibility,
    deleteBox,
    clearAllBoxes,
    modifyBox,
    setBoxVisibility,
    deleteBoxes,
    createQuickBox,
    setCloudStats,
    setZFilter,
    setGroundDisplayMode,
    cycleGroundDisplayMode,
    toggleRemoveGround,
    resetZFilter,
    setFps,
    syncBackendStatus
  }
})

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useSceneStore, import.meta.hot))
}
