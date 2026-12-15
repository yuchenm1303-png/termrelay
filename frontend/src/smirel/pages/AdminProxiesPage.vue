<script setup lang="ts">
// Outbound proxies (/admin/proxies) that upstream accounts can route
// through. Note for updates: the backend overwrites expiry, fallback and
// warning fields on every PUT, so every update sends them in full.
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { api, getErrorMessage } from '../core/api'
import '../styles/console-table.css'

const { t, locale } = useI18n()

type Protocol = 'http' | 'https' | 'socks5' | 'socks5h'
type FallbackMode = 'none' | 'proxy' | 'direct'

type Proxy = {
  id: number
  name: string
  protocol: Protocol
  host: string
  port: number
  username: string
  status: 'active' | 'inactive'
  expires_at?: string | null
  fallback_mode: FallbackMode | ''
  backup_proxy_id?: number | null
  expiry_warn_days: number
  account_count: number
  latency_ms?: number
  latency_status?: string
  latency_message?: string
  ip_address?: string
  country?: string
  city?: string
  quality_grade?: string
  quality_score?: number
}

type TestResult = { success: boolean; message: string; latency_ms?: number; ip_address?: string; city?: string; region?: string; country?: string }

type QualityResult = {
  score: number
  grade: string
  summary: string
  exit_ip?: string
  country?: string
  base_latency_ms?: number
  passed_count: number
  warn_count: number
  failed_count: number
  challenge_count: number
  items: Array<{ target: string; status: 'pass' | 'warn' | 'fail' | 'challenge'; http_status?: number; latency_ms?: number; message?: string }>
}

type Paged<T> = { items: T[]; total: number; page: number; page_size: number; pages: number }

const PROTOCOLS: Protocol[] = ['http', 'https', 'socks5', 'socks5h']
const PAGE_SIZE = 50

const proxies = ref<Proxy[]>([])
const allProxies = ref<Proxy[]>([])
const total = ref(0)
const page = ref(1)
const pages = ref(1)
const loading = ref(false)
const error = ref('')
const notice = ref('')
const search = ref('')
const protocolFilter = ref('')
const statusFilter = ref('')
const testing = ref<number | null>(null)

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const params: Record<string, string | number> = { page: page.value, page_size: PAGE_SIZE }
    if (search.value.trim()) params.search = search.value.trim()
    if (protocolFilter.value) params.protocol = protocolFilter.value
    if (statusFilter.value) params.status = statusFilter.value
    const { data } = await api.get<Paged<Proxy>>('/admin/proxies', { params })
    proxies.value = Array.isArray(data?.items) ? data.items : []
    total.value = Number(data?.total || 0)
    pages.value = Math.max(1, Number(data?.pages || 1))
  } catch (caught) {
    error.value = getErrorMessage(caught)
    proxies.value = []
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
  protocolFilter.value = ''
  statusFilter.value = ''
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

function isExpired(proxy: Proxy): boolean {
  return Boolean(proxy.expires_at) && new Date(proxy.expires_at as string).getTime() <= Date.now()
}

function expiresSoon(proxy: Proxy): boolean {
  if (!proxy.expires_at || isExpired(proxy)) return false
  const days = proxy.expiry_warn_days > 0 ? proxy.expiry_warn_days : 7
  return new Date(proxy.expires_at).getTime() - Date.now() < days * 86_400_000
}

function address(proxy: Proxy): string {
  return `${proxy.protocol}://${proxy.host}:${proxy.port}`
}

function exitLocation(proxy: Proxy): string {
  return [proxy.city, proxy.country].filter(Boolean).join(', ')
}

function unixOrNull(value?: string | null): number | null {
  if (!value) return null
  const time = new Date(value).getTime()
  return Number.isNaN(time) ? null : Math.floor(time / 1000)
}

// Full update body for an existing proxy, with optional overrides.
function updateBody(proxy: Proxy, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    expires_at: unixOrNull(proxy.expires_at),
    fallback_mode: proxy.fallback_mode || 'none',
    backup_proxy_id: proxy.backup_proxy_id ?? null,
    expiry_warn_days: proxy.expiry_warn_days || 0,
    ...overrides,
  }
}

async function setStatus(proxy: Proxy, status: Proxy['status']): Promise<void> {
  error.value = ''
  try {
    await api.put(`/admin/proxies/${proxy.id}`, updateBody(proxy, { status }))
    notice.value = status === 'active' ? t('proxiesAdmin.enabledNotice', { name: proxy.name }) : t('proxiesAdmin.disabledNotice', { name: proxy.name })
    await load()
  } catch (caught) {
    error.value = getErrorMessage(caught)
  }
}

async function remove(proxy: Proxy): Promise<void> {
  if (proxy.account_count > 0) {
    error.value = t('proxiesAdmin.inUse', { name: proxy.name, count: proxy.account_count })
    return
  }
  if (!window.confirm(t('proxiesAdmin.confirmDelete', { name: proxy.name }))) return
  error.value = ''
  try {
    await api.delete(`/admin/proxies/${proxy.id}`)
    notice.value = t('proxiesAdmin.deleted', { name: proxy.name })
    if (proxies.value.length === 1 && page.value > 1) page.value -= 1
    await load()
  } catch (caught) {
    error.value = getErrorMessage(caught)
  }
}

async function testProxy(proxy: Proxy): Promise<void> {
  testing.value = proxy.id
  error.value = ''
  notice.value = ''
  try {
    const { data } = await api.post<TestResult>(`/admin/proxies/${proxy.id}/test`)
    // Reload first: load() clears error, which would hide a failed test result.
    await load()
    if (data?.success) {
      const where = [data.city, data.region, data.country].filter(Boolean).join(', ')
      notice.value = t('proxiesAdmin.testOk', { name: proxy.name, latency: data.latency_ms ?? '—', ip: data.ip_address || '—', where: where || '—' })
    } else {
      error.value = t('proxiesAdmin.testFailed', { name: proxy.name, message: data?.message || '' })
    }
  } catch (caught) {
    error.value = getErrorMessage(caught)
  } finally {
    testing.value = null
  }
}

// ---- Quality check dialog ----
const qualityFor = ref<Proxy | null>(null)
const quality = ref<QualityResult | null>(null)
const qualityError = ref('')

async function checkQuality(proxy: Proxy): Promise<void> {
  qualityFor.value = proxy
  quality.value = null
  qualityError.value = ''
  try {
    const { data } = await api.post<QualityResult>(`/admin/proxies/${proxy.id}/quality-check`)
    quality.value = data
    void load()
  } catch (caught) {
    qualityError.value = getErrorMessage(caught)
  }
}

function qualityTone(status: string): string {
  if (status === 'pass') return 'ok'
  if (status === 'warn' || status === 'challenge') return 'warn'
  return 'bad'
}

// ---- Create / edit dialog ----
const editing = ref<Proxy | null>(null)
const showForm = ref(false)
const saving = ref(false)
const formError = ref('')
const emptyForm = () => ({
  name: '',
  protocol: 'http' as Protocol,
  host: '',
  port: 8080 as number | '',
  username: '',
  password: '',
  expiresAt: '',
  warnDays: 7,
  fallback: 'none' as FallbackMode,
  backupId: '' as number | '',
})
const form = ref(emptyForm())

const backupOptions = computed(() => allProxies.value.filter((proxy) => proxy.id !== editing.value?.id))

async function loadAll(): Promise<void> {
  try {
    const { data } = await api.get<Proxy[]>('/admin/proxies/all')
    allProxies.value = Array.isArray(data) ? data : []
  } catch {
    allProxies.value = []
  }
}

function toLocalInput(value?: string | null): string {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function openCreate(): void {
  editing.value = null
  form.value = emptyForm()
  formError.value = ''
  showForm.value = true
  void loadAll()
}

function openEdit(proxy: Proxy): void {
  editing.value = proxy
  form.value = {
    name: proxy.name,
    protocol: proxy.protocol,
    host: proxy.host,
    port: proxy.port,
    username: proxy.username || '',
    password: '',
    expiresAt: toLocalInput(proxy.expires_at),
    warnDays: proxy.expiry_warn_days || 0,
    fallback: (proxy.fallback_mode || 'none') as FallbackMode,
    backupId: proxy.backup_proxy_id ?? '',
  }
  formError.value = ''
  showForm.value = true
  void loadAll()
}

function validate(): string {
  const f = form.value
  if (!f.name.trim()) return t('proxiesAdmin.errors.name')
  if (!f.host.trim() || /[\s/]/.test(f.host.trim())) return t('proxiesAdmin.errors.host')
  if (!Number.isInteger(f.port) || Number(f.port) < 1 || Number(f.port) > 65535) return t('proxiesAdmin.errors.port')
  if (!Number.isInteger(f.warnDays) || f.warnDays < 0) return t('proxiesAdmin.errors.warnDays')
  if (f.fallback === 'proxy' && !f.backupId) return t('proxiesAdmin.errors.backup')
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
    protocol: f.protocol,
    host: f.host.trim(),
    port: Number(f.port),
    username: f.username.trim(),
    expires_at: f.expiresAt ? Math.floor(new Date(f.expiresAt).getTime() / 1000) : null,
    expiry_warn_days: f.warnDays,
    fallback_mode: f.fallback,
    backup_proxy_id: f.fallback === 'proxy' && f.backupId ? f.backupId : null,
  }
  if (f.password) body.password = f.password
  try {
    if (editing.value) {
      await api.put(`/admin/proxies/${editing.value.id}`, body)
      notice.value = t('proxiesAdmin.updated', { name: body.name })
    } else {
      await api.post('/admin/proxies', body)
      notice.value = t('proxiesAdmin.created', { name: body.name })
    }
    showForm.value = false
    await load()
  } catch (caught) {
    formError.value = getErrorMessage(caught)
  } finally {
    saving.value = false
  }
}

// ---- Bulk add dialog ----
const showBulk = ref(false)
const bulkText = ref('')
const bulkError = ref('')
const bulkSaving = ref(false)

type BulkItem = { protocol: Protocol; host: string; port: number; username: string; password: string }

// One proxy per line: protocol://[user:pass@]host:port
function parseBulk(text: string): { items: BulkItem[]; bad: number[] } {
  const items: BulkItem[] = []
  const bad: number[] = []
  text.split('\n').forEach((raw, index) => {
    const line = raw.trim()
    if (!line) return
    try {
      const url = new URL(line)
      const protocol = url.protocol.replace(':', '') as Protocol
      const port = Number(url.port)
      if (!PROTOCOLS.includes(protocol) || !url.hostname || !Number.isInteger(port) || port < 1) throw new Error('bad')
      items.push({ protocol, host: url.hostname, port, username: decodeURIComponent(url.username), password: decodeURIComponent(url.password) })
    } catch {
      bad.push(index + 1)
    }
  })
  return { items, bad }
}

function openBulk(): void {
  bulkText.value = ''
  bulkError.value = ''
  showBulk.value = true
}

async function submitBulk(): Promise<void> {
  const { items, bad } = parseBulk(bulkText.value)
  if (bad.length) {
    bulkError.value = t('proxiesAdmin.bulk.badLines', { lines: bad.slice(0, 10).join(', ') })
    return
  }
  if (!items.length) {
    bulkError.value = t('proxiesAdmin.bulk.empty')
    return
  }
  bulkSaving.value = true
  bulkError.value = ''
  try {
    const { data } = await api.post<{ created: number; skipped: number }>('/admin/proxies/batch', { proxies: items })
    notice.value = t('proxiesAdmin.bulk.done', { created: data?.created ?? 0, skipped: data?.skipped ?? 0 })
    showBulk.value = false
    page.value = 1
    await load()
  } catch (caught) {
    bulkError.value = getErrorMessage(caught)
  } finally {
    bulkSaving.value = false
  }
}

onMounted(load)
</script>

<template>
  <section class="workspace-page ct-page proxies-page">
    <header class="ct-heading">
      <div>
        <div class="ct-eyebrow"><i></i><span>PROXIES</span></div>
        <h1>{{ t('proxiesAdmin.title') }}</h1>
        <p>{{ t('proxiesAdmin.lead') }}</p>
      </div>
      <div class="ct-heading-actions">
        <button type="button" class="ct-button" @click="openBulk">{{ t('proxiesAdmin.bulk.open') }}</button>
        <button type="button" class="ct-button primary" @click="openCreate">{{ t('proxiesAdmin.create') }}</button>
      </div>
    </header>

    <form class="ct-filters" @submit.prevent="applyFilters">
      <label class="ct-field ct-field--wide">
        <span>{{ t('proxiesAdmin.filters.search') }}</span>
        <input v-model="search" type="search" :placeholder="t('proxiesAdmin.filters.searchPlaceholder')" />
      </label>
      <label class="ct-field">
        <span>{{ t('proxiesAdmin.filters.protocol') }}</span>
        <select v-model="protocolFilter">
          <option value="">{{ t('common.all') }}</option>
          <option v-for="protocol in PROTOCOLS" :key="protocol" :value="protocol">{{ protocol }}</option>
        </select>
      </label>
      <label class="ct-field">
        <span>{{ t('proxiesAdmin.filters.status') }}</span>
        <select v-model="statusFilter">
          <option value="">{{ t('common.all') }}</option>
          <option value="active">{{ t('common.enabled') }}</option>
          <option value="inactive">{{ t('common.disabled') }}</option>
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
            <th>{{ t('proxiesAdmin.columns.name') }}</th>
            <th>{{ t('proxiesAdmin.columns.status') }}</th>
            <th class="hide-narrow">{{ t('proxiesAdmin.columns.exit') }}</th>
            <th class="num">{{ t('proxiesAdmin.columns.accounts') }}</th>
            <th class="hide-narrow">{{ t('proxiesAdmin.columns.expires') }}</th>
            <th>{{ t('proxiesAdmin.columns.actions') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="proxy in proxies" :key="proxy.id">
            <td>
              <strong :title="proxy.name">{{ proxy.name }}</strong>
              <small class="mono">{{ address(proxy) }}<template v-if="proxy.username"> · {{ proxy.username }}</template></small>
            </td>
            <td>
              <span v-if="proxy.status !== 'active'" class="ct-badge">{{ t('common.disabled') }}</span>
              <span v-else-if="isExpired(proxy)" class="ct-badge bad">{{ t('proxiesAdmin.expired') }}</span>
              <span v-else-if="proxy.latency_status === 'failed'" class="ct-badge bad" :title="proxy.latency_message">{{ t('proxiesAdmin.unreachable') }}</span>
              <span v-else class="ct-badge ok">{{ t('common.enabled') }}</span>
              <small v-if="typeof proxy.latency_ms === 'number'" class="mono">{{ proxy.latency_ms }} ms</small>
            </td>
            <td class="hide-narrow">
              <span class="mono">{{ proxy.ip_address || '—' }}</span>
              <small v-if="exitLocation(proxy)">{{ exitLocation(proxy) }}</small>
              <small v-if="proxy.quality_grade">{{ t('proxiesAdmin.grade', { grade: proxy.quality_grade, score: proxy.quality_score ?? '—' }) }}</small>
            </td>
            <td class="num mono">{{ proxy.account_count }}</td>
            <td class="hide-narrow mono nowrap">
              <span :class="{ 'proxy-warn': expiresSoon(proxy), 'proxy-bad': isExpired(proxy) }">{{ proxy.expires_at ? formatTime(proxy.expires_at) : t('proxiesAdmin.noExpiry') }}</span>
              <small v-if="proxy.expires_at && proxy.fallback_mode && proxy.fallback_mode !== 'none'">{{ t(`proxiesAdmin.fallbackShort.${proxy.fallback_mode}`) }}</small>
            </td>
            <td>
              <div class="ct-row-actions">
                <button type="button" class="ct-button small" :disabled="testing === proxy.id" @click="testProxy(proxy)">{{ testing === proxy.id ? t('proxiesAdmin.testing') : t('proxiesAdmin.actions.test') }}</button>
                <button type="button" class="ct-button small" @click="checkQuality(proxy)">{{ t('proxiesAdmin.actions.quality') }}</button>
                <button type="button" class="ct-button small" @click="openEdit(proxy)">{{ t('common.edit') }}</button>
                <button v-if="proxy.status === 'active'" type="button" class="ct-button small" @click="setStatus(proxy, 'inactive')">{{ t('proxiesAdmin.actions.disable') }}</button>
                <button v-else type="button" class="ct-button small" @click="setStatus(proxy, 'active')">{{ t('proxiesAdmin.actions.enable') }}</button>
                <button type="button" class="ct-button small danger" @click="remove(proxy)">{{ t('common.delete') }}</button>
              </div>
            </td>
          </tr>
          <tr v-if="!loading && !proxies.length">
            <td colspan="6" class="ct-empty">{{ t('proxiesAdmin.empty') }}</td>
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
      <div v-if="showForm" class="ct-overlay modal" role="presentation" @click.self="showForm = false" @keydown.esc="showForm = false">
        <section class="ct-modal" role="dialog" aria-modal="true" aria-labelledby="proxy-form-title">
          <header>
            <div>
              <span class="ct-eyebrow"><i></i><span>{{ editing ? 'EDIT' : 'CREATE' }}</span></span>
              <h2 id="proxy-form-title">{{ editing ? t('proxiesAdmin.editTitle', { name: editing.name }) : t('proxiesAdmin.create') }}</h2>
            </div>
            <button type="button" class="ct-button" @click="showForm = false">{{ t('common.close') }}</button>
          </header>
          <form class="ct-form" @submit.prevent="submitForm">
            <label class="ct-field ct-field--full">
              <span>{{ t('proxiesAdmin.form.name') }}</span>
              <input v-model="form.name" type="text" maxlength="100" />
            </label>
            <label class="ct-field">
              <span>{{ t('proxiesAdmin.form.protocol') }}</span>
              <select v-model="form.protocol">
                <option v-for="protocol in PROTOCOLS" :key="protocol" :value="protocol">{{ protocol }}</option>
              </select>
            </label>
            <label class="ct-field">
              <span>{{ t('proxiesAdmin.form.port') }}</span>
              <input v-model.number="form.port" type="number" min="1" max="65535" step="1" />
            </label>
            <label class="ct-field ct-field--full">
              <span>{{ t('proxiesAdmin.form.host') }}</span>
              <input v-model="form.host" type="text" placeholder="proxy.example.com" />
            </label>
            <label class="ct-field">
              <span>{{ t('proxiesAdmin.form.username') }}</span>
              <input v-model="form.username" type="text" autocomplete="off" />
            </label>
            <label class="ct-field">
              <span>{{ t('proxiesAdmin.form.password') }}</span>
              <input v-model="form.password" type="password" autocomplete="new-password" :placeholder="editing ? t('proxiesAdmin.form.passwordKeep') : ''" />
            </label>
            <label class="ct-field">
              <span>{{ t('proxiesAdmin.form.expires') }}</span>
              <input v-model="form.expiresAt" type="datetime-local" />
              <small>{{ t('proxiesAdmin.form.expiresHint') }}</small>
            </label>
            <label class="ct-field">
              <span>{{ t('proxiesAdmin.form.warnDays') }}</span>
              <input v-model.number="form.warnDays" type="number" min="0" step="1" />
            </label>
            <label class="ct-field">
              <span>{{ t('proxiesAdmin.form.fallback') }}</span>
              <select v-model="form.fallback">
                <option value="none">{{ t('proxiesAdmin.fallback.none') }}</option>
                <option value="proxy">{{ t('proxiesAdmin.fallback.proxy') }}</option>
                <option value="direct">{{ t('proxiesAdmin.fallback.direct') }}</option>
              </select>
            </label>
            <label v-if="form.fallback === 'proxy'" class="ct-field">
              <span>{{ t('proxiesAdmin.form.backup') }}</span>
              <select v-model="form.backupId">
                <option value="">{{ t('common.choose') }}</option>
                <option v-for="option in backupOptions" :key="option.id" :value="option.id">{{ option.name }}</option>
              </select>
            </label>
            <p v-if="formError" class="ct-error ct-field--full" role="alert">{{ formError }}</p>
            <div class="ct-form-actions">
              <button type="button" class="ct-button" @click="showForm = false">{{ t('common.cancel') }}</button>
              <button type="submit" class="ct-button primary" :disabled="saving">{{ saving ? t('common.saving') : t('common.save') }}</button>
            </div>
          </form>
        </section>
      </div>

      <div v-if="showBulk" class="ct-overlay modal" role="presentation" @click.self="showBulk = false" @keydown.esc="showBulk = false">
        <section class="ct-modal" role="dialog" aria-modal="true" aria-labelledby="proxy-bulk-title">
          <header>
            <div>
              <span class="ct-eyebrow"><i></i><span>BULK</span></span>
              <h2 id="proxy-bulk-title">{{ t('proxiesAdmin.bulk.title') }}</h2>
            </div>
            <button type="button" class="ct-button" @click="showBulk = false">{{ t('common.close') }}</button>
          </header>
          <form class="ct-form" @submit.prevent="submitBulk">
            <label class="ct-field ct-field--full">
              <span>{{ t('proxiesAdmin.bulk.label') }}</span>
              <textarea v-model="bulkText" rows="8" class="mono" placeholder="http://user:pass@1.2.3.4:8080&#10;socks5://5.6.7.8:1080"></textarea>
              <small>{{ t('proxiesAdmin.bulk.hint') }}</small>
            </label>
            <p v-if="bulkError" class="ct-error ct-field--full" role="alert">{{ bulkError }}</p>
            <div class="ct-form-actions">
              <button type="button" class="ct-button" @click="showBulk = false">{{ t('common.cancel') }}</button>
              <button type="submit" class="ct-button primary" :disabled="bulkSaving">{{ bulkSaving ? t('common.saving') : t('proxiesAdmin.bulk.submit') }}</button>
            </div>
          </form>
        </section>
      </div>

      <div v-if="qualityFor" class="ct-overlay modal" role="presentation" @click.self="qualityFor = null" @keydown.esc="qualityFor = null">
        <section class="ct-modal proxy-quality" role="dialog" aria-modal="true" aria-labelledby="proxy-quality-title">
          <header>
            <div>
              <span class="ct-eyebrow"><i></i><span>QUALITY</span></span>
              <h2 id="proxy-quality-title">{{ t('proxiesAdmin.quality.title', { name: qualityFor.name }) }}</h2>
            </div>
            <button type="button" class="ct-button" @click="qualityFor = null">{{ t('common.close') }}</button>
          </header>
          <p v-if="qualityError" class="ct-error" role="alert">{{ qualityError }}</p>
          <p v-else-if="!quality" class="ct-muted proxy-quality-wait">{{ t('proxiesAdmin.quality.running') }}</p>
          <template v-else>
            <div class="ct-stats proxy-quality-stats">
              <div class="ct-stat"><span>{{ t('proxiesAdmin.quality.score') }}</span><strong>{{ quality.score }} · {{ quality.grade }}</strong></div>
              <div class="ct-stat"><span>{{ t('proxiesAdmin.quality.exit') }}</span><strong class="mono">{{ quality.exit_ip || '—' }}</strong><small>{{ quality.country || '' }}</small></div>
              <div class="ct-stat"><span>{{ t('proxiesAdmin.quality.results') }}</span><strong>{{ quality.passed_count }} / {{ quality.warn_count + quality.challenge_count }} / {{ quality.failed_count }}</strong><small>{{ t('proxiesAdmin.quality.legend') }}</small></div>
            </div>
            <p v-if="quality.summary" class="ct-muted">{{ quality.summary }}</p>
            <div class="ct-table-wrap">
              <table class="ct-table proxy-quality-table">
                <thead>
                  <tr>
                    <th>{{ t('proxiesAdmin.quality.target') }}</th>
                    <th>{{ t('proxiesAdmin.columns.status') }}</th>
                    <th class="num">HTTP</th>
                    <th class="num">{{ t('proxiesAdmin.quality.latency') }}</th>
                    <th>{{ t('proxiesAdmin.quality.message') }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="item in quality.items" :key="item.target">
                    <td class="mono">{{ item.target }}</td>
                    <td><span class="ct-badge" :class="qualityTone(item.status)">{{ t(`proxiesAdmin.quality.status.${item.status}`) }}</span></td>
                    <td class="num mono">{{ item.http_status || '—' }}</td>
                    <td class="num mono">{{ item.latency_ms ? `${item.latency_ms} ms` : '—' }}</td>
                    <td class="proxy-message">{{ item.message || '—' }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </template>
        </section>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
.proxy-warn { color: var(--ct-warn); }
.proxy-bad { color: var(--ct-bad); }
.proxy-quality { width: min(860px, calc(100vw - 32px)); }
.proxy-quality-wait { margin-top: 16px; }
.proxy-quality-stats { margin-top: 16px; }
.proxy-quality-table { min-width: 600px; }
.proxy-message { max-width: 280px; color: var(--ct-muted); overflow-wrap: anywhere; }
</style>
