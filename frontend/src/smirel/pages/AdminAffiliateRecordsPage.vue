<script setup lang="ts">
// Affiliate records for administrators, one page with three tabs that map to
// /admin/affiliates/{invites,rebates,transfers} (GET, paginated, searchable).
import { computed, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { api, getErrorMessage } from '../core/api'
import { publicFlags } from '../core/feature-flags'
import '../styles/console-table.css'

type Tab = 'invites' | 'rebates' | 'transfers'
type Row = Record<string, unknown>
type Paged = { items: Row[]; total: number; page: number; page_size: number; pages: number }

const PAGE_SIZE = 50

const tabs: Array<{ key: Tab; label: string; path: string }> = [
  { key: 'invites', label: '邀请记录', path: '/admin/affiliates/invites' },
  { key: 'rebates', label: '返利记录', path: '/admin/affiliates/rebates' },
  { key: 'transfers', label: '转余额记录', path: '/admin/affiliates/transfers' },
]

const route = useRoute()
const tab = computed<Tab>(() => tabs.find((item) => route.path.startsWith(item.path))?.key || 'invites')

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
  return typeof email === 'string' && email ? email : `用户 #${id ?? '?'}`
}

function money(row: Row, key: string): string {
  const value = Number(row[key])
  return Number.isFinite(value) ? `$${value.toFixed(2)}` : '—'
}

function formatTime(row: Row): string {
  const date = new Date(String(row.created_at || ''))
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('zh-CN', { hour12: false })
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
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) return '返利比例需在 0–100 之间'
  if (!Number.isInteger(freeze) || freeze < 0 || freeze > 720) return '冻结时长需为 0–720 的整数小时'
  if (!Number.isInteger(duration) || duration < 0 || duration > 3650) return '返利有效期需为 0–3650 的整数天'
  if (!Number.isFinite(cap) || cap < 0) return '单人返利上限不能为负数'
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
    settingsNotice.value = '返利设置已保存'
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
        <h1>邀请返利</h1>
        <p>用户之间的邀请关系、充值产生的返利，以及返利转入余额的流水。开关和返利规则在下方「返利设置」中调整。</p>
      </div>
    </header>

    <form v-if="settings" class="affiliate-settings" @submit.prevent="saveSettings">
      <h2>返利设置</h2>
      <div class="ct-filters">
        <label class="ct-check ct-field--full">
          <input v-model="settings.affiliate_enabled" type="checkbox" />
          <span>开启邀请返利（关闭后用户侧入口隐藏，注册时的邀请码也不再记录）</span>
        </label>
        <label class="ct-field">
          <span>返利比例 %</span>
          <input v-model.number="settings.affiliate_rebate_rate" type="number" min="0" max="100" step="0.01" />
        </label>
        <label class="ct-field">
          <span>冻结时长（小时）</span>
          <input v-model.number="settings.affiliate_rebate_freeze_hours" type="number" min="0" max="720" step="1" />
        </label>
        <label class="ct-field">
          <span>返利有效期（天，0 = 永久）</span>
          <input v-model.number="settings.affiliate_rebate_duration_days" type="number" min="0" max="3650" step="1" />
        </label>
        <label class="ct-field">
          <span>单人返利上限（$，0 = 不限）</span>
          <input v-model.number="settings.affiliate_rebate_per_invitee_cap" type="number" min="0" step="0.01" />
        </label>
        <div class="ct-filter-actions">
          <button type="submit" class="ct-button primary" :disabled="savingSettings">{{ savingSettings ? '保存中…' : '保存设置' }}</button>
        </div>
      </div>
      <p v-if="settingsNotice" class="ct-notice" role="status">{{ settingsNotice }}</p>
    </form>
    <p v-if="settingsError" class="ct-error" role="alert">{{ settingsError }}</p>

    <nav class="affiliate-tabs" aria-label="记录类型">
      <RouterLink v-for="item in tabs" :key="item.key" :to="item.path" class="ct-button" :class="{ primary: tab === item.key }">{{ item.label }}</RouterLink>
    </nav>

    <form class="ct-filters" @submit.prevent="applyFilters">
      <label class="ct-field ct-field--wide">
        <span>搜索</span>
        <input v-model="search" type="search" :placeholder="tab === 'rebates' ? '邮箱或订单号' : '邮箱或用户名'" />
      </label>
      <div class="ct-filter-actions">
        <button type="submit" class="ct-button primary">查询</button>
      </div>
    </form>

    <p v-if="error" class="ct-error" role="alert">{{ error }}</p>

    <div class="ct-table-wrap">
      <table class="ct-table affiliate-table">
        <thead>
          <tr v-if="tab === 'invites'">
            <th>时间</th><th>邀请人</th><th>被邀请人</th><th>邀请码</th><th class="num">累计返利</th>
          </tr>
          <tr v-else-if="tab === 'rebates'">
            <th>时间</th><th>邀请人</th><th>充值用户</th><th>订单</th><th class="num">充值金额</th><th class="num">返利</th>
          </tr>
          <tr v-else>
            <th>时间</th><th>用户</th><th class="num">转入金额</th><th class="num">转入后余额</th><th class="num hide-narrow">剩余可用返利</th>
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
            <td colspan="6" class="ct-empty">暂无记录</td>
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
  </section>
</template>

<style scoped>
.affiliate-settings { margin-bottom: 18px; }
.affiliate-settings h2 { margin: 0 0 10px; font-size: 1rem; }
.affiliate-table td { white-space: nowrap; }
.affiliate-tabs { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 14px; }
</style>
