<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, watch } from 'vue'
import {
  Move,
  RotateCw,
  Maximize2,
  Ruler,
  Layers,
  SlidersHorizontal,
  CircleDot,
  RotateCcw,
  X,
  AlertCircle,
  CheckCircle2,
  Undo2,
  Redo2,
  Trash2
} from 'lucide-vue-next'
import { PointCloudViewer } from '@/core/pointcloud/PointCloudViewer'
import BoxTriView from '@/components/BoxTriView.vue'
import { useSceneStore } from '@/stores/useSceneStore'
import type { TransformMode } from '@/types/lidar'

const canvasHost = ref<HTMLElement | null>(null)
const sceneStore = useSceneStore()
const showZFilterPanel = ref(false)
let viewerInstance: PointCloudViewer | null = null

function onZMinInput(e: Event): void {
  const val = parseFloat((e.target as HTMLInputElement).value)
  if (Number.isFinite(val)) {
    sceneStore.setZFilter(val, sceneStore.zFilterMax)
  }
}

function onZMaxInput(e: Event): void {
  const val = parseFloat((e.target as HTMLInputElement).value)
  if (Number.isFinite(val)) {
    sceneStore.setZFilter(sceneStore.zFilterMin, val)
  }
}

const transformModes: { mode: TransformMode; label: string; key: string; icon: typeof Move }[] = [
  { mode: 'translate', label: '平移', key: 'W', icon: Move },
  { mode: 'rotate', label: '旋转', key: 'E', icon: RotateCw },
  { mode: 'scale', label: '缩放', key: 'R', icon: Maximize2 }
]

function handleKeyDown(e: KeyboardEvent): void {
  const tag = (e.target as HTMLElement | null)?.tagName
  const isEditingInput = tag === 'INPUT' || tag === 'TEXTAREA'
  const key = e.key.toLowerCase()
  const mod = e.ctrlKey || e.metaKey

  // 撤销 / 重做（输入框内保留浏览器原生文本撤销）
  if (mod && !isEditingInput) {
    if (key === 'z' && !e.shiftKey) {
      e.preventDefault()
      sceneStore.undo()
      return
    }
    if (key === 'y' || (key === 'z' && e.shiftKey)) {
      e.preventDefault()
      sceneStore.redo()
      return
    }
  }

  if (isEditingInput) return

  if (key === 'w') sceneStore.setTransformMode('translate')
  else if (key === 'e') sceneStore.setTransformMode('rotate')
  else if (key === 'r') sceneStore.setTransformMode('scale')
  else if (key === 'm') sceneStore.toggleMeasureMode()
  else if (key === 'escape') {
    if (sceneStore.measureMode) {
      sceneStore.setMeasureMode(false)
    } else {
      sceneStore.selectBox(null)
    }
  } else if (e.key === 'ArrowLeft' && sceneStore.totalFrames > 0) {
    e.preventDefault()
    sceneStore.stopPlayback()
    void sceneStore.prevFrame()
  } else if (e.key === 'ArrowRight' && sceneStore.totalFrames > 0) {
    e.preventDefault()
    sceneStore.stopPlayback()
    void sceneStore.nextFrame()
  } else if (e.code === 'Space' && sceneStore.totalFrames > 1) {
    e.preventDefault()
    sceneStore.togglePlayback()
  } else if ((key === 'delete' || key === 'backspace') && sceneStore.selectedBoxId) {
    e.preventDefault()
    sceneStore.deleteBox(sceneStore.selectedBoxId)
  }
}

onMounted(() => {
  if (!canvasHost.value) return
  viewerInstance = new PointCloudViewer(canvasHost.value, {
    onSelectBox: (boxId) => {
      sceneStore.selectedBoxId = boxId
    },
    onTransformStart: () => {
      sceneStore.recordHistorySnapshot()
    },
    onTransformBox: (updatedBox) => {
      sceneStore.updateBoxFromViewer(updatedBox)
    },
    onMeasureChange: (result, pickedCount) => {
      sceneStore.setMeasureState(result, pickedCount)
    },
    onCloudStatsChange: (stats) => {
      sceneStore.setCloudStats(stats)
    },
    onFpsUpdate: (fps) => {
      sceneStore.setFps(fps)
    }
  })

  sceneStore.registerViewer(viewerInstance)
  // 启动时自动加载内置演示场景，开箱即可交互
  sceneStore.loadDemoScene()
  window.addEventListener('keydown', handleKeyDown)
})

// 监听标注框数据与选中状态变化，确保属性精修面板修改及 HMR 热更新后均实时同步至 3D 视口
watch(
  () => sceneStore.boxes,
  (newBoxes) => {
    if (!viewerInstance) return
    if (sceneStore.viewer !== viewerInstance) {
      sceneStore.registerViewer(viewerInstance)
    }
    viewerInstance.setBoxes(newBoxes)
  },
  { deep: true }
)

watch(
  () => sceneStore.selectedBoxId,
  (boxId) => {
    if (!viewerInstance) return
    viewerInstance.selectBox(boxId)
  }
)

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeyDown)
  sceneStore.registerViewer(null)
  viewerInstance?.dispose()
  viewerInstance = null
})

function formatDeg(rad: number): string {
  return ((rad * 180) / Math.PI).toFixed(1) + '°'
}
</script>

<template>
  <section class="relative flex-1 min-w-0 h-full bg-[#0b0f16] overflow-hidden">
    <!-- Three.js 渲染挂载容器 -->
    <div ref="canvasHost" class="w-full h-full" />

    <!-- 左上角半透明工程 HUD -->
    <div
      class="absolute top-3 left-3 pointer-events-auto max-w-xs rounded-lg bg-[#0d1117]/80 backdrop-blur-md border border-[#2b3445]/90 px-3 py-2.5 text-[11px] shadow-xl space-y-1.5"
    >
      <div class="flex items-center justify-between gap-4">
        <span class="text-[#8b949e]">文件</span>
        <span class="font-mono text-[#e6edf3] truncate max-w-[190px]" :title="sceneStore.fileName">
          {{ sceneStore.fileName }}
        </span>
      </div>

      <div class="flex items-center justify-between gap-4">
        <span class="text-[#8b949e]">点云规模</span>
        <span class="font-mono text-sky-300 font-medium">
          <template v-if="sceneStore.zFilterActive || sceneStore.groundDisplayMode === 'hide'">
            {{ sceneStore.visiblePointCount.toLocaleString() }} /
          </template>
          {{ sceneStore.pointCount.toLocaleString() }} pts
        </span>
      </div>

      <!-- RANSAC 拟合路面状态 -->
      <div
        v-if="sceneStore.groundPlaneInfo && sceneStore.groundDisplayMode !== 'show'"
        class="pt-1 border-t border-[#2b3445]/80 flex items-center justify-between gap-3 text-[10px]"
      >
        <span class="text-emerald-300">
          RANSAC 地面{{ sceneStore.groundDisplayMode === 'hide' ? '已隐藏' : '暗灰' }}
        </span>
        <span class="font-mono text-[#c9d1d9]">
          坡度 {{ sceneStore.groundPlaneInfo.slopeDeg }}° · {{ sceneStore.groundPlaneInfo.durationMs }}ms
        </span>
      </div>

      <div class="flex items-center justify-between gap-4">
        <span class="text-[#8b949e]">渲染帧率</span>
        <span
          class="font-mono font-medium"
          :class="sceneStore.fps >= 45 ? 'text-emerald-400' : 'text-amber-400'"
        >
          {{ sceneStore.fps }} FPS
        </span>
      </div>

      <!-- 高亮筛选状态提示 -->
      <div
        v-if="sceneStore.highlightCondition"
        class="pt-1.5 border-t border-[#2b3445] flex items-center justify-between gap-2"
      >
        <span class="text-orange-300 font-mono">
          高亮:
          <template v-if="sceneStore.highlightCondition.maxDistance !== undefined">
            ≤ {{ sceneStore.highlightCondition.maxDistance }}m
          </template>
          <template v-else>自定义区域</template>
        </span>
        <button
          type="button"
          class="text-[#8b949e] hover:text-[#e6edf3] p-0.5 rounded hover:bg-[#1c2330]"
          title="清除高亮"
          @click="sceneStore.setHighlightCondition(null)"
        >
          <X class="w-3.5 h-3.5" />
        </button>
      </div>

      <!-- 选中 3D 框遥测信息 -->
      <div v-if="sceneStore.selectedBox" class="pt-1.5 border-t border-[#2b3445] space-y-1">
        <div class="flex items-center justify-between">
          <span class="text-amber-300 font-semibold">选中目标</span>
          <span class="font-mono text-[#e6edf3]">
            {{ sceneStore.selectedBox.label }} #{{ sceneStore.selectedBox.id }}
          </span>
        </div>
        <div class="flex items-center justify-between text-[10px]">
          <span class="text-[#8b949e]">中心 (X,Y,Z)</span>
          <span class="font-mono text-[#e6edf3]">
            {{ sceneStore.selectedBox.center.map((v) => v.toFixed(2)).join(', ') }}
          </span>
        </div>
        <div class="flex items-center justify-between text-[10px]">
          <span class="text-[#8b949e]">尺寸 (L×W×H)</span>
          <span class="font-mono text-[#e6edf3]">
            {{ sceneStore.selectedBox.size.map((v) => v.toFixed(2)).join(' × ') }}
          </span>
        </div>
        <div class="flex items-center justify-between text-[10px]">
          <span class="text-[#8b949e]">偏航角 (Yaw)</span>
          <span class="font-mono text-[#e6edf3]">
            {{ formatDeg(sceneStore.selectedBox.yaw) }}
          </span>
        </div>
      </div>

      <!-- 两点测距标尺读数面板 -->
      <div
        v-if="sceneStore.measureMode || sceneStore.measureResult"
        class="pt-1.5 border-t border-[#2b3445] space-y-1.5"
      >
        <div class="flex items-center justify-between gap-2">
          <span class="text-amber-300 font-semibold flex items-center gap-1">
            <Ruler class="w-3 h-3" />
            <span>两点测距标尺</span>
          </span>
          <div class="flex items-center gap-1">
            <button
              v-if="sceneStore.measurePointCount > 0"
              type="button"
              class="px-1.5 py-0.5 rounded bg-[#1c2330] hover:bg-[#263042] text-[10px] text-[#c9d1d9]"
              @click="sceneStore.clearMeasurement()"
            >
              清除
            </button>
            <button
              v-if="sceneStore.measureMode"
              type="button"
              class="p-0.5 rounded hover:bg-[#1c2330] text-[#8b949e] hover:text-[#e6edf3]"
              title="退出测距模式 (Esc)"
              @click="sceneStore.setMeasureMode(false)"
            >
              <X class="w-3 h-3" />
            </button>
          </div>
        </div>

        <div v-if="!sceneStore.measureResult" class="text-[10px] text-sky-300/90">
          {{
            sceneStore.measurePointCount === 0
              ? '请在点云上左键点击第 1 个点（起点）'
              : '已选起点，请点击第 2 个点（终点）'
          }}
        </div>

        <template v-else>
          <div class="flex items-baseline justify-between">
            <span class="text-[#8b949e] text-[10px]">空间距离</span>
            <span class="font-mono text-sm font-bold text-amber-300">
              {{ sceneStore.measureResult.distance.toFixed(3) }} m
            </span>
          </div>
          <div class="flex items-center justify-between text-[10px]">
            <span class="text-[#8b949e]">水平距离 (XY)</span>
            <span class="font-mono text-[#e6edf3]">
              {{ sceneStore.measureResult.horizontalDistance.toFixed(3) }} m
            </span>
          </div>
          <div class="grid grid-cols-3 gap-1 pt-0.5 font-mono text-[10px]">
            <div class="rounded bg-[#161b22] px-1.5 py-1 border border-[#2b3445]/70">
              <div class="text-rose-400 text-[9px]">ΔX</div>
              <div class="text-[#e6edf3]">
                {{ sceneStore.measureResult.dx >= 0 ? '+' : '' }}{{ sceneStore.measureResult.dx.toFixed(2) }}
              </div>
            </div>
            <div class="rounded bg-[#161b22] px-1.5 py-1 border border-[#2b3445]/70">
              <div class="text-emerald-400 text-[9px]">ΔY</div>
              <div class="text-[#e6edf3]">
                {{ sceneStore.measureResult.dy >= 0 ? '+' : '' }}{{ sceneStore.measureResult.dy.toFixed(2) }}
              </div>
            </div>
            <div class="rounded bg-[#161b22] px-1.5 py-1 border border-[#2b3445]/70">
              <div class="text-sky-400 text-[9px]">ΔZ 高度差</div>
              <div class="text-[#e6edf3]">
                {{ sceneStore.measureResult.dz >= 0 ? '+' : '' }}{{ sceneStore.measureResult.dz.toFixed(2) }}
              </div>
            </div>
          </div>
        </template>
      </div>
    </div>

    <!-- 高度裁剪 (Z-Filter) 悬浮面板 -->
    <div
      v-if="showZFilterPanel"
      class="absolute bottom-14 left-3 w-72 rounded-lg bg-[#0d1117]/90 backdrop-blur-md border border-[#2b3445] p-3 text-xs shadow-2xl space-y-2.5"
    >
      <div class="flex items-center justify-between">
        <div class="flex items-center gap-1.5 font-semibold text-[#e6edf3]">
          <SlidersHorizontal class="w-3.5 h-3.5 text-sky-400" />
          <span>高度裁剪 (Z-Filter)</span>
        </div>
        <div class="flex items-center gap-1">
          <button
            type="button"
            class="px-1.5 py-0.5 rounded bg-[#1c2330] hover:bg-[#263042] border border-[#2b3445] text-[10px] text-[#c9d1d9] flex items-center gap-1"
            title="恢复全部高度点云"
            @click="sceneStore.resetZFilter()"
          >
            <RotateCcw class="w-2.5 h-2.5" />
            <span>重置</span>
          </button>
          <button
            type="button"
            class="p-0.5 rounded hover:bg-[#1c2330] text-[#8b949e] hover:text-[#e6edf3]"
            @click="showZFilterPanel = false"
          >
            <X class="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <!-- Z Min 滑块 -->
      <div class="space-y-1">
        <div class="flex items-center justify-between text-[10px]">
          <span class="text-[#8b949e]">最低高度 Z Min（去地面）</span>
          <span class="font-mono text-sky-300">{{ sceneStore.zFilterMin.toFixed(2) }} m</span>
        </div>
        <input
          type="range"
          :min="sceneStore.zBounds[0]"
          :max="sceneStore.zBounds[1]"
          step="0.05"
          :value="sceneStore.zFilterMin"
          class="w-full accent-sky-400 cursor-pointer"
          @input="onZMinInput"
        />
      </div>

      <!-- Z Max 滑块 -->
      <div class="space-y-1">
        <div class="flex items-center justify-between text-[10px]">
          <span class="text-[#8b949e]">最高高度 Z Max（去树冠）</span>
          <span class="font-mono text-amber-300">{{ sceneStore.zFilterMax.toFixed(2) }} m</span>
        </div>
        <input
          type="range"
          :min="sceneStore.zBounds[0]"
          :max="sceneStore.zBounds[1]"
          step="0.05"
          :value="sceneStore.zFilterMax"
          class="w-full accent-amber-400 cursor-pointer"
          @input="onZMaxInput"
        />
      </div>

      <div class="pt-1.5 border-t border-[#2b3445]/80 space-y-2 text-[10px]">
        <div class="flex items-center justify-between">
          <span class="text-[#8b949e]">RANSAC 坡度地面分割</span>
          <span v-if="sceneStore.groundPlaneInfo" class="font-mono text-emerald-300">
            坡度 {{ sceneStore.groundPlaneInfo.slopeDeg }}°
          </span>
        </div>

        <div class="grid grid-cols-3 gap-1">
          <button
            type="button"
            class="h-6 rounded border text-[10px] transition-colors"
            :class="
              sceneStore.groundDisplayMode === 'show'
                ? 'bg-[#263042] border-sky-500/50 text-sky-300'
                : 'bg-[#1c2330] border-[#2b3445] text-[#8b949e] hover:text-[#e6edf3]'
            "
            @click="sceneStore.setGroundDisplayMode('show')"
          >
            正常显示
          </button>
          <button
            type="button"
            class="h-6 rounded border text-[10px] transition-colors"
            :class="
              sceneStore.groundDisplayMode === 'dim'
                ? 'bg-sky-500/20 border-sky-400/60 text-sky-200'
                : 'bg-[#1c2330] border-[#2b3445] text-[#8b949e] hover:text-[#e6edf3]'
            "
            @click="sceneStore.setGroundDisplayMode('dim')"
          >
            地面暗灰
          </button>
          <button
            type="button"
            class="h-6 rounded border text-[10px] transition-colors"
            :class="
              sceneStore.groundDisplayMode === 'hide'
                ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-200'
                : 'bg-[#1c2330] border-[#2b3445] text-[#8b949e] hover:text-[#e6edf3]'
            "
            @click="sceneStore.setGroundDisplayMode('hide')"
          >
            隐藏地面
          </button>
        </div>

        <div
          v-if="sceneStore.groundPlaneInfo"
          class="font-mono text-[9px] text-[#8b949e] bg-[#161b22] rounded px-2 py-1 border border-[#2b3445]/60"
        >
          {{ sceneStore.groundPlaneInfo.plane[0] }}x + {{ sceneStore.groundPlaneInfo.plane[1] }}y +
          {{ sceneStore.groundPlaneInfo.plane[2] }}z + {{ sceneStore.groundPlaneInfo.plane[3] }} = 0
        </div>
      </div>
    </div>

    <!-- 左下角 TransformControls 模式切换条 -->
    <div
      class="absolute bottom-3 left-3 flex items-center gap-1 rounded-lg bg-[#0d1117]/80 backdrop-blur-md border border-[#2b3445]/90 p-1 text-[11px] shadow-xl"
    >
      <button
        v-for="item in transformModes"
        :key="item.mode"
        type="button"
        class="h-7 px-2 rounded flex items-center gap-1.5 transition-colors"
        :class="
          sceneStore.transformMode === item.mode
            ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
            : 'text-[#8b949e] hover:text-[#e6edf3] border border-transparent'
        "
        :title="`${item.label}模式 (快捷键 ${item.key})`"
        @click="sceneStore.setTransformMode(item.mode)"
      >
        <component :is="item.icon" class="w-3.5 h-3.5" />
        <span>{{ item.label }}</span>
        <kbd class="text-[9px] font-mono opacity-70">{{ item.key }}</kbd>
      </button>

      <div class="h-4 w-px bg-[#2b3445] mx-0.5" />

      <button
        type="button"
        class="h-7 px-2 rounded flex items-center gap-1.5 transition-colors border"
        :class="
          sceneStore.measureMode
            ? 'bg-amber-500/20 text-amber-300 border-amber-500/50'
            : 'text-[#8b949e] hover:text-[#e6edf3] border-transparent hover:bg-[#1c2330]'
        "
        title="两点测距标尺工具 (快捷键 M)"
        @click="sceneStore.toggleMeasureMode()"
      >
        <Ruler class="w-3.5 h-3.5" />
        <span>测距</span>
        <kbd class="text-[9px] font-mono opacity-70">M</kbd>
      </button>

      <button
        type="button"
        class="h-7 px-2 rounded flex items-center gap-1.5 transition-colors border"
        :class="
          sceneStore.groundDisplayMode === 'hide'
            ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/50'
            : sceneStore.groundDisplayMode === 'dim'
              ? 'bg-sky-500/20 text-sky-300 border-sky-500/50'
              : 'text-[#8b949e] hover:text-[#e6edf3] border-transparent hover:bg-[#1c2330]'
        "
        title="RANSAC 自适应坡度地面分割：点击循环切换 [正常 -> 地面暗灰 -> 隐藏地面]"
        @click="sceneStore.cycleGroundDisplayMode()"
      >
        <Layers class="w-3.5 h-3.5" />
        <span>
          {{
            sceneStore.groundDisplayMode === 'hide'
              ? '已隐地面'
              : sceneStore.groundDisplayMode === 'dim'
                ? '地面暗灰'
                : 'RANSAC去地'
          }}
        </span>
      </button>

      <button
        type="button"
        class="h-7 px-2 rounded flex items-center gap-1 transition-colors border"
        :class="
          showZFilterPanel || sceneStore.zFilterActive
            ? 'bg-sky-500/20 text-sky-300 border-sky-500/45'
            : 'text-[#8b949e] hover:text-[#e6edf3] border-transparent hover:bg-[#1c2330]'
        "
        title="打开 Z 轴高度双滑块裁剪面板"
        @click="showZFilterPanel = !showZFilterPanel"
      >
        <SlidersHorizontal class="w-3.5 h-3.5" />
        <span>Z 裁剪</span>
      </button>

      <button
        type="button"
        class="h-7 px-2 rounded flex items-center gap-1 transition-colors border"
        :class="
          sceneStore.showRangeRings
            ? 'bg-sky-500/20 text-sky-300 border-sky-500/45'
            : 'text-[#8b949e] hover:text-[#e6edf3] border-transparent hover:bg-[#1c2330]'
        "
        title="显示/隐藏地面距离同心圆标尺 (10m / 20m / 30m / 50m)"
        @click="sceneStore.toggleRangeRings()"
      >
        <CircleDot class="w-3.5 h-3.5" />
        <span>距离环</span>
      </button>

      <div class="h-4 w-px bg-[#2b3445] mx-0.5" />

      <button
        type="button"
        :disabled="!sceneStore.canUndo"
        class="h-7 px-2 rounded flex items-center gap-1 text-[#8b949e] hover:text-[#e6edf3] hover:bg-[#1c2330] disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
        title="撤销 (Ctrl+Z)"
        @click="sceneStore.undo()"
      >
        <Undo2 class="w-3.5 h-3.5" />
      </button>

      <button
        type="button"
        :disabled="!sceneStore.canRedo"
        class="h-7 px-2 rounded flex items-center gap-1 text-[#8b949e] hover:text-[#e6edf3] hover:bg-[#1c2330] disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
        title="重做 (Ctrl+Y)"
        @click="sceneStore.redo()"
      >
        <Redo2 class="w-3.5 h-3.5" />
      </button>

      <div v-if="sceneStore.selectedBoxId" class="h-4 w-px bg-[#2b3445] mx-0.5" />
      <button
        v-if="sceneStore.selectedBoxId"
        type="button"
        class="h-7 px-2 rounded text-rose-300/90 hover:text-rose-200 hover:bg-rose-500/20 flex items-center gap-1 transition-colors"
        title="删除选中框 (Delete)"
        @click="sceneStore.deleteBox(sceneStore.selectedBoxId)"
      >
        <Trash2 class="w-3.5 h-3.5" />
        <span>删除</span>
      </button>
      <button
        v-if="sceneStore.selectedBoxId"
        type="button"
        class="h-7 px-2 rounded text-[#8b949e] hover:text-[#e6edf3] hover:bg-[#1c2330] transition-colors"
        title="取消选中 (Esc)"
        @click="sceneStore.selectBox(null)"
      >
        取消选中
      </button>
    </div>

    <!-- 选中框三视图精修小窗（俯视 / 侧视 / 正视） -->
    <BoxTriView />

    <!-- 右下角操作提示 -->
    <div
      class="absolute bottom-3 right-3 pointer-events-none rounded bg-[#0d1117]/65 border border-[#2b3445]/60 px-2.5 py-1 text-[10px] font-mono text-[#8b949e]"
    >
      左键旋转/点选 · W/E/R 变换 · M 测距 · ←/→ 切帧 · Ctrl+Z/Y 撤销重做 · Del 删除
    </div>

    <!-- 成功操作提示条 -->
    <div
      v-if="sceneStore.lastNotice"
      class="absolute top-3 right-3 max-w-sm rounded-lg bg-emerald-950/90 border border-emerald-500/50 px-3 py-2 text-xs text-emerald-200 flex items-start gap-2 shadow-xl"
    >
      <CheckCircle2 class="w-4 h-4 shrink-0 text-emerald-400 mt-0.5" />
      <span class="flex-1">{{ sceneStore.lastNotice }}</span>
      <button
        type="button"
        class="text-emerald-300 hover:text-white"
        @click="sceneStore.lastNotice = null"
      >
        <X class="w-3.5 h-3.5" />
      </button>
    </div>

    <!-- 文件加载错误提示条 -->
    <div
      v-if="sceneStore.lastError"
      class="absolute top-14 right-3 max-w-sm rounded-lg bg-rose-950/90 border border-rose-500/50 px-3 py-2 text-xs text-rose-200 flex items-start gap-2 shadow-xl"
    >
      <AlertCircle class="w-4 h-4 shrink-0 text-rose-400 mt-0.5" />
      <span class="flex-1">{{ sceneStore.lastError }}</span>
      <button
        type="button"
        class="text-rose-300 hover:text-white"
        @click="sceneStore.lastError = null"
      >
        <X class="w-3.5 h-3.5" />
      </button>
    </div>
  </section>
</template>
