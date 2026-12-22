<script setup lang="ts">
import { ref, watch } from 'vue'

const props = withDefaults(defineProps<{ ready: boolean; contentMotion?: boolean }>(), { contentMotion: true })
const resolved = ref(false)

// Reveal as soon as data is ready, even mid route transition: waiting for the
// page to settle first only makes a fast response look slow. Latched after the
// first success, so later refreshes preserve the visible cards.
watch(() => props.ready, (ready) => {
  if (ready) resolved.value = true
}, { immediate: true })
</script>

<template>
  <div class="async-data-boundary" :data-resolved="resolved">
    <Transition name="async-data" mode="out-in" appear>
      <div v-if="resolved" key="ready" class="async-data-content"
        :class="{ 'async-data-content--instant': !contentMotion }"><slot /></div>
      <div v-else key="pending" class="async-data-placeholder" aria-busy="true"><slot name="loading" /></div>
    </Transition>
  </div>
</template>
