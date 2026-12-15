<script setup lang="ts">
// Prompt audit (/admin/prompt-audit): prompts are classified by a
// self-hosted safety model. Config saves are optimistic-locked through
// expected_config_version (409 on conflict). Endpoint tokens are write-only:
// leave blank to keep, clear_token to drop. Delete-by-filter is two-step:
// preview returns a short-lived confirmation token bound to the filter.
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { api, getErrorMessage } from '../core/api'
import '../styles/console-table.css'

const { t, te, locale } = useI18n()

type Snapshot = {
  request_id: string
  user_id: number
  username: string
  user_email: string
  api_key_name: string
  group_name: string
  endpoint: string
  model: string
  prompt_hash: string
  redacted_preview: string
  full_prompt?: string
}

type Issue = { category: string; title: string; description: string; severity: string; score: number; evidence: string }

type AuditEvent = {
  id: number
  snapshot: Snapshot
  decision: 'pass' | 'flag' | 'critical'
  risk_level: string
  action: string
  categories: string[] | null
  guard_endpoint_id: string
  latency_ms: number
  issue_summaries: Issue[] | null
  created_at: string
}

type Runtime = {
  effective_mode: string
  expected_config_version: number
  active_config_version: number
  queue_capacity: number
  queue: { queued: number; processing: number; retry: number; failed: number; active: number }
  processed_total: number
  failed_total: number
  dropped_total: number
  last_error_message?: string
  guard_metrics: { total: number; flagged: number; blocked: number; latency_p95_ms: number }
}

type Endpoint = {
  id: string
  name: string
  protocol: string
  base_url: string
  model: string
  timeout_ms: number
  input_limit: number
  enabled: boolean
  has_token?: boolean
  token_status?: string
}

type Config = {
  enabled: boolean
  blocking_enabled: boolean
  blocking_latest_turn_only: boolean
  store_pass_events: boolean
  worker_count: number
  queue_capacity: number
  scanners: string[] | null
  all_groups: boolean
  group_ids: number[] | null
  endpoints: Endpoint[] | null
  config_version: number
}

type Filter = {
  decision?: string
  risk_level?: string
  keyword?: string
  start_at?: string
  end_at?: string
}

type Preview = { matched_count: number; snapshot_max_id: number; filter_hash: string; confirmation_token?: string; expires_at?: string }
type DeleteResult = { deleted_events: number }
type ProbeResult = { ok: boolean; message: string; latency_ms: number; http_status: number }
type Paged<T> = { items: T[]; total: number; page: number; page_size: number; pages: number }
type Option = { id: number; name: string }

const SCANNERS = [
  'violent', 'non_violent_illegal_acts', 'sexual_content_or_sexual_acts', 'pii', 'suicide_and_self_harm',
  'unethical_acts', 'politically_sensitive_topics', 'copyright_violation', 'jailbreak',
]
const DECISIONS = ['pass', 'flag', 'critical']
const RISK_LEVELS = ['low', 'medium', 'high', 'critical']
const DEFAULT_MODEL = 'sileader/qwen3guard:0.6b'
const PAGE_SIZE = 50

const tab = ref<'events' | 'settings'>('events')
const error = ref('')
const notice = ref('')

function formatTime(value?: string): string {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(locale.value, { hour12: false })
}

function label(prefix: string, value: string): string {
  const key = `${prefix}.${value}`
  return value && te(key) ? t(key) : value || '—'
}

function decisionTone(decision: string): string {
  if (decision === 'critical') return 'bad'
  if (decision === 'flag') return 'warn'
  return 'ok'
}

// ---- Runtime ----
const runtime = ref<Runtime | null>(null)

async function loadRuntime(): Promise<void> {
  try {
    const { data } = await api.get<Runtime>('/admin/prompt-audit/runtime')
    runtime.value = data && typeof data === 'object' && !Array.isArray(data) ? data : null
  } catch (caught) {
    error.value = getErrorMessage(caught)
  }
}

// ---- Events ----
const events = ref<AuditEvent[]>([])
const total = ref(0)
const page = ref(1)
const pages = ref(1)
const loadingEvents = ref(false)
const decisionFilter = ref('')
const riskFilter = ref('')
const keyword = ref('')
const fromDate = ref('')
const toDate = ref('')
const selected = ref<number[]>([])

// The applied filter, so deleting by filter matches what is on screen.
const appliedFilter = ref<Filter>({})

function buildFilter(): Filter {
  const filter: Filter = {}
  if (decisionFilter.value) filter.decision = decisionFilter.value
  if (riskFilter.value) filter.risk_level = riskFilter.value
  if (keyword.value.trim()) filter.keyword = keyword.value.trim()
  if (fromDate.value) filter.start_at = new Date(`${fromDate.value}T00:00:00`).toISOString()
  if (toDate.value) filter.end_at = new Date(`${toDate.value}T23:59:59.999`).toISOString()
  return filter
}

async function loadEvents(): Promise<void> {
  loadingEvents.value = true
  try {
    const { data } = await api.get<Paged<AuditEvent>>('/admin/prompt-audit/events', {
      params: { ...appliedFilter.value, page: page.value, page_size: PAGE_SIZE },
    })
    events.value = Array.isArray(data?.items) ? data.items : []
    total.value = data?.total ?? 0
    pages.value = Math.max(1, data?.pages ?? 1)
    selected.value = selected.value.filter((id) => events.value.some((event) => event.id === id))
  } catch (caught) {
    error.value = getErrorMessage(caught)
  } finally {
    loadingEvents.value = false
  }
}

function applyFilters(): void {
  appliedFilter.value = buildFilter()
  page.value = 1
  selected.value = []
  void loadEvents()
}

function resetFilters(): void {
  decisionFilter.value = ''
  riskFilter.value = ''
  keyword.value = ''
  fromDate.value = ''
  toDate.value = ''
  applyFilters()
}

function goPage(next: number): void {
  page.value = next
  selected.value = []
  void loadEvents()
}

const allSelected = computed(() => events.value.length > 0 && events.value.every((event) => selected.value.includes(event.id)))

function toggleAll(): void {
  selected.value = allSelected.value ? [] : events.value.map((event) => event.id)
}

async function deleteSelected(): Promise<void> {
  const ids = [...selected.value]
  if (!ids.length || !window.confirm(t('promptAudit.events.deleteSelectedConfirm', { count: ids.length }))) return
  error.value = ''
  try {
    const { data } = await api.post<DeleteResult>('/admin/prompt-audit/events/batch-delete', { ids })
    notice.value = t('promptAudit.events.deleted', { count: data?.deleted_events ?? 0 })
    selected.value = []
    await loadEvents()
  } catch (caught) {
    error.value = getErrorMessage(caught)
  }
}

// ---- Delete by filter ----
const purgeOpen = ref(false)
const purgePreview = ref<Preview | null>(null)
const purgeError = ref('')
const purging = ref(false)
// The backend only deletes by filter inside an explicit, applied date range.
const purgeHasRange = computed(() => Boolean(appliedFilter.value.start_at && appliedFilter.value.end_at))

async function openPurge(): Promise<void> {
  purgeOpen.value = true
  purgePreview.value = null
  purgeError.value = ''
  try {
    const { data } = await api.post<Preview>('/admin/prompt-audit/events/delete-preview', appliedFilter.value)
    purgePreview.value = data
  } catch (caught) {
    purgeError.value = getErrorMessage(caught)
  }
}

async function confirmPurge(): Promise<void> {
  const preview = purgePreview.value
  if (!preview) return
  purging.value = true
  purgeError.value = ''
  try {
    const { data } = await api.post<DeleteResult>('/admin/prompt-audit/events/delete-by-filter', {
      filter: appliedFilter.value,
      snapshot_max_id: preview.snapshot_max_id,
      filter_hash: preview.filter_hash,
      confirmation_token: preview.confirmation_token,
      confirm: true,
    })
    notice.value = t('promptAudit.events.deleted', { count: data?.deleted_events ?? 0 })
    purgeOpen.value = false
    page.value = 1
    selected.value = []
    await loadEvents()
  } catch (caught) {
    purgeError.value = getErrorMessage(caught)
  } finally {
    purging.value = false
  }
}

// ---- Event detail ----
const detail = ref<AuditEvent | null>(null)
const detailId = ref<number | null>(null)
const detailError = ref('')

async function openDetail(event: AuditEvent): Promise<void> {
  detailId.value = event.id
  detail.value = null
  detailError.value = ''
  try {
    const { data } = await api.get<AuditEvent>(`/admin/prompt-audit/events/${event.id}`)
    if (detailId.value === event.id) detail.value = data
  } catch (caught) {
    detailError.value = getErrorMessage(caught)
  }
}

function closeDetail(): void {
  detailId.value = null
  detail.value = null
}

async function deleteDetail(): Promise<void> {
  const id = detailId.value
  if (!id || !window.confirm(t('promptAudit.detail.deleteConfirm', { id }))) return
  detailError.value = ''
  try {
    const { data } = await api.delete<DeleteResult>(`/admin/prompt-audit/events/${id}`)
    notice.value = t('promptAudit.events.deleted', { count: data?.deleted_events ?? 1 })
    closeDetail()
    await loadEvents()
  } catch (caught) {
    detailError.value = getErrorMessage(caught)
  }
}

// ---- Settings ----
type EndpointForm = Endpoint & { token: string; clear_token: boolean; probe?: ProbeResult | null; probing?: boolean; probeError?: string }
type Form = Omit<Config, 'endpoints' | 'scanners' | 'group_ids'> & { scanners: string[]; group_ids: number[]; endpoints: EndpointForm[] }

const form = ref<Form | null>(null)
const savedSnapshot = ref('')
const groups = ref<Option[]>([])
const saving = ref(false)
const settingsError = ref('')

function serializable(value: Form): string {
  return JSON.stringify({
    ...value,
    endpoints: value.endpoints.map(({ id, name, base_url, model, timeout_ms, input_limit, enabled, token, clear_token }) => ({
      id, name, base_url, model, timeout_ms, input_limit, enabled, token, clear_token,
    })),
  })
}

function applyConfig(cfg: Config): void {
  form.value = {
    enabled: cfg.enabled,
    blocking_enabled: cfg.blocking_enabled,
    blocking_latest_turn_only: cfg.blocking_latest_turn_only,
    store_pass_events: cfg.store_pass_events,
    worker_count: cfg.worker_count,
    queue_capacity: cfg.queue_capacity,
    scanners: [...(cfg.scanners ?? [])],
    all_groups: cfg.all_groups,
    group_ids: [...(cfg.group_ids ?? [])],
    endpoints: (cfg.endpoints ?? []).map((endpoint) => ({ ...endpoint, token: '', clear_token: false })),
    config_version: cfg.config_version,
  }
  savedSnapshot.value = serializable(form.value)
}

const dirty = computed(() => Boolean(form.value) && serializable(form.value as Form) !== savedSnapshot.value)

async function loadSettings(): Promise<void> {
  try {
    const [cfg, groupList] = await Promise.all([
      api.get<Config>('/admin/prompt-audit/config'),
      api.get<Option[]>('/admin/groups/all', { params: { include_inactive: true } }).catch(() => ({ data: [] as Option[] })),
    ])
    applyConfig(cfg.data)
    groups.value = Array.isArray(groupList.data) ? groupList.data : []
  } catch (caught) {
    error.value = getErrorMessage(caught)
  }
}

function newEndpointId(): string {
  const random = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10)
  return `ep-${random}`
}

function addEndpoint(): void {
  form.value?.endpoints.push({
    id: newEndpointId(), name: '', protocol: 'openai_compatible', base_url: '', model: DEFAULT_MODEL,
    timeout_ms: 3000, input_limit: 4000, enabled: true, token: '', clear_token: false,
  })
}

function removeEndpoint(index: number): void {
  form.value?.endpoints.splice(index, 1)
}

function moveUp(index: number): void {
  const list = form.value?.endpoints
  if (!list || index <= 0) return
  const [item] = list.splice(index, 1)
  list.splice(index - 1, 0, item)
}

function endpointBody(endpoint: EndpointForm): Record<string, unknown> {
  const body: Record<string, unknown> = {
    id: endpoint.id,
    name: endpoint.name.trim(),
    protocol: 'openai_compatible',
    base_url: endpoint.base_url.trim(),
    model: endpoint.model.trim(),
    timeout_ms: endpoint.timeout_ms,
    input_limit: endpoint.input_limit,
    enabled: endpoint.enabled,
    clear_token: endpoint.clear_token,
  }
  if (!endpoint.clear_token && endpoint.token.trim()) body.token = endpoint.token.trim()
  return body
}

async function probe(endpoint: EndpointForm): Promise<void> {
  endpoint.probing = true
  endpoint.probe = null
  endpoint.probeError = ''
  try {
    const { data } = await api.post<ProbeResult>('/admin/prompt-audit/endpoints/probe', { endpoint: endpointBody(endpoint) })
    endpoint.probe = data
  } catch (caught) {
    endpoint.probeError = getErrorMessage(caught)
  } finally {
    endpoint.probing = false
  }
}

function tokenPlaceholder(endpoint: EndpointForm): string {
  if (endpoint.token_status === 'invalid') return t('promptAudit.settings.tokenInvalid')
  return endpoint.has_token ? t('promptAudit.settings.tokenKeep') : ''
}

async function saveSettings(): Promise<void> {
  const value = form.value
  if (!value) return
  saving.value = true
  settingsError.value = ''
  try {
    const { data } = await api.put<Config>('/admin/prompt-audit/config', {
      expected_config_version: value.config_version,
      enabled: value.enabled,
      blocking_enabled: value.enabled && value.blocking_enabled,
      blocking_latest_turn_only: value.blocking_latest_turn_only,
      store_pass_events: value.store_pass_events,
      strategy: 'priority',
      worker_count: value.worker_count,
      queue_capacity: value.queue_capacity,
      scanners: value.scanners,
      all_groups: value.all_groups,
      group_ids: value.all_groups ? [] : value.group_ids,
      endpoints: value.endpoints.map(endpointBody),
    })
    applyConfig(data)
    notice.value = t('promptAudit.settings.saved')
    await loadRuntime()
  } catch (caught) {
    const status = (caught as { response?: { status?: number } })?.response?.status
    if (status === 409) {
      settingsError.value = t('promptAudit.settings.conflict')
      await loadSettings()
    } else {
      settingsError.value = getErrorMessage(caught)
    }
  } finally {
    saving.value = false
  }
}

watch(tab, (next) => {
  notice.value = ''
  if (next === 'settings' && !form.value) void loadSettings()
})

// The risk-control master switch gates the audit; it lives on the Risk control page.
const masterOff = ref(false)

async function loadMaster(): Promise<void> {
  try {
    const { data } = await api.get<{ risk_control_enabled?: boolean }>('/admin/risk-control/status')
    masterOff.value = data?.risk_control_enabled === false
  } catch {
    masterOff.value = false
  }
}

onMounted(() => {
  void loadMaster()
  void loadRuntime()
  void loadEvents()
})
</script>

<template>
  <section class="workspace-page ct-page audit-page">
    <header class="ct-heading">
      <div>
        <div class="ct-eyebrow"><i></i><span>PROMPT AUDIT</span></div>
        <h1>{{ t('promptAudit.title') }}</h1>
        <p>{{ t('promptAudit.lead') }}</p>
      </div>
    </header>

    <div v-if="masterOff" class="ct-panel pa-master">
      <span>{{ t('promptAudit.masterOff') }}</span>
      <RouterLink to="/admin/risk-control" class="ct-button small">{{ t('promptAudit.masterOffLink') }}</RouterLink>
    </div>

    <div v-if="runtime" class="ct-stats">
      <div class="ct-stat">
        <span>{{ t('promptAudit.runtime.mode') }}</span>
        <strong :class="runtime.effective_mode === 'off' ? 'pa-off' : 'pa-on'">{{ label('promptAudit.mode', runtime.effective_mode) }}</strong>
        <small v-if="runtime.expected_config_version !== runtime.active_config_version" class="pa-warn">
          {{ t('promptAudit.runtime.configPending', { expected: runtime.expected_config_version, active: runtime.active_config_version }) }}
        </small>
        <small v-else>{{ t('promptAudit.runtime.configVersion', { version: runtime.active_config_version }) }}</small>
      </div>
      <div class="ct-stat">
        <span>{{ t('promptAudit.runtime.queue') }}</span>
        <strong>{{ runtime.queue?.queued ?? 0 }} / {{ runtime.queue_capacity }}</strong>
        <small>{{ t('promptAudit.runtime.queueHint', { processing: runtime.queue?.processing ?? 0, retry: runtime.queue?.retry ?? 0, failed: runtime.queue?.failed ?? 0 }) }}</small>
      </div>
      <div class="ct-stat">
        <span>{{ t('promptAudit.runtime.processed') }}</span>
        <strong>{{ runtime.processed_total }}</strong>
        <small>{{ t('promptAudit.runtime.processedHint', { failed: runtime.failed_total, dropped: runtime.dropped_total }) }}</small>
      </div>
      <div class="ct-stat">
        <span>{{ t('promptAudit.runtime.guard') }}</span>
        <strong>{{ runtime.guard_metrics?.total ?? 0 }}</strong>
        <small>{{ t('promptAudit.runtime.guardHint', { flagged: runtime.guard_metrics?.flagged ?? 0, blocked: runtime.guard_metrics?.blocked ?? 0, p95: runtime.guard_metrics?.latency_p95_ms ?? 0 }) }}</small>
      </div>
    </div>
    <p v-if="runtime?.last_error_message" class="ct-muted pa-last-error">{{ t('promptAudit.runtime.lastError', { message: runtime.last_error_message }) }}</p>

    <div class="pa-tabs" role="tablist">
      <button v-for="name in (['events', 'settings'] as const)" :key="name" type="button" role="tab" class="pa-tab" :class="{ active: tab === name }" :aria-selected="tab === name" @click="tab = name">
        {{ t(`promptAudit.tabs.${name}`) }}
      </button>
    </div>

    <p v-if="error" class="ct-error" role="alert">{{ error }}</p>
    <p v-else-if="notice" class="ct-notice" role="status">{{ notice }}</p>

    <template v-if="tab === 'events'">
      <form class="ct-filters" @submit.prevent="applyFilters">
        <label class="ct-field">
          <span>{{ t('promptAudit.events.decision') }}</span>
          <select v-model="decisionFilter">
            <option value="">{{ t('common.all') }}</option>
            <option v-for="name in DECISIONS" :key="name" :value="name">{{ t(`promptAudit.decision.${name}`) }}</option>
          </select>
        </label>
        <label class="ct-field">
          <span>{{ t('promptAudit.events.riskLevel') }}</span>
          <select v-model="riskFilter">
            <option value="">{{ t('common.all') }}</option>
            <option v-for="name in RISK_LEVELS" :key="name" :value="name">{{ t(`promptAudit.risk.${name}`) }}</option>
          </select>
        </label>
        <label class="ct-field ct-field--wide">
          <span>{{ t('promptAudit.events.keyword') }}</span>
          <input v-model="keyword" type="search" :placeholder="t('promptAudit.events.keywordPlaceholder')" />
        </label>
        <label class="ct-field">
          <span>{{ t('promptAudit.events.from') }}</span>
          <input v-model="fromDate" type="date" />
        </label>
        <label class="ct-field">
          <span>{{ t('promptAudit.events.to') }}</span>
          <input v-model="toDate" type="date" />
        </label>
        <div class="ct-filter-actions">
          <button type="button" class="ct-button" @click="resetFilters">{{ t('common.reset') }}</button>
          <button type="submit" class="ct-button primary">{{ t('common.query') }}</button>
        </div>
      </form>

      <div class="pa-bulk">
        <span class="ct-muted">{{ selected.length ? t('promptAudit.events.selected', { count: selected.length }) : '' }}</span>
        <button type="button" class="ct-button danger" :disabled="!selected.length" @click="deleteSelected">{{ t('promptAudit.events.deleteSelected') }}</button>
        <button type="button" class="ct-button danger" :disabled="!total || !purgeHasRange" :title="purgeHasRange ? undefined : t('promptAudit.events.deleteByFilterNeedsRange')" @click="openPurge">{{ t('promptAudit.events.deleteByFilter') }}</button>
      </div>

      <div class="ct-table-wrap">
        <table class="ct-table">
          <thead>
            <tr>
              <th class="pa-check"><input type="checkbox" :checked="allSelected" :aria-label="t('promptAudit.events.selectAll')" @change="toggleAll" /></th>
              <th>{{ t('promptAudit.events.columns.time') }}</th>
              <th>{{ t('promptAudit.events.columns.user') }}</th>
              <th class="hide-narrow">{{ t('promptAudit.events.columns.request') }}</th>
              <th>{{ t('promptAudit.events.columns.decision') }}</th>
              <th>{{ t('promptAudit.events.columns.categories') }}</th>
              <th>{{ t('promptAudit.events.columns.preview') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="event in events" :key="event.id" class="clickable" tabindex="0" @click="openDetail(event)" @keydown.enter="openDetail(event)">
              <td class="pa-check" @click.stop>
                <input v-model="selected" type="checkbox" :value="event.id" :aria-label="t('promptAudit.events.select', { id: event.id })" />
              </td>
              <td class="mono nowrap">{{ formatTime(event.created_at) }}</td>
              <td>
                <strong :title="event.snapshot.user_email">{{ event.snapshot.user_email || event.snapshot.username || `#${event.snapshot.user_id}` }}</strong>
                <small v-if="event.snapshot.group_name">{{ event.snapshot.group_name }}</small>
              </td>
              <td class="hide-narrow">
                <strong class="mono" :title="event.snapshot.model">{{ event.snapshot.model || '—' }}</strong>
                <small class="mono">{{ event.snapshot.endpoint }}</small>
              </td>
              <td>
                <span class="ct-badge" :class="decisionTone(event.decision)">{{ label('promptAudit.decision', event.decision) }}</span>
                <small>{{ label('promptAudit.risk', event.risk_level) }} · {{ label('promptAudit.action', event.action) }}</small>
              </td>
              <td>{{ (event.categories ?? []).map((category) => label('promptAudit.settings.scanner', category)).join('、') || '—' }}</td>
              <td class="pa-preview">{{ event.snapshot.redacted_preview || '—' }}</td>
            </tr>
            <tr v-if="!loadingEvents && !events.length">
              <td colspan="7" class="ct-empty">{{ t('promptAudit.events.empty') }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <footer class="ct-pager">
        <span>{{ t('common.pager', { total, page, pages }) }}</span>
        <div>
          <button type="button" class="ct-button" :disabled="loadingEvents || page <= 1" @click="goPage(page - 1)">{{ t('common.prev') }}</button>
          <button type="button" class="ct-button" :disabled="loadingEvents || page >= pages" @click="goPage(page + 1)">{{ t('common.next') }}</button>
        </div>
      </footer>
    </template>

    <form v-else-if="form" class="pa-settings" @submit.prevent="saveSettings">
      <section class="ct-panel">
        <h2>{{ t('promptAudit.settings.general') }}</h2>
        <div class="pa-grid">
          <label class="ct-check ct-field--full"><input v-model="form.enabled" type="checkbox" /> {{ t('promptAudit.settings.enabled') }}</label>
          <p class="ct-muted ct-field--full pa-hint">{{ t('promptAudit.settings.enabledHint') }}</p>
          <label class="ct-check ct-field--full"><input v-model="form.blocking_enabled" type="checkbox" :disabled="!form.enabled" /> {{ t('promptAudit.settings.blocking') }}</label>
          <p class="ct-muted ct-field--full pa-hint">{{ t('promptAudit.settings.blockingHint') }}</p>
          <label class="ct-check ct-field--full"><input v-model="form.blocking_latest_turn_only" type="checkbox" :disabled="!form.enabled || !form.blocking_enabled" /> {{ t('promptAudit.settings.latestTurn') }}</label>
          <label class="ct-check ct-field--full"><input v-model="form.store_pass_events" type="checkbox" /> {{ t('promptAudit.settings.storePass') }}</label>
          <label class="ct-field">
            <span>{{ t('promptAudit.settings.workers') }}</span>
            <input v-model.number="form.worker_count" type="number" min="1" max="32" required />
          </label>
          <label class="ct-field">
            <span>{{ t('promptAudit.settings.queue') }}</span>
            <input v-model.number="form.queue_capacity" type="number" min="1" max="100000" required />
          </label>
        </div>
      </section>

      <section class="ct-panel">
        <h2>{{ t('promptAudit.settings.endpoints') }}</h2>
        <p class="ct-muted">{{ form.endpoints.length ? t('promptAudit.settings.endpointsLead') : t('promptAudit.settings.noEndpoints') }}</p>
        <div v-for="(endpoint, index) in form.endpoints" :key="endpoint.id" class="pa-endpoint">
          <div class="pa-grid">
            <label class="ct-field">
              <span>{{ t('promptAudit.settings.endpointName') }}</span>
              <input v-model="endpoint.name" required />
            </label>
            <label class="ct-field ct-field--wide">
              <span>{{ t('promptAudit.settings.baseUrl') }}</span>
              <input v-model="endpoint.base_url" type="url" class="mono" placeholder="https://guard.example.com/v1" required />
            </label>
            <label class="ct-field">
              <span>{{ t('promptAudit.settings.model') }}</span>
              <input v-model="endpoint.model" class="mono" />
            </label>
            <label class="ct-field ct-field--wide">
              <span>{{ t('promptAudit.settings.token') }}</span>
              <input v-model="endpoint.token" type="password" autocomplete="new-password" :placeholder="tokenPlaceholder(endpoint)" :disabled="endpoint.clear_token" />
            </label>
            <label class="ct-field">
              <span>{{ t('promptAudit.settings.timeout') }}</span>
              <input v-model.number="endpoint.timeout_ms" type="number" min="100" max="30000" step="100" />
            </label>
            <label class="ct-field">
              <span>{{ t('promptAudit.settings.inputLimit') }}</span>
              <input v-model.number="endpoint.input_limit" type="number" min="128" max="100000" />
            </label>
          </div>
          <div class="pa-endpoint-actions">
            <label class="ct-check"><input v-model="endpoint.enabled" type="checkbox" /> {{ t('promptAudit.settings.endpointEnabled') }}</label>
            <label v-if="endpoint.has_token" class="ct-check"><input v-model="endpoint.clear_token" type="checkbox" /> {{ t('promptAudit.settings.clearToken') }}</label>
            <span v-if="endpoint.probe" :class="endpoint.probe.ok ? 'pa-ok' : 'pa-bad'" class="pa-probe">
              {{ endpoint.probe.ok
                ? t('promptAudit.settings.probeOk', { status: endpoint.probe.http_status, latency: endpoint.probe.latency_ms })
                : t('promptAudit.settings.probeFail', { message: endpoint.probe.message }) }}
            </span>
            <span v-else-if="endpoint.probeError" class="pa-bad pa-probe">{{ endpoint.probeError }}</span>
            <div class="ct-row-actions">
              <button v-if="index > 0" type="button" class="ct-button small" @click="moveUp(index)">{{ t('promptAudit.settings.moveUp') }}</button>
              <button type="button" class="ct-button small" :disabled="endpoint.probing || !endpoint.base_url" @click="probe(endpoint)">{{ endpoint.probing ? t('promptAudit.settings.probing') : t('promptAudit.settings.probe') }}</button>
              <button type="button" class="ct-button small danger" @click="removeEndpoint(index)">{{ t('promptAudit.settings.remove') }}</button>
            </div>
          </div>
        </div>
        <button type="button" class="ct-button" @click="addEndpoint">{{ t('promptAudit.settings.addEndpoint') }}</button>
      </section>

      <section class="ct-panel">
        <h2>{{ t('promptAudit.settings.scanners') }}</h2>
        <p class="ct-muted">{{ t('promptAudit.settings.scannersLead') }}</p>
        <div class="pa-checks">
          <label v-for="scanner in SCANNERS" :key="scanner" class="ct-check"><input v-model="form.scanners" type="checkbox" :value="scanner" /> {{ t(`promptAudit.settings.scanner.${scanner}`) }}</label>
        </div>
      </section>

      <section class="ct-panel">
        <h2>{{ t('promptAudit.settings.scope') }}</h2>
        <label class="ct-check"><input v-model="form.all_groups" type="checkbox" /> {{ t('promptAudit.settings.allGroups') }}</label>
        <fieldset v-if="!form.all_groups" class="pa-fieldset">
          <legend>{{ t('promptAudit.settings.groups') }}</legend>
          <div class="pa-checks">
            <label v-for="group in groups" :key="group.id" class="ct-check"><input v-model="form.group_ids" type="checkbox" :value="group.id" /> {{ group.name }}</label>
            <span v-if="!groups.length" class="ct-muted">{{ t('promptAudit.settings.groupsEmpty') }}</span>
          </div>
        </fieldset>
      </section>

      <div class="pa-save">
        <p v-if="settingsError" class="ct-error" role="alert">{{ settingsError }}</p>
        <span v-else-if="dirty" class="ct-muted">{{ t('promptAudit.settings.dirty') }}</span>
        <button type="submit" class="ct-button primary" :disabled="saving || !dirty">{{ saving ? t('common.saving') : t('common.save') }}</button>
      </div>
    </form>

    <Teleport to="body">
      <div v-if="detailId !== null" class="ct-overlay modal" role="presentation" @click.self="closeDetail" @keydown.esc="closeDetail">
        <section class="ct-modal pa-detail" role="dialog" aria-modal="true" aria-labelledby="pa-detail-title">
          <header>
            <div>
              <span class="ct-eyebrow"><i></i><span>EVENT</span></span>
              <h2 id="pa-detail-title">{{ t('promptAudit.detail.title', { id: detailId }) }}</h2>
            </div>
            <button type="button" class="ct-button" @click="closeDetail">{{ t('common.close') }}</button>
          </header>
          <p v-if="detailError" class="ct-error" role="alert">{{ detailError }}</p>
          <p v-else-if="!detail" class="ct-muted">{{ t('promptAudit.detail.loading') }}</p>
          <template v-else>
            <dl class="pa-facts">
              <div><dt>{{ t('promptAudit.events.columns.decision') }}</dt><dd><span class="ct-badge" :class="decisionTone(detail.decision)">{{ label('promptAudit.decision', detail.decision) }}</span> {{ label('promptAudit.risk', detail.risk_level) }} · {{ label('promptAudit.action', detail.action) }}</dd></div>
              <div><dt>{{ t('promptAudit.events.columns.user') }}</dt><dd>{{ detail.snapshot.user_email || detail.snapshot.username || `#${detail.snapshot.user_id}` }}</dd></div>
              <div><dt>{{ t('promptAudit.detail.apiKey') }}</dt><dd>{{ detail.snapshot.api_key_name || '—' }}</dd></div>
              <div><dt>{{ t('promptAudit.detail.group') }}</dt><dd>{{ detail.snapshot.group_name || '—' }}</dd></div>
              <div><dt>{{ t('promptAudit.events.columns.request') }}</dt><dd class="mono">{{ detail.snapshot.model }} · {{ detail.snapshot.endpoint }}</dd></div>
              <div><dt>{{ t('promptAudit.detail.requestId') }}</dt><dd class="mono">{{ detail.snapshot.request_id || '—' }}</dd></div>
              <div><dt>{{ t('promptAudit.detail.endpoint') }}</dt><dd class="mono">{{ detail.guard_endpoint_id || '—' }} · {{ detail.latency_ms }} ms</dd></div>
              <div v-if="detail.snapshot.full_prompt"><dt>{{ t('promptAudit.detail.length') }}</dt><dd>{{ t('promptAudit.detail.lengthValue', { chars: Array.from(detail.snapshot.full_prompt).length }) }}</dd></div>
              <div><dt>{{ t('promptAudit.detail.promptHash') }}</dt><dd class="mono pa-hash">{{ detail.snapshot.prompt_hash || '—' }}</dd></div>
            </dl>
            <template v-if="detail.issue_summaries?.length">
              <h3>{{ t('promptAudit.detail.issues') }}</h3>
              <ul class="pa-issues">
                <li v-for="issue in detail.issue_summaries" :key="`${issue.category}-${issue.evidence}`">
                  <strong>{{ issue.title || label('promptAudit.settings.scanner', issue.category) }}</strong>
                  <small>{{ label('promptAudit.risk', issue.severity) }} · {{ t('promptAudit.detail.score', { score: issue.score.toFixed(2) }) }}</small>
                  <p v-if="issue.evidence" class="mono">{{ issue.evidence }}</p>
                </li>
              </ul>
            </template>
            <h3>{{ t('promptAudit.detail.prompt') }}</h3>
            <pre v-if="detail.snapshot.full_prompt" class="pa-prompt">{{ detail.snapshot.full_prompt }}</pre>
            <p v-else class="ct-muted">{{ t('promptAudit.detail.noPrompt') }}</p>
            <div class="ct-form-actions">
              <button type="button" class="ct-button danger" @click="deleteDetail">{{ t('promptAudit.detail.delete') }}</button>
            </div>
          </template>
        </section>
      </div>

      <div v-if="purgeOpen" class="ct-overlay modal" role="presentation" @click.self="purgeOpen = false" @keydown.esc="purgeOpen = false">
        <section class="ct-modal" role="dialog" aria-modal="true" aria-labelledby="pa-purge-title">
          <header>
            <div>
              <span class="ct-eyebrow"><i></i><span>DELETE</span></span>
              <h2 id="pa-purge-title">{{ t('promptAudit.purge.title') }}</h2>
            </div>
            <button type="button" class="ct-button" @click="purgeOpen = false">{{ t('common.close') }}</button>
          </header>
          <p v-if="purgeError" class="ct-error" role="alert">{{ purgeError }}</p>
          <p v-if="!purgePreview && !purgeError" class="ct-muted">{{ t('promptAudit.purge.checking') }}</p>
          <template v-if="purgePreview">
            <p>{{ purgePreview.matched_count ? t('promptAudit.purge.matched', { count: purgePreview.matched_count }) : t('promptAudit.purge.none') }}</p>
            <p v-if="purgePreview.expires_at" class="ct-muted">{{ t('promptAudit.purge.expires', { time: formatTime(purgePreview.expires_at) }) }}</p>
          </template>
          <div class="ct-form-actions">
            <button type="button" class="ct-button" @click="purgeOpen = false">{{ t('common.cancel') }}</button>
            <button type="button" class="ct-button danger" :disabled="purging || !purgePreview?.matched_count" @click="confirmPurge">
              {{ purging ? t('promptAudit.purge.deleting') : t('promptAudit.purge.confirm', { count: purgePreview?.matched_count ?? 0 }) }}
            </button>
          </div>
        </section>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
.pa-on, .pa-ok { color: var(--ct-ok); }
.pa-off { color: var(--ct-muted); }
.pa-warn { color: var(--ct-warn); }
.pa-bad { color: var(--ct-bad); }
.pa-last-error { margin: -4px 0 14px; color: var(--ct-warn); font-size: .74rem; overflow-wrap: anywhere; }
.pa-tabs { display: flex; gap: 4px; margin-bottom: 14px; border-bottom: 1px solid var(--ct-border); }
.pa-tab { padding: 8px 14px; border: 0; border-bottom: 2px solid transparent; background: none; color: var(--ct-muted); font: inherit; font-size: .8rem; font-weight: 600; cursor: pointer; }
.pa-tab.active { border-bottom-color: var(--ct-accent); color: var(--ct-text); }
.pa-bulk { display: flex; align-items: center; justify-content: flex-end; gap: 8px; margin-top: 14px; }
.pa-bulk .ct-muted { margin-right: auto; font-size: .76rem; }
.ct-table th.pa-check, .ct-table td.pa-check { width: 28px; padding-right: 0; }
.pa-preview { max-width: 320px; color: var(--ct-muted); overflow-wrap: anywhere; }
.pa-settings .ct-panel h2 + .ct-muted { margin: -6px 0 12px; font-size: .74rem; }
.pa-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 12px; }
.pa-hint { margin: -10px 0 0 26px; font-size: .7rem; }
.pa-endpoint { margin-bottom: 12px; padding: 12px; border: 1px solid var(--ct-border); border-radius: 10px; background: var(--ct-bg-soft); }
.pa-endpoint-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 16px; margin-top: 8px; }
.pa-endpoint-actions .ct-row-actions { margin-left: auto; }
.pa-probe { font-size: .74rem; overflow-wrap: anywhere; }
.pa-checks { display: flex; flex-wrap: wrap; gap: 0 18px; }
.pa-fieldset { margin: 8px 0 0; padding: 0; border: 0; }
.pa-fieldset legend { margin-bottom: 4px; color: var(--ct-muted); font-size: .7rem; font-weight: 600; }
.pa-save { display: flex; align-items: center; justify-content: flex-end; gap: 12px; margin-top: 14px; }
.pa-save .ct-error { margin: 0; }
.pa-detail { width: min(820px, calc(100vw - 32px)); }
.pa-detail h3 { margin: 18px 0 8px; font-size: .82rem; }
.pa-facts { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 10px 16px; margin: 16px 0 0; }
.pa-facts dt { color: var(--ct-muted); font-size: .7rem; font-weight: 600; }
.pa-facts dd { margin: 4px 0 0; font-size: .78rem; overflow-wrap: anywhere; }
.pa-hash { font-size: .68rem; }
.pa-issues { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.pa-issues li { padding: 8px 10px; border: 1px solid var(--ct-border); border-radius: 8px; font-size: .78rem; }
.pa-issues small { margin-left: 8px; color: var(--ct-muted); }
.pa-issues p { margin: 6px 0 0; overflow-wrap: anywhere; }
.pa-prompt { max-height: 320px; margin: 0; padding: 10px; overflow: auto; border: 1px solid var(--ct-border); border-radius: 8px; background: var(--ct-bg-soft); font: .74rem/1.55 var(--ct-mono); white-space: pre-wrap; overflow-wrap: anywhere; }
.pa-master { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 14px; border-color: rgba(214, 160, 76, .45); font-size: .8rem; line-height: 1.5; }
</style>
