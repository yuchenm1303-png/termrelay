<script setup lang="ts">
// Structured backend logs with level / component / keyword filters.
import { onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import OpsTabs from '../components/OpsTabs.vue'
import { api, getErrorMessage } from '../core/api'
import { OPS_RANGES, formatOpsTime, type OpsRange, type Paged } from '../core/ops'
import '../styles/console-table.css'

interface SystemLog {
  id: number
  created_at: string
  host?: string
  level: string
  component?: string
  message: string
  request_id?: string
  user_id?: number | null
  platform?: string
  model?: string
  extra?: Record<string, unknown> | null
}

const PAGE_SIZE = 50
const LEVELS = ['debug', 'info', 'warn', 'error'] as const
const { t, locale } = useI18n()

const range = ref<OpsRange>('1h')
const level = ref('')
const component = ref('')
const query = ref('')
const items = ref<SystemLog[]>([])
const total = ref(0)
const page = ref(1)
const pages = ref(1)
const loading = ref(false)
const error = ref('')
const expanded = ref<Set<number>>(new Set())

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const params: Record<string, string | number> = { page: page.value, page_size: PAGE_SIZE, time_range: range.value }
    if (level.value) params.level = level.value
    if (component.value.trim()) params.component = component.value.trim()
    if (query.value.trim()) params.q = query.value.trim()
    const { data } = await api.get<Paged<SystemLog>>('/admin/ops/system-logs', { params })
    items.value = Array.isArray(data?.items) ? data.items : []
    total.value = Number(data?.total || 0)
    pages.value = Math.max(1, Number(data?.pages || 1))
    expanded.value = new Set()
  } catch (caught) {
    items.value = []
    error.value = getErrorMessage(caught)
  } finally {
    loading.value = false
  }
}

function applyFilters(): void {
  page.value = 1
  void load()
}

function goPage(next: number): void {
  if (next < 1 || next > pages.value) return
  page.value = next
  void load()
}

function hasDetails(log: SystemLog): boolean {
  return Boolean(log.request_id || log.host || log.user_id || log.model || (log.extra && Object.keys(log.extra).length))
}

function toggle(log: SystemLog): void {
  const next = new Set(expanded.value)
  if (next.has(log.id)) next.delete(log.id)
  else next.add(log.id)
  expanded.value = next
}

function details(log: SystemLog): string {
  const meta: Record<string, unknown> = {}
  if (log.request_id) meta.request_id = log.request_id
  if (log.host) meta.host = log.host
  if (log.user_id) meta.user_id = log.user_id
  if (log.platform) meta.platform = log.platform
  if (log.model) meta.model = log.model
  return JSON.stringify({ ...meta, ...(log.extra || {}) }, null, 2)
}

onMounted(() => { void load() })
</script>

<template>
  <section class="workspace-page ct-page ops-logs-page">
    <header class="ct-heading">
      <div>
        <div class="ct-eyebrow"><i></i><span>LOGS</span></div>
        <h1>{{ t('opsCenter.logs.title') }}</h1>
        <p>{{ t('opsCenter.logs.lead') }}</p>
      </div>
    </header>
    <OpsTabs />

    <form class="ct-filters" @submit.prevent="applyFilters">
      <label class="ct-field">
        <span>{{ t('opsCenter.range.label') }}</span>
        <select v-model="range">
          <option v-for="item in OPS_RANGES" :key="item" :value="item">{{ t(`opsCenter.range.${item}`) }}</option>
        </select>
      </label>
      <label class="ct-field">
        <span>{{ t('opsCenter.logs.level') }}</span>
        <select v-model="level">
          <option value="">{{ t('opsCenter.logs.allLevels') }}</option>
          <option v-for="item in LEVELS" :key="item" :value="item">{{ item }}</option>
        </select>
      </label>
      <label class="ct-field">
        <span>{{ t('opsCenter.logs.component') }}</span>
        <input v-model="component" type="text" :placeholder="t('opsCenter.logs.componentPlaceholder')" />
      </label>
      <label class="ct-field ct-field--wide">
        <span>{{ t('opsCenter.logs.search') }}</span>
        <input v-model="query" type="search" :placeholder="t('opsCenter.logs.searchPlaceholder')" />
      </label>
      <div class="ct-filter-actions">
        <button type="submit" class="ct-button primary">{{ t('common.query') }}</button>
      </div>
    </form>

    <p v-if="error" class="ct-error ct-notice" role="alert">{{ error }}</p>

    <div class="ct-table-wrap">
      <table class="ct-table">
        <thead>
          <tr>
            <th>{{ t('opsCenter.logs.columns.time') }}</th>
            <th>{{ t('opsCenter.logs.columns.level') }}</th>
            <th>{{ t('opsCenter.logs.columns.component') }}</th>
            <th>{{ t('opsCenter.logs.columns.message') }}</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <template v-for="log in items" :key="log.id">
            <tr>
              <td class="mono ops-nowrap">{{ formatOpsTime(log.created_at, locale) }}</td>
              <td><span class="ct-badge" :class="`lvl-${log.level}`">{{ log.level }}</span></td>
              <td class="mono">{{ log.component || '—' }}</td>
              <td class="ops-message">{{ log.message }}</td>
              <td>
                <button
                  v-if="hasDetails(log)"
                  type="button"
                  class="ct-button small"
                  :aria-expanded="expanded.has(log.id)"
                  @click="toggle(log)"
                >{{ t('opsCenter.logs.details') }}</button>
              </td>
            </tr>
            <tr v-if="expanded.has(log.id)" class="ops-detail-row">
              <td colspan="5"><pre class="ops-pre">{{ details(log) }}</pre></td>
            </tr>
          </template>
          <tr v-if="!loading && !items.length"><td colspan="5" class="ct-empty">{{ t('opsCenter.logs.empty') }}</td></tr>
        </tbody>
      </table>
    </div>
    <div class="ct-pager">
      <span>{{ t('common.pager', { total, page, pages }) }}</span>
      <div class="ct-row-actions">
        <button type="button" class="ct-button" :disabled="loading || page <= 1" @click="goPage(page - 1)">{{ t('common.prev') }}</button>
        <button type="button" class="ct-button" :disabled="loading || page >= pages" @click="goPage(page + 1)">{{ t('common.next') }}</button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.ops-nowrap { white-space: nowrap; }
.ops-message { max-width: 560px; overflow-wrap: anywhere; }
.ct-badge.lvl-error { color: var(--ct-bad); }
.ct-badge.lvl-warn { color: #d89614; }
.ops-detail-row td { background: var(--ct-bg-soft); }
.ops-pre { max-height: 280px; overflow: auto; margin: 0; font-size: .72rem; white-space: pre-wrap; word-break: break-all; }
</style>
