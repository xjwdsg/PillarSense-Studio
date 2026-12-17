<script setup lang="ts">
import {
  FolderOpen,
  FolderKanban,
  Sparkles,
  Wand2,
  Loader2,
  Eye,
  Compass,
  RotateCcw,
  PanelRightClose,
  PanelRightOpen,
  Radar
} from 'lucide-vue-next'
import { useSceneStore } from '@/stores/useSceneStore'
import type { ColorMode } from '@/types/lidar'

defineProps<{
  panelOpen: boolean
}>()

defineEmits<{
  (e: 'toggle-panel'): void
}>()

const sceneStore = useSceneStore()

const colorModes: { value: ColorMode; label: string }[] = [
  { value: 'height', label: '高度' },
  { value: 'intensity', label: '强度' },
  { value: 'solid', label: '单色' }
]

function onPointSizeInput(event: Event): void {
  const target = event.target as HTMLInputElement
  sceneStore.setPointSize(parseFloat(target.value))
}
</script>

<template>
  <header
    class="h-12 shrink-0 bg-[#161b22] border-b border-[#2b3445] px-3 flex items-center justify-between gap-2 text-xs"
  >
    <!-- 左侧：Logo + 文件与演示场景操作 -->
    <div class="flex items-center gap-2 min-w-0">
      <div class="flex items-center gap-2 pr-2 border-r border-[#2b3445]">
        <div
          class="w-7 h-7 rounded bg-sky-500/15 border border-sky-400/40 flex items-center justify-center text-sky-400"
        >
          <Radar class="w-4 h-4" />
        </div>
        <div class="leading-tight hidden xl:block">
          <div class="font-semibold text-[#e6edf3] tracking-tight">PillarSense Studio</div>
          <div class="text-[10px] text-[#8b949e] font-mono">3D Inspection &amp; Annotation</div>
        </div>
      </div>

      <button
        type="button"
        class="h-8 px-2.5 rounded bg-[#1c2330] hover:bg-[#263042] border border-[#2b3445] text-[#e6edf3] flex items-center gap-1.5 transition-colors"
        title="打开本地 .pcd、KITTI .bin 或 NumPy .npy 点云文件"
        @click="sceneStore.openLocalPointCloud()"
      >
        <FolderOpen class="w-3.5 h-3.5 text-sky-400" />
        <span>打开点云</span>
      </button>

      <button
        type="button"
        class="h-8 px-2.5 rounded bg-[#1c2330] hover:bg-[#263042] border border-[#2b3445] text-[#e6edf3] flex items-center gap-1.5 transition-colors"
        title="批量导入包含多帧 .pcd / .bin / .npy 的文件夹并启用底部帧时间轴"
        @click="sceneStore.openPointCloudFolder()"
      >
        <FolderKanban class="w-3.5 h-3.5 text-amber-400" />
        <span>打开文件夹</span>
      </button>

      <button
        type="button"
        class="h-8 px-2.5 rounded bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-sky-300 flex items-center gap-1.5 transition-colors"
        title="加载内置实测激光雷达示例点云 (SUSTech_000950.pcd)"
        @click="sceneStore.loadDemoScene()"
      >
        <Sparkles class="w-3.5 h-3.5" />
        <span>加载演示点云</span>
      </button>

      <button
        type="button"
        :disabled="sceneStore.isDetecting || sceneStore.pointCount === 0"
        class="h-8 px-2.5 rounded bg-emerald-500/15 hover:bg-emerald-500/25 disabled:opacity-40 disabled:cursor-not-allowed border border-emerald-500/40 text-emerald-300 flex items-center gap-1.5 transition-colors"
        title="将当前点云 Float32 二进制流发送至本地 Spring Boot 后端自动生成 3D 标注框"
        @click="sceneStore.runAutoDetect()"
      >
        <Loader2 v-if="sceneStore.isDetecting" class="w-3.5 h-3.5 animate-spin" />
        <Wand2 v-else class="w-3.5 h-3.5" />
        <span>{{ sceneStore.isDetecting ? '检测中...' : '一键 AI 标注' }}</span>
      </button>
    </div>

    <!-- 中间：着色模式 + 点大小 + 快捷视角 -->
    <div class="flex items-center gap-3">
      <!-- 着色模式 -->
      <div class="flex items-center gap-1.5">
        <span class="text-[#8b949e] hidden lg:inline">着色</span>
        <div class="flex rounded bg-[#0d1117] p-0.5 border border-[#2b3445]">
          <button
            v-for="mode in colorModes"
            :key="mode.value"
            type="button"
            class="px-2.5 py-1 rounded text-[11px] font-medium transition-colors"
            :class="
              sceneStore.colorMode === mode.value
                ? 'bg-sky-500 text-slate-950'
                : 'text-[#8b949e] hover:text-[#e6edf3]'
            "
            @click="sceneStore.setColorMode(mode.value)"
          >
            {{ mode.label }}
          </button>
        </div>
      </div>

      <div class="h-5 w-px bg-[#2b3445]" />

      <!-- 点大小滑块 -->
      <div class="flex items-center gap-2">
        <span class="text-[#8b949e] hidden lg:inline">点大小</span>
        <input
          type="range"
          min="0.03"
          max="0.25"
          step="0.01"
          :value="sceneStore.pointSize"
          class="w-20 accent-sky-400 cursor-pointer"
          @input="onPointSizeInput"
        />
        <span class="font-mono text-[11px] text-[#e6edf3] w-8 text-right">
          {{ sceneStore.pointSize.toFixed(2) }}
        </span>
      </div>

      <div class="h-5 w-px bg-[#2b3445]" />

      <!-- 视角切换 -->
      <div class="flex items-center gap-1">
        <button
          type="button"
          class="h-7 px-2 rounded border text-[11px] flex items-center gap-1 transition-colors"
          :class="
            sceneStore.cameraView === 'perspective'
              ? 'bg-[#263042] border-sky-500/50 text-sky-300'
              : 'bg-[#1c2330] border-[#2b3445] text-[#8b949e] hover:text-[#e6edf3]'
          "
          title="自由透视视角"
          @click="sceneStore.setCameraView('perspective')"
        >
          <Compass class="w-3.5 h-3.5" />
          <span>透视</span>
        </button>

        <button
          type="button"
          class="h-7 px-2 rounded border text-[11px] flex items-center gap-1 transition-colors"
          :class="
            sceneStore.cameraView === 'bev'
              ? 'bg-[#263042] border-sky-500/50 text-sky-300'
              : 'bg-[#1c2330] border-[#2b3445] text-[#8b949e] hover:text-[#e6edf3]'
          "
          title="俯视图（Bird's Eye View）"
          @click="sceneStore.setCameraView('bev')"
        >
          <Eye class="w-3.5 h-3.5" />
          <span>俯视 BEV</span>
        </button>

        <button
          type="button"
          class="h-7 px-2 rounded bg-[#1c2330] hover:bg-[#263042] border border-[#2b3445] text-[#8b949e] hover:text-[#e6edf3] flex items-center gap-1 transition-colors"
          title="重置默认视角"
          @click="sceneStore.setCameraView('reset')"
        >
          <RotateCcw class="w-3.5 h-3.5" />
          <span class="hidden lg:inline">重置</span>
        </button>
      </div>
    </div>

    <!-- 右侧：Java 后端连接状态徽章 + 侧栏折叠按钮 -->
    <div class="flex items-center gap-2 shrink-0">
      <div
        class="h-7 px-2.5 rounded-full border flex items-center gap-1.5 text-[11px] font-medium"
        :class="
          sceneStore.backendStatus.connected
            ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300'
            : sceneStore.backendStatus.mode === 'java'
              ? 'bg-sky-500/10 border-sky-500/40 text-sky-300'
              : 'bg-amber-500/10 border-amber-500/35 text-amber-300'
        "
        :title="sceneStore.backendStatus.message"
      >
        <span
          class="w-2 h-2 rounded-full"
          :class="
            sceneStore.backendStatus.connected
              ? 'bg-emerald-400'
              : sceneStore.backendStatus.mode === 'java'
                ? 'bg-sky-400 animate-pulse'
                : 'bg-amber-400'
          "
        />
        <span>{{
          sceneStore.backendStatus.connected
            ? 'Java 后端已连接'
            : sceneStore.backendStatus.mode === 'java'
              ? '启动后端中...'
              : 'Mock 模式'
        }}</span>
      </div>

      <button
        type="button"
        class="h-8 w-8 rounded bg-[#1c2330] hover:bg-[#263042] border border-[#2b3445] text-[#8b949e] hover:text-[#e6edf3] flex items-center justify-center transition-colors"
        :title="panelOpen ? '折叠右侧面板' : '展开右侧面板'"
        @click="$emit('toggle-panel')"
      >
        <PanelRightClose v-if="panelOpen" class="w-4 h-4" />
        <PanelRightOpen v-else class="w-4 h-4" />
      </button>
    </div>
  </header>
</template>
