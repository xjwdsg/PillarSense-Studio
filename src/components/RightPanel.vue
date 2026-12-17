<script setup lang="ts">
import { ref } from 'vue'
import { MessageSquare, Boxes } from 'lucide-vue-next'
import AgentPanel from './AgentPanel.vue'
import AnnotationsPanel from './AnnotationsPanel.vue'
import { useSceneStore } from '@/stores/useSceneStore'

defineProps<{
  open: boolean
}>()

const sceneStore = useSceneStore()
const activeTab = ref<'agent' | 'annotations'>('agent')
</script>

<template>
  <aside
    v-show="open"
    class="w-[360px] shrink-0 h-full bg-[#161b22] border-l border-[#2b3445] flex flex-col overflow-hidden"
  >
    <!-- Tab 切换头 -->
    <div class="h-10 shrink-0 grid grid-cols-2 border-b border-[#2b3445] bg-[#131820] text-xs">
      <button
        type="button"
        class="flex items-center justify-center gap-1.5 font-medium border-b-2 transition-colors"
        :class="
          activeTab === 'agent'
            ? 'border-sky-400 text-sky-300 bg-[#161b22]'
            : 'border-transparent text-[#8b949e] hover:text-[#e6edf3]'
        "
        @click="activeTab = 'agent'"
      >
        <MessageSquare class="w-3.5 h-3.5" />
        <span>AI Agent 对话</span>
      </button>

      <button
        type="button"
        class="flex items-center justify-center gap-1.5 font-medium border-b-2 transition-colors"
        :class="
          activeTab === 'annotations'
            ? 'border-sky-400 text-sky-300 bg-[#161b22]'
            : 'border-transparent text-[#8b949e] hover:text-[#e6edf3]'
        "
        @click="activeTab = 'annotations'"
      >
        <Boxes class="w-3.5 h-3.5" />
        <span>标注对象</span>
        <span
          class="px-1.5 py-0.2 rounded-full text-[10px] font-mono bg-[#0d1117] border border-[#2b3445] text-[#c9d1d9]"
        >
          {{ sceneStore.boxes.length }}
        </span>
      </button>
    </div>

    <!-- 内容区 -->
    <div class="flex-1 min-h-0 overflow-hidden">
      <AgentPanel v-show="activeTab === 'agent'" />
      <AnnotationsPanel v-show="activeTab === 'annotations'" />
    </div>
  </aside>
</template>
