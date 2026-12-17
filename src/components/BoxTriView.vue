<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { Grid2x2, Minimize2, Maximize2 } from 'lucide-vue-next'
import { useSceneStore } from '@/stores/useSceneStore'

type ViewKind = 'top' | 'side' | 'front'
type DragHandle = 'move' | 'left' | 'right' | 'top' | 'bottom'

interface LocalPoint {
  lx: number
  ly: number
  lz: number
  inside: boolean
}

const sceneStore = useSceneStore()
const collapsed = ref(false)

const topCanvas = ref<HTMLCanvasElement | null>(null)
const sideCanvas = ref<HTMLCanvasElement | null>(null)
const frontCanvas = ref<HTMLCanvasElement | null>(null)

const CANVAS_SIZE = 152
const MARGIN_RATIO = 1.85 // 视野比框尺寸大 1.85 倍，便于观察周边点云

const selectedBox = computed(() => sceneStore.selectedBox)

interface DragState {
  view: ViewKind
  handle: DragHandle
  startClientX: number
  startClientY: number
  scalePxPerMeter: number
  origCenter: [number, number, number]
  origSize: [number, number, number]
  origYaw: number
}

let activeDrag: DragState | null = null
const hoverCursor = ref<Record<ViewKind, string>>({
  top: 'default',
  side: 'default',
  front: 'default'
})

/** 提取选中框附近的局部点云（转到框局部坐标系：lx 前、ly 左、lz 上） */
function extractLocalPoints(): LocalPoint[] {
  const box = selectedBox.value
  const cloud = sceneStore.currentCloud
  if (!box || !cloud) return []

  const [cx, cy, cz] = box.center
  const [L, W, H] = box.size
  const halfL = L * 0.5
  const halfW = W * 0.5
  const halfH = H * 0.5
  const span = Math.max(L, W, H, 1.5) * MARGIN_RATIO * 0.65
  const maxR2 = span * span * 2.2

  const cos = Math.cos(box.yaw)
  const sin = Math.sin(box.yaw)
  const { positions, count } = cloud

  const result: LocalPoint[] = []
  for (let i = 0; i < count; i++) {
    const dx = positions[i * 3] - cx
    const dy = positions[i * 3 + 1] - cy
    const dz = positions[i * 3 + 2] - cz
    if (dx * dx + dy * dy + dz * dz > maxR2) continue

    const lx = dx * cos + dy * sin
    const ly = -dx * sin + dy * cos
    const lz = dz

    if (Math.abs(lx) > span || Math.abs(ly) > span || Math.abs(lz) > span) continue

    const inside = Math.abs(lx) <= halfL && Math.abs(ly) <= halfW && Math.abs(lz) <= halfH
    result.push({ lx, ly, lz, inside })
  }
  return result
}

/**
 * 每个视图的局部轴映射：
 * - top (俯视):   水平 u = -ly (右), 垂直 v = +lx (前↑)  -> 框宽 W × 长 L
 * - side (侧视):  水平 u = +lx (前→), 垂直 v = +lz (上↑) -> 框长 L × 高 H
 * - front (正视): 水平 u = -ly (右→), 垂直 v = +lz (上↑) -> 框宽 W × 高 H
 */
function getViewDims(view: ViewKind, size: [number, number, number]): { su: number; sv: number; span: number } {
  const [L, W, H] = size
  if (view === 'top') {
    return { su: W, sv: L, span: Math.max(L, W, 1.4) * MARGIN_RATIO }
  }
  if (view === 'side') {
    return { su: L, sv: H, span: Math.max(L, H, 1.4) * MARGIN_RATIO }
  }
  return { su: W, sv: H, span: Math.max(W, H, 1.4) * MARGIN_RATIO }
}

function drawView(canvas: HTMLCanvasElement | null, view: ViewKind, pts: LocalPoint[]): void {
  const box = selectedBox.value
  if (!canvas || !box) return

  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  if (canvas.width !== CANVAS_SIZE * dpr || canvas.height !== CANVAS_SIZE * dpr) {
    canvas.width = CANVAS_SIZE * dpr
    canvas.height = CANVAS_SIZE * dpr
  }

  const ctx = canvas.getContext('2d')
  if (!ctx) return

  ctx.save()
  ctx.scale(dpr, dpr)

  // 背景
  ctx.fillStyle = '#0b0f16'
  ctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE)

  const half = CANVAS_SIZE * 0.5
  const { su, sv, span } = getViewDims(view, box.size)
  const pxPerMeter = CANVAS_SIZE / span

  // 十字参考线
  ctx.strokeStyle = 'rgba(43, 52, 69, 0.7)'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(half, 0)
  ctx.lineTo(half, CANVAS_SIZE)
  ctx.moveTo(0, half)
  ctx.lineTo(CANVAS_SIZE, half)
  ctx.stroke()

  // 绘制点云投影（先画外部点，再画内部高亮点）
  for (let pass = 0; pass < 2; pass++) {
    const drawInside = pass === 1
    ctx.fillStyle = drawInside ? '#38bdf8' : 'rgba(148, 163, 184, 0.55)'
    const dotSize = drawInside ? 2.2 : 1.7

    for (let i = 0; i < pts.length; i++) {
      const p = pts[i]
      if (p.inside !== drawInside) continue

      let u = 0
      let v = 0
      if (view === 'top') {
        u = -p.ly
        v = p.lx
      } else if (view === 'side') {
        u = p.lx
        v = p.lz
      } else {
        u = -p.ly
        v = p.lz
      }

      const sx = half + u * pxPerMeter
      const sy = half - v * pxPerMeter
      if (sx < 0 || sx > CANVAS_SIZE || sy < 0 || sy > CANVAS_SIZE) continue
      ctx.fillRect(sx - dotSize * 0.5, sy - dotSize * 0.5, dotSize, dotSize)
    }
  }

  // 绘制 3D 框投影矩形
  const rectW = su * pxPerMeter
  const rectH = sv * pxPerMeter
  const rx = half - rectW * 0.5
  const ry = half - rectH * 0.5

  ctx.fillStyle = 'rgba(250, 204, 21, 0.08)'
  ctx.fillRect(rx, ry, rectW, rectH)

  ctx.strokeStyle = '#fef08a'
  ctx.lineWidth = 1.5
  ctx.strokeRect(rx, ry, rectW, rectH)

  // 俯视与侧视中标出车头方向指示（+lx）
  if (view === 'top') {
    ctx.strokeStyle = '#f97316'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(half, half)
    ctx.lineTo(half, Math.max(6, ry - 8))
    ctx.stroke()
  } else if (view === 'side') {
    ctx.strokeStyle = '#f97316'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(half, half)
    ctx.lineTo(Math.min(CANVAS_SIZE - 6, rx + rectW + 8), half)
    ctx.stroke()
  }

  // 四条边中点的可拖拽锚点小方块
  ctx.fillStyle = '#fef08a'
  const handles: [number, number][] = [
    [rx, half],
    [rx + rectW, half],
    [half, ry],
    [half, ry + rectH]
  ]
  for (const [hx, hy] of handles) {
    ctx.fillRect(hx - 2.5, hy - 2.5, 5, 5)
  }

  ctx.restore()
}

function renderAllViews(): void {
  if (collapsed.value || !selectedBox.value) return
  const pts = extractLocalPoints()
  drawView(topCanvas.value, 'top', pts)
  drawView(sideCanvas.value, 'side', pts)
  drawView(frontCanvas.value, 'front', pts)
}

function hitTestHandle(view: ViewKind, offsetX: number, offsetY: number): DragHandle | null {
  const box = selectedBox.value
  if (!box) return null
  const { su, sv, span } = getViewDims(view, box.size)
  const pxPerMeter = CANVAS_SIZE / span
  const half = CANVAS_SIZE * 0.5
  const rx = half - (su * pxPerMeter) * 0.5
  const ry = half - (sv * pxPerMeter) * 0.5
  const rx2 = rx + su * pxPerMeter
  const ry2 = ry + sv * pxPerMeter

  const edgeTol = 7
  if (offsetY >= ry - edgeTol && offsetY <= ry2 + edgeTol) {
    if (Math.abs(offsetX - rx) <= edgeTol) return 'left'
    if (Math.abs(offsetX - rx2) <= edgeTol) return 'right'
  }
  if (offsetX >= rx - edgeTol && offsetX <= rx2 + edgeTol) {
    if (Math.abs(offsetY - ry) <= edgeTol) return 'top'
    if (Math.abs(offsetY - ry2) <= edgeTol) return 'bottom'
  }
  if (offsetX > rx && offsetX < rx2 && offsetY > ry && offsetY < ry2) {
    return 'move'
  }
  return null
}

function onPointerMoveCanvas(view: ViewKind, e: PointerEvent): void {
  if (activeDrag) return
  const handle = hitTestHandle(view, e.offsetX, e.offsetY)
  if (handle === 'left' || handle === 'right') hoverCursor.value[view] = 'ew-resize'
  else if (handle === 'top' || handle === 'bottom') hoverCursor.value[view] = 'ns-resize'
  else if (handle === 'move') hoverCursor.value[view] = 'move'
  else hoverCursor.value[view] = 'default'
}

function onPointerDownCanvas(view: ViewKind, e: PointerEvent): void {
  if (e.button !== 0 || !selectedBox.value) return
  const handle = hitTestHandle(view, e.offsetX, e.offsetY)
  if (!handle) return

  e.preventDefault()
  sceneStore.recordHistorySnapshot()
  const { span } = getViewDims(view, selectedBox.value.size)

  activeDrag = {
    view,
    handle,
    startClientX: e.clientX,
    startClientY: e.clientY,
    scalePxPerMeter: CANVAS_SIZE / span,
    origCenter: [...selectedBox.value.center],
    origSize: [...selectedBox.value.size],
    origYaw: selectedBox.value.yaw
  }
}

function onWindowPointerMove(e: PointerEvent): void {
  if (!activeDrag || !selectedBox.value) return

  const du = (e.clientX - activeDrag.startClientX) / activeDrag.scalePxPerMeter
  const dv = -(e.clientY - activeDrag.startClientY) / activeDrag.scalePxPerMeter

  let dSizeU = 0
  let dSizeV = 0
  let dCenterU = 0
  let dCenterV = 0

  if (activeDrag.handle === 'move') {
    dCenterU = du
    dCenterV = dv
  } else if (activeDrag.handle === 'right') {
    dSizeU = du
    dCenterU = du * 0.5
  } else if (activeDrag.handle === 'left') {
    dSizeU = -du
    dCenterU = du * 0.5
  } else if (activeDrag.handle === 'top') {
    dSizeV = dv
    dCenterV = dv * 0.5
  } else if (activeDrag.handle === 'bottom') {
    dSizeV = -dv
    dCenterV = dv * 0.5
  }

  const nextSize: [number, number, number] = [...activeDrag.origSize]
  let dlx = 0
  let dly = 0
  let dlz = 0

  if (activeDrag.view === 'top') {
    // u = -ly (W), v = +lx (L)
    const newW = Math.max(0.2, activeDrag.origSize[1] + dSizeU)
    const newL = Math.max(0.2, activeDrag.origSize[0] + dSizeV)
    const actualDu = activeDrag.handle === 'move' ? dCenterU : (activeDrag.handle === 'right' ? (newW - activeDrag.origSize[1]) * 0.5 : -(newW - activeDrag.origSize[1]) * 0.5)
    const actualDv = activeDrag.handle === 'move' ? dCenterV : (activeDrag.handle === 'top' ? (newL - activeDrag.origSize[0]) * 0.5 : -(newL - activeDrag.origSize[0]) * 0.5)
    nextSize[1] = newW
    nextSize[0] = newL
    dly = -actualDu
    dlx = actualDv
  } else if (activeDrag.view === 'side') {
    // u = +lx (L), v = +lz (H)
    const newL = Math.max(0.2, activeDrag.origSize[0] + dSizeU)
    const newH = Math.max(0.2, activeDrag.origSize[2] + dSizeV)
    const actualDu = activeDrag.handle === 'move' ? dCenterU : (activeDrag.handle === 'right' ? (newL - activeDrag.origSize[0]) * 0.5 : -(newL - activeDrag.origSize[0]) * 0.5)
    const actualDv = activeDrag.handle === 'move' ? dCenterV : (activeDrag.handle === 'top' ? (newH - activeDrag.origSize[2]) * 0.5 : -(newH - activeDrag.origSize[2]) * 0.5)
    nextSize[0] = newL
    nextSize[2] = newH
    dlx = actualDu
    dlz = actualDv
  } else {
    // front: u = -ly (W), v = +lz (H)
    const newW = Math.max(0.2, activeDrag.origSize[1] + dSizeU)
    const newH = Math.max(0.2, activeDrag.origSize[2] + dSizeV)
    const actualDu = activeDrag.handle === 'move' ? dCenterU : (activeDrag.handle === 'right' ? (newW - activeDrag.origSize[1]) * 0.5 : -(newW - activeDrag.origSize[1]) * 0.5)
    const actualDv = activeDrag.handle === 'move' ? dCenterV : (activeDrag.handle === 'top' ? (newH - activeDrag.origSize[2]) * 0.5 : -(newH - activeDrag.origSize[2]) * 0.5)
    nextSize[1] = newW
    nextSize[2] = newH
    dly = -actualDu
    dlz = actualDv
  }

  const cos = Math.cos(activeDrag.origYaw)
  const sin = Math.sin(activeDrag.origYaw)
  const nextCenter: [number, number, number] = [
    activeDrag.origCenter[0] + dlx * cos - dly * sin,
    activeDrag.origCenter[1] + dlx * sin + dly * cos,
    activeDrag.origCenter[2] + dlz
  ]

  sceneStore.updateBoxProperties(
    selectedBox.value.id,
    {
      center: nextCenter,
      size: nextSize
    },
    { skipHistory: true }
  )
}

function onWindowPointerUp(): void {
  activeDrag = null
}

watch(
  [selectedBox, () => sceneStore.currentCloud, collapsed],
  () => {
    requestAnimationFrame(renderAllViews)
  },
  { deep: true }
)

onMounted(() => {
  window.addEventListener('pointermove', onWindowPointerMove)
  window.addEventListener('pointerup', onWindowPointerUp)
  requestAnimationFrame(renderAllViews)
})

onBeforeUnmount(() => {
  window.removeEventListener('pointermove', onWindowPointerMove)
  window.removeEventListener('pointerup', onWindowPointerUp)
})
</script>

<template>
  <div
    v-if="selectedBox"
    class="absolute bottom-11 right-3 rounded-lg bg-[#0d1117]/90 backdrop-blur-md border border-[#2b3445] shadow-2xl overflow-hidden select-none"
  >
    <!-- 标题栏 -->
    <div
      class="px-2.5 py-1.5 bg-[#161b22]/90 border-b border-[#2b3445] flex items-center justify-between gap-3 text-[11px]"
    >
      <div class="flex items-center gap-1.5 font-medium text-[#e6edf3]">
        <Grid2x2 class="w-3.5 h-3.5 text-amber-400" />
        <span>三视图精修</span>
        <span class="font-mono text-[10px] text-sky-300">#{{ selectedBox.id }}</span>
      </div>
      <div class="flex items-center gap-2">
        <span class="text-[10px] text-[#8b949e] hidden sm:inline">拖黄边紧贴点云</span>
        <button
          type="button"
          class="p-0.5 rounded hover:bg-[#263042] text-[#8b949e] hover:text-[#e6edf3]"
          :title="collapsed ? '展开三视图' : '收起三视图'"
          @click="collapsed = !collapsed"
        >
          <Maximize2 v-if="collapsed" class="w-3 h-3" />
          <Minimize2 v-else class="w-3 h-3" />
        </button>
      </div>
    </div>

    <!-- 三个正交投影画布 -->
    <div v-show="!collapsed" class="p-2 flex items-center gap-2">
      <div class="flex flex-col items-center gap-1">
        <div class="w-full flex items-center justify-between text-[10px] font-mono text-[#8b949e] px-0.5">
          <span>俯视 Top</span>
          <span class="text-[#c9d1d9]">L×W</span>
        </div>
        <canvas
          ref="topCanvas"
          :style="{ width: CANVAS_SIZE + 'px', height: CANVAS_SIZE + 'px', cursor: hoverCursor.top }"
          class="rounded border border-[#2b3445]"
          @pointermove="onPointerMoveCanvas('top', $event)"
          @pointerdown="onPointerDownCanvas('top', $event)"
        />
      </div>

      <div class="flex flex-col items-center gap-1">
        <div class="w-full flex items-center justify-between text-[10px] font-mono text-[#8b949e] px-0.5">
          <span>侧视 Side</span>
          <span class="text-[#c9d1d9]">L×H</span>
        </div>
        <canvas
          ref="sideCanvas"
          :style="{ width: CANVAS_SIZE + 'px', height: CANVAS_SIZE + 'px', cursor: hoverCursor.side }"
          class="rounded border border-[#2b3445]"
          @pointermove="onPointerMoveCanvas('side', $event)"
          @pointerdown="onPointerDownCanvas('side', $event)"
        />
      </div>

      <div class="flex flex-col items-center gap-1">
        <div class="w-full flex items-center justify-between text-[10px] font-mono text-[#8b949e] px-0.5">
          <span>正视 Front</span>
          <span class="text-[#c9d1d9]">W×H</span>
        </div>
        <canvas
          ref="frontCanvas"
          :style="{ width: CANVAS_SIZE + 'px', height: CANVAS_SIZE + 'px', cursor: hoverCursor.front }"
          class="rounded border border-[#2b3445]"
          @pointermove="onPointerMoveCanvas('front', $event)"
          @pointerdown="onPointerDownCanvas('front', $event)"
        />
      </div>
    </div>
  </div>
</template>
