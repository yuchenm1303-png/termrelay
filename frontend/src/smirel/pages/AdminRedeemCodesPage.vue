<script setup lang="ts">
// Redeem code management (/admin/redeem-codes).
// Generation is step-up gated and idempotent: the backend requires an
// Idempotency-Key, which stays the same for one dialog session so a step-up
// replay or a double click cannot mint a second batch.
import { useI18n } from 'vue-i18n'
import { computed, onMounted, ref } from 'vue'
import UiDialog from '../components/ui/UiDialog.vue'
import { api, getErrorMessage } from '../core/api'
import { newIdempotencyKey } from '../core/admin-users'
import '../styles/console-table.css'

const { t, locale } = useI18n()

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

const typeLabels = computed<Record<string, string>>(() => ({
  balance: t('redeemAdmin.types.balance'),
  concurrency: t('redeemAdmin.types.concurrency'),
  subscription: t('redeemAdmin.types.subscription'),
  invitation: t('redeemAdmin.types.invitation'),
}))
const statusLabels = computed<Record<string, string>>(() => ({
  unused: t('redeemAdmin.status.unused'),
  used: t('redeemAdmin.status.used'),
  expired: t('redeemAdmin.status.expired'),
}))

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
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(locale.value, { hour12: false })
}

function describeValue(code: Pick<RedeemCode, 'type' | 'value' | 'validity_days' | 'group'>): string {
  switch (code.type) {
    case 'balance': return `$${Number(code.value || 0).toFixed(2)}`
    case 'concurrency': return t('redeemAdmin.value.concurrency', { value: code.value })
    case 'subscription': return t('redeemAdmin.value.subscription', { name: code.group?.name || t('redeemAdmin.types.subscription'), days: code.validity_days || 0 })
    default: return code.value ? String(code.value) : '—'
  }
}

function statusClass(status: string): string {
  if (status === 'unused') return 'ok'
  if (status === 'expired') return 'warn'
  return ''
}

async function copyText(text: string, message = t('redeemAdmin.copied')): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    notice.value = message
  } catch {
    error.value = t('redeemAdmin.copyFailed')
  }
}

async function expire(code: RedeemCode): Promise<void> {
  if (!window.confirm(t('redeemAdmin.confirmExpire', { code: code.code }))) return
  error.value = ''
  try {
    await api.post(`/admin/redeem-codes/${code.id}/expire`)
    notice.value = t('redeemAdmin.expired', { code: code.code })
    await load()
  } catch (caught) {
    error.value = getErrorMessage(caught)
  }
}

async function remove(code: RedeemCode): Promise<void> {
  if (!window.confirm(t('redeemAdmin.confirmDelete', { code: code.code }))) return
  error.value = ''
  try {
    await api.delete(`/admin/redeem-codes/${code.id}`)
    notice.value = t('redeemAdmin.deleted', { code: code.code })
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

async function openGenerate(): Promise<void> {
  showGenerate.value = true
  generated.value = []
  generateError.value = ''
  idempotencyKey.value = newIdempotencyKey('redeem-generate')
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
  if (form.value.type === 'balance') return t('redeemAdmin.form.valueBalance')
  if (form.value.type === 'concurrency') return t('redeemAdmin.form.valueConcurrency')
  return t('redeemAdmin.form.value')
})

function validateForm(): string {
  const f = form.value
  if (!Number.isInteger(f.count) || f.count < 1 || f.count > 100) return t('redeemAdmin.errors.count')
  if ((f.type === 'balance' || f.type === 'concurrency') && !(Number(f.value) > 0)) return t('redeemAdmin.errors.positive', { label: valueLabel.value })
  if (f.type === 'subscription') {
    if (!f.groupId) return t('redeemAdmin.errors.group')
    if (!Number.isInteger(f.validityDays) || f.validityDays === 0) return t('redeemAdmin.errors.days')
  }
  if (f.expiresInDays !== '' && (!Number.isInteger(f.expiresInDays) || f.expiresInDays < 1 || f.expiresInDays > 3650)) return t('redeemAdmin.errors.expires')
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
    notice.value = t('redeemAdmin.generatedNotice', { count: generated.value.length })
  } catch (caught) {
    generateError.value = getErrorMessage(caught)
  } finally {
    generating.value = false
  }
}

function generateAgain(): void {
  generated.value = []
  generateError.value = ''
  idempotencyKey.value = newIdempotencyKey('redeem-generate')
}

onMounted(load)
</script>

<template>
  <section class="workspace-page ct-page redeem-page">
    <header class="ct-heading">
      <div>
        <div class="ct-eyebrow"><i></i><span>REDEEM CODES</span></div>
        <h1>{{ t('redeemAdmin.title') }}</h1>
        <p>{{ t('redeemAdmin.lead') }}</p>
      </div>
      <div class="ct-heading-actions">
        <button type="button" class="ct-button" :disabled="loading" @click="exportCsv">{{ t('redeemAdmin.export') }}</button>
        <button type="button" class="ct-button primary" @click="openGenerate">{{ t('redeemAdmin.generate') }}</button>
      </div>
    </header>

    <form class="ct-filters" @submit.prevent="applyFilters">
      <label class="ct-field ct-field--wide">
        <span>{{ t('redeemAdmin.filters.search') }}</span>
        <input v-model="search" type="search" :placeholder="t('redeemAdmin.filters.searchPlaceholder')" />
      </label>
      <label class="ct-field">
        <span>{{ t('redeemAdmin.filters.type') }}</span>
        <select v-model="typeFilter">
          <option value="">{{ t('common.all') }}</option>
          <option v-for="(label, key) in typeLabels" :key="key" :value="key">{{ label }}</option>
        </select>
      </label>
      <label class="ct-field">
        <span>{{ t('redeemAdmin.filters.status') }}</span>
        <select v-model="statusFilter">
          <option value="">{{ t('common.all') }}</option>
          <option v-for="(label, key) in statusLabels" :key="key" :value="key">{{ label }}</option>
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
      <table class="ct-table redeem-table">
        <thead>
          <tr>
            <th>{{ t('redeemAdmin.columns.code') }}</th>
            <th>{{ t('redeemAdmin.filters.type') }}</th>
            <th>{{ t('redeemAdmin.columns.value') }}</th>
            <th>{{ t('redeemAdmin.filters.status') }}</th>
            <th class="hide-narrow">{{ t('redeemAdmin.columns.user') }}</th>
            <th class="hide-narrow">{{ t('redeemAdmin.columns.dates') }}</th>
            <th>{{ t('redeemAdmin.columns.actions') }}</th>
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
                <strong>{{ code.user?.email || t('redeemAdmin.userFallback', { id: code.used_by }) }}</strong>
                <small>{{ formatTime(code.used_at) }}</small>
              </template>
              <span v-else class="ct-muted">—</span>
            </td>
            <td class="hide-narrow mono nowrap">
              {{ formatTime(code.created_at) }}
              <small>{{ code.expires_at ? t('redeemAdmin.expiresAt') + formatTime(code.expires_at) : t('redeemAdmin.neverExpires') }}</small>
            </td>
            <td>
              <div class="ct-row-actions">
                <button type="button" class="ct-button small" @click="copyText(code.code)">{{ t('common.copy') }}</button>
                <button v-if="code.status === 'unused'" type="button" class="ct-button small" @click="expire(code)">{{ t('redeemAdmin.actions.expire') }}</button>
                <button type="button" class="ct-button small danger" @click="remove(code)">{{ t('common.delete') }}</button>
              </div>
            </td>
          </tr>
          <tr v-if="!loading && !codes.length">
            <td colspan="7" class="ct-empty">{{ t('redeemAdmin.empty') }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <footer class="ct-pager redeem-pager">
      <span>{{ t('redeemAdmin.pager', { total, page, pages }) }}</span>
      <div>
        <button type="button" class="ct-button" :disabled="loading || page <= 1" @click="goTo(page - 1)">{{ t('common.prev') }}</button>
        <button type="button" class="ct-button" :disabled="loading || page >= pages" @click="goTo(page + 1)">{{ t('common.next') }}</button>
      </div>
    </footer>

    <Teleport to="body">
      <UiDialog :open="showGenerate" class="ct-overlay modal" @close="closeGenerate">
        <section class="ct-modal redeem-generate" role="dialog" aria-modal="true" aria-labelledby="redeem-generate-title">
          <header>
            <div>
              <span class="ct-eyebrow"><i></i><span>GENERATE</span></span>
              <h2 id="redeem-generate-title">{{ generated.length ? t('redeemAdmin.generatedNotice', { count: generated.length }) : t('redeemAdmin.generate') }}</h2>
            </div>
            <button type="button" class="ct-button" @click="closeGenerate">{{ t('common.close') }}</button>
          </header>

          <template v-if="generated.length">
            <p class="ct-muted generated-hint">{{ t('redeemAdmin.generatedHint') }}</p>
            <div class="ct-block">
              <pre class="generated-codes">{{ generated.map((item) => item.code).join('\n') }}</pre>
            </div>
            <div class="ct-form-actions">
              <button type="button" class="ct-button" @click="generateAgain">{{ t('redeemAdmin.again') }}</button>
              <button type="button" class="ct-button primary" @click="copyText(generated.map((item) => item.code).join('\n'), t('redeemAdmin.copiedCount', { count: generated.length }))">{{ t('redeemAdmin.copyAll') }}</button>
            </div>
          </template>

          <form v-else class="ct-form" @submit.prevent="submitGenerate">
            <label class="ct-field">
              <span>{{ t('redeemAdmin.filters.type') }}</span>
              <select v-model="form.type">
                <option v-for="(label, key) in typeLabels" :key="key" :value="key">{{ label }}</option>
              </select>
            </label>
            <label class="ct-field">
              <span>{{ t('redeemAdmin.form.count') }}</span>
              <input v-model.number="form.count" type="number" min="1" max="100" step="1" />
            </label>
            <label v-if="form.type === 'balance' || form.type === 'concurrency'" class="ct-field">
              <span>{{ valueLabel }}</span>
              <input v-model.number="form.value" type="number" min="0" :step="form.type === 'balance' ? '0.01' : '1'" />
            </label>
            <template v-if="form.type === 'subscription'">
              <label class="ct-field">
                <span>{{ t('redeemAdmin.form.group') }}</span>
                <select v-model="form.groupId">
                  <option value="">{{ t('redeemAdmin.form.choose') }}</option>
                  <option v-for="group in groups" :key="group.id" :value="group.id">{{ group.name }}<template v-if="group.platform"> · {{ group.platform }}</template></option>
                </select>
              </label>
              <label class="ct-field">
                <span>{{ t('redeemAdmin.form.days') }}</span>
                <input v-model.number="form.validityDays" type="number" step="1" />
                <small>{{ t('redeemAdmin.form.daysHint') }}</small>
              </label>
            </template>
            <label class="ct-field">
              <span>{{ t('redeemAdmin.form.expiry') }}</span>
              <input v-model.number="form.expiresInDays" type="number" min="1" max="3650" step="1" :placeholder="t('redeemAdmin.form.expiryPlaceholder')" />
            </label>
            <p v-if="generateError" class="ct-error ct-field--full" role="alert">{{ generateError }}</p>
            <div class="ct-form-actions">
              <button type="button" class="ct-button" @click="closeGenerate">{{ t('common.cancel') }}</button>
              <button type="submit" class="ct-button primary" :disabled="generating">{{ generating ? t('redeemAdmin.generating') : t('redeemAdmin.submit') }}</button>
            </div>
          </form>
        </section>
      </UiDialog>
    </Teleport>
  </section>
</template>

<style scoped>
.generated-hint { margin-top: 14px; }
.generated-codes { max-height: 300px; user-select: all; }
</style>
