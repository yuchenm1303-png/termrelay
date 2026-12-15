<script setup lang="ts">
// Content moderation ("risk control", /admin/risk-control). The config PUT
// takes pointer fields, so the settings form sends the full editable set;
// API keys are never returned in clear, only masks + hashes, so keys are
// appended (api_keys + api_keys_mode=append) or removed by hash.
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { api, getErrorMessage } from '../core/api'
import '../styles/console-table.css'

const { t, te, locale } = useI18n()

type Mode = 'off' | 'observe' | 'pre_block'
type KeywordMode = 'keyword_only' | 'keyword_and_api' | 'api_only'
type FilterType = 'all' | 'include' | 'exclude'

type KeyStatus = {
  index: number
  key_hash: string
  masked: string
  status: string
  failure_count: number
  success_count: number
  last_error: string
  last_latency_ms: number
  last_http_status: number
}

type Config = {
  enabled: boolean
  mode: Mode
  base_url: string
  model: string
  proxy_id: number | null
  api_key_configured: boolean
  api_key_statuses: KeyStatus[] | null
  timeout_ms: number
  sample_rate: number
  all_groups: boolean
  group_ids: number[] | null
  record_non_hits: boolean
  thresholds: Record<string, number>
  worker_count: number
  queue_size: number
  block_status: number
  block_message: string
  email_on_hit: boolean
  auto_ban_enabled: boolean
  ban_threshold: number
  violation_window_hours: number
  retry_count: number
  hit_retention_days: number
  non_hit_retention_days: number
  pre_hash_check_enabled: boolean
  blocked_keywords: string[] | null
  keyword_blocking_mode: KeywordMode
  model_filter: { type: FilterType; models: string[] | null }
  cyber_policy_exclude_from_ban_count: boolean
}

type Status = {
  enabled: boolean
  // Global switch in system settings; the config's own `enabled` does nothing while it is off.
  risk_control_enabled: boolean
  mode: string
  worker_count: number
  active_workers: number
  queue_size: number
  queue_length: number
  queue_usage_percent: number
  processed: number
  errors: number
  dropped: number
  pre_block_checked: number
  pre_block_blocked: number
  pre_block_avg_latency_ms: number
  flagged_hash_count: number
}

type LogEntry = {
  id: number
  user_id?: number
  user_email: string
  group_name: string
  endpoint: string
  model: string
  mode: string
  action: string
  flagged: boolean
  highest_category: string
  highest_score: number
  matched_keyword: string
  input_excerpt: string
  error: string
  violation_count: number
  auto_banned: boolean
  user_status: string
  created_at: string
}

type TestResult = {
  items: KeyStatus[]
  audit_result?: { flagged: boolean; highest_category: string; highest_score: number }
}

type Paged<T> = { items: T[]; total: number; page: number; page_size: number; pages: number }
type Option = { id: number; name: string }

const CATEGORIES = [
  'harassment', 'harassment/threatening', 'hate', 'hate/threatening', 'illicit', 'illicit/violent',
  'self-harm', 'self-harm/intent', 'self-harm/instructions', 'sexual', 'sexual/minors', 'violence', 'violence/graphic',
]
const MODES: Mode[] = ['off', 'observe', 'pre_block']
const KEYWORD_MODES: KeywordMode[] = ['keyword_only', 'keyword_and_api', 'api_only']
const FILTER_TYPES: FilterType[] = ['all', 'include', 'exclude']
const PAGE_SIZE = 50

const tab = ref<'logs' | 'settings'>('logs')
const error = ref('')
const notice = ref('')

function formatTime(value?: string): string {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(locale.value, { hour12: false })
}

function lines(text: string): string[] {
  return text.split('\n').map((line) => line.trim()).filter(Boolean)
}

// ---- Status ----
const status = ref<Status | null>(null)

async function loadStatus(): Promise<void> {
  try {
    const { data } = await api.get<Status>('/admin/risk-control/status')
    status.value = data
  } catch (caught) {
    error.value = getErrorMessage(caught)
  }
}

const masterSaving = ref(false)

async function toggleMaster(): Promise<void> {
  if (!status.value) return
  const next = !status.value.risk_control_enabled
  if (!next && !window.confirm(t('riskAdmin.master.offConfirm'))) return
  masterSaving.value = true
  error.value = ''
  notice.value = ''
  try {
    await api.put('/admin/settings', { risk_control_enabled: next })
    notice.value = next ? t('riskAdmin.master.turnedOn') : t('riskAdmin.master.turnedOff')
    await loadStatus()
  } catch (caught) {
    error.value = getErrorMessage(caught)
  } finally {
    masterSaving.value = false
  }
}

async function clearHashes(): Promise<void> {
  const count = status.value?.flagged_hash_count ?? 0
  if (!window.confirm(t('riskAdmin.status.clearConfirm', { count }))) return
  error.value = ''
  try {
    const { data } = await api.delete<{ deleted: number }>('/admin/risk-control/hashes/all')
    notice.value = t('riskAdmin.status.cleared', { count: data?.deleted ?? 0 })
    await loadStatus()
  } catch (caught) {
    error.value = getErrorMessage(caught)
  }
}

// ---- Logs ----
const logs = ref<LogEntry[]>([])
const total = ref(0)
const page = ref(1)
const pages = ref(1)
const loadingLogs = ref(false)
const resultFilter = ref('')
const search = ref('')
const fromDate = ref('')
const toDate = ref('')

async function loadLogs(): Promise<void> {
  loadingLogs.value = true
  try {
    const params: Record<string, string | number> = { page: page.value, page_size: PAGE_SIZE }
    if (resultFilter.value) params.result = resultFilter.value
    if (search.value.trim()) params.search = search.value.trim()
    if (fromDate.value) params.from = fromDate.value
    if (toDate.value) params.to = toDate.value
    const { data } = await api.get<Paged<LogEntry>>('/admin/risk-control/logs', { params })
    logs.value = Array.isArray(data?.items) ? data.items : []
    total.value = data?.total ?? 0
    pages.value = Math.max(1, data?.pages ?? 1)
  } catch (caught) {
    error.value = getErrorMessage(caught)
  } finally {
    loadingLogs.value = false
  }
}

function applyFilters(): void {
  page.value = 1
  void loadLogs()
}

function resetFilters(): void {
  resultFilter.value = ''
  search.value = ''
  fromDate.value = ''
  toDate.value = ''
  applyFilters()
}

function goPage(next: number): void {
  page.value = next
  void loadLogs()
}

function actionLabel(action: string): string {
  const key = `riskAdmin.logs.action.${action}`
  return te(key) ? t(key) : action
}

function actionTone(entry: LogEntry): string {
  if (entry.action === 'error') return 'warn'
  if (entry.action === 'allow') return entry.flagged ? 'warn' : 'ok'
  return 'bad'
}

function userBanned(entry: LogEntry): boolean {
  return Boolean(entry.user_id) && Boolean(entry.user_status) && entry.user_status !== 'active'
}

async function unban(entry: LogEntry): Promise<void> {
  if (!entry.user_id) return
  const email = entry.user_email || `#${entry.user_id}`
  if (!window.confirm(t('riskAdmin.logs.unbanConfirm', { email }))) return
  error.value = ''
  try {
    await api.post(`/admin/risk-control/users/${entry.user_id}/unban`)
    notice.value = t('riskAdmin.logs.unbanned', { email })
    await loadLogs()
  } catch (caught) {
    error.value = getErrorMessage(caught)
  }
}

// ---- Settings ----
type Form = {
  enabled: boolean
  mode: Mode
  base_url: string
  model: string
  proxy_id: number
  timeout_ms: number
  sample_rate: number
  retry_count: number
  all_groups: boolean
  group_ids: number[]
  filter_type: FilterType
  filter_models: string
  record_non_hits: boolean
  block_status: number
  block_message: string
  keyword_blocking_mode: KeywordMode
  blocked_keywords: string
  pre_hash_check_enabled: boolean
  email_on_hit: boolean
  auto_ban_enabled: boolean
  ban_threshold: number
  violation_window_hours: number
  cyber_policy_exclude_from_ban_count: boolean
  thresholds: Record<string, number>
  worker_count: number
  queue_size: number
  hit_retention_days: number
  non_hit_retention_days: number
}

const config = ref<Config | null>(null)
const form = ref<Form | null>(null)
const savedSnapshot = ref('')
const proxies = ref<Option[]>([])
const groups = ref<Option[]>([])
const removedKeys = ref<string[]>([])
const newKeys = ref('')
const saving = ref(false)
const settingsError = ref('')

function toForm(cfg: Config): Form {
  return {
    enabled: cfg.enabled,
    mode: cfg.mode,
    base_url: cfg.base_url,
    model: cfg.model,
    proxy_id: cfg.proxy_id ?? 0,
    timeout_ms: cfg.timeout_ms,
    sample_rate: cfg.sample_rate,
    retry_count: cfg.retry_count,
    all_groups: cfg.all_groups,
    group_ids: [...(cfg.group_ids ?? [])],
    filter_type: cfg.model_filter?.type || 'all',
    filter_models: (cfg.model_filter?.models ?? []).join('\n'),
    record_non_hits: cfg.record_non_hits,
    block_status: cfg.block_status,
    block_message: cfg.block_message,
    keyword_blocking_mode: cfg.keyword_blocking_mode || 'keyword_and_api',
    blocked_keywords: (cfg.blocked_keywords ?? []).join('\n'),
    pre_hash_check_enabled: cfg.pre_hash_check_enabled,
    email_on_hit: cfg.email_on_hit,
    auto_ban_enabled: cfg.auto_ban_enabled,
    ban_threshold: cfg.ban_threshold,
    violation_window_hours: cfg.violation_window_hours,
    cyber_policy_exclude_from_ban_count: cfg.cyber_policy_exclude_from_ban_count,
    thresholds: Object.fromEntries(CATEGORIES.map((category) => [category, cfg.thresholds?.[category] ?? 1])),
    worker_count: cfg.worker_count,
    queue_size: cfg.queue_size,
    hit_retention_days: cfg.hit_retention_days,
    non_hit_retention_days: cfg.non_hit_retention_days,
  }
}

function applyConfig(cfg: Config): void {
  config.value = cfg
  form.value = toForm(cfg)
  savedSnapshot.value = JSON.stringify(form.value)
  removedKeys.value = []
  newKeys.value = ''
}

const dirty = computed(() =>
  Boolean(form.value) && (JSON.stringify(form.value) !== savedSnapshot.value || removedKeys.value.length > 0 || lines(newKeys.value).length > 0),
)

const keyStatuses = computed(() => config.value?.api_key_statuses ?? [])

async function loadSettings(): Promise<void> {
  try {
    const [cfg, proxyList, groupList] = await Promise.all([
      api.get<Config>('/admin/risk-control/config'),
      api.get<Option[]>('/admin/proxies/all').catch(() => ({ data: [] as Option[] })),
      api.get<Option[]>('/admin/groups/all', { params: { include_inactive: true } }).catch(() => ({ data: [] as Option[] })),
    ])
    applyConfig(cfg.data)
    proxies.value = Array.isArray(proxyList.data) ? proxyList.data : []
    groups.value = Array.isArray(groupList.data) ? groupList.data : []
  } catch (caught) {
    error.value = getErrorMessage(caught)
  }
}

function toggleKey(hash: string): void {
  removedKeys.value = removedKeys.value.includes(hash)
    ? removedKeys.value.filter((item) => item !== hash)
    : [...removedKeys.value, hash]
}

function keyTone(value: string): string {
  if (value === 'ok') return 'ok'
  if (value === 'frozen') return 'warn'
  if (value === 'error') return 'bad'
  return 'info'
}

function keyStatusLabel(value: string): string {
  const key = `riskAdmin.settings.keyStatus.${value}`
  return te(key) ? t(key) : value
}

async function saveSettings(): Promise<void> {
  const value = form.value
  if (!value) return
  saving.value = true
  settingsError.value = ''
  try {
    const body: Record<string, unknown> = {
      enabled: value.enabled,
      mode: value.mode,
      base_url: value.base_url.trim(),
      model: value.model.trim(),
      proxy_id: value.proxy_id,
      timeout_ms: value.timeout_ms,
      sample_rate: value.sample_rate,
      retry_count: value.retry_count,
      all_groups: value.all_groups,
      group_ids: value.group_ids,
      model_filter: { type: value.filter_type, models: value.filter_type === 'all' ? [] : lines(value.filter_models) },
      record_non_hits: value.record_non_hits,
      block_status: value.block_status,
      block_message: value.block_message,
      keyword_blocking_mode: value.keyword_blocking_mode,
      blocked_keywords: lines(value.blocked_keywords),
      pre_hash_check_enabled: value.pre_hash_check_enabled,
      email_on_hit: value.email_on_hit,
      auto_ban_enabled: value.auto_ban_enabled,
      ban_threshold: value.ban_threshold,
      violation_window_hours: value.violation_window_hours,
      cyber_policy_exclude_from_ban_count: value.cyber_policy_exclude_from_ban_count,
      thresholds: value.thresholds,
      worker_count: value.worker_count,
      queue_size: value.queue_size,
      hit_retention_days: value.hit_retention_days,
      non_hit_retention_days: value.non_hit_retention_days,
      api_keys_mode: 'append',
    }
    if (removedKeys.value.length) body.delete_api_key_hashes = removedKeys.value
    const added = lines(newKeys.value)
    if (added.length) body.api_keys = added
    const { data } = await api.put<Config>('/admin/risk-control/config', body)
    applyConfig(data)
    notice.value = t('riskAdmin.settings.saved')
    await loadStatus()
  } catch (caught) {
    settingsError.value = getErrorMessage(caught)
  } finally {
    saving.value = false
  }
}

// ---- Key test ----
const testPrompt = ref('')
const testing = ref(false)
const testResult = ref<TestResult | null>(null)
const testError = ref('')

async function runTest(): Promise<void> {
  const value = form.value
  if (!value) return
  testing.value = true
  testError.value = ''
  testResult.value = null
  try {
    const { data } = await api.post<TestResult>('/admin/risk-control/api-keys/test', {
      api_keys: lines(newKeys.value),
      base_url: value.base_url.trim(),
      model: value.model.trim(),
      timeout_ms: value.timeout_ms,
      proxy_id: value.proxy_id,
      prompt: testPrompt.value,
    })
    testResult.value = data
  } catch (caught) {
    testError.value = getErrorMessage(caught)
  } finally {
    testing.value = false
  }
}

const testVerdict = computed(() => {
  const audit = testResult.value?.audit_result
  if (!audit) return ''
  return t('riskAdmin.settings.testResult', {
    result: audit.flagged ? t('riskAdmin.settings.testFlagged') : t('riskAdmin.settings.testClean'),
    category: categoryLabel(audit.highest_category),
    score: audit.highest_score.toFixed(3),
  })
})

function categoryLabel(category: string): string {
  const key = `riskAdmin.settings.categories.${category}`
  return category && te(key) ? t(key) : category || '—'
}

watch(tab, (next) => {
  notice.value = ''
  if (next === 'settings' && !form.value) void loadSettings()
})

onMounted(() => {
  void loadStatus()
  void loadLogs()
})
</script>

<template>
  <section class="workspace-page ct-page risk-page">
    <header class="ct-heading">
      <div>
        <div class="ct-eyebrow"><i></i><span>RISK CONTROL</span></div>
        <h1>{{ t('riskAdmin.title') }}</h1>
        <p>{{ t('riskAdmin.lead') }}</p>
      </div>
    </header>

    <div v-if="status" class="ct-panel risk-master" :class="{ off: !status.risk_control_enabled }">
      <div>
        <strong>{{ status.risk_control_enabled ? t('riskAdmin.master.on') : t('riskAdmin.master.off') }}</strong>
        <small>{{ status.risk_control_enabled ? t('riskAdmin.master.onHint') : t('riskAdmin.master.offHint') }}</small>
      </div>
      <button type="button" class="ct-button" :class="{ primary: !status.risk_control_enabled }" :disabled="masterSaving" @click="toggleMaster">
        {{ status.risk_control_enabled ? t('riskAdmin.master.turnOff') : t('riskAdmin.master.turnOn') }}
      </button>
    </div>

    <div v-if="status" class="ct-stats">
      <div class="ct-stat">
        <span>{{ t('riskAdmin.status.state') }}</span>
        <strong :class="status.enabled && status.risk_control_enabled ? 'risk-on' : 'risk-off'">{{ !status.risk_control_enabled ? t('riskAdmin.status.masterOff') : status.enabled ? t(`riskAdmin.mode.${status.mode}`) : t('riskAdmin.status.off') }}</strong>
      </div>
      <div class="ct-stat">
        <span>{{ t('riskAdmin.status.queue') }}</span>
        <strong>{{ status.queue_length }} / {{ status.queue_size }}</strong>
        <small>{{ t('riskAdmin.status.queueHint', { active: status.active_workers, workers: status.worker_count }) }}</small>
      </div>
      <div class="ct-stat">
        <span>{{ t('riskAdmin.status.processed') }}</span>
        <strong>{{ status.processed }}</strong>
        <small>{{ t('riskAdmin.status.processedHint', { errors: status.errors, dropped: status.dropped }) }}</small>
      </div>
      <div class="ct-stat">
        <span>{{ t('riskAdmin.status.preBlock') }}</span>
        <strong>{{ status.pre_block_checked }}</strong>
        <small>{{ t('riskAdmin.status.preBlockHint', { blocked: status.pre_block_blocked, latency: status.pre_block_avg_latency_ms }) }}</small>
      </div>
      <div class="ct-stat">
        <span>{{ t('riskAdmin.status.hashes') }}</span>
        <div class="risk-stat-row">
          <strong>{{ status.flagged_hash_count }}</strong>
          <button type="button" class="ct-button small danger" :disabled="!status.flagged_hash_count" @click="clearHashes">{{ t('riskAdmin.status.clearHashes') }}</button>
        </div>
      </div>
    </div>

    <div class="risk-tabs" role="tablist">
      <button v-for="name in (['logs', 'settings'] as const)" :key="name" type="button" role="tab" class="risk-tab" :class="{ active: tab === name }" :aria-selected="tab === name" @click="tab = name">
        {{ t(`riskAdmin.tabs.${name}`) }}
      </button>
    </div>

    <p v-if="error" class="ct-error" role="alert">{{ error }}</p>
    <p v-else-if="notice" class="ct-notice" role="status">{{ notice }}</p>

    <template v-if="tab === 'logs'">
      <form class="ct-filters" @submit.prevent="applyFilters">
        <label class="ct-field">
          <span>{{ t('riskAdmin.logs.result') }}</span>
          <select v-model="resultFilter">
            <option value="">{{ t('common.all') }}</option>
            <option v-for="name in ['hit', 'blocked', 'pass', 'error']" :key="name" :value="name">{{ t(`riskAdmin.logs.results.${name}`) }}</option>
          </select>
        </label>
        <label class="ct-field ct-field--wide">
          <span>{{ t('riskAdmin.logs.search') }}</span>
          <input v-model="search" type="search" :placeholder="t('riskAdmin.logs.searchPlaceholder')" />
        </label>
        <label class="ct-field">
          <span>{{ t('riskAdmin.logs.from') }}</span>
          <input v-model="fromDate" type="date" />
        </label>
        <label class="ct-field">
          <span>{{ t('riskAdmin.logs.to') }}</span>
          <input v-model="toDate" type="date" />
        </label>
        <div class="ct-filter-actions">
          <button type="button" class="ct-button" @click="resetFilters">{{ t('common.reset') }}</button>
          <button type="submit" class="ct-button primary">{{ t('common.query') }}</button>
        </div>
      </form>

      <div class="ct-table-wrap">
        <table class="ct-table">
          <thead>
            <tr>
              <th>{{ t('riskAdmin.logs.columns.time') }}</th>
              <th>{{ t('riskAdmin.logs.columns.user') }}</th>
              <th class="hide-narrow">{{ t('riskAdmin.logs.columns.request') }}</th>
              <th>{{ t('riskAdmin.logs.columns.result') }}</th>
              <th>{{ t('riskAdmin.logs.columns.excerpt') }}</th>
              <th>{{ t('riskAdmin.logs.columns.actions') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="entry in logs" :key="entry.id">
              <td class="mono nowrap">{{ formatTime(entry.created_at) }}</td>
              <td>
                <strong :title="entry.user_email">{{ entry.user_email || (entry.user_id ? `#${entry.user_id}` : '—') }}</strong>
                <small v-if="entry.group_name">{{ entry.group_name }}</small>
                <small v-if="entry.auto_banned" class="risk-bad">{{ t('riskAdmin.logs.autoBanned') }}</small>
                <small v-else-if="userBanned(entry)" class="risk-bad">{{ t('riskAdmin.logs.userDisabled') }}</small>
              </td>
              <td class="hide-narrow">
                <strong class="mono" :title="entry.model">{{ entry.model || '—' }}</strong>
                <small class="mono">{{ entry.endpoint }}</small>
              </td>
              <td>
                <span class="ct-badge" :class="actionTone(entry)">{{ actionLabel(entry.action) }}</span>
                <small v-if="entry.matched_keyword">{{ t('riskAdmin.logs.keyword', { keyword: entry.matched_keyword }) }}</small>
                <small v-else-if="entry.flagged">{{ categoryLabel(entry.highest_category) }} · {{ entry.highest_score.toFixed(3) }}</small>
                <small v-if="entry.violation_count">{{ t('riskAdmin.logs.violations', { count: entry.violation_count }) }}</small>
                <small v-if="entry.error" class="risk-bad">{{ entry.error }}</small>
              </td>
              <td class="risk-excerpt">{{ entry.input_excerpt || '—' }}</td>
              <td>
                <button v-if="userBanned(entry)" type="button" class="ct-button small" @click="unban(entry)">{{ t('riskAdmin.logs.unban') }}</button>
              </td>
            </tr>
            <tr v-if="!loadingLogs && !logs.length">
              <td colspan="6" class="ct-empty">{{ t('riskAdmin.logs.empty') }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <footer class="ct-pager">
        <span>{{ t('common.pager', { total, page, pages }) }}</span>
        <div>
          <button type="button" class="ct-button" :disabled="loadingLogs || page <= 1" @click="goPage(page - 1)">{{ t('common.prev') }}</button>
          <button type="button" class="ct-button" :disabled="loadingLogs || page >= pages" @click="goPage(page + 1)">{{ t('common.next') }}</button>
        </div>
      </footer>
    </template>

    <form v-else-if="form" class="risk-settings" @submit.prevent="saveSettings">
      <section class="ct-panel">
        <h2>{{ t('riskAdmin.settings.basic') }}</h2>
        <div class="risk-grid">
          <label class="ct-check ct-field--full"><input v-model="form.enabled" type="checkbox" /> {{ t('riskAdmin.settings.enabled') }}</label>
          <label class="ct-field">
            <span>{{ t('riskAdmin.settings.mode') }}</span>
            <select v-model="form.mode">
              <option v-for="mode in MODES" :key="mode" :value="mode">{{ t(`riskAdmin.mode.${mode}`) }}</option>
            </select>
            <small>{{ t('riskAdmin.settings.modeHint') }}</small>
          </label>
          <label class="ct-field">
            <span>{{ t('riskAdmin.settings.baseUrl') }}</span>
            <input v-model="form.base_url" type="url" class="mono" required />
          </label>
          <label class="ct-field">
            <span>{{ t('riskAdmin.settings.model') }}</span>
            <input v-model="form.model" class="mono" required />
          </label>
          <label class="ct-field">
            <span>{{ t('riskAdmin.settings.proxy') }}</span>
            <select v-model.number="form.proxy_id">
              <option :value="0">{{ t('riskAdmin.settings.direct') }}</option>
              <option v-for="proxy in proxies" :key="proxy.id" :value="proxy.id">{{ proxy.name }}</option>
            </select>
          </label>
          <label class="ct-field">
            <span>{{ t('riskAdmin.settings.timeout') }}</span>
            <input v-model.number="form.timeout_ms" type="number" min="100" max="30000" step="100" />
          </label>
          <label class="ct-field">
            <span>{{ t('riskAdmin.settings.sampleRate') }}</span>
            <input v-model.number="form.sample_rate" type="number" min="0" max="100" />
          </label>
          <label class="ct-field">
            <span>{{ t('riskAdmin.settings.retry') }}</span>
            <input v-model.number="form.retry_count" type="number" min="0" max="5" />
          </label>
        </div>
      </section>

      <section class="ct-panel">
        <h2>{{ t('riskAdmin.settings.keys') }}</h2>
        <p class="ct-muted">{{ keyStatuses.length ? t('riskAdmin.settings.keysLead') : t('riskAdmin.settings.noKeys') }}</p>
        <ul v-if="keyStatuses.length" class="risk-keys">
          <li v-for="key in keyStatuses" :key="key.key_hash" :class="{ removed: removedKeys.includes(key.key_hash) }">
            <span class="mono">{{ key.masked }}</span>
            <span class="ct-badge" :class="keyTone(key.status)">{{ keyStatusLabel(key.status) }}</span>
            <small v-if="key.last_error" class="risk-bad" :title="key.last_error">{{ key.last_error }}</small>
            <button type="button" class="ct-button small" :class="{ danger: !removedKeys.includes(key.key_hash) }" @click="toggleKey(key.key_hash)">
              {{ removedKeys.includes(key.key_hash) ? t('riskAdmin.settings.undoRemove') : t('riskAdmin.settings.removeKey') }}
            </button>
          </li>
        </ul>
        <div class="risk-grid">
          <label class="ct-field ct-field--full">
            <span>{{ t('riskAdmin.settings.newKeys') }}</span>
            <textarea v-model="newKeys" rows="3" class="mono" autocomplete="off" spellcheck="false"></textarea>
            <small>{{ t('riskAdmin.settings.newKeysHint') }}</small>
          </label>
          <label class="ct-field ct-field--full">
            <span>{{ t('riskAdmin.settings.testPrompt') }}</span>
            <input v-model="testPrompt" />
            <small>{{ t('riskAdmin.settings.testTarget', { target: lines(newKeys).length ? t('riskAdmin.settings.testNew') : t('riskAdmin.settings.testSaved') }) }}</small>
          </label>
          <div class="ct-field--full risk-test">
            <button type="button" class="ct-button" :disabled="testing" @click="runTest">{{ testing ? t('riskAdmin.settings.testing') : t('riskAdmin.settings.test') }}</button>
            <p v-if="testError" class="ct-error" role="alert">{{ testError }}</p>
            <template v-else-if="testResult">
              <p v-if="testVerdict" class="ct-muted">{{ testVerdict }}</p>
              <ul class="risk-keys">
                <li v-for="key in testResult.items" :key="key.key_hash">
                  <span class="mono">{{ key.masked }}</span>
                  <span class="ct-badge" :class="keyTone(key.status)">{{ keyStatusLabel(key.status) }}</span>
                  <small class="mono">{{ key.last_http_status || '—' }} · {{ key.last_latency_ms }} ms</small>
                  <small v-if="key.last_error" class="risk-bad" :title="key.last_error">{{ key.last_error }}</small>
                </li>
              </ul>
            </template>
          </div>
        </div>
      </section>

      <section class="ct-panel">
        <h2>{{ t('riskAdmin.settings.scope') }}</h2>
        <div class="risk-grid">
          <label class="ct-check ct-field--full"><input v-model="form.all_groups" type="checkbox" /> {{ t('riskAdmin.settings.allGroups') }}</label>
          <fieldset v-if="!form.all_groups" class="ct-field ct-field--full risk-fieldset">
            <legend>{{ t('riskAdmin.settings.groups') }}</legend>
            <div class="risk-checks">
              <label v-for="group in groups" :key="group.id" class="ct-check"><input v-model="form.group_ids" type="checkbox" :value="group.id" /> {{ group.name }}</label>
              <span v-if="!groups.length" class="ct-muted">{{ t('riskAdmin.settings.groupsEmpty') }}</span>
            </div>
          </fieldset>
          <label class="ct-field">
            <span>{{ t('riskAdmin.settings.modelFilter') }}</span>
            <select v-model="form.filter_type">
              <option v-for="type in FILTER_TYPES" :key="type" :value="type">{{ t(`riskAdmin.settings.modelFilterType.${type}`) }}</option>
            </select>
          </label>
          <label v-if="form.filter_type !== 'all'" class="ct-field ct-field--full">
            <span>{{ t('riskAdmin.settings.models') }}</span>
            <textarea v-model="form.filter_models" rows="4" class="mono" required></textarea>
            <small>{{ t('riskAdmin.settings.modelsHint') }}</small>
          </label>
          <label class="ct-check ct-field--full"><input v-model="form.record_non_hits" type="checkbox" /> {{ t('riskAdmin.settings.recordNonHits') }}</label>
        </div>
      </section>

      <section class="ct-panel">
        <h2>{{ t('riskAdmin.settings.blocking') }}</h2>
        <div class="risk-grid">
          <label class="ct-field">
            <span>{{ t('riskAdmin.settings.blockStatus') }}</span>
            <input v-model.number="form.block_status" type="number" min="400" max="599" required />
          </label>
          <label class="ct-field">
            <span>{{ t('riskAdmin.settings.blockMessage') }}</span>
            <input v-model="form.block_message" />
          </label>
          <label class="ct-field">
            <span>{{ t('riskAdmin.settings.keywordMode') }}</span>
            <select v-model="form.keyword_blocking_mode">
              <option v-for="mode in KEYWORD_MODES" :key="mode" :value="mode">{{ t(`riskAdmin.settings.keywordModes.${mode}`) }}</option>
            </select>
          </label>
          <label class="ct-field ct-field--full">
            <span>{{ t('riskAdmin.settings.keywords') }}</span>
            <textarea v-model="form.blocked_keywords" rows="4"></textarea>
            <small>{{ t('riskAdmin.settings.keywordsHint') }}</small>
          </label>
          <label class="ct-check ct-field--full"><input v-model="form.pre_hash_check_enabled" type="checkbox" /> {{ t('riskAdmin.settings.preHash') }}</label>
          <label class="ct-check ct-field--full"><input v-model="form.email_on_hit" type="checkbox" /> {{ t('riskAdmin.settings.emailOnHit') }}</label>
          <label class="ct-check ct-field--full"><input v-model="form.auto_ban_enabled" type="checkbox" /> {{ t('riskAdmin.settings.autoBan') }}</label>
          <template v-if="form.auto_ban_enabled">
            <label class="ct-field">
              <span>{{ t('riskAdmin.settings.banThreshold') }}</span>
              <input v-model.number="form.ban_threshold" type="number" min="1" />
            </label>
            <label class="ct-field">
              <span>{{ t('riskAdmin.settings.window') }}</span>
              <input v-model.number="form.violation_window_hours" type="number" min="1" />
            </label>
            <label class="ct-check ct-field--full"><input v-model="form.cyber_policy_exclude_from_ban_count" type="checkbox" /> {{ t('riskAdmin.settings.cyberExclude') }}</label>
          </template>
        </div>
      </section>

      <section class="ct-panel">
        <h2>{{ t('riskAdmin.settings.thresholds') }}</h2>
        <p class="ct-muted">{{ t('riskAdmin.settings.thresholdsLead') }}</p>
        <div class="risk-grid risk-thresholds">
          <label v-for="category in CATEGORIES" :key="category" class="ct-field">
            <span>{{ categoryLabel(category) }}</span>
            <input v-model.number="form.thresholds[category]" type="number" min="0" max="1" step="0.01" />
          </label>
        </div>
      </section>

      <section class="ct-panel">
        <h2>{{ t('riskAdmin.settings.runtime') }}</h2>
        <div class="risk-grid">
          <label class="ct-field">
            <span>{{ t('riskAdmin.settings.workers') }}</span>
            <input v-model.number="form.worker_count" type="number" min="1" max="32" />
          </label>
          <label class="ct-field">
            <span>{{ t('riskAdmin.settings.queueSize') }}</span>
            <input v-model.number="form.queue_size" type="number" min="1" max="100000" />
          </label>
          <label class="ct-field">
            <span>{{ t('riskAdmin.settings.hitRetention') }}</span>
            <input v-model.number="form.hit_retention_days" type="number" min="1" max="3650" />
          </label>
          <label class="ct-field">
            <span>{{ t('riskAdmin.settings.nonHitRetention') }}</span>
            <input v-model.number="form.non_hit_retention_days" type="number" min="1" max="3" />
          </label>
        </div>
      </section>

      <div class="risk-save">
        <p v-if="settingsError" class="ct-error" role="alert">{{ settingsError }}</p>
        <span v-else-if="dirty" class="ct-muted">{{ t('riskAdmin.settings.dirty') }}</span>
        <button type="submit" class="ct-button primary" :disabled="saving || !dirty">{{ saving ? t('common.saving') : t('common.save') }}</button>
      </div>
    </form>
  </section>
</template>

<style scoped>
.risk-on { color: var(--ct-ok); }
.risk-off { color: var(--ct-muted); }
.risk-bad { color: var(--ct-bad); overflow-wrap: anywhere; }
.risk-stat-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.risk-tabs { display: flex; gap: 4px; margin-bottom: 14px; border-bottom: 1px solid var(--ct-border); }
.risk-tab { padding: 8px 14px; border: 0; border-bottom: 2px solid transparent; background: none; color: var(--ct-muted); font: inherit; font-size: .8rem; font-weight: 600; cursor: pointer; }
.risk-tab.active { border-bottom-color: var(--ct-accent); color: var(--ct-text); }
.risk-excerpt { max-width: 320px; color: var(--ct-muted); overflow-wrap: anywhere; }
.risk-settings .ct-panel h2 + .ct-muted { margin: -6px 0 12px; font-size: .74rem; }
.risk-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px; }
.risk-thresholds { grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); }
.risk-keys { display: grid; gap: 6px; margin: 0 0 12px; padding: 0; list-style: none; }
.risk-keys li { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 8px 10px; border: 1px solid var(--ct-border); border-radius: 8px; font-size: .78rem; }
.risk-keys li.removed .mono { text-decoration: line-through; color: var(--ct-muted); }
.risk-keys li small { color: var(--ct-muted); font-size: .7rem; max-width: 360px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.risk-keys li .ct-button { margin-left: auto; }
.risk-test { display: grid; gap: 10px; justify-items: start; }
.risk-test .risk-keys { width: 100%; margin: 0; }
.risk-fieldset { margin: 0; padding: 0; border: 0; }
.risk-fieldset legend { margin-bottom: 6px; color: var(--ct-muted); font-size: .7rem; font-weight: 600; }
.risk-checks { display: flex; flex-wrap: wrap; gap: 4px 16px; }
.risk-save { display: flex; align-items: center; justify-content: flex-end; gap: 12px; margin-top: 14px; }
.risk-save .ct-error { margin: 0; }
.risk-master { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 14px; }
.risk-master strong { display: block; font-size: .86rem; }
.risk-master small { display: block; margin-top: 4px; color: var(--ct-muted); font-size: .74rem; line-height: 1.5; }
.risk-master.off { border-color: rgba(214, 160, 76, .45); }
</style>
