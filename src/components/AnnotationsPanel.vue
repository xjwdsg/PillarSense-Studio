<script setup lang="ts">
import { computed } from 'vue'
import {
  Eye,
  EyeOff,
  Trash2,
  Plus,
  Crosshair,
  Box,
  SlidersHorizontal,
  X,
  Upload,
  Download,
  FileText
} from 'lucide-vue-next'
import { useSceneStore } from '@/stores/useSceneStore'

const sceneStore = useSceneStore()

const categories = [
  { value: 'Car', label: 'Car', dot: 'bg-sky-400', active: 'border-sky-400/70 bg-sky-500/20 text-sky-200' },
  {
    value: 'Pedestrian',
    label: 'Pedestrian',
    dot: 'bg-emerald-400',
    active: 'border-emerald-400/70 bg-emerald-500/20 text-emerald-200'
  },
  {
    value: 'Cyclist',
    label: 'Cyclist',
    dot: 'bg-purple-400',
    active: 'border-purple-400/70 bg-purple-500/20 text-purple-200'
  },
  { value: 'Truck', label: 'Truck', dot: 'bg-amber-400', active: 'border-amber-400/70 bg-amber-500/20 text-amber-200' }
] as const

const selectedBox = computed(() => sceneStore.selectedBox)

/** 归一化偏航角到 [-180, 180] 度用于 UI 显示 */
const selectedYawDeg = computed(() => {
  if (!selectedBox.value) return 0
  let deg = (selectedBox.value.yaw * 180) / Math.PI
  deg = ((((deg + 180) % 360) + 360) % 360) - 180
  return Number(deg.toFixed(1))
})

function categoryDotClass(label: string): string {
  switch (label) {
    case 'Car':
      return 'bg-sky-400'
    case 'Pedestrian':
      return 'bg-emerald-400'
    case 'Truck':
      return 'bg-amber-400'
    case 'Cyclist':
      return 'bg-purple-400'
    default:
      return 'bg-cyan-400'
  }
}

function formatYaw(rad: number): string {
  return `${((rad * 180) / Math.PI).toFixed(1)}°`
}

function updateLabel(label: string): void {
  if (!selectedBox.value) return
  sceneStore.updateBoxProperties(selectedBox.value.id, { label })
}

function updateCenterAxis(axis: 0 | 1 | 2, event: Event): void {
  if (!selectedBox.value) return
  const val = parseFloat((event.target as HTMLInputElement).value)
  if (!Number.isFinite(val)) return
  const next: [number, number, number] = [...selectedBox.value.center]
  next[axis] = val
  sceneStore.updateBoxProperties(selectedBox.value.id, { center: next })
}

function updateSizeAxis(axis: 0 | 1 | 2, event: Event): void {
  if (!selectedBox.value) return
  const val = parseFloat((event.target as HTMLInputElement).value)
  if (!Number.isFinite(val)) return
  const next: [number, number, number] = [...selectedBox.value.size]
  next[axis] = Math.max(0.2, val)
  sceneStore.updateBoxProperties(selectedBox.value.id, { size: next })
}

function updateYawDeg(deg: number): void {
  if (!selectedBox.value || !Number.isFinite(deg)) return
  const rad = (deg * Math.PI) / 180
  sceneStore.updateBoxProperties(selectedBox.value.id, { yaw: rad })
}

function onYawInput(event: Event): void {
  const val = parseFloat((event.target as HTMLInputElement).value)
  if (Number.isFinite(val)) {
    updateYawDeg(val)
  }
}

function rotateYawBy(deltaDeg: number): void {
  if (!selectedBox.value) return
  let next = selectedYawDeg.value + deltaDeg
  next = ((((next + 180) % 360) + 360) % 360) - 180
  updateYawDeg(next)
}
</script>

<template>
  <div class="flex flex-col h-full min-h-0">
    <!-- 顶部操作栏 -->
    <div class="px-3 py-2 border-b border-[#2b3445] space-y-2 text-[11px] shrink-0">
      <div class="flex items-center justify-between gap-2">
        <span class="text-[#8b949e]">当前帧标注框 ({{ sceneStore.boxes.length }})</span>
        <div class="flex items-center gap-1.5">
          <button
            type="button"
            :disabled="sceneStore.boxes.length === 0"
            class="px-2 py-1 rounded bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-35 disabled:cursor-not-allowed border border-rose-500/35 text-rose-300 flex items-center gap-1 transition-colors"
            title="一键清空当前帧所有标注框（支持 Ctrl+Z 撤销）"
            @click="sceneStore.clearAllBoxes()"
          >
            <Trash2 class="w-3 h-3" />
            <span>清空全部</span>
          </button>
          <button
            type="button"
            class="px-2 py-1 rounded bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-sky-300 flex items-center gap-1 transition-colors"
            @click="sceneStore.createQuickBox()"
          >
            <Plus class="w-3 h-3" />
            <span>新增框</span>
          </button>
        </div>
      </div>

      <!-- 导入 / 导出工具行 -->
      <div class="grid grid-cols-3 gap-1.5">
        <button
          type="button"
          class="h-7 px-1.5 rounded bg-[#1c2330] hover:bg-[#263042] border border-[#2b3445] text-[#c9d1d9] hover:text-[#e6edf3] flex items-center justify-center gap-1 transition-colors"
          title="导入已有 JSON 或 KITTI .txt 标注文件进行质检修改"
          @click="sceneStore.importAnnotations()"
        >
          <Upload class="w-3 h-3 text-sky-400 shrink-0" />
          <span>导入标注</span>
        </button>
        <button
          type="button"
          :disabled="sceneStore.boxes.length === 0"
          class="h-7 px-1.5 rounded bg-[#1c2330] hover:bg-[#263042] disabled:opacity-40 disabled:cursor-not-allowed border border-[#2b3445] text-[#c9d1d9] hover:text-[#e6edf3] flex items-center justify-center gap-1 transition-colors"
          title="保存当前帧 3D 标注为 JSON 文件"
          @click="sceneStore.exportAnnotations('json')"
        >
          <Download class="w-3 h-3 text-emerald-400 shrink-0" />
          <span>导出 JSON</span>
        </button>
        <button
          type="button"
          :disabled="sceneStore.boxes.length === 0"
          class="h-7 px-1.5 rounded bg-[#1c2330] hover:bg-[#263042] disabled:opacity-40 disabled:cursor-not-allowed border border-[#2b3445] text-[#c9d1d9] hover:text-[#e6edf3] flex items-center justify-center gap-1 transition-colors"
          title="保存当前帧 3D 标注为标准 KITTI .txt 文件"
          @click="sceneStore.exportAnnotations('kitti')"
        >
          <FileText class="w-3 h-3 text-amber-400 shrink-0" />
          <span>导出 KITTI</span>
        </button>
      </div>
    </div>

    <!-- 上半区：标注框列表 -->
    <div class="flex-1 min-h-0 overflow-y-auto p-3 space-y-2">
      <div
        v-if="sceneStore.boxes.length === 0"
        class="h-40 flex flex-col items-center justify-center text-center text-[#8b949e] text-xs gap-2"
      >
        <Box class="w-7 h-7 opacity-40" />
        <p>当前帧暂无 3D 标注框</p>
        <p class="text-[11px] opacity-75">点击上方「新增框」或「一键 AI 标注」</p>
      </div>

      <div
        v-for="box in sceneStore.boxes"
        :key="box.id"
        class="rounded-lg p-2.5 border transition-all cursor-pointer"
        :class="[
          sceneStore.selectedBoxId === box.id
            ? 'bg-sky-500/10 border-sky-400/60 shadow-sm'
            : 'bg-[#1c2330] border-[#2b3445] hover:border-[#3d4a61]',
          box.visible === false ? 'opacity-50' : ''
        ]"
        @click="sceneStore.focusBox(box.id)"
      >
        <div class="flex items-center justify-between gap-2 mb-1.5">
          <div class="flex items-center gap-2 min-w-0">
            <span class="w-2.5 h-2.5 rounded-full shrink-0" :class="categoryDotClass(box.label)" />
            <span class="text-xs font-semibold text-[#e6edf3] truncate">{{ box.label }}</span>
            <span class="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#0d1117] text-[#8b949e]">
              #{{ box.id }}
            </span>
          </div>

          <div class="flex items-center gap-1 shrink-0">
            <button
              type="button"
              class="p-1 rounded hover:bg-[#2b3445] text-[#8b949e] hover:text-sky-300 transition-colors"
              title="聚焦到该目标"
              @click.stop="sceneStore.focusBox(box.id)"
            >
              <Crosshair class="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              class="p-1 rounded hover:bg-[#2b3445] text-[#8b949e] hover:text-[#e6edf3] transition-colors"
              :title="box.visible === false ? '显示标注框' : '隐藏标注框'"
              @click.stop="sceneStore.toggleBoxVisibility(box.id)"
            >
              <EyeOff v-if="box.visible === false" class="w-3.5 h-3.5" />
              <Eye v-else class="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              class="p-1 rounded hover:bg-rose-500/20 text-[#8b949e] hover:text-rose-400 transition-colors"
              title="删除标注框"
              @click.stop="sceneStore.deleteBox(box.id)"
            >
              <Trash2 class="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div class="grid grid-cols-2 gap-x-2 gap-y-1 text-[10px] font-mono text-[#8b949e]">
          <div>
            中心:
            <span class="text-[#c9d1d9]">
              {{ box.center.map((v) => v.toFixed(1)).join(', ') }}
            </span>
          </div>
          <div>
            偏航:
            <span class="text-[#c9d1d9]">{{ formatYaw(box.yaw) }}</span>
          </div>
          <div class="col-span-2">
            尺寸 (L×W×H):
            <span class="text-[#c9d1d9]">
              {{ box.size.map((v) => v.toFixed(2)).join(' × ') }} m
            </span>
          </div>
        </div>
      </div>
    </div>

    <!-- 下半区：选中标注框属性精确编辑面板 -->
    <div
      v-if="selectedBox"
      class="shrink-0 border-t border-[#2b3445] bg-[#131820] p-3 space-y-3 text-xs"
    >
      <div class="flex items-center justify-between">
        <div class="flex items-center gap-1.5 font-semibold text-[#e6edf3]">
          <SlidersHorizontal class="w-3.5 h-3.5 text-sky-400" />
          <span>属性精确编辑</span>
          <span class="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#0d1117] text-sky-300 border border-[#2b3445]">
            #{{ selectedBox.id }}
          </span>
        </div>
        <button
          type="button"
          class="p-1 rounded hover:bg-[#1c2330] text-[#8b949e] hover:text-[#e6edf3] transition-colors"
          title="取消选中"
          @click="sceneStore.selectBox(null)"
        >
          <X class="w-3.5 h-3.5" />
        </button>
      </div>

      <!-- 类别切换 -->
      <div class="space-y-1.5">
        <div class="text-[10px] text-[#8b949e]">目标类别</div>
        <div class="grid grid-cols-2 gap-1.5">
          <button
            v-for="cat in categories"
            :key="cat.value"
            type="button"
            class="h-7 px-2 rounded border text-[11px] flex items-center gap-1.5 transition-colors"
            :class="
              selectedBox.label === cat.value
                ? cat.active
                : 'bg-[#1c2330] border-[#2b3445] text-[#8b949e] hover:text-[#e6edf3]'
            "
            @click="updateLabel(cat.value)"
          >
            <span class="w-2 h-2 rounded-full shrink-0" :class="cat.dot" />
            <span>{{ cat.label }}</span>
          </button>
        </div>
      </div>

      <!-- 中心坐标 X / Y / Z -->
      <div class="space-y-1">
        <div class="text-[10px] text-[#8b949e]">中心坐标 Center (m)</div>
        <div class="grid grid-cols-3 gap-1.5">
          <label class="flex flex-col gap-0.5">
            <span class="text-[10px] font-mono text-rose-400">X</span>
            <input
              type="number"
              step="0.05"
              :value="selectedBox.center[0]"
              class="h-7 px-2 rounded bg-[#0d1117] border border-[#2b3445] focus:border-sky-500 focus:outline-none font-mono text-[11px] text-[#e6edf3]"
              @input="updateCenterAxis(0, $event)"
            />
          </label>
          <label class="flex flex-col gap-0.5">
            <span class="text-[10px] font-mono text-emerald-400">Y</span>
            <input
              type="number"
              step="0.05"
              :value="selectedBox.center[1]"
              class="h-7 px-2 rounded bg-[#0d1117] border border-[#2b3445] focus:border-sky-500 focus:outline-none font-mono text-[11px] text-[#e6edf3]"
              @input="updateCenterAxis(1, $event)"
            />
          </label>
          <label class="flex flex-col gap-0.5">
            <span class="text-[10px] font-mono text-sky-400">Z</span>
            <input
              type="number"
              step="0.05"
              :value="selectedBox.center[2]"
              class="h-7 px-2 rounded bg-[#0d1117] border border-[#2b3445] focus:border-sky-500 focus:outline-none font-mono text-[11px] text-[#e6edf3]"
              @input="updateCenterAxis(2, $event)"
            />
          </label>
        </div>
      </div>

      <!-- 尺寸 L / W / H -->
      <div class="space-y-1">
        <div class="text-[10px] text-[#8b949e]">尺寸 Size (m)</div>
        <div class="grid grid-cols-3 gap-1.5">
          <label class="flex flex-col gap-0.5">
            <span class="text-[10px] font-mono text-[#8b949e]">长 L</span>
            <input
              type="number"
              min="0.2"
              step="0.05"
              :value="selectedBox.size[0]"
              class="h-7 px-2 rounded bg-[#0d1117] border border-[#2b3445] focus:border-sky-500 focus:outline-none font-mono text-[11px] text-[#e6edf3]"
              @input="updateSizeAxis(0, $event)"
            />
          </label>
          <label class="flex flex-col gap-0.5">
            <span class="text-[10px] font-mono text-[#8b949e]">宽 W</span>
            <input
              type="number"
              min="0.2"
              step="0.05"
              :value="selectedBox.size[1]"
              class="h-7 px-2 rounded bg-[#0d1117] border border-[#2b3445] focus:border-sky-500 focus:outline-none font-mono text-[11px] text-[#e6edf3]"
              @input="updateSizeAxis(1, $event)"
            />
          </label>
          <label class="flex flex-col gap-0.5">
            <span class="text-[10px] font-mono text-[#8b949e]">高 H</span>
            <input
              type="number"
              min="0.2"
              step="0.05"
              :value="selectedBox.size[2]"
              class="h-7 px-2 rounded bg-[#0d1117] border border-[#2b3445] focus:border-sky-500 focus:outline-none font-mono text-[11px] text-[#e6edf3]"
              @input="updateSizeAxis(2, $event)"
            />
          </label>
        </div>
      </div>

      <!-- 偏航角 Yaw (角度制微调 + 滑块 + 快捷旋转) -->
      <div class="space-y-1.5">
        <div class="flex items-center justify-between text-[10px]">
          <span class="text-[#8b949e]">偏航角 Yaw (°)</span>
          <div class="flex items-center gap-1">
            <button
              type="button"
              class="px-1.5 py-0.5 rounded bg-[#1c2330] hover:bg-[#263042] border border-[#2b3445] font-mono text-[10px] text-[#c9d1d9]"
              @click="rotateYawBy(-90)"
            >
              -90°
            </button>
            <button
              type="button"
              class="px-1.5 py-0.5 rounded bg-[#1c2330] hover:bg-[#263042] border border-[#2b3445] font-mono text-[10px] text-[#c9d1d9]"
              @click="updateYawDeg(0)"
            >
              0°
            </button>
            <button
              type="button"
              class="px-1.5 py-0.5 rounded bg-[#1c2330] hover:bg-[#263042] border border-[#2b3445] font-mono text-[10px] text-[#c9d1d9]"
              @click="rotateYawBy(90)"
            >
              +90°
            </button>
            <button
              type="button"
              class="px-1.5 py-0.5 rounded bg-[#1c2330] hover:bg-[#263042] border border-[#2b3445] font-mono text-[10px] text-[#c9d1d9]"
              @click="rotateYawBy(180)"
            >
              180°
            </button>
          </div>
        </div>
        <div class="flex items-center gap-2">
          <input
            type="range"
            min="-180"
            max="180"
            step="0.5"
            :value="selectedYawDeg"
            class="flex-1 accent-sky-400 cursor-pointer"
            @input="onYawInput"
          />
          <input
            type="number"
            min="-180"
            max="180"
            step="1"
            :value="selectedYawDeg"
            class="w-16 h-7 px-1.5 rounded bg-[#0d1117] border border-[#2b3445] focus:border-sky-500 focus:outline-none font-mono text-[11px] text-[#e6edf3] text-right"
            @input="onYawInput"
          />
        </div>
      </div>
    </div>
  </div>
</template>
