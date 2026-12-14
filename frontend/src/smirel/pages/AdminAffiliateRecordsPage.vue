<script setup lang="ts">
// Affiliate records for administrators, one page with three tabs that map to
// /admin/affiliates/{invites,rebates,transfers} (GET, paginated, searchable).
import { useI18n } from 'vue-i18n'
import { computed, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { api, getErrorMessage } from '../core/api'
import { publicFlags } from '../core/feature-flags'
import '../styles/console-table.css'

const { t, locale } = useI18n()

type Tab = 'invites' | 'rebates' | 'transfers'
type Row = Record<string, unknown>
type Paged = { items: Row[]; total: number; page: number; page_size: number; pages: number }

const PAGE_SIZE = 50

const tabs = computed<Array<{ key: Tab; label: string; path: string }>>(() => [
  { key: 'invites', label: t('affiliateAdmin.tabs.invites'), path: '/admin/affiliates/invites' },
  { key: 'rebates', label: t('affiliateAdmin.tabs.rebates'), path: '/admin/affiliates/rebates' },
  { key: 'transfers', label: t('affiliateAdmin.tabs.transfers'), path: '/admin/affiliates/transfers' },
])

const route = useRoute()
const tab = computed<Tab>(() => tabs.value.find((item) => route.path.startsWith(item.path))?.key || 'invites')

const rows = ref<Row[]>([])
const total = ref(0)
const page = ref(1)
const pages = ref(1)
const loading = ref(false)
const error = ref('')
const search = ref('')

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const params: Record<string, string | number> = { page: page.value, page_size: PAGE_SIZE }
    if (search.value.trim()) params.search = search.value.trim()
    const { data } = await api.get<Paged>(`/admin/affiliates/${tab.value}`, { params })
    rows.value = Array.isArray(data?.items) ? data.items : []
    total.value = Number(data?.total || 0)
    pages.value = Math.max(1, Number(data?.pages || 1))
  } catch (caught) {
    error.value = getErrorMessage(caught)
    rows.value = []
  } finally {
    loading.value = false
  }
}

function applyFilters(): void {
  page.value = 1
  void load()
}

function goTo(next: number): void {
  if (next < 1 || next > pages.value || next === page.value) return
  page.value = next
  void load()
}

watch(tab, () => {
  page.value = 1
  search.value = ''
  void load()
})

function text(row: Row, key: string): string {
  const value = row[key]
  return value === null || value === undefined || value === '' ? '—' : String(value)
}

function who(row: Row, prefix: 'inviter' | 'invitee' | 'user'): string {
  const email = row[prefix === 'user' ? 'user_email' : `${prefix}_email`]
  const id = row[`${prefix}_id`]
  return typeof email === 'string' && email ? email : t('affiliateAdmin.userFallback', { id: id ?? '?' })
}

function money(row: Row, key: string): string {
  const value = Number(row[key])
  return Number.isFinite(value) ? `$${value.toFixed(2)}` : '—'
}

function formatTime(row: Row): string {
  const date = new Date(String(row.created_at || ''))
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString(locale.value, { hour12: false })
}

// ---- Rebate settings (GET /admin/settings, partial PUT /admin/settings) ----
type AffiliateSettings = {
  affiliate_enabled: boolean
  affiliate_rebate_rate: number
  affiliate_rebate_freeze_hours: number
  affiliate_rebate_duration_days: number
  affiliate_rebate_per_invitee_cap: number
}

const settings = ref<AffiliateSettings | null>(null)
const settingsError = ref('')
const settingsNotice = ref('')
const savingSettings = ref(false)

async function loadSettings(): Promise<void> {
  settingsError.value = ''
  try {
    const { data } = await api.get<Partial<AffiliateSettings>>('/admin/settings')
    settings.value = {
      affiliate_enabled: Boolean(data?.affiliate_enabled),
      affiliate_rebate_rate: Number(data?.affiliate_rebate_rate ?? 0),
      affiliate_rebate_freeze_hours: Number(data?.affiliate_rebate_freeze_hours ?? 0),
      affiliate_rebate_duration_days: Number(data?.affiliate_rebate_duration_days ?? 0),
      affiliate_rebate_per_invitee_cap: Number(data?.affiliate_rebate_per_invitee_cap ?? 0),
    }
  } catch (caught) {
    settingsError.value = getErrorMessage(caught)
  }
}

function settingsProblem(value: AffiliateSettings): string {
  const rate = Number(value.affiliate_rebate_rate)
  const freeze = Number(value.affiliate_rebate_freeze_hours)
  const duration = Number(value.affiliate_rebate_duration_days)
  const cap = Number(value.affiliate_rebate_per_invitee_cap)
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) return t('affiliateAdmin.errors.rate')
  if (!Number.isInteger(freeze) || freeze < 0 || freeze > 720) return t('affiliateAdmin.errors.freeze')
  if (!Number.isInteger(duration) || duration < 0 || duration > 3650) return t('affiliateAdmin.errors.duration')
  if (!Number.isFinite(cap) || cap < 0) return t('affiliateAdmin.errors.cap')
  return ''
}

async function saveSettings(): Promise<void> {
  if (!settings.value || savingSettings.value) return
  settingsError.value = ''
  settingsNotice.value = ''
  const problem = settingsProblem(settings.value)
  if (problem) {
    settingsError.value = problem
    return
  }
  savingSettings.value = true
  try {
    // Only the affiliate fields are sent; the backend keeps every omitted setting.
    await api.put('/admin/settings', {
      affiliate_enabled: settings.value.affiliate_enabled,
      affiliate_rebate_rate: Number(settings.value.affiliate_rebate_rate),
      affiliate_rebate_freeze_hours: Number(settings.value.affiliate_rebate_freeze_hours),
      affiliate_rebate_duration_days: Number(settings.value.affiliate_rebate_duration_days),
      affiliate_rebate_per_invitee_cap: Number(settings.value.affiliate_rebate_per_invitee_cap),
    })
    publicFlags.affiliate_enabled = settings.value.affiliate_enabled
    settingsNotice.value = t('affiliateAdmin.settingsSaved')
    await loadSettings()
  } catch (caught) {
    settingsError.value = getErrorMessage(caught)
  } finally {
    savingSettings.value = false
  }
}

onMounted(() => {
  void load()
  void loadSettings()
})
</script>

<template>
  <section class="workspace-page ct-page affiliate-admin-page">
    <header class="ct-heading">
      <div>
        <div class="ct-eyebrow"><i></i><span>AFFILIATE</span></div>
        <h1>{{ t('affiliateAdmin.title') }}</h1>
        <p>{{ t('affiliateAdmin.lead') }}</p>
      </div>
    </header>

    <form v-if="settings" class="affiliate-settings" @submit.prevent="saveSettings">
      <h2>{{ t('affiliateAdmin.settings.title') }}</h2>
      <div class="ct-filters">
        <label class="ct-check ct-field--full">
          <input v-model="settings.affiliate_enabled" type="checkbox" />
          <span>{{ t('affiliateAdmin.settings.enabled') }}</span>
        </label>
        <label class="ct-field">
          <span>{{ t('affiliateAdmin.settings.rate') }}</span>
          <input v-model.number="settings.affiliate_rebate_rate" type="number" min="0" max="100" step="0.01" />
        </label>
        <label class="ct-field">
          <span>{{ t('affiliateAdmin.settings.freeze') }}</span>
          <input v-model.number="settings.affiliate_rebate_freeze_hours" type="number" min="0" max="720" step="1" />
        </label>
        <label class="ct-field">
          <span>{{ t('affiliateAdmin.settings.duration') }}</span>
          <input v-model.number="settings.affiliate_rebate_duration_days" type="number" min="0" max="3650" step="1" />
        </label>
        <label class="ct-field">
          <span>{{ t('affiliateAdmin.settings.cap') }}</span>
          <input v-model.number="settings.affiliate_rebate_per_invitee_cap" type="number" min="0" step="0.01" />
        </label>
        <div class="ct-filter-actions">
          <button type="submit" class="ct-button primary" :disabled="savingSettings">{{ savingSettings ? t('common.saving') : t('affiliateAdmin.settings.save') }}</button>
        </div>
      </div>
      <p v-if="settingsNotice" class="ct-notice" role="status">{{ settingsNotice }}</p>
    </form>
    <p v-if="settingsError" class="ct-error" role="alert">{{ settingsError }}</p>

    <nav class="affiliate-tabs" :aria-label="t('affiliateAdmin.recordType')">
      <RouterLink v-for="item in tabs" :key="item.key" :to="item.path" class="ct-button" :class="{ primary: tab === item.key }">{{ item.label }}</RouterLink>
    </nav>

    <form class="ct-filters" @submit.prevent="applyFilters">
      <label class="ct-field ct-field--wide">
        <span>{{ t('common.search') }}</span>
        <input v-model="search" type="search" :placeholder="tab === 'rebates' ? t('affiliateAdmin.searchRebates') : t('affiliateAdmin.searchUsers')" />
      </label>
      <div class="ct-filter-actions">
        <button type="submit" class="ct-button primary">{{ t('common.query') }}</button>
      </div>
    </form>

    <p v-if="error" class="ct-error" role="alert">{{ error }}</p>

    <div class="ct-table-wrap">
      <table class="ct-table affiliate-table">
        <thead>
          <tr v-if="tab === 'invites'">
            <th>{{ t('common.time') }}</th><th>{{ t('affiliateAdmin.columns.inviter') }}</th><th>{{ t('affiliateAdmin.columns.invitee') }}</th><th>{{ t('affiliateAdmin.columns.code') }}</th><th class="num">{{ t('affiliateAdmin.columns.totalRebate') }}</th>
          </tr>
          <tr v-else-if="tab === 'rebates'">
            <th>{{ t('common.time') }}</th><th>{{ t('affiliateAdmin.columns.inviter') }}</th><th>{{ t('affiliateAdmin.columns.payer') }}</th><th>{{ t('affiliateAdmin.columns.order') }}</th><th class="num">{{ t('affiliateAdmin.columns.amount') }}</th><th class="num">{{ t('affiliateAdmin.columns.rebate') }}</th>
          </tr>
          <tr v-else>
            <th>{{ t('common.time') }}</th><th>{{ t('common.user') }}</th><th class="num">{{ t('affiliateAdmin.columns.transferred') }}</th><th class="num">{{ t('affiliateAdmin.columns.balanceAfter') }}</th><th class="num hide-narrow">{{ t('affiliateAdmin.columns.remaining') }}</th>
          </tr>
        </thead>
        <tbody>
          <template v-if="tab === 'invites'">
            <tr v-for="(row, index) in rows" :key="index">
              <td class="mono nowrap">{{ formatTime(row) }}</td>
              <td>{{ who(row, 'inviter') }}</td>
              <td>{{ who(row, 'invitee') }}</td>
              <td class="mono">{{ text(row, 'aff_code') }}</td>
              <td class="num mono">{{ money(row, 'total_rebate') }}</td>
            </tr>
          </template>
          <template v-else-if="tab === 'rebates'">
            <tr v-for="(row, index) in rows" :key="index">
              <td class="mono nowrap">{{ formatTime(row) }}</td>
              <td>{{ who(row, 'inviter') }}</td>
              <td>{{ who(row, 'invitee') }}</td>
              <td><strong class="mono">{{ text(row, 'out_trade_no') }}</strong><small>{{ text(row, 'payment_type') }} · {{ text(row, 'order_status') }}</small></td>
              <td class="num mono">{{ money(row, 'pay_amount') }}</td>
              <td class="num mono">{{ money(row, 'rebate_amount') }}</td>
            </tr>
          </template>
          <template v-else>
            <tr v-for="(row, index) in rows" :key="index">
              <td class="mono nowrap">{{ formatTime(row) }}</td>
              <td>{{ who(row, 'user') }}</td>
              <td class="num mono">{{ money(row, 'amount') }}</td>
              <td class="num mono">{{ money(row, 'balance_after') }}</td>
              <td class="num mono hide-narrow">{{ money(row, 'available_quota_after') }}</td>
            </tr>
          </template>
          <tr v-if="!loading && !rows.length">
            <td colspan="6" class="ct-empty">{{ t('affiliateAdmin.empty') }}</td>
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
  </section>
</template>

<style scoped>
.affiliate-settings { margin-bottom: 18px; }
.affiliate-settings h2 { margin: 0 0 10px; font-size: 1rem; }
.affiliate-table td { white-space: nowrap; }
.affiliate-tabs { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 14px; }
</style>
