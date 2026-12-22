<script setup lang="ts">
import { computed, ref } from 'vue'
import { RouterView, useRoute } from 'vue-router'
import HomeAccountMenu from './smirel/components/HomeAccountMenu.vue'
import StepUpDialog from './smirel/components/StepUpDialog.vue'
import WorkspaceShell from './smirel/components/WorkspaceShell.vue'

const route = useRoute()
const useWorkspace = computed(() => route.meta.shell === 'workspace')
const shell = ref<InstanceType<typeof WorkspaceShell> | null>(null)

function onWorkspaceBeforeEnter() { shell.value?.resetScroll() }
</script>

<template>
  <RouterView v-slot="{ Component }">
    <template v-if="useWorkspace">
      <WorkspaceShell ref="shell">
        <Transition name="workspace-route" mode="out-in" @before-enter="onWorkspaceBeforeEnter">
          <div :key="route.path" class="workspace-route-stage" :class="{ 'workspace-route-stage--keys': route.path === '/keys' }">
            <component :is="Component" />
          </div>
        </Transition>
      </WorkspaceShell>
      <Teleport to=".workspace-topbar-actions">
        <HomeAccountMenu variant="workspace" />
      </Teleport>
    </template>
    <Transition v-else name="app-route" mode="out-in">
      <component :is="Component" :key="route.path" />
    </Transition>
  </RouterView>
  <StepUpDialog />
</template>
