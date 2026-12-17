<script setup lang="ts">
import { computed } from 'vue'
import {
  SkipBack,
  SkipForward,
  Play,
  Pause,
  Copy,
  Film
} from 'lucide-vue-next'
import { useSceneStore } from '@/stores/useSceneStore'

const sceneStore = useSceneStore()

const speedOptions = [2, 4, 8]

const frameLabel = computed(() => {
  const total = sceneStore.totalFrames
  const cur = sceneStore.currentFrameIndex + 1
  const pad = String(total).length
  return `${String(cur).padStart(pad, '0')} / ${total}`
})

function onSliderInput(event: Event): void {
  const idx = parseInt((event.target as HTMLInputElement).value, 10)
  if (Number.isFinite(idx)) {
    sceneStore.stopPlayback()
    void sceneStore.goToFrame(idx, false)
  }
}

function cycleSpeed(): void {
  const idx = speedOptions.indexOf(sceneStore.playbackFps)
  const next = speedOptions[(idx + 1) % speedOptions.length]
  sceneStore.setPlaybackFps(next)
}
</script>

<template>
  <footer
    v-if="sceneStore.totalFrames > 0"
    class="h-11 shrink-0 bg-[#161b22] border-t border-[#2b3445] px-3 flex items-center gap-3 text-xs select-none"
  >
    <!-- 左侧：播放控制（上一帧 / 播放暂停 / 下一帧 / 帧率） -->
    <div class="flex items-center gap-1 shrink-0">
      <button
        type="button"
        :disabled="!sceneStore.hasPrevFrame || sceneStore.isLoadingFrame"
        class="h-7 w-7 rounded bg-[#1c2330] hover:bg-[#263042] disabled:opacity-35 disabled:cursor-not-allowed border border-[#2b3445] text-[#c9d1d9] hover:text-[#e6edf3] flex items-center justify-center transition-colors"
        title="上一帧 (←)"
        @click="sceneStore.prevFrame()"
      >
        <SkipBack class="w-3.5 h-3.5" />
      </button>

      <button
        type="button"
        :disabled="sceneStore.totalFrames <= 1"
        class="h-7 w-8 rounded border flex items-center justify-center transition-colors"
        :class="
          sceneStore.isPlaying
            ? 'bg-sky-500 border-sky-400 text-slate-950'
            : 'bg-sky-500/15 hover:bg-sky-500/25 border-sky-500/40 text-sky-300'
        "
        :title="sceneStore.isPlaying ? '暂停播放 (Space)' : '自动播放 (Space)'"
        @click="sceneStore.togglePlayback()"
      >
        <Pause v-if="sceneStore.isPlaying" class="w-3.5 h-3.5" />
        <Play v-else class="w-3.5 h-3.5" />
      </button>

      <button
        type="button"
        :disabled="!sceneStore.hasNextFrame || sceneStore.isLoadingFrame"
        class="h-7 w-7 rounded bg-[#1c2330] hover:bg-[#263042] disabled:opacity-35 disabled:cursor-not-allowed border border-[#2b3445] text-[#c9d1d9] hover:text-[#e6edf3] flex items-center justify-center transition-colors"
        title="下一帧 (→)"
        @click="sceneStore.nextFrame()"
      >
        <SkipForward class="w-3.5 h-3.5" />
      </button>

      <button
        type="button"
        class="h-7 px-2 rounded bg-[#1c2330] hover:bg-[#263042] border border-[#2b3445] font-mono text-[10px] text-[#8b949e] hover:text-[#e6edf3] transition-colors"
        title="点击切换播放速度"
        @click="cycleSpeed"
      >
        {{ sceneStore.playbackFps }} FPS
      </button>
    </div>

    <div class="h-5 w-px bg-[#2b3445] shrink-0" />

    <!-- 中间：帧号 + 进度条 + 已标注统计 -->
    <div class="flex-1 min-w-0 flex items-center gap-3">
      <div class="flex items-center gap-1.5 shrink-0">
        <Film class="w-3.5 h-3.5 text-sky-400" />
        <span class="font-mono text-[11px] font-medium text-[#e6edf3]">{{ frameLabel }}</span>
      </div>

      <input
        type="range"
        min="0"
        :max="Math.max(0, sceneStore.totalFrames - 1)"
        step="1"
        :value="sceneStore.currentFrameIndex"
        class="flex-1 accent-sky-400 cursor-pointer"
        @input="onSliderInput"
      />

      <span
        class="hidden lg:inline-block font-mono text-[10px] text-[#8b949e] shrink-0"
        title="当前序列中已缓存标注框的帧数"
      >
        已标 {{ sceneStore.annotatedFrameCount }}/{{ sceneStore.totalFrames }} 帧
      </span>
    </div>

    <div class="h-5 w-px bg-[#2b3445] shrink-0" />

    <!-- 右侧：一键复制上一帧标注 -->
    <button
      type="button"
      :disabled="!sceneStore.hasPrevFrame || sceneStore.prevFrameBoxCount === 0"
      class="h-7 px-2.5 rounded bg-amber-500/15 hover:bg-amber-500/25 disabled:opacity-35 disabled:cursor-not-allowed border border-amber-500/40 text-amber-300 text-[11px] flex items-center gap-1.5 shrink-0 transition-colors"
      title="将上一帧缓存的 3D 标注框复制到当前帧，方便连续帧快速微调"
      @click="sceneStore.copyPrevFrameBoxes()"
    >
      <Copy class="w-3.5 h-3.5" />
      <span>复制上一帧标注</span>
      <span
        v-if="sceneStore.prevFrameBoxCount > 0"
        class="px-1 py-0.2 rounded bg-amber-500/20 font-mono text-[10px]"
      >
        {{ sceneStore.prevFrameBoxCount }}
      </span>
    </button>
  </footer>
</template>
