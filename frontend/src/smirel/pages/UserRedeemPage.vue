<script setup lang="ts">
// User redeem code page: POST /redeem and GET /redeem/history (latest 25).
import { onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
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

const { t, te, locale } = useI18n()

function typeLabel(type: string): string {
  return te(`redeem.types.${type}`) ? t(`redeem.types.${type}`) : type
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
  return reason && te(`redeem.reasons.${reason}`) ? t(`redeem.reasons.${reason}`) : getErrorMessage(caught)
}

function describe(item: RedeemedCode): string {
  switch (item.type) {
    case 'balance':
    case 'affiliate_balance':
      return t('redeem.detail.balance', { amount: Number(item.value || 0).toFixed(2) })
    case 'concurrency': return t('redeem.detail.concurrency', { value: item.value })
    case 'subscription': {
      const days = Number(item.validity_days || 0)
      return t('redeem.detail.subscription', { name: item.group?.name || t('redeem.types.subscription'), days: `${days >= 0 ? '+' : ''}${days}` })
    }
    default: return typeLabel(item.type)
  }
}

function formatTime(value?: string | null): string {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(locale.value, { hour12: false })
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
    error.value = t('redeem.required')
    return
  }
  submitting.value = true
  error.value = ''
  success.value = ''
  try {
    const { data } = await api.post<RedeemedCode>('/redeem', { code: value })
    success.value = t('redeem.success', { detail: describe(data) })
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
        <h1>{{ t('redeem.title') }}</h1>
        <p>{{ t('redeem.lead') }}</p>
      </div>
    </header>

    <form class="ct-panel redeem-form" @submit.prevent="submit">
      <label class="ct-field">
        <span>{{ t('redeem.codeLabel') }}</span>
        <input v-model="code" type="text" autocomplete="off" spellcheck="false" :placeholder="t('redeem.placeholder')" />
      </label>
      <button type="submit" class="ct-button primary" :disabled="submitting">{{ submitting ? t('redeem.submitting') : t('redeem.submit') }}</button>
    </form>

    <p v-if="error" class="ct-error" role="alert">{{ error }}</p>
    <p v-else-if="success" class="ct-notice" role="status">{{ success }}</p>

    <div class="ct-table-wrap">
      <table class="ct-table redeem-history">
        <thead>
          <tr>
            <th>{{ t('redeem.columns.time') }}</th>
            <th>{{ t('redeem.columns.code') }}</th>
            <th>{{ t('redeem.columns.type') }}</th>
            <th>{{ t('redeem.columns.content') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in history" :key="item.id">
            <td class="mono nowrap">{{ formatTime(item.used_at) }}</td>
            <td class="mono">{{ item.code }}</td>
            <td>{{ typeLabel(item.type) }}</td>
            <td>{{ describe(item) }}</td>
          </tr>
          <tr v-if="!loadingHistory && !history.length">
            <td colspan="4" class="ct-empty">{{ t('redeem.empty') }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <p class="ct-muted history-hint">{{ t('redeem.hint') }}</p>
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
