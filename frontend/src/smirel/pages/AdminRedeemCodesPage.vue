<script setup lang="ts">
// Redeem code management (/admin/redeem-codes).
// Generation is step-up gated and idempotent: the backend requires an
// Idempotency-Key, which stays the same for one dialog session so a step-up
// replay or a double click cannot mint a second batch.
import { computed, onMounted, ref } from 'vue'
import { api, getErrorMessage } from '../core/api'
import '../styles/console-table.css'

export type RedeemCode = {
  id: number
  code: string
  type: string
  value: number
  status: string
  used_by?: number | null
  used_at?: string | null
  created_at: string
  expires_at?: string | null
  group_id?: number | null
  validity_days?: number
  notes?: string
  user?: { id: number; email?: string }
  group?: { id: number; name?: string }
}

type Paged<T> = { items: T[]; total: number; page: number; page_size: number; pages: number }
type GroupOption = { id: number; name: string; platform?: string }

const PAGE_SIZE = 50

const typeLabels: Record<string, string> = {
  balance: '余额',
  concurrency: '并发',
  subscription: '订阅',
  invitation: '邀请码',
}
const statusLabels: Record<string, string> = {
  unused: '未使用',
  used: '已使用',
  expired: '已过期',
}

const codes = ref<RedeemCode[]>([])
const total = ref(0)
const page = ref(1)
const pages = ref(1)
const loading = ref(false)
const error = ref('')
const notice = ref('')

const search = ref('')
const typeFilter = ref('')
const statusFilter = ref('')

const filterParams = computed(() => {
  const params: Record<string, string> = {}
  if (search.value.trim()) params.search = search.value.trim()
  if (typeFilter.value) params.type = typeFilter.value
  if (statusFilter.value) params.status = statusFilter.value
  return params
})

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const { data } = await api.get<Paged<RedeemCode>>('/admin/redeem-codes', {
      params: { ...filterParams.value, page: page.value, page_size: PAGE_SIZE },
    })
    codes.value = Array.isArray(data?.items) ? data.items : []
    total.value = Number(data?.total || 0)
    pages.value = Math.max(1, Number(data?.pages || 1))
  } catch (caught) {
    error.value = getErrorMessage(caught)
    codes.value = []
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
  typeFilter.value = ''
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
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false })
}

function describeValue(code: Pick<RedeemCode, 'type' | 'value' | 'validity_days' | 'group'>): string {
  switch (code.type) {
    case 'balance': return `$${Number(code.value || 0).toFixed(2)}`
    case 'concurrency': return `+${code.value} 并发`
    case 'subscription': return `${code.group?.name || '订阅'} · ${code.validity_days || 0} 天`
    default: return code.value ? String(code.value) : '—'
  }
}

function statusClass(status: string): string {
  if (status === 'unused') return 'ok'
  if (status === 'expired') return 'warn'
  return ''
}

async function copyText(text: string, message = '已复制'): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    notice.value = message
  } catch {
    error.value = '复制失败，请手动选择复制'
  }
}

async function expire(code: RedeemCode): Promise<void> {
  if (!window.confirm(`确定让兑换码 ${code.code} 立即过期？过期后无法再兑换。`)) return
  error.value = ''
  try {
    await api.post(`/admin/redeem-codes/${code.id}/expire`)
    notice.value = `兑换码 ${code.code} 已设为过期`
    await load()
  } catch (caught) {
    error.value = getErrorMessage(caught)
  }
}

async function remove(code: RedeemCode): Promise<void> {
  if (!window.confirm(`确定删除兑换码 ${code.code}？此操作不可撤销。`)) return
  error.value = ''
  try {
    await api.delete(`/admin/redeem-codes/${code.id}`)
    notice.value = `兑换码 ${code.code} 已删除`
    if (codes.value.length === 1 && page.value > 1) page.value -= 1
    await load()
  } catch (caught) {
    error.value = getErrorMessage(caught)
  }
}

async function exportCsv(): Promise<void> {
  error.value = ''
  try {
    const { data } = await api.get<Blob>('/admin/redeem-codes/export', { params: filterParams.value, responseType: 'blob' })
    const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([String(data)], { type: 'text/csv' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `redeem-codes-${new Date().toISOString().slice(0, 10)}.csv`
    link.click()
    URL.revokeObjectURL(url)
  } catch (caught) {
    error.value = getErrorMessage(caught)
  }
}

// ---- Generate dialog ----
const showGenerate = ref(false)
const generating = ref(false)
const generateError = ref('')
const generated = ref<RedeemCode[]>([])
const groups = ref<GroupOption[]>([])
const idempotencyKey = ref('')
const form = ref({ count: 10, type: 'balance', value: 10, groupId: '' as number | '', validityDays: 30, expiresInDays: '' as number | '' })

function newIdempotencyKey(): string {
  const random = typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36)
  return 'redeem-generate-' + random
}

async function openGenerate(): Promise<void> {
  showGenerate.value = true
  generated.value = []
  generateError.value = ''
  idempotencyKey.value = newIdempotencyKey()
  if (!groups.value.length) {
    try {
      const { data } = await api.get<GroupOption[]>('/admin/groups/all')
      groups.value = Array.isArray(data) ? data : []
    } catch {
      groups.value = []
    }
  }
}

function closeGenerate(): void {
  showGenerate.value = false
  if (generated.value.length) void load()
}

const valueLabel = computed(() => {
  if (form.value.type === 'balance') return '面额（美元）'
  if (form.value.type === 'concurrency') return '增加并发数'
  return '数值'
})

function validateForm(): string {
  const f = form.value
  if (!Number.isInteger(f.count) || f.count < 1 || f.count > 100) return '数量需在 1–100 之间'
  if ((f.type === 'balance' || f.type === 'concurrency') && !(Number(f.value) > 0)) return `${valueLabel.value}必须大于 0`
  if (f.type === 'subscription') {
    if (!f.groupId) return '请选择订阅分组'
    if (!Number.isInteger(f.validityDays) || f.validityDays === 0) return '有效天数不能为 0'
  }
  if (f.expiresInDays !== '' && (!Number.isInteger(f.expiresInDays) || f.expiresInDays < 1 || f.expiresInDays > 3650)) return '过期天数需在 1–3650 之间'
  return ''
}

async function submitGenerate(): Promise<void> {
  const invalid = validateForm()
  if (invalid) {
    generateError.value = invalid
    return
  }
  generating.value = true
  generateError.value = ''
  const f = form.value
  const body: Record<string, unknown> = { count: f.count, type: f.type, value: f.type === 'subscription' || f.type === 'invitation' ? 0 : Number(f.value) }
  if (f.type === 'subscription') {
    body.group_id = f.groupId
    body.validity_days = f.validityDays
  }
  if (f.expiresInDays !== '') body.expires_in_days = f.expiresInDays
  try {
    const { data } = await api.post<RedeemCode[]>('/admin/redeem-codes/generate', body, {
      headers: { 'Idempotency-Key': idempotencyKey.value },
    })
    generated.value = Array.isArray(data) ? data : []
    notice.value = `已生成 ${generated.value.length} 个兑换码`
  } catch (caught) {
    generateError.value = getErrorMessage(caught)
  } finally {
    generating.value = false
  }
}

function generateAgain(): void {
  generated.value = []
  generateError.value = ''
  idempotencyKey.value = newIdempotencyKey()
}

onMounted(load)
</script>

<template>
  <section class="workspace-page ct-page redeem-page">
    <header class="ct-heading">
      <div>
        <div class="ct-eyebrow"><i></i><span>REDEEM CODES</span></div>
        <h1>兑换码</h1>
        <p>批量生成余额、并发、订阅或邀请兑换码，发给用户在「兑换码」页面使用。生成操作需要二次验证。</p>
      </div>
      <div class="ct-heading-actions">
        <button type="button" class="ct-button" :disabled="loading" @click="exportCsv">导出 CSV</button>
        <button type="button" class="ct-button primary" @click="openGenerate">生成兑换码</button>
      </div>
    </header>

    <form class="ct-filters" @submit.prevent="applyFilters">
      <label class="ct-field ct-field--wide">
        <span>搜索</span>
        <input v-model="search" type="search" placeholder="兑换码或使用者邮箱" />
      </label>
      <label class="ct-field">
        <span>类型</span>
        <select v-model="typeFilter">
          <option value="">全部</option>
          <option v-for="(label, key) in typeLabels" :key="key" :value="key">{{ label }}</option>
        </select>
      </label>
      <label class="ct-field">
        <span>状态</span>
        <select v-model="statusFilter">
          <option value="">全部</option>
          <option v-for="(label, key) in statusLabels" :key="key" :value="key">{{ label }}</option>
        </select>
      </label>
      <div class="ct-filter-actions">
        <button type="button" class="ct-button" @click="resetFilters">重置</button>
        <button type="submit" class="ct-button primary">查询</button>
      </div>
    </form>

    <p v-if="error" class="ct-error" role="alert">{{ error }}</p>
    <p v-else-if="notice" class="ct-notice" role="status">{{ notice }}</p>

    <div class="ct-table-wrap">
      <table class="ct-table redeem-table">
        <thead>
          <tr>
            <th>兑换码</th>
            <th>类型</th>
            <th>面额 / 内容</th>
            <th>状态</th>
            <th class="hide-narrow">使用者</th>
            <th class="hide-narrow">创建 / 过期</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="code in codes" :key="code.id">
            <td>
              <strong class="mono" :title="code.code">{{ code.code }}</strong>
              <small v-if="code.notes">{{ code.notes }}</small>
            </td>
            <td>{{ typeLabels[code.type] || code.type }}</td>
            <td class="mono nowrap">{{ describeValue(code) }}</td>
            <td><span class="ct-badge" :class="statusClass(code.status)">{{ statusLabels[code.status] || code.status }}</span></td>
            <td class="hide-narrow">
              <template v-if="code.used_by">
                <strong>{{ code.user?.email || `用户 #${code.used_by}` }}</strong>
                <small>{{ formatTime(code.used_at) }}</small>
              </template>
              <span v-else class="ct-muted">—</span>
            </td>
            <td class="hide-narrow mono nowrap">
              {{ formatTime(code.created_at) }}
              <small>{{ code.expires_at ? '过期 ' + formatTime(code.expires_at) : '永不过期' }}</small>
            </td>
            <td>
              <div class="ct-row-actions">
                <button type="button" class="ct-button small" @click="copyText(code.code)">复制</button>
                <button v-if="code.status === 'unused'" type="button" class="ct-button small" @click="expire(code)">设为过期</button>
                <button type="button" class="ct-button small danger" @click="remove(code)">删除</button>
              </div>
            </td>
          </tr>
          <tr v-if="!loading && !codes.length">
            <td colspan="7" class="ct-empty">还没有兑换码，点击右上角「生成兑换码」</td>
          </tr>
        </tbody>
      </table>
    </div>

    <footer class="ct-pager redeem-pager">
      <span>共 {{ total }} 个 · 第 {{ page }} / {{ pages }} 页</span>
      <div>
        <button type="button" class="ct-button" :disabled="loading || page <= 1" @click="goTo(page - 1)">上一页</button>
        <button type="button" class="ct-button" :disabled="loading || page >= pages" @click="goTo(page + 1)">下一页</button>
      </div>
    </footer>

    <Teleport to="body">
      <div v-if="showGenerate" class="ct-overlay modal" role="presentation" @click.self="closeGenerate" @keydown.esc="closeGenerate">
        <section class="ct-modal redeem-generate" role="dialog" aria-modal="true" aria-labelledby="redeem-generate-title">
          <header>
            <div>
              <span class="ct-eyebrow"><i></i><span>GENERATE</span></span>
              <h2 id="redeem-generate-title">{{ generated.length ? `已生成 ${generated.length} 个兑换码` : '生成兑换码' }}</h2>
            </div>
            <button type="button" class="ct-button" @click="closeGenerate">关闭</button>
          </header>

          <template v-if="generated.length">
            <p class="ct-muted generated-hint">请立即保存。关闭后仍可在列表中查看和导出。</p>
            <div class="ct-block">
              <pre class="generated-codes">{{ generated.map((item) => item.code).join('\n') }}</pre>
            </div>
            <div class="ct-form-actions">
              <button type="button" class="ct-button" @click="generateAgain">再生成一批</button>
              <button type="button" class="ct-button primary" @click="copyText(generated.map((item) => item.code).join('\n'), `已复制 ${generated.length} 个兑换码`)">全部复制</button>
            </div>
          </template>

          <form v-else class="ct-form" @submit.prevent="submitGenerate">
            <label class="ct-field">
              <span>类型</span>
              <select v-model="form.type">
                <option v-for="(label, key) in typeLabels" :key="key" :value="key">{{ label }}</option>
              </select>
            </label>
            <label class="ct-field">
              <span>数量</span>
              <input v-model.number="form.count" type="number" min="1" max="100" step="1" />
            </label>
            <label v-if="form.type === 'balance' || form.type === 'concurrency'" class="ct-field">
              <span>{{ valueLabel }}</span>
              <input v-model.number="form.value" type="number" min="0" :step="form.type === 'balance' ? '0.01' : '1'" />
            </label>
            <template v-if="form.type === 'subscription'">
              <label class="ct-field">
                <span>订阅分组</span>
                <select v-model="form.groupId">
                  <option value="">请选择</option>
                  <option v-for="group in groups" :key="group.id" :value="group.id">{{ group.name }}<template v-if="group.platform"> · {{ group.platform }}</template></option>
                </select>
              </label>
              <label class="ct-field">
                <span>有效天数</span>
                <input v-model.number="form.validityDays" type="number" step="1" />
                <small>正数为增加天数，负数用于退款扣减</small>
              </label>
            </template>
            <label class="ct-field">
              <span>兑换码有效期（天）</span>
              <input v-model.number="form.expiresInDays" type="number" min="1" max="3650" step="1" placeholder="留空表示永不过期" />
            </label>
            <p v-if="generateError" class="ct-error ct-field--full" role="alert">{{ generateError }}</p>
            <div class="ct-form-actions">
              <button type="button" class="ct-button" @click="closeGenerate">取消</button>
              <button type="submit" class="ct-button primary" :disabled="generating">{{ generating ? '生成中…' : '生成' }}</button>
            </div>
          </form>
        </section>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
.generated-hint { margin-top: 14px; }
.generated-codes { max-height: 300px; user-select: all; }
</style>
