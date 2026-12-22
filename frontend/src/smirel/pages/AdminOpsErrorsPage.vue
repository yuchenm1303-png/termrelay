<script setup lang="ts">
// Client-visible request failures and upstream errors, with a detail drawer
// to read the error body and mark it resolved.
import { onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import UiDialog from '../components/ui/UiDialog.vue'
import OpsTabs from '../components/OpsTabs.vue'
import { api, getErrorMessage } from '../core/api'
import { OPS_RANGES, formatOpsTime, type OpsRange, type Paged } from '../core/ops'
import '../styles/console-table.css'

type Kind = 'request' | 'upstream'
type Resolved = 'open' | 'resolved' | 'all'

interface OpsError {
  id: number
  created_at: string
  severity?: string
  status_code?: number
  platform?: string
  model?: string
  requested_model?: string
  message?: string
  resolved?: boolean
  resolved_at?: string | null
  resolved_by_user_name?: string
  request_id?: string
  client_request_id?: string
  user_email?: string
  api_key_name?: string
  account_name?: string
  group_name?: string
  error_source?: string
  error_owner?: string
  inbound_endpoint?: string
  upstream_endpoint?: string
  request_path?: string
  client_ip?: string
  upstream_latency_ms?: number | null
  response_latency_ms?: number | null
  error_body?: string
}

const PAGE_SIZE = 20
const PLATFORMS = ['anthropic', 'openai', 'gemini', 'antigravity', 'grok']
const { t, locale } = useI18n()

const kind = ref<Kind>('request')
const range = ref<OpsRange>('24h')
const resolved = ref<Resolved>('open')
const platform = ref('')
const query = ref('')
const items = ref<OpsError[]>([])
const total = ref(0)
const page = ref(1)
const pages = ref(1)
const loading = ref(false)
const error = ref('')
const notice = ref('')

const detail = ref<OpsError | null>(null)
const detailUpstream = ref<OpsError[]>([])
const detailError = ref('')
const resolving = ref(false)

function basePath(): string {
  return kind.value === 'request' ? '/admin/ops/request-errors' : '/admin/ops/upstream-errors'
}

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const params: Record<string, string | number> = { page: page.value, page_size: PAGE_SIZE, time_range: range.value }
    if (resolved.value !== 'all') params.resolved = resolved.value === 'resolved' ? 'true' : 'false'
    if (platform.value) params.platform = platform.value
    if (query.value.trim()) params.q = query.value.trim()
    const { data } = await api.get<Paged<OpsError>>(basePath(), { params })
    items.value = Array.isArray(data?.items) ? data.items : []
    total.value = Number(data?.total || 0)
    pages.value = Math.max(1, Number(data?.pages || 1))
  } catch (caught) {
    items.value = []
    error.value = getErrorMessage(caught)
  } finally {
    loading.value = false
  }
}

function applyFilters(): void {
  page.value = 1
  notice.value = ''
  void load()
}

function goPage(next: number): void {
  if (next < 1 || next > pages.value) return
  page.value = next
  void load()
}

async function openDetail(item: OpsError): Promise<void> {
  detail.value = item
  detailUpstream.value = []
  detailError.value = ''
  try {
    const { data } = await api.get<OpsError>(`${basePath()}/${item.id}`)
    detail.value = { ...item, ...data }
    if (kind.value === 'request') {
      const upstream = await api.get<Paged<OpsError>>(`/admin/ops/request-errors/${item.id}/upstream-errors`)
      detailUpstream.value = Array.isArray(upstream.data?.items) ? upstream.data.items : []
    }
  } catch (caught) {
    detailError.value = getErrorMessage(caught)
  }
}

async function toggleResolved(): Promise<void> {
  const current = detail.value
  if (!current) return
  const next = !current.resolved
  resolving.value = true
  detailError.value = ''
  try {
    await api.put(`${basePath()}/${current.id}/resolve`, { resolved: next })
    detail.value = null
    notice.value = next ? t('opsCenter.errors.resolvedNotice') : t('opsCenter.errors.reopenedNotice')
    await load()
  } catch (caught) {
    detailError.value = getErrorMessage(caught)
  } finally {
    resolving.value = false
  }
}

function latency(item: OpsError): string {
  const value = item.response_latency_ms ?? item.upstream_latency_ms
  return value == null ? '—' : `${value} ms`
}

function prettyBody(body?: string): string {
  if (!body) return ''
  try {
    return JSON.stringify(JSON.parse(body), null, 2)
  } catch {
    return body
  }
}

watch(kind, () => applyFilters())
onMounted(() => { void load() })
</script>

<template>
  <section class="workspace-page ct-page ops-errors-page">
    <header class="ct-heading">
      <div>
        <div class="ct-eyebrow"><i></i><span>ERRORS</span></div>
        <h1>{{ t('opsCenter.errors.title') }}</h1>
        <p>{{ t('opsCenter.errors.lead') }}</p>
      </div>
    </header>
    <OpsTabs />

    <div class="ops-kind" role="tablist">
      <button
        v-for="item in (['request', 'upstream'] as const)"
        :key="item"
        type="button"
        role="tab"
        class="ct-button small"
        :class="{ primary: kind === item }"
        :aria-selected="kind === item"
        @click="kind = item"
      >{{ t(`opsCenter.errors.kind.${item}`) }}</button>
    </div>

    <form class="ct-filters" @submit.prevent="applyFilters">
      <label class="ct-field">
        <span>{{ t('opsCenter.range.label') }}</span>
        <select v-model="range">
          <option v-for="item in OPS_RANGES" :key="item" :value="item">{{ t(`opsCenter.range.${item}`) }}</option>
        </select>
      </label>
      <label class="ct-field">
        <span>{{ t('opsCenter.errors.status.label') }}</span>
        <select v-model="resolved">
          <option value="open">{{ t('opsCenter.errors.status.open') }}</option>
          <option value="resolved">{{ t('opsCenter.errors.status.resolved') }}</option>
          <option value="all">{{ t('opsCenter.errors.status.all') }}</option>
        </select>
      </label>
      <label class="ct-field">
        <span>{{ t('opsCenter.errors.platform') }}</span>
        <select v-model="platform">
          <option value="">{{ t('opsCenter.errors.allPlatforms') }}</option>
          <option v-for="item in PLATFORMS" :key="item" :value="item">{{ item }}</option>
        </select>
      </label>
      <label class="ct-field ct-field--wide">
        <span>{{ t('opsCenter.errors.search') }}</span>
        <input v-model="query" type="search" :placeholder="t('opsCenter.errors.searchPlaceholder')" />
      </label>
      <div class="ct-filter-actions">
        <button type="submit" class="ct-button primary">{{ t('common.query') }}</button>
      </div>
    </form>

    <p v-if="error" class="ct-error ct-notice" role="alert">{{ error }}</p>
    <p v-else-if="notice" class="ct-notice" role="status">{{ notice }}</p>

    <div class="ct-table-wrap">
      <table class="ct-table">
        <thead>
          <tr>
            <th>{{ t('opsCenter.errors.columns.time') }}</th>
            <th>{{ t('opsCenter.errors.columns.level') }}</th>
            <th class="num">{{ t('opsCenter.errors.columns.status') }}</th>
            <th>{{ t('opsCenter.errors.columns.target') }}</th>
            <th>{{ t('opsCenter.errors.columns.who') }}</th>
            <th>{{ t('opsCenter.errors.columns.message') }}</th>
            <th>{{ t('opsCenter.errors.columns.resolved') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in items" :key="item.id" class="clickable" tabindex="0" @click="openDetail(item)" @keydown.enter="openDetail(item)">
            <td class="mono">{{ formatOpsTime(item.created_at, locale) }}</td>
            <td><span class="ct-badge" :class="`sev-${(item.severity || '').toLowerCase()}`">{{ item.severity || '—' }}</span></td>
            <td class="num mono">{{ item.status_code || '—' }}</td>
            <td>{{ item.platform || '—' }}<small class="ct-muted ops-sub">{{ item.model || item.requested_model || '' }}</small></td>
            <td>{{ item.user_email || '—' }}<small class="ct-muted ops-sub">{{ item.account_name || '' }}</small></td>
            <td class="ops-message">{{ item.message || '—' }}</td>
            <td><span class="ct-badge" :class="{ ok: item.resolved }">{{ item.resolved ? t('opsCenter.errors.resolvedBadge') : t('opsCenter.errors.openBadge') }}</span></td>
          </tr>
          <tr v-if="!loading && !items.length"><td colspan="7" class="ct-empty">{{ t('opsCenter.errors.empty') }}</td></tr>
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

    <Teleport to="body">
      <UiDialog :open="!!detail" class="ct-overlay drawer" @close="detail = null">
        <section v-if="detail" class="ct-modal ct-drawer" role="dialog" aria-modal="true" aria-labelledby="ops-error-title">
          <header>
            <div>
              <span class="ct-eyebrow"><i></i><span>{{ kind === 'request' ? 'REQUEST ERROR' : 'UPSTREAM ERROR' }}</span></span>
              <h2 id="ops-error-title">{{ t('opsCenter.errors.detail.title', { id: detail.id }) }}</h2>
            </div>
            <button type="button" class="ct-button" @click="detail = null">{{ t('common.close') }}</button>
          </header>
          <p class="ops-detail-message">{{ detail.message || '—' }}</p>
          <dl class="ct-facts">
            <dt>{{ t('opsCenter.errors.columns.time') }}</dt><dd class="mono">{{ formatOpsTime(detail.created_at, locale) }}</dd>
            <dt>{{ t('opsCenter.errors.columns.status') }}</dt><dd class="mono">{{ detail.status_code || '—' }} · {{ detail.severity || '—' }}</dd>
            <dt>{{ t('opsCenter.errors.detail.requestId') }}</dt><dd class="mono">{{ detail.request_id || detail.client_request_id || '—' }}</dd>
            <dt>{{ t('opsCenter.errors.detail.user') }}</dt><dd>{{ detail.user_email || '—' }}</dd>
            <dt>{{ t('opsCenter.errors.detail.apiKey') }}</dt><dd>{{ detail.api_key_name || '—' }}</dd>
            <dt>{{ t('opsCenter.errors.detail.account') }}</dt><dd>{{ detail.account_name || '—' }}</dd>
            <dt>{{ t('opsCenter.errors.detail.group') }}</dt><dd>{{ detail.group_name || '—' }}</dd>
            <dt>{{ t('opsCenter.errors.detail.model') }}</dt><dd>{{ detail.platform || '—' }} · {{ detail.model || detail.requested_model || '—' }}</dd>
            <dt>{{ t('opsCenter.errors.detail.endpoint') }}</dt><dd class="mono">{{ detail.inbound_endpoint || detail.request_path || detail.upstream_endpoint || '—' }}</dd>
            <dt>{{ t('opsCenter.errors.detail.source') }}</dt><dd>{{ [detail.error_source, detail.error_owner].filter(Boolean).join(' · ') || '—' }}</dd>
            <dt>{{ t('opsCenter.errors.detail.latency') }}</dt><dd class="mono">{{ latency(detail) }}</dd>
            <dt>{{ t('opsCenter.errors.detail.clientIp') }}</dt><dd class="mono">{{ detail.client_ip || '—' }}</dd>
          </dl>
          <div v-if="detail.error_body" class="ct-block">
            <h3>{{ t('opsCenter.errors.detail.body') }}</h3>
            <pre class="ops-pre">{{ prettyBody(detail.error_body) }}</pre>
          </div>
          <div v-if="kind === 'request'" class="ct-block">
            <h3>{{ t('opsCenter.errors.detail.upstream') }}</h3>
            <ul v-if="detailUpstream.length" class="ops-upstream">
              <li v-for="up in detailUpstream" :key="up.id">
                <span class="mono">{{ formatOpsTime(up.created_at, locale) }} · {{ up.status_code || '—' }}</span>
                <span>{{ up.account_name || '—' }}</span>
                <span class="ops-message">{{ up.message || '—' }}</span>
              </li>
            </ul>
            <p v-else class="ct-muted">{{ t('opsCenter.errors.detail.noUpstream') }}</p>
          </div>
          <p v-if="detail.resolved && detail.resolved_at" class="ct-muted ct-block">
            {{ t('opsCenter.errors.detail.resolvedBy', { name: detail.resolved_by_user_name || '—', time: formatOpsTime(detail.resolved_at, locale) }) }}
          </p>
          <p v-if="detailError" class="ct-error ct-notice" role="alert">{{ detailError }}</p>
          <div class="ct-form-actions ct-block">
            <button type="button" class="ct-button" :class="{ primary: !detail.resolved }" :disabled="resolving" @click="toggleResolved">
              {{ detail.resolved ? t('opsCenter.errors.detail.reopen') : t('opsCenter.errors.detail.resolve') }}
            </button>
          </div>
        </section>
      </UiDialog>
    </Teleport>
  </section>
</template>

<style scoped>
.ops-kind { display: flex; gap: 6px; margin-bottom: 12px; }
.ops-sub { display: block; margin-top: 2px; font-size: .7rem; }
.ops-message { max-width: 420px; overflow-wrap: anywhere; }
.ct-badge.ok { color: var(--ct-ok); }
.ct-badge.sev-p0, .ct-badge.sev-p1 { color: var(--ct-bad); }
.ops-detail-message { margin: 14px 0 0; font-size: .85rem; line-height: 1.55; overflow-wrap: anywhere; }
.ops-pre { max-height: 320px; overflow: auto; margin: 8px 0 0; padding: 10px; border-radius: 8px; background: rgba(127, 127, 127, .08); font-size: .72rem; white-space: pre-wrap; word-break: break-all; }
.ops-upstream { display: grid; gap: 8px; margin: 8px 0 0; padding: 0; list-style: none; font-size: .76rem; }
.ops-upstream li { display: grid; gap: 2px; padding: 8px 10px; border: 1px solid var(--ct-border); border-radius: 8px; }
h3 { margin: 0; font-size: .82rem; }
</style>
