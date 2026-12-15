<script setup lang="ts">
// Channel monitors (/admin/channels/monitor): scheduled probes that send a
// small request to an upstream endpoint and record status and latency. The
// results also feed the user-facing service status page (/monitor).
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { api, getErrorMessage } from '../core/api'
import { newIdempotencyKey } from '../core/admin-users'
import '../styles/console-table.css'

const { t, locale } = useI18n()

type Provider = 'openai' | 'anthropic' | 'gemini' | 'grok'
type MonitorStatus = 'operational' | 'degraded' | 'failed' | 'error' | ''

type Monitor = {
  id: number
  name: string
  provider: Provider
  api_mode: string
  endpoint: string
  api_key_masked: string
  api_key_decrypt_failed: boolean
  primary_model: string
  extra_models: string[]
  group_name: string
  enabled: boolean
  interval_seconds: number
  jitter_seconds: number
  last_checked_at?: string | null
  primary_status: MonitorStatus
  primary_latency_ms?: number | null
  availability_7d: number
  extra_models_status?: Array<{ model: string; status: MonitorStatus; latency_ms?: number | null }>
}

type CheckEntry = {
  id?: number
  model: string
  status: MonitorStatus
  latency_ms?: number | null
  ping_latency_ms?: number | null
  message: string
  checked_at: string
}

type Paged<T> = { items: T[]; total: number; page: number; page_size: number; pages: number }

const PROVIDERS: Provider[] = ['openai', 'anthropic', 'gemini', 'grok']
const PAGE_SIZE = 50

const monitors = ref<Monitor[]>([])
const total = ref(0)
const page = ref(1)
const pages = ref(1)
const loading = ref(false)
const error = ref('')
const notice = ref('')
const search = ref('')
const providerFilter = ref('')
const enabledFilter = ref('')

const featureOn = ref<boolean | null>(null)
const toggling = ref(false)

async function loadFeature(): Promise<void> {
  try {
    const { data } = await api.get<{ channel_monitor_enabled?: boolean }>('/admin/settings')
    featureOn.value = data?.channel_monitor_enabled !== false
  } catch {
    featureOn.value = null
  }
}

async function toggleFeature(): Promise<void> {
  if (featureOn.value === null) return
  toggling.value = true
  error.value = ''
  try {
    const next = !featureOn.value
    await api.put('/admin/settings', { channel_monitor_enabled: next })
    featureOn.value = next
    notice.value = next ? t('monitorAdmin.switch.turnedOn') : t('monitorAdmin.switch.turnedOff')
  } catch (caught) {
    error.value = getErrorMessage(caught)
  } finally {
    toggling.value = false
  }
}

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const params: Record<string, string | number> = { page: page.value, page_size: PAGE_SIZE }
    if (search.value.trim()) params.search = search.value.trim()
    if (providerFilter.value) params.provider = providerFilter.value
    if (enabledFilter.value) params.enabled = enabledFilter.value
    const { data } = await api.get<Paged<Monitor>>('/admin/channel-monitors', { params })
    monitors.value = Array.isArray(data?.items) ? data.items : []
    total.value = Number(data?.total || 0)
    pages.value = Math.max(1, Number(data?.pages || 1))
  } catch (caught) {
    error.value = getErrorMessage(caught)
    monitors.value = []
  } finally {
    loading.value = false
  }
}

function applyFilters(): void {
  page.value = 1
  void load()
}

function resetFilters(): void {
  search.value = ''
  providerFilter.value = ''
  enabledFilter.value = ''
  applyFilters()
}

function goTo(next: number): void {
  if (next < 1 || next > pages.value || next === page.value) return
  page.value = next
  void load()
}

function formatTime(value?: string | null): string {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(locale.value, { hour12: false })
}

function statusLabel(status: MonitorStatus): string {
  return status ? t(`monitorAdmin.status.${status}`) : t('monitorAdmin.status.unknown')
}

function statusTone(status: MonitorStatus): string {
  if (status === 'operational') return 'ok'
  if (status === 'degraded') return 'warn'
  if (status === 'failed' || status === 'error') return 'bad'
  return ''
}

function latency(value?: number | null): string {
  return typeof value === 'number' ? `${value} ms` : '—'
}

function percent(value: number): string {
  return `${(Number(value || 0)).toFixed(value >= 99.95 || value === 0 ? 0 : 1)}%`
}

async function setEnabled(monitor: Monitor, enabled: boolean): Promise<void> {
  error.value = ''
  try {
    await api.put(`/admin/channel-monitors/${monitor.id}`, { enabled })
    notice.value = enabled ? t('monitorAdmin.enabledNotice', { name: monitor.name }) : t('monitorAdmin.disabledNotice', { name: monitor.name })
    await load()
  } catch (caught) {
    error.value = getErrorMessage(caught)
  }
}

async function duplicate(monitor: Monitor): Promise<void> {
  error.value = ''
  try {
    await api.post(`/admin/channel-monitors/${monitor.id}/duplicate`, undefined, {
      headers: { 'Idempotency-Key': newIdempotencyKey('monitor-duplicate') },
    })
    notice.value = t('monitorAdmin.duplicated', { name: monitor.name })
    await load()
  } catch (caught) {
    error.value = getErrorMessage(caught)
  }
}

async function remove(monitor: Monitor): Promise<void> {
  if (!window.confirm(t('monitorAdmin.confirmDelete', { name: monitor.name }))) return
  error.value = ''
  try {
    await api.delete(`/admin/channel-monitors/${monitor.id}`)
    notice.value = t('monitorAdmin.deleted', { name: monitor.name })
    if (monitors.value.length === 1 && page.value > 1) page.value -= 1
    await load()
  } catch (caught) {
    error.value = getErrorMessage(caught)
  }
}

// ---- Run now / history dialog ----
const detailFor = ref<Monitor | null>(null)
const detailMode = ref<'run' | 'history'>('history')
const entries = ref<CheckEntry[]>([])
const detailLoading = ref(false)
const detailError = ref('')

async function runNow(monitor: Monitor): Promise<void> {
  detailFor.value = monitor
  detailMode.value = 'run'
  entries.value = []
  detailError.value = ''
  detailLoading.value = true
  try {
    const { data } = await api.post<{ results: CheckEntry[] }>(`/admin/channel-monitors/${monitor.id}/run`)
    entries.value = Array.isArray(data?.results) ? data.results : []
    void load()
  } catch (caught) {
    detailError.value = getErrorMessage(caught)
  } finally {
    detailLoading.value = false
  }
}

async function openHistory(monitor: Monitor): Promise<void> {
  detailFor.value = monitor
  detailMode.value = 'history'
  entries.value = []
  detailError.value = ''
  detailLoading.value = true
  try {
    const { data } = await api.get<{ items: CheckEntry[] }>(`/admin/channel-monitors/${monitor.id}/history`, { params: { limit: 100 } })
    entries.value = Array.isArray(data?.items) ? data.items : []
  } catch (caught) {
    detailError.value = getErrorMessage(caught)
  } finally {
    detailLoading.value = false
  }
}

// ---- Create / edit dialog ----
const editing = ref<Monitor | null>(null)
const showForm = ref(false)
const saving = ref(false)
const formError = ref('')
const emptyForm = () => ({
  name: '',
  provider: 'openai' as Provider,
  apiMode: 'chat_completions',
  endpoint: '',
  apiKey: '',
  primaryModel: '',
  extraModels: '',
  groupName: '',
  intervalSeconds: 300,
  jitterSeconds: 0,
  enabled: true,
})
const form = ref(emptyForm())

const endpointPlaceholder = computed(() => ({
  openai: 'https://api.openai.com',
  anthropic: 'https://api.anthropic.com',
  gemini: 'https://generativelanguage.googleapis.com',
  grok: 'https://api.x.ai',
}[form.value.provider]))

function openCreate(): void {
  editing.value = null
  form.value = emptyForm()
  formError.value = ''
  showForm.value = true
}

function openEdit(monitor: Monitor): void {
  editing.value = monitor
  form.value = {
    name: monitor.name,
    provider: monitor.provider,
    apiMode: monitor.api_mode || 'chat_completions',
    endpoint: monitor.endpoint,
    apiKey: '',
    primaryModel: monitor.primary_model,
    extraModels: (monitor.extra_models || []).join('\n'),
    groupName: monitor.group_name || '',
    intervalSeconds: monitor.interval_seconds,
    jitterSeconds: monitor.jitter_seconds || 0,
    enabled: monitor.enabled,
  }
  formError.value = ''
  showForm.value = true
}

function closeForm(): void {
  showForm.value = false
}

function parseModels(text: string): string[] {
  return [...new Set(text.split(/[\s,]+/).map((item) => item.trim()).filter(Boolean))]
}

function validate(): string {
  const f = form.value
  if (!f.name.trim()) return t('monitorAdmin.errors.name')
  let url: URL | null = null
  try { url = new URL(f.endpoint.trim()) } catch { url = null }
  if (!url || url.protocol !== 'https:') return t('monitorAdmin.errors.endpoint')
  if ((url.pathname && url.pathname !== '/') || url.search || url.hash) return t('monitorAdmin.errors.endpointPath')
  if (!editing.value && !f.apiKey.trim()) return t('monitorAdmin.errors.apiKey')
  if (!f.primaryModel.trim()) return t('monitorAdmin.errors.model')
  if (!Number.isInteger(f.intervalSeconds) || f.intervalSeconds < 15 || f.intervalSeconds > 3600) return t('monitorAdmin.errors.interval')
  if (!Number.isInteger(f.jitterSeconds) || f.jitterSeconds < 0 || f.intervalSeconds - f.jitterSeconds < 15) return t('monitorAdmin.errors.jitter')
  return ''
}

async function submitForm(): Promise<void> {
  const invalid = validate()
  if (invalid) {
    formError.value = invalid
    return
  }
  saving.value = true
  formError.value = ''
  const f = form.value
  const body: Record<string, unknown> = {
    name: f.name.trim(),
    provider: f.provider,
    endpoint: f.endpoint.trim().replace(/\/+$/, ''),
    primary_model: f.primaryModel.trim(),
    extra_models: parseModels(f.extraModels),
    group_name: f.groupName.trim(),
    interval_seconds: f.intervalSeconds,
    jitter_seconds: f.jitterSeconds,
    enabled: f.enabled,
  }
  if (f.provider === 'openai') body.api_mode = f.apiMode
  if (f.apiKey.trim()) body.api_key = f.apiKey.trim()
  try {
    if (editing.value) {
      await api.put(`/admin/channel-monitors/${editing.value.id}`, body)
      notice.value = t('monitorAdmin.updated', { name: body.name })
    } else {
      await api.post('/admin/channel-monitors', body)
      notice.value = t('monitorAdmin.created', { name: body.name })
    }
    showForm.value = false
    await load()
  } catch (caught) {
    formError.value = getErrorMessage(caught)
  } finally {
    saving.value = false
  }
}

onMounted(() => {
  void loadFeature()
  void load()
})
</script>

<template>
  <section class="workspace-page ct-page monitor-admin-page">
    <header class="ct-heading">
      <div>
        <div class="ct-eyebrow"><i></i><span>CHANNEL MONITOR</span></div>
        <h1>{{ t('monitorAdmin.title') }}</h1>
        <p>{{ t('monitorAdmin.lead') }}</p>
      </div>
      <div class="ct-heading-actions">
        <button type="button" class="ct-button" :disabled="loading" @click="load">{{ t('common.refresh') }}</button>
        <button type="button" class="ct-button primary" @click="openCreate">{{ t('monitorAdmin.create') }}</button>
      </div>
    </header>

    <div v-if="featureOn !== null" class="ct-panel monitor-switch" :class="{ off: !featureOn }">
      <div>
        <strong>{{ featureOn ? t('monitorAdmin.switch.on') : t('monitorAdmin.switch.off') }}</strong>
        <small>{{ featureOn ? t('monitorAdmin.switch.onHint') : t('monitorAdmin.switch.offHint') }}</small>
      </div>
      <button type="button" class="ct-button" :disabled="toggling" @click="toggleFeature">
        {{ featureOn ? t('monitorAdmin.switch.turnOff') : t('monitorAdmin.switch.turnOn') }}
      </button>
    </div>

    <form class="ct-filters" @submit.prevent="applyFilters">
      <label class="ct-field ct-field--wide">
        <span>{{ t('monitorAdmin.filters.search') }}</span>
        <input v-model="search" type="search" :placeholder="t('monitorAdmin.filters.searchPlaceholder')" />
      </label>
      <label class="ct-field">
        <span>{{ t('monitorAdmin.filters.provider') }}</span>
        <select v-model="providerFilter">
          <option value="">{{ t('common.all') }}</option>
          <option v-for="provider in PROVIDERS" :key="provider" :value="provider">{{ t(`monitorAdmin.providers.${provider}`) }}</option>
        </select>
      </label>
      <label class="ct-field">
        <span>{{ t('monitorAdmin.filters.enabled') }}</span>
        <select v-model="enabledFilter">
          <option value="">{{ t('common.all') }}</option>
          <option value="true">{{ t('common.enabled') }}</option>
          <option value="false">{{ t('common.disabled') }}</option>
        </select>
      </label>
      <div class="ct-filter-actions">
        <button type="button" class="ct-button" @click="resetFilters">{{ t('common.reset') }}</button>
        <button type="submit" class="ct-button primary">{{ t('common.query') }}</button>
      </div>
    </form>

    <p v-if="error" class="ct-error" role="alert">{{ error }}</p>
    <p v-else-if="notice" class="ct-notice" role="status">{{ notice }}</p>

    <div class="ct-table-wrap">
      <table class="ct-table">
        <thead>
          <tr>
            <th>{{ t('monitorAdmin.columns.name') }}</th>
            <th>{{ t('monitorAdmin.columns.model') }}</th>
            <th>{{ t('monitorAdmin.columns.status') }}</th>
            <th class="num">{{ t('monitorAdmin.columns.availability') }}</th>
            <th class="hide-narrow">{{ t('monitorAdmin.columns.schedule') }}</th>
            <th>{{ t('monitorAdmin.columns.actions') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="monitor in monitors" :key="monitor.id" :class="{ 'monitor-off': !monitor.enabled }">
            <td>
              <strong :title="monitor.name">{{ monitor.name }}</strong>
              <small>{{ t(`monitorAdmin.providers.${monitor.provider}`) }}<template v-if="monitor.group_name"> · {{ monitor.group_name }}</template></small>
              <small v-if="monitor.api_key_decrypt_failed" class="monitor-warn">{{ t('monitorAdmin.keyBroken') }}</small>
            </td>
            <td>
              <strong class="mono" :title="monitor.primary_model">{{ monitor.primary_model }}</strong>
              <small v-if="monitor.extra_models?.length">{{ t('monitorAdmin.extraCount', { count: monitor.extra_models.length }) }}</small>
            </td>
            <td>
              <span class="ct-badge" :class="statusTone(monitor.primary_status)">{{ statusLabel(monitor.primary_status) }}</span>
              <small class="mono">{{ latency(monitor.primary_latency_ms) }}</small>
            </td>
            <td class="num mono">{{ monitor.primary_status ? percent(monitor.availability_7d) : '—' }}</td>
            <td class="hide-narrow">
              <span>{{ monitor.enabled ? t('monitorAdmin.every', { seconds: monitor.interval_seconds }) : t('common.disabled') }}</span>
              <small class="mono">{{ t('monitorAdmin.lastChecked') }} {{ formatTime(monitor.last_checked_at) }}</small>
            </td>
            <td>
              <div class="ct-row-actions">
                <button type="button" class="ct-button small" @click="runNow(monitor)">{{ t('monitorAdmin.actions.run') }}</button>
                <button type="button" class="ct-button small" @click="openHistory(monitor)">{{ t('monitorAdmin.actions.history') }}</button>
                <button type="button" class="ct-button small" @click="openEdit(monitor)">{{ t('common.edit') }}</button>
                <button type="button" class="ct-button small" @click="duplicate(monitor)">{{ t('monitorAdmin.actions.duplicate') }}</button>
                <button v-if="monitor.enabled" type="button" class="ct-button small" @click="setEnabled(monitor, false)">{{ t('monitorAdmin.actions.pause') }}</button>
                <button v-else type="button" class="ct-button small" @click="setEnabled(monitor, true)">{{ t('monitorAdmin.actions.resume') }}</button>
                <button type="button" class="ct-button small danger" @click="remove(monitor)">{{ t('common.delete') }}</button>
              </div>
            </td>
          </tr>
          <tr v-if="!loading && !monitors.length">
            <td colspan="6" class="ct-empty">{{ t('monitorAdmin.empty') }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <footer class="ct-pager">
      <span>{{ t('common.pager', { total, page, pages }) }}</span>
      <div>
        <button type="button" class="ct-button" :disabled="loading || page <= 1" @click="goTo(page - 1)">{{ t('common.prev') }}</button>
        <button type="button" class="ct-button" :disabled="loading || page >= pages" @click="goTo(page + 1)">{{ t('common.next') }}</button>
      </div>
    </footer>

    <Teleport to="body">
      <div v-if="showForm" class="ct-overlay modal" role="presentation" @click.self="closeForm" @keydown.esc="closeForm">
        <section class="ct-modal" role="dialog" aria-modal="true" aria-labelledby="monitor-form-title">
          <header>
            <div>
              <span class="ct-eyebrow"><i></i><span>{{ editing ? 'EDIT' : 'CREATE' }}</span></span>
              <h2 id="monitor-form-title">{{ editing ? t('monitorAdmin.editTitle', { name: editing.name }) : t('monitorAdmin.create') }}</h2>
            </div>
            <button type="button" class="ct-button" @click="closeForm">{{ t('common.close') }}</button>
          </header>
          <form class="ct-form" @submit.prevent="submitForm">
            <label class="ct-field">
              <span>{{ t('monitorAdmin.form.name') }}</span>
              <input v-model="form.name" type="text" maxlength="100" />
            </label>
            <label class="ct-field">
              <span>{{ t('monitorAdmin.form.group') }}</span>
              <input v-model="form.groupName" type="text" maxlength="100" :placeholder="t('monitorAdmin.form.groupPlaceholder')" />
            </label>
            <label class="ct-field">
              <span>{{ t('monitorAdmin.form.provider') }}</span>
              <select v-model="form.provider">
                <option v-for="provider in PROVIDERS" :key="provider" :value="provider">{{ t(`monitorAdmin.providers.${provider}`) }}</option>
              </select>
            </label>
            <label v-if="form.provider === 'openai'" class="ct-field">
              <span>{{ t('monitorAdmin.form.apiMode') }}</span>
              <select v-model="form.apiMode">
                <option value="chat_completions">Chat Completions</option>
                <option value="responses">Responses</option>
              </select>
            </label>
            <label class="ct-field ct-field--full">
              <span>{{ t('monitorAdmin.form.endpoint') }}</span>
              <input v-model="form.endpoint" type="url" maxlength="500" :placeholder="endpointPlaceholder" />
              <small>{{ t('monitorAdmin.form.endpointHint') }}</small>
            </label>
            <label class="ct-field ct-field--full">
              <span>{{ t('monitorAdmin.form.apiKey') }}</span>
              <input v-model="form.apiKey" type="password" autocomplete="new-password" maxlength="2000" :placeholder="editing ? t('monitorAdmin.form.apiKeyKeep', { masked: editing.api_key_masked }) : ''" />
            </label>
            <label class="ct-field ct-field--full">
              <span>{{ t('monitorAdmin.form.primaryModel') }}</span>
              <input v-model="form.primaryModel" type="text" maxlength="200" placeholder="gpt-4o-mini" />
            </label>
            <label class="ct-field ct-field--full">
              <span>{{ t('monitorAdmin.form.extraModels') }}</span>
              <textarea v-model="form.extraModels" rows="3" :placeholder="t('monitorAdmin.form.extraModelsPlaceholder')"></textarea>
            </label>
            <label class="ct-field">
              <span>{{ t('monitorAdmin.form.interval') }}</span>
              <input v-model.number="form.intervalSeconds" type="number" min="15" max="3600" step="1" />
              <small>{{ t('monitorAdmin.form.intervalHint') }}</small>
            </label>
            <label class="ct-field">
              <span>{{ t('monitorAdmin.form.jitter') }}</span>
              <input v-model.number="form.jitterSeconds" type="number" min="0" step="1" />
              <small>{{ t('monitorAdmin.form.jitterHint') }}</small>
            </label>
            <label class="ct-check ct-field--full">
              <input v-model="form.enabled" type="checkbox" /> {{ t('monitorAdmin.form.enabled') }}
            </label>
            <p v-if="formError" class="ct-error ct-field--full" role="alert">{{ formError }}</p>
            <div class="ct-form-actions">
              <button type="button" class="ct-button" @click="closeForm">{{ t('common.cancel') }}</button>
              <button type="submit" class="ct-button primary" :disabled="saving">{{ saving ? t('common.saving') : t('common.save') }}</button>
            </div>
          </form>
        </section>
      </div>

      <div v-if="detailFor" class="ct-overlay modal" role="presentation" @click.self="detailFor = null" @keydown.esc="detailFor = null">
        <section class="ct-modal monitor-detail" role="dialog" aria-modal="true" aria-labelledby="monitor-detail-title">
          <header>
            <div>
              <span class="ct-eyebrow"><i></i><span>{{ detailMode === 'run' ? 'CHECK' : 'HISTORY' }}</span></span>
              <h2 id="monitor-detail-title">{{ detailMode === 'run' ? t('monitorAdmin.runTitle', { name: detailFor.name }) : t('monitorAdmin.historyTitle', { name: detailFor.name }) }}</h2>
            </div>
            <button type="button" class="ct-button" @click="detailFor = null">{{ t('common.close') }}</button>
          </header>
          <p v-if="detailLoading" class="ct-muted">{{ detailMode === 'run' ? t('monitorAdmin.running') : t('common.loading') }}</p>
          <p v-if="detailError" class="ct-error" role="alert">{{ detailError }}</p>
          <div v-if="!detailLoading" class="ct-table-wrap">
            <table class="ct-table monitor-entries">
              <thead>
                <tr>
                  <th>{{ t('monitorAdmin.columns.time') }}</th>
                  <th>{{ t('monitorAdmin.columns.model') }}</th>
                  <th>{{ t('monitorAdmin.columns.status') }}</th>
                  <th class="num">{{ t('monitorAdmin.columns.latency') }}</th>
                  <th>{{ t('monitorAdmin.columns.message') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(entry, index) in entries" :key="entry.id ?? index">
                  <td class="mono nowrap">{{ formatTime(entry.checked_at) }}</td>
                  <td class="mono">{{ entry.model }}</td>
                  <td><span class="ct-badge" :class="statusTone(entry.status)">{{ statusLabel(entry.status) }}</span></td>
                  <td class="num mono">{{ latency(entry.latency_ms) }}</td>
                  <td class="monitor-message">{{ entry.message || '—' }}</td>
                </tr>
                <tr v-if="!entries.length && !detailError">
                  <td colspan="5" class="ct-empty">{{ t('monitorAdmin.noEntries') }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
.monitor-switch { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 14px; }
.monitor-switch strong { display: block; font-size: .86rem; }
.monitor-switch small { display: block; margin-top: 4px; color: var(--ct-muted); font-size: .74rem; line-height: 1.5; }
.monitor-switch.off { border-color: rgba(214, 160, 76, .45); }
.monitor-off td { opacity: .6; }
.monitor-off td:last-child { opacity: 1; }
.monitor-warn { color: var(--ct-bad); }
.monitor-detail { width: min(920px, calc(100vw - 32px)); }
.monitor-entries { min-width: 640px; }
.monitor-message { max-width: 320px; color: var(--ct-muted); overflow-wrap: anywhere; }
</style>
