<script setup lang="ts">
// Links between the operations overview and its detail pages.
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'

const { t } = useI18n()
const route = useRoute()

const tabs = [
  { key: 'overview', to: '/admin/ops' },
  { key: 'realtime', to: '/admin/ops/realtime' },
  { key: 'errors', to: '/admin/ops/errors' },
  { key: 'alerts', to: '/admin/ops/alerts' },
  { key: 'logs', to: '/admin/ops/logs' },
]
</script>

<template>
  <nav class="ops-tabs" :aria-label="t('opsCenter.tabs.label')">
    <RouterLink
      v-for="tab in tabs"
      :key="tab.key"
      :to="tab.to"
      class="ops-tab"
      :class="{ active: route.path === tab.to }"
      :aria-current="route.path === tab.to ? 'page' : undefined"
    >{{ t(`opsCenter.tabs.${tab.key}`) }}</RouterLink>
  </nav>
</template>

<style scoped>
.ops-tabs { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 16px; padding: 4px; width: fit-content; max-width: 100%; border: 1px solid var(--ct-border, rgba(127, 127, 127, .25)); border-radius: 10px; }
.ops-tab { padding: 6px 14px; border-radius: 7px; color: var(--ct-muted, inherit); font-size: .78rem; font-weight: 600; text-decoration: none; }
.ops-tab:hover { color: var(--ct-text, inherit); }
.ops-tab.active { background: var(--ct-text, #222); color: var(--ct-bg, #fff); }
</style>
