<script setup lang="ts">
// Live concurrency, account availability and traffic, refreshed every 10s.
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import OpsTabs from '../components/OpsTabs.vue'
import { api, getErrorMessage } from '../core/api'
import { formatNumber, formatOpsTime, valuesOf } from '../core/ops'
import '../styles/console-table.css'

type Load = { current_in_use: number; max_capacity: number; load_percentage: number; waiting_in_queue: number }
type PlatformLoad = Load & { platform: string }
type GroupLoad = Load & { group_id: number; group_name: string; platform: string }
type Availability = { total_accounts: number; available_count: number; rate_limit_count: number; error_count: number }
type PlatformAvailability = Availability & { platform: string }
type GroupAvailability = Availability & { group_id: number; group_name: string; platform: string }
type AccountAvailability = {
  account_id: number
  account_name: string
  platform: string
  group_name: string
  status: string
  is_available: boolean
  is_rate_limited: boolean
  is_overloaded: boolean
  has_error: boolean
  rate_limit_remaining_sec: number | null
  overload_remaining_sec: number | null
  error_message: string
}
type Concurrency = { enabled: boolean; platform?: Record<string, PlatformLoad>; group?: Record<string, GroupLoad>; timestamp?: string }
type AvailabilityResponse = { enabled: boolean; platform?: Record<string, PlatformAvailability>; group?: Record<string, GroupAvailability>; account?: Record<string, AccountAvailability> }
type Rate = { current: number; peak: number; avg: number }
type Traffic = { enabled: boolean; summary?: { qps: Rate; tps: Rate } }

const REFRESH_SECONDS = 10
const { t, locale } = useI18n()
const concurrency = ref<Concurrency | null>(null)
const availability = ref<AvailabilityResponse | null>(null)
const traffic = ref<Traffic | null>(null)
const error = ref('')
const loadedAt = ref('')
let timer: ReturnType<typeof setInterval> | null = null

const disabled = computed(() => concurrency.value?.enabled === false && availability.value?.enabled === false)

const platformRows = computed(() => {
  const avail = availability.value?.platform || {}
  type Row = { key: string; name: string; load?: PlatformLoad; avail?: PlatformAvailability }
  return valuesOf(concurrency.value?.platform).map((row): Row => ({ key: row.platform, name: row.platform, load: row, avail: avail[row.platform] }))
    .concat(valuesOf(availability.value?.platform).filter((row) => !concurrency.value?.platform?.[row.platform])
      .map((row) => ({ key: row.platform, name: row.platform, avail: row } as Row)))
    .sort((a, b) => a.name.localeCompare(b.name))
})

const groupRows = computed(() => {
  const avail = availability.value?.group || {}
  const loads = concurrency.value?.group || {}
  const ids = new Set([...Object.keys(loads), ...Object.keys(avail)])
  return [...ids].map((id) => ({
    key: id,
    name: loads[id]?.group_name || avail[id]?.group_name || `#${id}`,
    platform: loads[id]?.platform || avail[id]?.platform || '',
    load: loads[id] as GroupLoad | undefined,
    avail: avail[id] as GroupAvailability | undefined,
  })).sort((a, b) => a.name.localeCompare(b.name))
})

const unavailableAccounts = computed(() => valuesOf(availability.value?.account).filter((account) => !account.is_available)
  .sort((a, b) => a.account_name.localeCompare(b.account_name)))

function reason(account: AccountAvailability): string {
  if (account.is_rate_limited) {
    return account.rate_limit_remaining_sec
      ? t('opsCenter.realtime.reason.rateLimited', { seconds: account.rate_limit_remaining_sec })
      : t('opsCenter.realtime.reason.rateLimitedNoTime')
  }
  if (account.is_overloaded) {
    return account.overload_remaining_sec
      ? t('opsCenter.realtime.reason.overloaded', { seconds: account.overload_remaining_sec })
      : t('opsCenter.realtime.reason.overloadedNoTime')
  }
  if (account.has_error) return t('opsCenter.realtime.reason.error', { message: account.error_message || '—' })
  return t('opsCenter.realtime.reason.inactive')
}

async function load(): Promise<void> {
  try {
    const [c, a, tr] = await Promise.all([
      api.get<Concurrency>('/admin/ops/concurrency'),
      api.get<AvailabilityResponse>('/admin/ops/account-availability'),
      api.get<Traffic>('/admin/ops/realtime-traffic'),
    ])
    concurrency.value = c.data
    availability.value = a.data
    traffic.value = tr.data
    error.value = ''
    loadedAt.value = new Date().toISOString()
  } catch (caught) {
    error.value = getErrorMessage(caught)
  }
}

onMounted(() => {
  void load()
  timer = setInterval(() => { void load() }, REFRESH_SECONDS * 1000)
})
onBeforeUnmount(() => { if (timer) clearInterval(timer) })
</script>

<template>
  <section class="workspace-page ct-page ops-realtime-page">
    <header class="ct-heading">
      <div>
        <div class="ct-eyebrow"><i></i><span>REALTIME</span></div>
        <h1>{{ t('opsCenter.realtime.title') }}</h1>
        <p>{{ t('opsCenter.realtime.lead') }}</p>
      </div>
      <p class="ct-muted">
        {{ t('opsCenter.autoRefresh', { seconds: REFRESH_SECONDS }) }}<template v-if="loadedAt"> · {{ t('opsCenter.updatedAt', { time: formatOpsTime(loadedAt, locale) }) }}</template>
      </p>
    </header>
    <OpsTabs />

    <p v-if="error" class="ct-error ct-notice" role="alert">{{ error }}</p>
    <p v-else-if="disabled" class="ct-panel ct-muted">{{ t('opsCenter.realtime.disabled') }}</p>

    <div v-if="traffic?.summary" class="ct-stats">
      <div class="ct-stat">
        <span>{{ t('opsCenter.realtime.qps') }}</span>
        <strong>{{ formatNumber(traffic.summary.qps.current, 2) }}</strong>
        <small>{{ t('opsCenter.realtime.peakAvg', { peak: formatNumber(traffic.summary.qps.peak, 2), avg: formatNumber(traffic.summary.qps.avg, 2) }) }}</small>
      </div>
      <div class="ct-stat">
        <span>{{ t('opsCenter.realtime.tps') }}</span>
        <strong>{{ formatNumber(traffic.summary.tps.current, 1) }}</strong>
        <small>{{ t('opsCenter.realtime.peakAvg', { peak: formatNumber(traffic.summary.tps.peak, 1), avg: formatNumber(traffic.summary.tps.avg, 1) }) }}</small>
      </div>
    </div>

    <h2 class="ops-section-title">{{ t('opsCenter.realtime.byPlatform') }}</h2>
    <div class="ct-table-wrap">
      <table class="ct-table ops-load-table">
        <thead>
          <tr>
            <th>{{ t('opsCenter.realtime.columns.name') }}</th>
            <th class="num">{{ t('opsCenter.realtime.columns.concurrency') }}</th>
            <th>{{ t('opsCenter.realtime.columns.load') }}</th>
            <th class="num">{{ t('opsCenter.realtime.columns.queue') }}</th>
            <th class="num">{{ t('opsCenter.realtime.columns.available') }}</th>
            <th class="num">{{ t('opsCenter.realtime.columns.limited') }}</th>
            <th class="num">{{ t('opsCenter.realtime.columns.errors') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in platformRows" :key="row.key">
            <td><strong>{{ row.name }}</strong></td>
            <td class="num mono">{{ row.load ? `${row.load.current_in_use} / ${row.load.max_capacity}` : '—' }}</td>
            <td><span class="ops-bar" :style="{ '--ops-load': `${Math.min(100, row.load?.load_percentage || 0)}%` }"><i></i></span> <span class="mono">{{ formatNumber(row.load?.load_percentage, 1) }}%</span></td>
            <td class="num mono">{{ row.load?.waiting_in_queue ?? '—' }}</td>
            <td class="num mono">{{ row.avail ? `${row.avail.available_count} / ${row.avail.total_accounts}` : '—' }}</td>
            <td class="num mono">{{ row.avail?.rate_limit_count ?? '—' }}</td>
            <td class="num mono" :class="{ bad: (row.avail?.error_count || 0) > 0 }">{{ row.avail?.error_count ?? '—' }}</td>
          </tr>
          <tr v-if="!platformRows.length"><td colspan="7" class="ct-empty">—</td></tr>
        </tbody>
      </table>
    </div>

    <h2 class="ops-section-title">{{ t('opsCenter.realtime.byGroup') }}</h2>
    <div class="ct-table-wrap">
      <table class="ct-table ops-load-table">
        <thead>
          <tr>
            <th>{{ t('opsCenter.realtime.columns.name') }}</th>
            <th class="num">{{ t('opsCenter.realtime.columns.concurrency') }}</th>
            <th>{{ t('opsCenter.realtime.columns.load') }}</th>
            <th class="num">{{ t('opsCenter.realtime.columns.queue') }}</th>
            <th class="num">{{ t('opsCenter.realtime.columns.available') }}</th>
            <th class="num">{{ t('opsCenter.realtime.columns.limited') }}</th>
            <th class="num">{{ t('opsCenter.realtime.columns.errors') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in groupRows" :key="row.key">
            <td><strong>{{ row.name }}</strong><small class="ct-muted ops-sub">{{ row.platform }}</small></td>
            <td class="num mono">{{ row.load ? `${row.load.current_in_use} / ${row.load.max_capacity}` : '—' }}</td>
            <td><span class="ops-bar" :style="{ '--ops-load': `${Math.min(100, row.load?.load_percentage || 0)}%` }"><i></i></span> <span class="mono">{{ formatNumber(row.load?.load_percentage, 1) }}%</span></td>
            <td class="num mono">{{ row.load?.waiting_in_queue ?? '—' }}</td>
            <td class="num mono" :class="{ bad: row.avail && row.avail.total_accounts > 0 && row.avail.available_count === 0 }">{{ row.avail ? `${row.avail.available_count} / ${row.avail.total_accounts}` : '—' }}</td>
            <td class="num mono">{{ row.avail?.rate_limit_count ?? '—' }}</td>
            <td class="num mono" :class="{ bad: (row.avail?.error_count || 0) > 0 }">{{ row.avail?.error_count ?? '—' }}</td>
          </tr>
          <tr v-if="!groupRows.length"><td colspan="7" class="ct-empty">—</td></tr>
        </tbody>
      </table>
    </div>

    <h2 class="ops-section-title">{{ t('opsCenter.realtime.unavailable') }}</h2>
    <div class="ct-table-wrap">
      <table class="ct-table">
        <thead>
          <tr>
            <th>{{ t('opsCenter.realtime.columns.account') }}</th>
            <th>{{ t('opsCenter.realtime.columns.group') }}</th>
            <th>{{ t('opsCenter.realtime.columns.reason') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="account in unavailableAccounts" :key="account.account_id">
            <td><strong>{{ account.account_name }}</strong><small class="ct-muted ops-sub">{{ account.platform }}</small></td>
            <td>{{ account.group_name || '—' }}</td>
            <td :class="{ bad: account.has_error }">{{ reason(account) }}</td>
          </tr>
          <tr v-if="!unavailableAccounts.length"><td colspan="3" class="ct-empty">{{ t('opsCenter.realtime.allAvailable') }}</td></tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<style scoped>
.ops-section-title { margin: 22px 0 0; font-size: .9rem; }
.ops-sub { display: block; margin-top: 2px; font-size: .7rem; }
.ops-bar { display: inline-block; width: 80px; height: 6px; border-radius: 3px; background: rgba(127, 127, 127, .18); vertical-align: middle; overflow: hidden; }
.ops-bar i { display: block; width: var(--ops-load); height: 100%; background: var(--ct-accent); }
.bad { color: var(--ct-bad); }
</style>
