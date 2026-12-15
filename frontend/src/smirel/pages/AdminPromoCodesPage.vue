<script setup lang="ts">
// Promo code management (/admin/promo-codes). A promo code grants bonus
// balance once per account at signup; the feature switch lives in platform
// settings and is mirrored here so it can be turned on where it is used.
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { api, getErrorMessage } from '../core/api'
import '../styles/console-table.css'

const { t, locale } = useI18n()

type PromoCode = {
  id: number
  code: string
  bonus_amount: number
  max_uses: number
  used_count: number
  status: 'active' | 'disabled'
  expires_at?: string | null
  notes?: string
  created_at: string
}

type PromoUsage = {
  id: number
  user_id: number
  bonus_amount: number
  used_at: string
  user?: { id: number; email?: string }
}

type Paged<T> = { items: T[]; total: number; page: number; page_size: number; pages: number }

const PAGE_SIZE = 50

const codes = ref<PromoCode[]>([])
const total = ref(0)
const page = ref(1)
const pages = ref(1)
const loading = ref(false)
const error = ref('')
const notice = ref('')
const search = ref('')
const statusFilter = ref('')

const enabled = ref<boolean | null>(null)
const toggling = ref(false)

async function loadEnabled(): Promise<void> {
  try {
    const { data } = await api.get<{ promo_code_enabled?: boolean }>('/admin/settings')
    enabled.value = Boolean(data?.promo_code_enabled)
  } catch {
    enabled.value = null
  }
}

async function toggleEnabled(): Promise<void> {
  if (enabled.value === null) return
  toggling.value = true
  error.value = ''
  try {
    const next = !enabled.value
    await api.put('/admin/settings', { promo_code_enabled: next })
    enabled.value = next
    notice.value = next ? t('promoAdmin.switch.turnedOn') : t('promoAdmin.switch.turnedOff')
  } catch (caught) {
    error.value = getErrorMessage(caught)
  } finally {
    toggling.value = false
  }
}

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const params: Record<string, string | number> = { page: page.value, page_size: PAGE_SIZE }
    if (search.value.trim()) params.search = search.value.trim()
    if (statusFilter.value) params.status = statusFilter.value
    const { data } = await api.get<Paged<PromoCode>>('/admin/promo-codes', { params })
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

function isExpired(code: PromoCode): boolean {
  return Boolean(code.expires_at) && new Date(code.expires_at as string).getTime() < Date.now()
}

function isExhausted(code: PromoCode): boolean {
  return code.max_uses > 0 && code.used_count >= code.max_uses
}

function stateOf(code: PromoCode): { label: string; tone: string } {
  if (code.status === 'disabled') return { label: t('promoAdmin.status.disabled'), tone: '' }
  if (isExpired(code)) return { label: t('promoAdmin.status.expired'), tone: 'warn' }
  if (isExhausted(code)) return { label: t('promoAdmin.status.exhausted'), tone: 'warn' }
  return { label: t('promoAdmin.status.active'), tone: 'ok' }
}

function signupLink(code: PromoCode): string {
  return `${window.location.origin}/register?promo=${encodeURIComponent(code.code)}`
}

async function copyText(text: string, message: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    notice.value = message
  } catch {
    error.value = t('promoAdmin.copyFailed')
  }
}

async function setStatus(code: PromoCode, status: PromoCode['status']): Promise<void> {
  error.value = ''
  try {
    await api.put(`/admin/promo-codes/${code.id}`, { status })
    notice.value = status === 'active' ? t('promoAdmin.enabledNotice', { code: code.code }) : t('promoAdmin.disabledNotice', { code: code.code })
    await load()
  } catch (caught) {
    error.value = getErrorMessage(caught)
  }
}

async function remove(code: PromoCode): Promise<void> {
  if (!window.confirm(t('promoAdmin.confirmDelete', { code: code.code }))) return
  error.value = ''
  try {
    await api.delete(`/admin/promo-codes/${code.id}`)
    notice.value = t('promoAdmin.deleted', { code: code.code })
    if (codes.value.length === 1 && page.value > 1) page.value -= 1
    await load()
  } catch (caught) {
    error.value = getErrorMessage(caught)
  }
}

// ---- Create / edit dialog ----
const editing = ref<PromoCode | null>(null)
const showForm = ref(false)
const saving = ref(false)
const formError = ref('')
const form = ref({ code: '', bonus: 5, maxUses: 0, expiresAt: '', notes: '' })

function toLocalInput(value?: string | null): string {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function openCreate(): void {
  editing.value = null
  form.value = { code: '', bonus: 5, maxUses: 0, expiresAt: '', notes: '' }
  formError.value = ''
  showForm.value = true
}

function openEdit(code: PromoCode): void {
  editing.value = code
  form.value = { code: code.code, bonus: code.bonus_amount, maxUses: code.max_uses, expiresAt: toLocalInput(code.expires_at), notes: code.notes || '' }
  formError.value = ''
  showForm.value = true
}

function closeForm(): void {
  showForm.value = false
}

function validate(): string {
  const f = form.value
  if (f.code.trim() && !/^[A-Za-z0-9_-]{3,32}$/.test(f.code.trim())) return t('promoAdmin.errors.code')
  if (!(Number(f.bonus) > 0)) return t('promoAdmin.errors.bonus')
  if (!Number.isInteger(f.maxUses) || f.maxUses < 0) return t('promoAdmin.errors.maxUses')
  if (f.expiresAt && new Date(f.expiresAt).getTime() <= Date.now()) return t('promoAdmin.errors.expires')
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
  const expires = f.expiresAt ? Math.floor(new Date(f.expiresAt).getTime() / 1000) : null
  try {
    if (editing.value) {
      await api.put(`/admin/promo-codes/${editing.value.id}`, {
        code: f.code.trim() || editing.value.code,
        bonus_amount: Number(f.bonus),
        max_uses: f.maxUses,
        notes: f.notes.trim(),
        // 0 clears an existing expiry.
        expires_at: expires ?? 0,
      })
      notice.value = t('promoAdmin.updated', { code: f.code.trim() || editing.value.code })
    } else {
      const body: Record<string, unknown> = { bonus_amount: Number(f.bonus), max_uses: f.maxUses, notes: f.notes.trim() }
      if (f.code.trim()) body.code = f.code.trim()
      if (expires) body.expires_at = expires
      const { data } = await api.post<PromoCode>('/admin/promo-codes', body)
      notice.value = t('promoAdmin.created', { code: data?.code || f.code.trim() })
    }
    showForm.value = false
    await load()
  } catch (caught) {
    formError.value = getErrorMessage(caught)
  } finally {
    saving.value = false
  }
}

// ---- Usage records dialog ----
const usageFor = ref<PromoCode | null>(null)
const usages = ref<PromoUsage[]>([])
const usagePage = ref(1)
const usagePages = ref(1)
const usageTotal = ref(0)
const usageLoading = ref(false)
const usageError = ref('')

async function loadUsages(): Promise<void> {
  if (!usageFor.value) return
  usageLoading.value = true
  usageError.value = ''
  try {
    const { data } = await api.get<Paged<PromoUsage>>(`/admin/promo-codes/${usageFor.value.id}/usages`, { params: { page: usagePage.value, page_size: 20 } })
    usages.value = Array.isArray(data?.items) ? data.items : []
    usageTotal.value = Number(data?.total || 0)
    usagePages.value = Math.max(1, Number(data?.pages || 1))
  } catch (caught) {
    usageError.value = getErrorMessage(caught)
    usages.value = []
  } finally {
    usageLoading.value = false
  }
}

function openUsages(code: PromoCode): void {
  usageFor.value = code
  usagePage.value = 1
  usages.value = []
  void loadUsages()
}

function usageGoTo(next: number): void {
  if (next < 1 || next > usagePages.value) return
  usagePage.value = next
  void loadUsages()
}

const formTitle = computed(() => (editing.value ? t('promoAdmin.editTitle', { code: editing.value.code }) : t('promoAdmin.create')))

onMounted(() => {
  void loadEnabled()
  void load()
})
</script>

<template>
  <section class="workspace-page ct-page promo-page">
    <header class="ct-heading">
      <div>
        <div class="ct-eyebrow"><i></i><span>PROMO CODES</span></div>
        <h1>{{ t('promoAdmin.title') }}</h1>
        <p>{{ t('promoAdmin.lead') }}</p>
      </div>
      <div class="ct-heading-actions">
        <button type="button" class="ct-button primary" @click="openCreate">{{ t('promoAdmin.create') }}</button>
      </div>
    </header>

    <div v-if="enabled !== null" class="ct-panel promo-switch" :class="{ off: !enabled }">
      <div>
        <strong>{{ enabled ? t('promoAdmin.switch.on') : t('promoAdmin.switch.off') }}</strong>
        <small>{{ enabled ? t('promoAdmin.switch.onHint') : t('promoAdmin.switch.offHint') }}</small>
      </div>
      <button type="button" class="ct-button" :disabled="toggling" @click="toggleEnabled">
        {{ enabled ? t('promoAdmin.switch.turnOff') : t('promoAdmin.switch.turnOn') }}
      </button>
    </div>

    <form class="ct-filters" @submit.prevent="applyFilters">
      <label class="ct-field ct-field--wide">
        <span>{{ t('promoAdmin.filters.search') }}</span>
        <input v-model="search" type="search" :placeholder="t('promoAdmin.filters.searchPlaceholder')" />
      </label>
      <label class="ct-field">
        <span>{{ t('promoAdmin.filters.status') }}</span>
        <select v-model="statusFilter">
          <option value="">{{ t('common.all') }}</option>
          <option value="active">{{ t('promoAdmin.status.active') }}</option>
          <option value="disabled">{{ t('promoAdmin.status.disabled') }}</option>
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
            <th>{{ t('promoAdmin.columns.code') }}</th>
            <th class="num">{{ t('promoAdmin.columns.bonus') }}</th>
            <th class="num">{{ t('promoAdmin.columns.used') }}</th>
            <th>{{ t('promoAdmin.filters.status') }}</th>
            <th class="hide-narrow">{{ t('promoAdmin.columns.expires') }}</th>
            <th>{{ t('promoAdmin.columns.actions') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="code in codes" :key="code.id">
            <td>
              <strong class="mono" :title="code.code">{{ code.code }}</strong>
              <small v-if="code.notes">{{ code.notes }}</small>
            </td>
            <td class="num mono">${{ Number(code.bonus_amount || 0).toFixed(2) }}</td>
            <td class="num mono">{{ code.used_count }} / {{ code.max_uses > 0 ? code.max_uses : '∞' }}</td>
            <td><span class="ct-badge" :class="stateOf(code).tone">{{ stateOf(code).label }}</span></td>
            <td class="hide-narrow mono nowrap">{{ code.expires_at ? formatTime(code.expires_at) : t('promoAdmin.neverExpires') }}</td>
            <td>
              <div class="ct-row-actions">
                <button type="button" class="ct-button small" @click="copyText(code.code, t('promoAdmin.copied'))">{{ t('common.copy') }}</button>
                <button type="button" class="ct-button small" @click="copyText(signupLink(code), t('promoAdmin.linkCopied'))">{{ t('promoAdmin.actions.link') }}</button>
                <button type="button" class="ct-button small" @click="openUsages(code)">{{ t('promoAdmin.actions.usages') }}</button>
                <button type="button" class="ct-button small" @click="openEdit(code)">{{ t('common.edit') }}</button>
                <button v-if="code.status === 'active'" type="button" class="ct-button small" @click="setStatus(code, 'disabled')">{{ t('promoAdmin.actions.disable') }}</button>
                <button v-else type="button" class="ct-button small" @click="setStatus(code, 'active')">{{ t('promoAdmin.actions.enable') }}</button>
                <button type="button" class="ct-button small danger" @click="remove(code)">{{ t('common.delete') }}</button>
              </div>
            </td>
          </tr>
          <tr v-if="!loading && !codes.length">
            <td colspan="6" class="ct-empty">{{ t('promoAdmin.empty') }}</td>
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
      <div v-if="showForm" class="ct-overlay modal" role="presentation" @click.self="closeForm" @keydown.esc="closeForm">
        <section class="ct-modal" role="dialog" aria-modal="true" aria-labelledby="promo-form-title">
          <header>
            <div>
              <span class="ct-eyebrow"><i></i><span>{{ editing ? 'EDIT' : 'CREATE' }}</span></span>
              <h2 id="promo-form-title">{{ formTitle }}</h2>
            </div>
            <button type="button" class="ct-button" @click="closeForm">{{ t('common.close') }}</button>
          </header>
          <form class="ct-form" @submit.prevent="submitForm">
            <label class="ct-field ct-field--full">
              <span>{{ t('promoAdmin.form.code') }}</span>
              <input v-model="form.code" type="text" maxlength="32" :placeholder="editing ? '' : t('promoAdmin.form.codePlaceholder')" />
              <small>{{ t('promoAdmin.form.codeHint') }}</small>
            </label>
            <label class="ct-field">
              <span>{{ t('promoAdmin.form.bonus') }}</span>
              <input v-model.number="form.bonus" type="number" min="0.01" step="0.01" />
            </label>
            <label class="ct-field">
              <span>{{ t('promoAdmin.form.maxUses') }}</span>
              <input v-model.number="form.maxUses" type="number" min="0" step="1" />
              <small>{{ t('promoAdmin.form.maxUsesHint') }}</small>
            </label>
            <label class="ct-field ct-field--full">
              <span>{{ t('promoAdmin.form.expires') }}</span>
              <input v-model="form.expiresAt" type="datetime-local" />
              <small>{{ t('promoAdmin.form.expiresHint') }}</small>
            </label>
            <label class="ct-field ct-field--full">
              <span>{{ t('promoAdmin.form.notes') }}</span>
              <input v-model="form.notes" type="text" maxlength="200" />
            </label>
            <p v-if="formError" class="ct-error ct-field--full" role="alert">{{ formError }}</p>
            <div class="ct-form-actions">
              <button type="button" class="ct-button" @click="closeForm">{{ t('common.cancel') }}</button>
              <button type="submit" class="ct-button primary" :disabled="saving">{{ saving ? t('common.saving') : t('common.save') }}</button>
            </div>
          </form>
        </section>
      </div>

      <div v-if="usageFor" class="ct-overlay modal" role="presentation" @click.self="usageFor = null" @keydown.esc="usageFor = null">
        <section class="ct-modal" role="dialog" aria-modal="true" aria-labelledby="promo-usage-title">
          <header>
            <div>
              <span class="ct-eyebrow"><i></i><span>USAGES</span></span>
              <h2 id="promo-usage-title">{{ t('promoAdmin.usagesTitle', { code: usageFor.code }) }}</h2>
            </div>
            <button type="button" class="ct-button" @click="usageFor = null">{{ t('common.close') }}</button>
          </header>
          <p v-if="usageError" class="ct-error" role="alert">{{ usageError }}</p>
          <div class="ct-table-wrap">
            <table class="ct-table promo-usage-table">
              <thead>
                <tr>
                  <th>{{ t('promoAdmin.columns.user') }}</th>
                  <th class="num">{{ t('promoAdmin.columns.bonus') }}</th>
                  <th>{{ t('promoAdmin.columns.usedAt') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="usage in usages" :key="usage.id">
                  <td><strong>{{ usage.user?.email || t('promoAdmin.userFallback', { id: usage.user_id }) }}</strong></td>
                  <td class="num mono">${{ Number(usage.bonus_amount || 0).toFixed(2) }}</td>
                  <td class="mono nowrap">{{ formatTime(usage.used_at) }}</td>
                </tr>
                <tr v-if="!usageLoading && !usages.length">
                  <td colspan="3" class="ct-empty">{{ t('promoAdmin.usagesEmpty') }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <footer v-if="usagePages > 1" class="ct-pager">
            <span>{{ t('common.pager', { total: usageTotal, page: usagePage, pages: usagePages }) }}</span>
            <div>
              <button type="button" class="ct-button" :disabled="usageLoading || usagePage <= 1" @click="usageGoTo(usagePage - 1)">{{ t('common.prev') }}</button>
              <button type="button" class="ct-button" :disabled="usageLoading || usagePage >= usagePages" @click="usageGoTo(usagePage + 1)">{{ t('common.next') }}</button>
            </div>
          </footer>
        </section>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
.promo-switch { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 14px; }
.promo-switch strong { display: block; font-size: .86rem; }
.promo-switch small { display: block; margin-top: 4px; color: var(--ct-muted); font-size: .74rem; line-height: 1.5; }
.promo-switch.off { border-color: rgba(214, 160, 76, .45); }
.promo-usage-table { min-width: 480px; }
</style>
