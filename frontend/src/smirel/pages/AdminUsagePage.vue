<script setup lang="ts">
// Platform-wide usage records for administrators.
// GET /admin/usage (paginated list) and GET /admin/usage/stats (same filters).
import { useI18n } from 'vue-i18n'
import { computed, onMounted, ref } from 'vue'
import UiDialog from '../components/ui/UiDialog.vue'
import { api, getErrorMessage } from '../core/api'
import { usageEndpoint, usageTotalTokens } from '../core/usage'
import { resolveUserInput } from '../core/admin-users'
import '../styles/console-table.css'

const { t, locale } = useI18n()

type Named = { id: number; name?: string; email?: string; username?: string }

export type AdminUsageRecord = {
  id: number
  created_at: string
  user_id: number
  api_key_id: number
  account_id: number
  request_id: string
  model: string
  upstream_model?: string
  model_mapping_chain?: string
  request_type?: string
  stream?: boolean
  inbound_endpoint?: string
  upstream_endpoint?: string
  input_tokens: number
  output_tokens: number
  cache_creation_tokens: number
  cache_read_tokens: number
  total_cost: number
  actual_cost: number
  account_stats_cost?: number
  rate_multiplier?: number
  duration_ms?: number | null
  first_token_ms?: number | null
  ip_address?: string
  user_agent?: string | null
  billing_mode?: string
  status?: string
  error_type?: string | null
  user?: Named
  api_key?: Named
  group?: Named
  account?: Named
}

type UsageStats = {
  total_requests: number
  total_tokens: number
  total_cost: number
  total_actual_cost: number
  total_account_cost?: number
  average_duration_ms: number
}

type Paged<T> = { items: T[]; total: number; page: number; page_size: number; pages: number }

const PAGE_SIZE = 50

const records = ref<AdminUsageRecord[]>([])
const stats = ref<UsageStats | null>(null)
const total = ref(0)
const page = ref(1)
const pages = ref(1)
const loading = ref(false)
const error = ref('')

function isoDay(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}
const today = new Date()
const weekAgo = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6)

const userQuery = ref('')
const model = ref('')
const requestId = ref('')
const requestType = ref('')
const startDate = ref(isoDay(weekAgo))
const endDate = ref(isoDay(today))
const resolvedUserId = ref<number | null>(null)

const selected = ref<AdminUsageRecord | null>(null)

const requestTypeLabels = computed<Record<string, string>>(() => ({
  sync: t('usageAdmin.types.sync'),
  stream: t('usageAdmin.types.stream'),
  ws_v2: 'WebSocket',
  live: 'Live',
  cyber: t('usageAdmin.types.cyber'),
  unknown: t('usageAdmin.types.unknown'),
}))

const timezone = (() => {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || '' } catch { return '' }
})()

const filterParams = computed(() => {
  const params: Record<string, string | number> = {}
  if (resolvedUserId.value) params.user_id = resolvedUserId.value
  if (model.value.trim()) params.model = model.value.trim()
  if (requestId.value.trim()) params.request_id = requestId.value.trim()
  if (requestType.value) params.request_type = requestType.value
  if (startDate.value) params.start_date = startDate.value
  if (endDate.value) params.end_date = endDate.value
  if (timezone) params.timezone = timezone
  return params
})

async function resolveUser(): Promise<boolean> {
  const result = await resolveUserInput(userQuery.value)
  if (!result.ok) {
    error.value = result.message
    resolvedUserId.value = null
    return false
  }
  resolvedUserId.value = result.id
  return true
}

async function load(withStats = true): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const listing = api.get<Paged<AdminUsageRecord>>('/admin/usage', {
      params: { ...filterParams.value, page: page.value, page_size: PAGE_SIZE },
    })
    const summary = withStats ? api.get<UsageStats>('/admin/usage/stats', { params: filterParams.value }) : null
    const { data } = await listing
    records.value = Array.isArray(data?.items) ? data.items : []
    total.value = Number(data?.total || 0)
    pages.value = Math.max(1, Number(data?.pages || 1))
    if (summary) stats.value = (await summary).data || null
  } catch (caught) {
    error.value = getErrorMessage(caught)
    records.value = []
  } finally {
    loading.value = false
  }
}

async function applyFilters(): Promise<void> {
  page.value = 1
  error.value = ''
  try {
    if (!(await resolveUser())) {
      records.value = []
      stats.value = null
      return
    }
  } catch (caught) {
    error.value = getErrorMessage(caught)
    return
  }
  await load()
}

function resetFilters(): void {
  userQuery.value = ''
  model.value = ''
  requestId.value = ''
  requestType.value = ''
  startDate.value = isoDay(weekAgo)
  endDate.value = isoDay(today)
  void applyFilters()
}

function goTo(next: number): void {
  if (next < 1 || next > pages.value || next === page.value) return
  page.value = next
  void load(false)
}

function formatTime(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(locale.value, { hour12: false })
}

function formatTokens(value: number): string {
  if (!Number.isFinite(value)) return '0'
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`
  if (value >= 10_000) return `${(value / 1000).toFixed(1)}K`
  return value.toLocaleString('en-US')
}

function formatCost(value?: number | null): string {
  const amount = Number(value || 0)
  return `$${amount.toFixed(amount >= 100 ? 2 : 4)}`
}

function formatMs(value?: number | null): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return value >= 1000 ? `${(value / 1000).toFixed(2)} s` : `${Math.round(value)} ms`
}

function typeLabel(record: AdminUsageRecord): string {
  const key = record.request_type || (record.stream ? 'stream' : 'sync')
  return requestTypeLabels.value[key] || key
}

// Status is success, failed or canceled (service.UsageLog.Status); empty on legacy rows.
function statusClass(record: AdminUsageRecord): string {
  if (record.status === 'failed') return 'bad'
  if (record.status === 'canceled') return 'warn'
  return 'info'
}

onMounted(() => { void load() })
</script>

<template>
  <section class="workspace-page ct-page admin-usage-page">
    <header class="ct-heading">
      <div>
        <div class="ct-eyebrow"><i></i><span>USAGE RECORDS</span></div>
        <h1>{{ t('usageAdmin.title') }}</h1>
        <p>{{ t('usageAdmin.lead') }}</p>
      </div>
      <div class="ct-heading-actions">
        <button type="button" class="ct-button" :disabled="loading" @click="load()">{{ loading ? t('common.loading') : t('common.refresh') }}</button>
      </div>
    </header>

    <div class="ct-stats" aria-live="polite">
      <div class="ct-stat"><span>{{ t('usageAdmin.stats.requests') }}</span><strong>{{ stats ? stats.total_requests.toLocaleString('en-US') : '—' }}</strong></div>
      <div class="ct-stat"><span>{{ t('usageAdmin.stats.tokens') }}</span><strong>{{ stats ? formatTokens(stats.total_tokens) : '—' }}</strong></div>
      <div class="ct-stat"><span>{{ t('usageAdmin.stats.actualCost') }}</span><strong>{{ stats ? formatCost(stats.total_actual_cost) : '—' }}</strong><small>{{ t('usageAdmin.stats.actualCostHint') }}</small></div>
      <div class="ct-stat"><span>{{ t('usageAdmin.stats.standardCost') }}</span><strong>{{ stats ? formatCost(stats.total_cost) : '—' }}</strong><small>{{ t('usageAdmin.stats.standardCostHint') }}</small></div>
      <div class="ct-stat"><span>{{ t('usageAdmin.stats.avgDuration') }}</span><strong>{{ stats ? formatMs(stats.average_duration_ms) : '—' }}</strong></div>
    </div>

    <form class="ct-filters" @submit.prevent="applyFilters">
      <label class="ct-field ct-field--wide">
        <span>{{ t('common.user') }}</span>
        <input v-model="userQuery" type="search" :placeholder="t('usageAdmin.filters.userPlaceholder')" />
      </label>
      <label class="ct-field">
        <span>{{ t('usageAdmin.model') }}</span>
        <input v-model="model" type="search" :placeholder="t('usageAdmin.filters.modelPlaceholder')" />
      </label>
      <label class="ct-field">
        <span>Request ID</span>
        <input v-model="requestId" type="search" />
      </label>
      <label class="ct-field">
        <span>{{ t('usageAdmin.filters.requestType') }}</span>
        <select v-model="requestType">
          <option value="">{{ t('common.all') }}</option>
          <option v-for="(label, key) in requestTypeLabels" :key="key" :value="key">{{ label }}</option>
        </select>
      </label>
      <label class="ct-field">
        <span>{{ t('common.startDate') }}</span>
        <input v-model="startDate" type="date" />
      </label>
      <label class="ct-field">
        <span>{{ t('common.endDate') }}</span>
        <input v-model="endDate" type="date" />
      </label>
      <div class="ct-filter-actions">
        <button type="button" class="ct-button" @click="resetFilters">{{ t('common.reset') }}</button>
        <button type="submit" class="ct-button primary">{{ t('common.query') }}</button>
      </div>
    </form>

    <p v-if="error" class="ct-error" role="alert">{{ error }}</p>

    <div class="ct-table-wrap">
      <table class="ct-table usage-table">
        <thead>
          <tr>
            <th>{{ t('common.time') }}</th>
            <th>{{ t('usageAdmin.columns.userKey') }}</th>
            <th>{{ t('usageAdmin.model') }}</th>
            <th class="hide-narrow">{{ t('usageAdmin.columns.groupAccount') }}</th>
            <th>{{ t('common.type') }}</th>
            <th class="num">Token</th>
            <th class="num">{{ t('usageAdmin.columns.charged') }}</th>
            <th class="num hide-narrow">{{ t('usageAdmin.duration') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="record in records" :key="record.id" class="clickable" tabindex="0" @click="selected = record" @keydown.enter="selected = record">
            <td class="mono nowrap">{{ formatTime(record.created_at) }}</td>
            <td>
              <strong :title="record.user?.email">{{ record.user?.email || t('usageAdmin.userFallback', { id: record.user_id }) }}</strong>
              <small>{{ record.api_key?.name || t('usageAdmin.keyFallback', { id: record.api_key_id }) }}</small>
            </td>
            <td>
              <strong class="mono" :title="record.model">{{ record.model }}</strong>
              <small v-if="record.upstream_model" class="mono">→ {{ record.upstream_model }}</small>
            </td>
            <td class="hide-narrow">
              <strong>{{ record.group?.name || '—' }}</strong>
              <small>{{ record.account?.name || t('usageAdmin.accountFallback', { id: record.account_id }) }}</small>
            </td>
            <td><span class="ct-badge" :class="statusClass(record)">{{ typeLabel(record) }}</span></td>
            <td class="num mono nowrap">
              {{ formatTokens(usageTotalTokens(record)) }}
              <small>{{ formatTokens(record.input_tokens) }} / {{ formatTokens(record.output_tokens) }}</small>
            </td>
            <td class="num mono nowrap">{{ formatCost(record.actual_cost) }}</td>
            <td class="num mono nowrap hide-narrow">{{ formatMs(record.duration_ms) }}</td>
          </tr>
          <tr v-if="!loading && !records.length">
            <td colspan="8" class="ct-empty">{{ t('usageAdmin.empty') }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <footer class="ct-pager usage-pager">
      <span>{{ t('common.pager', { total: total.toLocaleString('en-US'), page, pages }) }}</span>
      <div>
        <button type="button" class="ct-button" :disabled="loading || page <= 1" @click="goTo(page - 1)">{{ t('common.prev') }}</button>
        <button type="button" class="ct-button" :disabled="loading || page >= pages" @click="goTo(page + 1)">{{ t('common.next') }}</button>
      </div>
    </footer>

    <Teleport to="body">
      <UiDialog :open="!!selected" class="ct-overlay drawer" @close="selected = null">
        <aside v-if="selected" class="ct-drawer usage-drawer" role="dialog" aria-modal="true" aria-labelledby="usage-detail-title">
          <header>
            <div>
              <span class="ct-eyebrow"><i></i><span>#{{ selected.id }}</span></span>
              <h2 id="usage-detail-title" class="mono">{{ selected.model }}</h2>
            </div>
            <button type="button" class="ct-button" @click="selected = null">{{ t('common.close') }}</button>
          </header>
          <dl class="ct-facts">
            <dt>{{ t('common.time') }}</dt><dd class="mono">{{ formatTime(selected.created_at) }}</dd>
            <dt>{{ t('common.user') }}</dt><dd>{{ selected.user?.email || '—' }} · ID {{ selected.user_id }}</dd>
            <dt>{{ t('usageAdmin.detail.key') }}</dt><dd>{{ selected.api_key?.name || '—' }} · ID {{ selected.api_key_id }}</dd>
            <dt>{{ t('usageAdmin.detail.group') }}</dt><dd>{{ selected.group?.name || '—' }}</dd>
            <dt>{{ t('usageAdmin.detail.account') }}</dt><dd>{{ selected.account?.name || '—' }} · ID {{ selected.account_id }}</dd>
            <dt>{{ t('usageAdmin.detail.mapping') }}</dt><dd class="mono wrap">{{ selected.model_mapping_chain || selected.upstream_model || t('usageAdmin.detail.unmapped') }}</dd>
            <dt>{{ t('usageAdmin.detail.endpoint') }}</dt><dd class="mono path">{{ usageEndpoint(selected) || '—' }}</dd>
            <dt>{{ t('common.type') }}</dt><dd>{{ typeLabel(selected) }}<span v-if="selected.status && selected.status !== 'success'"> · {{ selected.status === 'failed' ? t('common.failure') : selected.status === 'canceled' ? t('usageAdmin.detail.canceled') : selected.status }}</span><span v-if="selected.error_type"> · {{ selected.error_type }}</span></dd>
            <dt>{{ t('usageAdmin.detail.input') }}</dt><dd class="mono">{{ selected.input_tokens.toLocaleString('en-US') }}</dd>
            <dt>{{ t('usageAdmin.detail.output') }}</dt><dd class="mono">{{ selected.output_tokens.toLocaleString('en-US') }}</dd>
            <dt>{{ t('usageAdmin.detail.cacheWrite') }}</dt><dd class="mono">{{ selected.cache_creation_tokens.toLocaleString('en-US') }}</dd>
            <dt>{{ t('usageAdmin.detail.cacheRead') }}</dt><dd class="mono">{{ selected.cache_read_tokens.toLocaleString('en-US') }}</dd>
            <dt>{{ t('usageAdmin.stats.standardCost') }}</dt><dd class="mono">{{ formatCost(selected.total_cost) }}</dd>
            <dt>{{ t('usageAdmin.stats.actualCost') }}</dt><dd class="mono">{{ formatCost(selected.actual_cost) }}<span v-if="selected.rate_multiplier">{{ t('usageAdmin.detail.rate', { rate: selected.rate_multiplier }) }}</span></dd>
            <dt>{{ t('usageAdmin.duration') }}</dt><dd class="mono">{{ formatMs(selected.duration_ms) }}{{ t('usageAdmin.detail.firstToken', { ms: formatMs(selected.first_token_ms) }) }}</dd>
            <dt>{{ t('usageAdmin.detail.ip') }}</dt><dd class="mono">{{ selected.ip_address || '—' }}</dd>
            <dt>User-Agent</dt><dd class="wrap">{{ selected.user_agent || '—' }}</dd>
            <dt>Request ID</dt><dd class="mono wrap">{{ selected.request_id || '—' }}</dd>
          </dl>
        </aside>
      </UiDialog>
    </Teleport>
  </section>
</template>
