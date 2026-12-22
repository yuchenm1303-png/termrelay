<script setup lang="ts">
// Admin audit trail viewer (GET /admin/audit-logs, GET /admin/audit-logs/:id).
// Read-only by design: clearing stays an API-only, TOTP-gated operation that
// always keeps the most recent 30 days (backend AuditClearProtectedDays).
import { useI18n } from 'vue-i18n'
import { computed, onMounted, ref } from 'vue'
import UiDialog from '../components/ui/UiDialog.vue'
import { api, getErrorMessage } from '../core/api'
import '../styles/console-table.css'

const { t, locale } = useI18n()

export type AuditLogEntry = {
  id: number
  created_at: string
  actor_user_id?: number
  actor_email: string
  actor_role: string
  auth_method: string
  credential_masked: string
  action: string
  method: string
  path: string
  request_id: string
  client_ip: string
  user_agent: string
  request_body?: string
  status_code: number
  latency_ms: number
  extra?: Record<string, unknown>
}

type AuditLogPage = { items: AuditLogEntry[]; total: number; page: number; page_size: number; pages: number }

const PAGE_SIZE = 50

const logs = ref<AuditLogEntry[]>([])
const total = ref(0)
const page = ref(1)
const pages = ref(1)
const loading = ref(false)
const error = ref('')

const query = ref('')
const method = ref('')
const outcome = ref<'' | 'true' | 'false'>('')
const authMethod = ref('')
const startDate = ref('')
const endDate = ref('')

const selected = ref<AuditLogEntry | null>(null)
const detailLoading = ref(false)
const detailError = ref('')

const authMethodLabels = computed<Record<string, string>>(() => ({
  jwt: t('auditLogs.auth.jwt'),
  admin_api_key: t('auditLogs.auth.adminKey'),
  passkey: 'Passkey',
}))

function dayBoundary(value: string, endOfDay: boolean): string | undefined {
  if (!value) return undefined
  const [y, m, d] = value.split('-').map(Number)
  if (!y || !m || !d) return undefined
  const date = endOfDay ? new Date(y, m - 1, d, 23, 59, 59, 999) : new Date(y, m - 1, d, 0, 0, 0, 0)
  return date.toISOString()
}

const filterParams = computed(() => {
  const params: Record<string, string | number> = { page: page.value, page_size: PAGE_SIZE }
  if (query.value.trim()) params.q = query.value.trim()
  if (method.value) params.method = method.value
  if (outcome.value) params.success = outcome.value
  if (authMethod.value) params.auth_method = authMethod.value
  const start = dayBoundary(startDate.value, false)
  const end = dayBoundary(endDate.value, true)
  if (start) params.start_time = start
  if (end) params.end_time = end
  return params
})

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const { data } = await api.get<AuditLogPage>('/admin/audit-logs', { params: filterParams.value })
    logs.value = Array.isArray(data?.items) ? data.items : []
    total.value = Number(data?.total || 0)
    pages.value = Math.max(1, Number(data?.pages || 1))
  } catch (caught) {
    error.value = getErrorMessage(caught)
    logs.value = []
  } finally {
    loading.value = false
  }
}

function applyFilters(): void {
  page.value = 1
  void load()
}

function resetFilters(): void {
  query.value = ''
  method.value = ''
  outcome.value = ''
  authMethod.value = ''
  startDate.value = ''
  endDate.value = ''
  applyFilters()
}

function goTo(next: number): void {
  if (next < 1 || next > pages.value || next === page.value) return
  page.value = next
  void load()
}

async function openDetail(entry: AuditLogEntry): Promise<void> {
  selected.value = entry
  detailError.value = ''
  detailLoading.value = true
  try {
    const { data } = await api.get<AuditLogEntry>('/admin/audit-logs/' + entry.id)
    if (selected.value?.id === entry.id && data) selected.value = data
  } catch (caught) {
    detailError.value = getErrorMessage(caught)
  } finally {
    detailLoading.value = false
  }
}

function closeDetail(): void {
  selected.value = null
}

function formatTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString(locale.value, { hour12: false })
}

function succeeded(entry: AuditLogEntry): boolean {
  return entry.status_code > 0 && entry.status_code < 400
}

function pretty(value: unknown): string {
  if (value === undefined || value === null || value === '') return ''
  if (typeof value === 'string') {
    try { return JSON.stringify(JSON.parse(value), null, 2) } catch { return value }
  }
  return JSON.stringify(value, null, 2)
}

onMounted(load)
</script>

<template>
  <section class="workspace-page ct-page audit-page">
    <header class="ct-heading">
      <div>
        <div class="ct-eyebrow"><i></i><span>AUDIT TRAIL</span></div>
        <h1>{{ t('auditLogs.title') }}</h1>
        <p>{{ t('auditLogs.lead') }}</p>
      </div>
      <button type="button" class="ct-button" :disabled="loading" @click="load">{{ loading ? t('common.loading') : t('common.refresh') }}</button>
    </header>

    <form class="ct-filters" @submit.prevent="applyFilters">
      <label class="ct-field ct-field--wide">
        <span>{{ t('auditLogs.filters.search') }}</span>
        <input v-model="query" type="search" :placeholder="t('auditLogs.filters.searchPlaceholder')" />
      </label>
      <label class="ct-field">
        <span>{{ t('auditLogs.filters.method') }}</span>
        <select v-model="method">
          <option value="">{{ t('common.all') }}</option>
          <option>POST</option>
          <option>PUT</option>
          <option>PATCH</option>
          <option>DELETE</option>
          <option>GET</option>
        </select>
      </label>
      <label class="ct-field">
        <span>{{ t('common.result') }}</span>
        <select v-model="outcome">
          <option value="">{{ t('common.all') }}</option>
          <option value="true">{{ t('common.success') }}</option>
          <option value="false">{{ t('common.failure') }}</option>
        </select>
      </label>
      <label class="ct-field">
        <span>{{ t('auditLogs.filters.authMethod') }}</span>
        <select v-model="authMethod">
          <option value="">{{ t('common.all') }}</option>
          <option v-for="(label, key) in authMethodLabels" :key="key" :value="key">{{ label }}</option>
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
      <table class="ct-table audit-table">
        <thead>
          <tr>
            <th>{{ t('common.time') }}</th>
            <th>{{ t('auditLogs.columns.actor') }}</th>
            <th>{{ t('auditLogs.columns.action') }}</th>
            <th>{{ t('auditLogs.columns.request') }}</th>
            <th>{{ t('common.result') }}</th>
            <th class="hide-narrow">{{ t('auditLogs.columns.ip') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="entry in logs" :key="entry.id" class="clickable" tabindex="0" @click="openDetail(entry)" @keydown.enter="openDetail(entry)">
            <td class="mono nowrap">{{ formatTime(entry.created_at) }}</td>
            <td>
              <strong :title="entry.actor_email">{{ entry.actor_email || '—' }}</strong>
              <small>{{ authMethodLabels[entry.auth_method] || entry.auth_method || '—' }}</small>
            </td>
            <td class="mono">{{ entry.action }}</td>
            <td class="mono path"><b>{{ entry.method }}</b> {{ entry.path }}</td>
            <td><span class="ct-badge" :class="succeeded(entry) ? 'ok' : 'bad'">{{ entry.status_code || '—' }}</span></td>
            <td class="mono nowrap hide-narrow">{{ entry.client_ip || '—' }}</td>
          </tr>
          <tr v-if="!loading && !logs.length">
            <td colspan="6" class="ct-empty">{{ t('auditLogs.empty') }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <footer class="ct-pager audit-pager">
      <span>{{ t('common.pager', { total, page, pages }) }}</span>
      <div>
        <button type="button" class="ct-button" :disabled="loading || page <= 1" @click="goTo(page - 1)">{{ t('common.prev') }}</button>
        <button type="button" class="ct-button" :disabled="loading || page >= pages" @click="goTo(page + 1)">{{ t('common.next') }}</button>
      </div>
    </footer>

    <Teleport to="body">
      <UiDialog :open="!!selected" class="ct-overlay drawer" @close="closeDetail">
        <aside v-if="selected" class="ct-drawer audit-drawer" role="dialog" aria-modal="true" aria-labelledby="audit-detail-title">
          <header>
            <div>
              <span class="ct-eyebrow"><i></i><span>#{{ selected.id }}</span></span>
              <h2 id="audit-detail-title">{{ selected.action }}</h2>
            </div>
            <button type="button" class="ct-button" @click="closeDetail">{{ t('common.close') }}</button>
          </header>
          <p v-if="detailError" class="ct-error" role="alert">{{ detailError }}</p>
          <dl class="ct-facts">
            <dt>{{ t('common.time') }}</dt><dd class="mono">{{ formatTime(selected.created_at) }}</dd>
            <dt>{{ t('auditLogs.columns.actor') }}</dt><dd>{{ selected.actor_email || '—' }}<span v-if="selected.actor_user_id"> · ID {{ selected.actor_user_id }}</span><span v-if="selected.actor_role"> · {{ selected.actor_role }}</span></dd>
            <dt>{{ t('auditLogs.filters.authMethod') }}</dt><dd>{{ authMethodLabels[selected.auth_method] || selected.auth_method || '—' }}<span v-if="selected.credential_masked" class="mono"> · {{ selected.credential_masked }}</span></dd>
            <dt>{{ t('auditLogs.columns.request') }}</dt><dd class="mono path"><b>{{ selected.method }}</b> {{ selected.path }}</dd>
            <dt>{{ t('common.result') }}</dt><dd><span class="ct-badge" :class="succeeded(selected) ? 'ok' : 'bad'">{{ selected.status_code || '—' }}</span> · {{ selected.latency_ms }} ms</dd>
            <dt>{{ t('auditLogs.columns.ip') }}</dt><dd class="mono">{{ selected.client_ip || '—' }}</dd>
            <dt>User-Agent</dt><dd class="wrap">{{ selected.user_agent || '—' }}</dd>
            <dt>Request ID</dt><dd class="mono wrap">{{ selected.request_id || '—' }}</dd>
          </dl>
          <section v-if="selected.extra && Object.keys(selected.extra).length" class="ct-block">
            <h3>{{ t('auditLogs.detail.extra') }}</h3>
            <pre>{{ pretty(selected.extra) }}</pre>
          </section>
          <section class="ct-block">
            <h3>{{ t('auditLogs.detail.body') }}</h3>
            <p v-if="detailLoading" class="ct-muted">{{ t('common.loading') }}</p>
            <pre v-else-if="selected.request_body">{{ pretty(selected.request_body) }}</pre>
            <p v-else class="ct-muted">{{ t('auditLogs.detail.noBody') }}</p>
          </section>
        </aside>
      </UiDialog>
    </Teleport>
  </section>
</template>
