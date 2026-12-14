<script setup lang="ts">
// User subscription management (/admin/subscriptions).
// Assign a subscription group to a user, extend/shorten (idempotent), reset
// quota windows, revoke and restore.
import { computed, onMounted, ref } from 'vue'
import { api, getErrorMessage } from '../core/api'
import { newIdempotencyKey, resolveUserInput } from '../core/admin-users'
import '../styles/console-table.css'

type GroupInfo = {
  id: number
  name: string
  platform?: string
  subscription_type?: string
  daily_limit_usd?: number | null
  weekly_limit_usd?: number | null
  monthly_limit_usd?: number | null
}

export type AdminSubscription = {
  id: number
  user_id: number
  group_id: number
  starts_at: string
  expires_at: string
  status: string
  daily_usage_usd: number
  weekly_usage_usd: number
  monthly_usage_usd: number
  created_at: string
  revoked_at?: string | null
  notes?: string
  user?: { id: number; email?: string; username?: string }
  group?: GroupInfo
}

type Paged<T> = { items: T[]; total: number; page: number; page_size: number; pages: number }

const PAGE_SIZE = 30

const statusLabels: Record<string, string> = {
  active: '生效中',
  expired: '已过期',
  suspended: '已暂停',
  revoked: '已撤销',
}

const items = ref<AdminSubscription[]>([])
const groups = ref<GroupInfo[]>([])
const total = ref(0)
const page = ref(1)
const pages = ref(1)
const loading = ref(false)
const error = ref('')
const notice = ref('')

const userQuery = ref('')
const groupFilter = ref<number | ''>('')
const statusFilter = ref('')
const resolvedUserId = ref<number | null>(null)

const subscriptionGroups = computed(() => {
  const subscriptionOnly = groups.value.filter((group) => group.subscription_type === 'subscription')
  return subscriptionOnly.length ? subscriptionOnly : groups.value
})

async function loadGroups(): Promise<void> {
  try {
    const { data } = await api.get<GroupInfo[]>('/admin/groups/all')
    groups.value = Array.isArray(data) ? data : []
  } catch {
    groups.value = []
  }
}

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const params: Record<string, string | number> = { page: page.value, page_size: PAGE_SIZE }
    if (resolvedUserId.value) params.user_id = resolvedUserId.value
    if (groupFilter.value) params.group_id = groupFilter.value
    if (statusFilter.value) params.status = statusFilter.value
    const { data } = await api.get<Paged<AdminSubscription>>('/admin/subscriptions', { params })
    items.value = Array.isArray(data?.items) ? data.items : []
    total.value = Number(data?.total || 0)
    pages.value = Math.max(1, Number(data?.pages || 1))
  } catch (caught) {
    error.value = getErrorMessage(caught)
    items.value = []
  } finally {
    loading.value = false
  }
}

async function applyFilters(): Promise<void> {
  page.value = 1
  error.value = ''
  try {
    const result = await resolveUserInput(userQuery.value)
    if (!result.ok) {
      error.value = result.message
      items.value = []
      return
    }
    resolvedUserId.value = result.id
  } catch (caught) {
    error.value = getErrorMessage(caught)
    return
  }
  await load()
}

function goTo(next: number): void {
  if (next < 1 || next > pages.value || next === page.value) return
  page.value = next
  void load()
}

function formatDate(value?: string | null): string {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('zh-CN')
}

function daysLeft(sub: AdminSubscription): number {
  return Math.ceil((Date.parse(sub.expires_at) - Date.now()) / 86_400_000)
}

function remainingLabel(sub: AdminSubscription): string {
  if (sub.status !== 'active') return ''
  const days = daysLeft(sub)
  return days > 0 ? `剩余 ${days} 天` : '今日到期'
}

function statusClass(sub: AdminSubscription): string {
  if (sub.status === 'active') return daysLeft(sub) <= 3 ? 'warn' : 'ok'
  if (sub.status === 'revoked') return 'bad'
  return ''
}

function usageLine(used: number, limit?: number | null): string {
  const spent = `$${Number(used || 0).toFixed(2)}`
  return limit ? `${spent} / $${Number(limit).toFixed(0)}` : spent
}

async function runAction(action: () => Promise<unknown>, message: string): Promise<void> {
  error.value = ''
  try {
    await action()
    notice.value = message
    await load()
  } catch (caught) {
    error.value = getErrorMessage(caught)
  }
}

function adjust(sub: AdminSubscription): void {
  const input = window.prompt('延长或缩短天数（正数延长，负数缩短）：', '30')
  if (input === null) return
  const days = Number(input.trim())
  if (!Number.isInteger(days) || days === 0 || Math.abs(days) > 36500) {
    error.value = '请输入非 0 的整数天数'
    return
  }
  const key = newIdempotencyKey('subscription-extend')
  void runAction(
    () => api.post(`/admin/subscriptions/${sub.id}/extend`, { days }, { headers: { 'Idempotency-Key': key } }),
    `${sub.user?.email || '用户'} 的订阅已${days > 0 ? '延长' : '缩短'} ${Math.abs(days)} 天`,
  )
}

function resetQuota(sub: AdminSubscription): void {
  if (!window.confirm(`重置 ${sub.user?.email || '该用户'} 在「${sub.group?.name || '该分组'}」的日/周/月用量？`)) return
  void runAction(
    () => api.post(`/admin/subscriptions/${sub.id}/reset-quota`, { daily: true, weekly: true, monthly: true }),
    '已重置用量额度',
  )
}

function revoke(sub: AdminSubscription): void {
  if (!window.confirm(`撤销 ${sub.user?.email || '该用户'} 的「${sub.group?.name || ''}」订阅？撤销后立即失效，可再恢复。`)) return
  void runAction(() => api.post(`/admin/subscriptions/${sub.id}/revoke`), '订阅已撤销')
}

function restore(sub: AdminSubscription): void {
  void runAction(() => api.post(`/admin/subscriptions/${sub.id}/restore`), '订阅已恢复')
}

// ---- Assign dialog ----
const showAssign = ref(false)
const assigning = ref(false)
const assignError = ref('')
const assignForm = ref({ user: '', groupId: '' as number | '', validityDays: 30, notes: '' })

function openAssign(): void {
  assignForm.value = { user: '', groupId: '', validityDays: 30, notes: '' }
  assignError.value = ''
  showAssign.value = true
}

async function submitAssign(): Promise<void> {
  const f = assignForm.value
  if (!f.groupId) {
    assignError.value = '请选择订阅分组'
    return
  }
  if (!Number.isInteger(f.validityDays) || f.validityDays < 1 || f.validityDays > 36500) {
    assignError.value = '有效天数需在 1–36500 之间'
    return
  }
  assigning.value = true
  assignError.value = ''
  try {
    const user = await resolveUserInput(f.user)
    if (!user.ok || !user.id) {
      assignError.value = user.ok ? '请输入用户邮箱或 ID' : user.message
      return
    }
    await api.post('/admin/subscriptions/assign', { user_id: user.id, group_id: f.groupId, validity_days: f.validityDays, notes: f.notes.trim() })
    showAssign.value = false
    notice.value = `已为 ${user.email || `用户 #${user.id}`} 分配订阅`
    page.value = 1
    await load()
  } catch (caught) {
    const reason = (caught as { response?: { data?: { reason?: unknown } } })?.response?.data?.reason
    assignError.value = reason === 'SUBSCRIPTION_ASSIGN_CONFLICT'
      ? '该用户已有这个分组的有效订阅，请在列表中使用「调整天数」延长'
      : getErrorMessage(caught)
  } finally {
    assigning.value = false
  }
}

onMounted(() => {
  void loadGroups()
  void load()
})
</script>

<template>
  <section class="workspace-page ct-page subscriptions-admin-page">
    <header class="ct-heading">
      <div>
        <div class="ct-eyebrow"><i></i><span>SUBSCRIPTIONS</span></div>
        <h1>订阅管理</h1>
        <p>查看和调整用户的订阅：手动分配、延长或缩短有效期、重置用量额度、撤销与恢复。</p>
      </div>
      <div class="ct-heading-actions">
        <button type="button" class="ct-button primary" @click="openAssign">分配订阅</button>
      </div>
    </header>

    <form class="ct-filters" @submit.prevent="applyFilters">
      <label class="ct-field ct-field--wide">
        <span>用户</span>
        <input v-model="userQuery" type="search" placeholder="邮箱或用户 ID" />
      </label>
      <label class="ct-field">
        <span>订阅分组</span>
        <select v-model="groupFilter">
          <option value="">全部</option>
          <option v-for="group in subscriptionGroups" :key="group.id" :value="group.id">{{ group.name }}</option>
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
        <button type="submit" class="ct-button primary">查询</button>
      </div>
    </form>

    <p v-if="error" class="ct-error" role="alert">{{ error }}</p>
    <p v-else-if="notice" class="ct-notice" role="status">{{ notice }}</p>

    <div class="ct-table-wrap">
      <table class="ct-table subscriptions-table">
        <thead>
          <tr>
            <th>用户</th>
            <th>订阅分组</th>
            <th>状态</th>
            <th>有效期</th>
            <th class="hide-narrow">今日 / 本周 / 本月用量</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="sub in items" :key="sub.id">
            <td>
              <strong :title="sub.user?.email">{{ sub.user?.email || `用户 #${sub.user_id}` }}</strong>
              <small v-if="sub.notes">{{ sub.notes }}</small>
            </td>
            <td>
              <strong>{{ sub.group?.name || `分组 #${sub.group_id}` }}</strong>
              <small v-if="sub.group?.platform">{{ sub.group.platform }}</small>
            </td>
            <td>
              <span class="ct-badge" :class="statusClass(sub)">{{ statusLabels[sub.status] || sub.status }}</span>
              <small>{{ remainingLabel(sub) }}</small>
            </td>
            <td class="mono nowrap">
              {{ formatDate(sub.starts_at) }} → {{ formatDate(sub.expires_at) }}
            </td>
            <td class="hide-narrow mono">
              <span class="usage-cell">{{ usageLine(sub.daily_usage_usd, sub.group?.daily_limit_usd) }}</span>
              <span class="usage-cell">{{ usageLine(sub.weekly_usage_usd, sub.group?.weekly_limit_usd) }}</span>
              <span class="usage-cell">{{ usageLine(sub.monthly_usage_usd, sub.group?.monthly_limit_usd) }}</span>
            </td>
            <td>
              <div class="ct-row-actions">
                <template v-if="sub.status !== 'revoked'">
                  <button type="button" class="ct-button small" @click="adjust(sub)">调整天数</button>
                  <button type="button" class="ct-button small" @click="resetQuota(sub)">重置额度</button>
                  <button type="button" class="ct-button small danger" @click="revoke(sub)">撤销</button>
                </template>
                <button v-else type="button" class="ct-button small" @click="restore(sub)">恢复</button>
              </div>
            </td>
          </tr>
          <tr v-if="!loading && !items.length">
            <td colspan="6" class="ct-empty">没有符合条件的订阅</td>
          </tr>
        </tbody>
      </table>
    </div>

    <footer class="ct-pager">
      <span>共 {{ total }} 条 · 第 {{ page }} / {{ pages }} 页</span>
      <div>
        <button type="button" class="ct-button" :disabled="loading || page <= 1" @click="goTo(page - 1)">上一页</button>
        <button type="button" class="ct-button" :disabled="loading || page >= pages" @click="goTo(page + 1)">下一页</button>
      </div>
    </footer>

    <Teleport to="body">
      <div v-if="showAssign" class="ct-overlay modal" role="presentation" @click.self="showAssign = false" @keydown.esc="showAssign = false">
        <section class="ct-modal subscription-assign" role="dialog" aria-modal="true" aria-labelledby="subscription-assign-title">
          <header>
            <div>
              <span class="ct-eyebrow"><i></i><span>ASSIGN</span></span>
              <h2 id="subscription-assign-title">分配订阅</h2>
            </div>
            <button type="button" class="ct-button" @click="showAssign = false">关闭</button>
          </header>
          <form class="ct-form" @submit.prevent="submitAssign">
            <label class="ct-field ct-field--full">
              <span>用户</span>
              <input v-model="assignForm.user" type="text" placeholder="完整邮箱或用户 ID" />
            </label>
            <label class="ct-field">
              <span>订阅分组</span>
              <select v-model="assignForm.groupId">
                <option value="">请选择</option>
                <option v-for="group in subscriptionGroups" :key="group.id" :value="group.id">{{ group.name }}</option>
              </select>
            </label>
            <label class="ct-field">
              <span>有效天数</span>
              <input v-model.number="assignForm.validityDays" type="number" min="1" max="36500" step="1" />
            </label>
            <label class="ct-field ct-field--full">
              <span>备注</span>
              <input v-model="assignForm.notes" type="text" maxlength="200" placeholder="可选，例如线下付款单号" />
            </label>
            <p class="ct-muted ct-field--full">用户已有该分组的有效订阅时不会叠加天数，请在列表里用「调整天数」延长；已过期的订阅会从今天起重新计算有效期。</p>
            <p v-if="assignError" class="ct-error ct-field--full" role="alert">{{ assignError }}</p>
            <div class="ct-form-actions">
              <button type="button" class="ct-button" @click="showAssign = false">取消</button>
              <button type="submit" class="ct-button primary" :disabled="assigning">{{ assigning ? '分配中…' : '分配' }}</button>
            </div>
          </form>
        </section>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
.usage-cell { display: block; white-space: nowrap; }
.usage-cell + .usage-cell { margin-top: 2px; color: var(--ct-muted); }
</style>
