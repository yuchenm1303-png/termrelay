<script setup lang="ts">
// User redeem code page: POST /redeem and GET /redeem/history (latest 25).
import { onMounted, ref } from 'vue'
import { api, getErrorMessage } from '../core/api'
import { restoreSession } from '../core/session'
import '../styles/console-table.css'

export type RedeemedCode = {
  id: number
  code: string
  type: string
  value: number
  status: string
  used_at?: string | null
  validity_days?: number
  group?: { id: number; name?: string }
}

const typeLabels: Record<string, string> = {
  balance: '余额',
  concurrency: '并发',
  subscription: '订阅',
  invitation: '邀请码',
  affiliate_balance: '返利转余额',
}

// Backend reasons from service/redeem_service.go.
const reasonMessages: Record<string, string> = {
  REDEEM_CODE_NOT_FOUND: '兑换码不存在，请检查是否输入正确',
  REDEEM_CODE_USED: '这个兑换码已经被使用过了',
  REDEEM_CODE_EXPIRED: '这个兑换码已过期',
  REDEEM_CODE_LOCKED: '兑换码正在处理中，请稍后再试',
  REDEEM_RATE_LIMITED: '失败次数过多，请稍后再试',
}

const code = ref('')
const submitting = ref(false)
const error = ref('')
const success = ref('')
const history = ref<RedeemedCode[]>([])
const loadingHistory = ref(false)

function friendlyError(caught: unknown): string {
  const body = (caught as { response?: { data?: { reason?: unknown } } })?.response?.data
  const reason = typeof body?.reason === 'string' ? body.reason : ''
  return reasonMessages[reason] || getErrorMessage(caught)
}

function describe(item: RedeemedCode): string {
  switch (item.type) {
    case 'balance':
    case 'affiliate_balance':
      return `余额 +$${Number(item.value || 0).toFixed(2)}`
    case 'concurrency': return `并发 +${item.value}`
    case 'subscription': return `${item.group?.name || '订阅'} ${Number(item.validity_days || 0) >= 0 ? '+' : ''}${item.validity_days || 0} 天`
    default: return typeLabels[item.type] || item.type
  }
}

function formatTime(value?: string | null): string {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false })
}

async function loadHistory(): Promise<void> {
  loadingHistory.value = true
  try {
    const { data } = await api.get<RedeemedCode[]>('/redeem/history')
    history.value = Array.isArray(data) ? data : []
  } catch (caught) {
    error.value = getErrorMessage(caught)
  } finally {
    loadingHistory.value = false
  }
}

async function submit(): Promise<void> {
  const value = code.value.trim()
  if (!value) {
    error.value = '请输入兑换码'
    return
  }
  submitting.value = true
  error.value = ''
  success.value = ''
  try {
    const { data } = await api.post<RedeemedCode>('/redeem', { code: value })
    success.value = `兑换成功：${describe(data)}`
    code.value = ''
    void restoreSession()
    await loadHistory()
  } catch (caught) {
    error.value = friendlyError(caught)
  } finally {
    submitting.value = false
  }
}

onMounted(loadHistory)
</script>

<template>
  <section class="workspace-page ct-page redeem-user-page">
    <header class="ct-heading">
      <div>
        <div class="ct-eyebrow"><i></i><span>REDEEM</span></div>
        <h1>兑换码</h1>
        <p>输入兑换码领取余额、并发额度或订阅时长，兑换后立即到账。</p>
      </div>
    </header>

    <form class="ct-panel redeem-form" @submit.prevent="submit">
      <label class="ct-field">
        <span>兑换码</span>
        <input v-model="code" type="text" autocomplete="off" spellcheck="false" placeholder="例如 TR-XXXX-XXXX" />
      </label>
      <button type="submit" class="ct-button primary" :disabled="submitting">{{ submitting ? '兑换中…' : '立即兑换' }}</button>
    </form>

    <p v-if="error" class="ct-error" role="alert">{{ error }}</p>
    <p v-else-if="success" class="ct-notice" role="status">{{ success }}</p>

    <div class="ct-table-wrap">
      <table class="ct-table redeem-history">
        <thead>
          <tr>
            <th>兑换时间</th>
            <th>兑换码</th>
            <th>类型</th>
            <th>到账内容</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in history" :key="item.id">
            <td class="mono nowrap">{{ formatTime(item.used_at) }}</td>
            <td class="mono">{{ item.code }}</td>
            <td>{{ typeLabels[item.type] || item.type }}</td>
            <td>{{ describe(item) }}</td>
          </tr>
          <tr v-if="!loadingHistory && !history.length">
            <td colspan="4" class="ct-empty">还没有兑换记录</td>
          </tr>
        </tbody>
      </table>
    </div>
    <p class="ct-muted history-hint">显示最近 25 条兑换记录。</p>
  </section>
</template>

<style scoped>
.redeem-form { display: flex; align-items: flex-end; gap: 10px; max-width: 640px; }
.redeem-form .ct-field { flex: 1; }
.redeem-form .ct-button { min-height: 40px; }
.redeem-history { min-width: 560px; }
.history-hint { margin-top: 10px; }
@media (max-width: 640px) {
  .redeem-form { flex-direction: column; align-items: stretch; }
}
</style>
