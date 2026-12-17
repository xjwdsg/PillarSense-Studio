<script setup lang="ts">
import { onMounted, ref } from 'vue'
import TopBar from '@/components/TopBar.vue'
import Viewport3D from '@/components/Viewport3D.vue'
import TimelineBar from '@/components/TimelineBar.vue'
import RightPanel from '@/components/RightPanel.vue'
import { useSceneStore } from '@/stores/useSceneStore'

const panelOpen = ref(true)
const sceneStore = useSceneStore()

onMounted(() => {
  sceneStore.syncBackendStatus()
})
</script>

<template>
  <div class="w-screen h-screen overflow-hidden flex flex-col bg-[#0d1117] text-[#e6edf3]">
    <TopBar :panel-open="panelOpen" @toggle-panel="panelOpen = !panelOpen" />
    <main class="flex-1 min-h-0 flex overflow-hidden">
      <div class="flex-1 min-w-0 h-full flex flex-col overflow-hidden">
        <Viewport3D />
        <TimelineBar />
      </div>
      <RightPanel :open="panelOpen" />
    </main>
  </div>
</template>
