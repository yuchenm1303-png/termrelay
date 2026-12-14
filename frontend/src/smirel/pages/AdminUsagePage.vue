<script setup lang="ts">
// Platform-wide usage records for administrators.
// GET /admin/usage (paginated list) and GET /admin/usage/stats (same filters).
import { computed, onMounted, ref } from 'vue'
import { api, getErrorMessage } from '../core/api'
import { usageEndpoint, usageTotalTokens } from '../core/usage'
import '../styles/console-table.css'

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

const requestTypeLabels: Record<string, string> = {
  sync: '非流式',
  stream: '流式',
  ws_v2: 'WebSocket',
  live: 'Live',
  cyber: '已拦截',
  unknown: '未知',
}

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
  const raw = userQuery.value.trim()
  resolvedUserId.value = null
  if (!raw) return true
  if (/^\d+$/.test(raw)) {
    resolvedUserId.value = Number(raw)
    return true
  }
  const { data } = await api.get<Array<{ id: number; email: string }>>('/admin/usage/search-users', { params: { q: raw } })
  const matches = Array.isArray(data) ? data : []
  const exact = matches.find((user) => user.email.toLowerCase() === raw.toLowerCase())
  const pick = exact || (matches.length === 1 ? matches[0] : null)
  if (!pick) {
    error.value = matches.length ? `找到 ${matches.length} 个用户，请输入完整邮箱或用户 ID` : '没有找到这个用户'
    return false
  }
  resolvedUserId.value = pick.id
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
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false })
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
  return requestTypeLabels[key] || key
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
        <h1>用量记录</h1>
        <p>全平台的每一次模型调用：调用用户、密钥、上游账号、Token 用量与费用。默认显示最近 7 天。</p>
      </div>
      <div class="ct-heading-actions">
        <button type="button" class="ct-button" :disabled="loading" @click="load()">{{ loading ? '加载中…' : '刷新' }}</button>
      </div>
    </header>

    <div class="ct-stats" aria-live="polite">
      <div class="ct-stat"><span>请求数</span><strong>{{ stats ? stats.total_requests.toLocaleString('en-US') : '—' }}</strong></div>
      <div class="ct-stat"><span>Token 总量</span><strong>{{ stats ? formatTokens(stats.total_tokens) : '—' }}</strong></div>
      <div class="ct-stat"><span>实际扣费</span><strong>{{ stats ? formatCost(stats.total_actual_cost) : '—' }}</strong><small>按倍率向用户收取</small></div>
      <div class="ct-stat"><span>标准费用</span><strong>{{ stats ? formatCost(stats.total_cost) : '—' }}</strong><small>按官方价格计算</small></div>
      <div class="ct-stat"><span>平均耗时</span><strong>{{ stats ? formatMs(stats.average_duration_ms) : '—' }}</strong></div>
    </div>

    <form class="ct-filters" @submit.prevent="applyFilters">
      <label class="ct-field ct-field--wide">
        <span>用户</span>
        <input v-model="userQuery" type="search" placeholder="邮箱或用户 ID" />
      </label>
      <label class="ct-field">
        <span>模型</span>
        <input v-model="model" type="search" placeholder="如 gpt-5" />
      </label>
      <label class="ct-field">
        <span>Request ID</span>
        <input v-model="requestId" type="search" />
      </label>
      <label class="ct-field">
        <span>请求类型</span>
        <select v-model="requestType">
          <option value="">全部</option>
          <option v-for="(label, key) in requestTypeLabels" :key="key" :value="key">{{ label }}</option>
        </select>
      </label>
      <label class="ct-field">
        <span>开始日期</span>
        <input v-model="startDate" type="date" />
      </label>
      <label class="ct-field">
        <span>结束日期</span>
        <input v-model="endDate" type="date" />
      </label>
      <div class="ct-filter-actions">
        <button type="button" class="ct-button" @click="resetFilters">重置</button>
        <button type="submit" class="ct-button primary">查询</button>
      </div>
    </form>

    <p v-if="error" class="ct-error" role="alert">{{ error }}</p>

    <div class="ct-table-wrap">
      <table class="ct-table usage-table">
        <thead>
          <tr>
            <th>时间</th>
            <th>用户 / 密钥</th>
            <th>模型</th>
            <th class="hide-narrow">分组 / 账号</th>
            <th>类型</th>
            <th class="num">Token</th>
            <th class="num">扣费</th>
            <th class="num hide-narrow">耗时</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="record in records" :key="record.id" class="clickable" tabindex="0" @click="selected = record" @keydown.enter="selected = record">
            <td class="mono nowrap">{{ formatTime(record.created_at) }}</td>
            <td>
              <strong :title="record.user?.email">{{ record.user?.email || `用户 #${record.user_id}` }}</strong>
              <small>{{ record.api_key?.name || `密钥 #${record.api_key_id}` }}</small>
            </td>
            <td>
              <strong class="mono" :title="record.model">{{ record.model }}</strong>
              <small v-if="record.upstream_model" class="mono">→ {{ record.upstream_model }}</small>
            </td>
            <td class="hide-narrow">
              <strong>{{ record.group?.name || '—' }}</strong>
              <small>{{ record.account?.name || `账号 #${record.account_id}` }}</small>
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
            <td colspan="8" class="ct-empty">没有符合条件的用量记录</td>
          </tr>
        </tbody>
      </table>
    </div>

    <footer class="ct-pager usage-pager">
      <span>共 {{ total.toLocaleString('en-US') }} 条 · 第 {{ page }} / {{ pages }} 页</span>
      <div>
        <button type="button" class="ct-button" :disabled="loading || page <= 1" @click="goTo(page - 1)">上一页</button>
        <button type="button" class="ct-button" :disabled="loading || page >= pages" @click="goTo(page + 1)">下一页</button>
      </div>
    </footer>

    <Teleport to="body">
      <div v-if="selected" class="ct-overlay drawer" role="presentation" @click.self="selected = null" @keydown.esc="selected = null">
        <aside class="ct-drawer usage-drawer" role="dialog" aria-modal="true" aria-labelledby="usage-detail-title">
          <header>
            <div>
              <span class="ct-eyebrow"><i></i><span>#{{ selected.id }}</span></span>
              <h2 id="usage-detail-title" class="mono">{{ selected.model }}</h2>
            </div>
            <button type="button" class="ct-button" @click="selected = null">关闭</button>
          </header>
          <dl class="ct-facts">
            <dt>时间</dt><dd class="mono">{{ formatTime(selected.created_at) }}</dd>
            <dt>用户</dt><dd>{{ selected.user?.email || '—' }} · ID {{ selected.user_id }}</dd>
            <dt>密钥</dt><dd>{{ selected.api_key?.name || '—' }} · ID {{ selected.api_key_id }}</dd>
            <dt>分组</dt><dd>{{ selected.group?.name || '—' }}</dd>
            <dt>上游账号</dt><dd>{{ selected.account?.name || '—' }} · ID {{ selected.account_id }}</dd>
            <dt>模型映射</dt><dd class="mono wrap">{{ selected.model_mapping_chain || selected.upstream_model || '未映射' }}</dd>
            <dt>端点</dt><dd class="mono path">{{ usageEndpoint(selected) || '—' }}</dd>
            <dt>类型</dt><dd>{{ typeLabel(selected) }}<span v-if="selected.status && selected.status !== 'success'"> · {{ selected.status === 'failed' ? '失败' : selected.status === 'canceled' ? '已取消' : selected.status }}</span><span v-if="selected.error_type"> · {{ selected.error_type }}</span></dd>
            <dt>输入 Token</dt><dd class="mono">{{ selected.input_tokens.toLocaleString('en-US') }}</dd>
            <dt>输出 Token</dt><dd class="mono">{{ selected.output_tokens.toLocaleString('en-US') }}</dd>
            <dt>缓存写入</dt><dd class="mono">{{ selected.cache_creation_tokens.toLocaleString('en-US') }}</dd>
            <dt>缓存读取</dt><dd class="mono">{{ selected.cache_read_tokens.toLocaleString('en-US') }}</dd>
            <dt>标准费用</dt><dd class="mono">{{ formatCost(selected.total_cost) }}</dd>
            <dt>实际扣费</dt><dd class="mono">{{ formatCost(selected.actual_cost) }}<span v-if="selected.rate_multiplier"> · 倍率 {{ selected.rate_multiplier }}</span></dd>
            <dt>耗时</dt><dd class="mono">{{ formatMs(selected.duration_ms) }} · 首字 {{ formatMs(selected.first_token_ms) }}</dd>
            <dt>来源 IP</dt><dd class="mono">{{ selected.ip_address || '—' }}</dd>
            <dt>User-Agent</dt><dd class="wrap">{{ selected.user_agent || '—' }}</dd>
            <dt>Request ID</dt><dd class="mono wrap">{{ selected.request_id || '—' }}</dd>
          </dl>
        </aside>
      </div>
    </Teleport>
  </section>
</template>
