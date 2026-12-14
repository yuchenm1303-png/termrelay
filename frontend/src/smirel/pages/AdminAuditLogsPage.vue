<script setup lang="ts">
// Admin audit trail viewer (GET /admin/audit-logs, GET /admin/audit-logs/:id).
// Read-only by design: clearing stays an API-only, TOTP-gated operation that
// always keeps the most recent 30 days (backend AuditClearProtectedDays).
import { computed, onMounted, ref } from 'vue'
import { api, getErrorMessage } from '../core/api'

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

const authMethodLabels: Record<string, string> = {
  jwt: '登录会话',
  admin_api_key: '管理员 API Key',
  passkey: 'Passkey',
}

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
  return date.toLocaleString('zh-CN', { hour12: false })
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
  <section class="workspace-page audit-page">
    <header class="audit-heading">
      <div>
        <div class="audit-eyebrow"><i></i><span>AUDIT TRAIL</span></div>
        <h1>审计日志</h1>
        <p>管理后台的写操作与登录、二次验证等安全事件。记录只读，请求体已脱敏；清理需要 TOTP 验证，且始终保留最近 30 天。</p>
      </div>
      <button type="button" class="audit-button" :disabled="loading" @click="load">{{ loading ? '加载中…' : '刷新' }}</button>
    </header>

    <form class="audit-filters" @submit.prevent="applyFilters">
      <label class="audit-field audit-field--wide">
        <span>搜索</span>
        <input v-model="query" type="search" placeholder="路径、动作或操作者邮箱" />
      </label>
      <label class="audit-field">
        <span>请求方法</span>
        <select v-model="method">
          <option value="">全部</option>
          <option>POST</option>
          <option>PUT</option>
          <option>PATCH</option>
          <option>DELETE</option>
          <option>GET</option>
        </select>
      </label>
      <label class="audit-field">
        <span>结果</span>
        <select v-model="outcome">
          <option value="">全部</option>
          <option value="true">成功</option>
          <option value="false">失败</option>
        </select>
      </label>
      <label class="audit-field">
        <span>认证方式</span>
        <select v-model="authMethod">
          <option value="">全部</option>
          <option v-for="(label, key) in authMethodLabels" :key="key" :value="key">{{ label }}</option>
        </select>
      </label>
      <label class="audit-field">
        <span>开始日期</span>
        <input v-model="startDate" type="date" />
      </label>
      <label class="audit-field">
        <span>结束日期</span>
        <input v-model="endDate" type="date" />
      </label>
      <div class="audit-filter-actions">
        <button type="button" class="audit-button" @click="resetFilters">重置</button>
        <button type="submit" class="audit-button primary">查询</button>
      </div>
    </form>

    <p v-if="error" class="audit-error" role="alert">{{ error }}</p>

    <div class="audit-table-wrap">
      <table class="audit-table">
        <thead>
          <tr>
            <th>时间</th>
            <th>操作者</th>
            <th>动作</th>
            <th>请求</th>
            <th>结果</th>
            <th class="hide-narrow">来源 IP</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="entry in logs" :key="entry.id" tabindex="0" @click="openDetail(entry)" @keydown.enter="openDetail(entry)">
            <td class="mono nowrap">{{ formatTime(entry.created_at) }}</td>
            <td>
              <strong :title="entry.actor_email">{{ entry.actor_email || '—' }}</strong>
              <small>{{ authMethodLabels[entry.auth_method] || entry.auth_method || '—' }}</small>
            </td>
            <td class="mono">{{ entry.action }}</td>
            <td class="mono path"><b>{{ entry.method }}</b> {{ entry.path }}</td>
            <td><span class="audit-status" :class="succeeded(entry) ? 'ok' : 'bad'">{{ entry.status_code || '—' }}</span></td>
            <td class="mono nowrap hide-narrow">{{ entry.client_ip || '—' }}</td>
          </tr>
          <tr v-if="!loading && !logs.length">
            <td colspan="6" class="audit-empty">没有符合条件的审计记录</td>
          </tr>
        </tbody>
      </table>
    </div>

    <footer class="audit-pager">
      <span>共 {{ total }} 条 · 第 {{ page }} / {{ pages }} 页</span>
      <div>
        <button type="button" class="audit-button" :disabled="loading || page <= 1" @click="goTo(page - 1)">上一页</button>
        <button type="button" class="audit-button" :disabled="loading || page >= pages" @click="goTo(page + 1)">下一页</button>
      </div>
    </footer>

    <Teleport to="body">
      <div v-if="selected" class="audit-drawer-backdrop" role="presentation" @click.self="closeDetail" @keydown.esc="closeDetail">
        <aside class="audit-drawer" role="dialog" aria-modal="true" aria-labelledby="audit-detail-title">
          <header>
            <div>
              <span class="audit-eyebrow"><i></i><span>#{{ selected.id }}</span></span>
              <h2 id="audit-detail-title">{{ selected.action }}</h2>
            </div>
            <button type="button" class="audit-button" @click="closeDetail">关闭</button>
          </header>
          <p v-if="detailError" class="audit-error" role="alert">{{ detailError }}</p>
          <dl class="audit-facts">
            <dt>时间</dt><dd class="mono">{{ formatTime(selected.created_at) }}</dd>
            <dt>操作者</dt><dd>{{ selected.actor_email || '—' }}<span v-if="selected.actor_user_id"> · ID {{ selected.actor_user_id }}</span><span v-if="selected.actor_role"> · {{ selected.actor_role }}</span></dd>
            <dt>认证方式</dt><dd>{{ authMethodLabels[selected.auth_method] || selected.auth_method || '—' }}<span v-if="selected.credential_masked" class="mono"> · {{ selected.credential_masked }}</span></dd>
            <dt>请求</dt><dd class="mono path"><b>{{ selected.method }}</b> {{ selected.path }}</dd>
            <dt>结果</dt><dd><span class="audit-status" :class="succeeded(selected) ? 'ok' : 'bad'">{{ selected.status_code || '—' }}</span> · {{ selected.latency_ms }} ms</dd>
            <dt>来源 IP</dt><dd class="mono">{{ selected.client_ip || '—' }}</dd>
            <dt>User-Agent</dt><dd class="wrap">{{ selected.user_agent || '—' }}</dd>
            <dt>Request ID</dt><dd class="mono wrap">{{ selected.request_id || '—' }}</dd>
          </dl>
          <section v-if="selected.extra && Object.keys(selected.extra).length" class="audit-block">
            <h3>附加信息</h3>
            <pre>{{ pretty(selected.extra) }}</pre>
          </section>
          <section class="audit-block">
            <h3>请求体（已脱敏）</h3>
            <p v-if="detailLoading" class="audit-muted">加载中…</p>
            <pre v-else-if="selected.request_body">{{ pretty(selected.request_body) }}</pre>
            <p v-else class="audit-muted">无请求体</p>
          </section>
        </aside>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
.audit-page,
.audit-drawer-backdrop {
  --au-bg: #11141a;
  --au-bg-soft: #0d1015;
  --au-border: #1f242c;
  --au-border-strong: #2a2f37;
  --au-text: #eef1f5;
  --au-muted: #858d97;
  --au-accent: #6ec0f5;
  --au-ok: #43b98a;
  --au-bad: #e0868d;
}

/* Whole selector inside :global() — `:global(html) .x` compiles to plain `html`. */
:global(html[data-theme='light'] .audit-page),
:global(html[data-theme='light'] .audit-drawer-backdrop) {
  --au-bg: #ffffff;
  --au-bg-soft: #f6f8fa;
  --au-border: #e3e8ed;
  --au-border-strong: #d3dae1;
  --au-text: #1f2832;
  --au-muted: #687480;
  --au-accent: #2f7fb8;
  --au-ok: #1f8a5e;
  --au-bad: #b84c59;
}

.audit-page { width: 100%; max-width: 1280px; margin: 0 auto; padding: 12px 0 44px; color: var(--au-text); }
.audit-heading { display: flex; align-items: center; justify-content: space-between; gap: 24px; margin-bottom: 20px; }
.audit-heading h1 { margin: 8px 0 0; font-size: clamp(1.7rem, 2.4vw, 2.2rem); line-height: 1.1; font-weight: 680; letter-spacing: -.04em; }
.audit-heading p { max-width: 680px; margin: 10px 0 0; color: var(--au-muted); font-size: .86rem; line-height: 1.6; }
.audit-eyebrow { display: inline-flex; align-items: center; gap: 8px; color: var(--au-accent); font: 700 .67rem/1 var(--font-mono, ui-monospace, monospace); letter-spacing: .13em; }
.audit-eyebrow i { width: 5px; height: 5px; border-radius: 50%; background: currentColor; }

.audit-filters { display: grid; grid-template-columns: minmax(200px, 2fr) repeat(5, minmax(110px, 1fr)) auto; gap: 10px; align-items: end; padding: 14px; border: 1px solid var(--au-border); border-radius: 12px; background: var(--au-bg); }
.audit-field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.audit-field span { color: var(--au-muted); font-size: .7rem; font-weight: 600; }
.audit-field input,
.audit-field select { height: 40px; box-sizing: border-box; padding-block: 0 !important; min-width: 0; padding: 0 10px; border: 1px solid var(--au-border-strong); border-radius: 8px; background: var(--au-bg-soft); color: var(--au-text); font: inherit; font-size: .78rem; outline: none; }
.audit-field select { align-items: center; justify-content: space-between; }
.audit-field input:focus,
.audit-field select:focus { border-color: var(--au-accent); }
.audit-filter-actions { display: flex; gap: 8px; }

.audit-button { min-height: 36px; padding: 0 14px; border: 1px solid var(--au-border-strong); border-radius: 8px; background: transparent; color: var(--au-text); font: inherit; font-size: .78rem; font-weight: 600; cursor: pointer; white-space: nowrap; }
.audit-button.primary { border-color: transparent; background: var(--au-text); color: var(--au-bg); }
.audit-button:disabled { opacity: .5; cursor: not-allowed; }

.audit-error { margin: 14px 0 0; padding: 10px 12px; border: 1px solid rgba(225, 108, 115, .35); border-radius: 8px; background: rgba(225, 108, 115, .08); color: var(--au-bad); font-size: .8rem; }
.audit-muted { margin: 0; color: var(--au-muted); font-size: .78rem; }

.audit-table-wrap { margin-top: 14px; border: 1px solid var(--au-border); border-radius: 12px; background: var(--au-bg); overflow-x: auto; }
.audit-table { width: 100%; min-width: 820px; border-collapse: collapse; font-size: .78rem; }
.audit-table th { padding: 11px 14px; border-bottom: 1px solid var(--au-border); color: var(--au-muted); font-size: .7rem; font-weight: 600; text-align: left; white-space: nowrap; }
.audit-table td { padding: 11px 14px; border-bottom: 1px solid var(--au-border); vertical-align: top; }
.audit-table tbody tr { cursor: pointer; }
.audit-table tbody tr:hover,
.audit-table tbody tr:focus-visible { background: var(--au-bg-soft); outline: none; }
.audit-table tbody tr:last-child td { border-bottom: 0; }
.audit-table td strong { display: block; max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
.audit-table td small { display: block; margin-top: 3px; color: var(--au-muted); font-size: .68rem; }
.audit-empty { padding: 40px 14px !important; color: var(--au-muted); text-align: center; cursor: default; }

.mono { font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace); font-size: .74rem; }
.nowrap { white-space: nowrap; }
.path { word-break: break-all; }
.path b { font-weight: 700; color: var(--au-accent); }
.wrap { overflow-wrap: anywhere; }

.audit-status { display: inline-block; min-width: 38px; padding: 2px 8px; border-radius: 999px; font: 600 .7rem/1.5 var(--font-mono, ui-monospace, monospace); text-align: center; }
.audit-status.ok { background: rgba(67, 185, 138, .12); color: var(--au-ok); }
.audit-status.bad { background: rgba(225, 108, 115, .12); color: var(--au-bad); }

.audit-pager { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 12px; color: var(--au-muted); font-size: .76rem; }
.audit-pager div { display: flex; gap: 8px; }

.audit-drawer-backdrop { position: fixed; inset: 0; z-index: 1500; display: flex; justify-content: flex-end; background: rgba(3, 5, 8, .55); }
.audit-drawer { width: min(560px, 100%); height: 100%; overflow-y: auto; padding: 22px; border-left: 1px solid var(--au-border); background: var(--au-bg); color: var(--au-text); box-shadow: -24px 0 60px rgba(0, 0, 0, .3); }
.audit-drawer > header { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.audit-drawer h2 { margin: 8px 0 0; font-size: 1.05rem; font-family: var(--font-mono, ui-monospace, monospace); overflow-wrap: anywhere; }
.audit-facts { display: grid; grid-template-columns: 96px 1fr; gap: 10px 14px; margin: 20px 0 0; font-size: .78rem; }
.audit-facts dt { color: var(--au-muted); }
.audit-facts dd { margin: 0; min-width: 0; }
.audit-block { margin-top: 20px; }
.audit-block h3 { margin: 0 0 8px; color: var(--au-muted); font-size: .72rem; font-weight: 600; }
.audit-block pre { margin: 0; padding: 12px; max-height: 360px; overflow: auto; border: 1px solid var(--au-border); border-radius: 8px; background: var(--au-bg-soft); font: .72rem/1.55 var(--font-mono, ui-monospace, monospace); white-space: pre-wrap; word-break: break-all; }

@media (max-width: 1100px) {
  .audit-filters { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .audit-field--wide { grid-column: 1 / -1; }
  .audit-filter-actions { grid-column: 1 / -1; justify-content: flex-end; }
}
@media (max-width: 640px) {
  .audit-heading { flex-direction: column; align-items: flex-start; }
  .audit-filters { grid-template-columns: 1fr 1fr; }
  .hide-narrow { display: none; }
  .audit-table { min-width: 680px; }
  .audit-pager { flex-direction: column; align-items: flex-start; }
  .audit-facts { grid-template-columns: 1fr; gap: 4px; }
  .audit-facts dd { margin-bottom: 8px; }
}
</style>
