<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import UiSelect from '../components/ui/UiSelect.vue'
import { computed, onMounted, ref } from 'vue'
import WorkspaceNavIcon from '../components/WorkspaceNavIcon.vue'
import AsyncDataReveal from '../components/AsyncDataReveal.vue'
import { api, getErrorMessage, previewMode } from '../core/api'
import { usageEndpoint, usageGroupLabel, usageTotalTokens, type UsageRecord } from '../core/usage'

const { t, locale } = useI18n()

type Period = 'today' | '7d' | '30d' | '90d' | 'custom' | 'all'
type Metric = 'tokens' | 'cost'

const loading = ref(true)
const error = ref('')
const usage = ref<UsageRecord[]>([])
const search = ref('')
const modelFilter = ref('all')
const period = ref<Period>('7d')
const metric = ref<Metric>('tokens')
const hoveredTrendIndex = ref<number | null>(null)
const customStart = ref('')
const customEnd = ref('')

const previewRows: UsageRecord[] = [
  { id: 1, model: 'gpt-5.6', inbound_endpoint: '/v1/responses', input_tokens: 12000, output_tokens: 6420, actual_cost: 0.0820, created_at: '2026-09-07 10:18' },
  { id: 2, model: 'claude-sonnet', inbound_endpoint: '/v1/messages', input_tokens: 6400, output_tokens: 3420, actual_cost: 0.0510, created_at: '2026-09-07 09:42' },
  { id: 3, model: 'gpt-5.6', inbound_endpoint: '/v1/responses', input_tokens: 8200, output_tokens: 4480, actual_cost: 0.0564, created_at: '2026-09-06 21:54' },
  { id: 4, model: 'gemini-2.5-pro', inbound_endpoint: '/v1/chat/completions', input_tokens: 4800, output_tokens: 2540, actual_cost: 0.0318, created_at: '2026-09-06 16:31' },
  { id: 5, model: 'claude-sonnet', inbound_endpoint: '/v1/messages', input_tokens: 4000, output_tokens: 2210, actual_cost: 0.0287, created_at: '2026-09-05 18:48' },
  { id: 6, model: 'gpt-5.6', inbound_endpoint: '/v1/responses', input_tokens: 10000, output_tokens: 5460, actual_cost: 0.0689, created_at: '2026-09-05 11:26' },
  { id: 7, model: 'gpt-5.6-mini', inbound_endpoint: '/v1/chat/completions', input_tokens: 7400, output_tokens: 3920, actual_cost: 0.0241, created_at: '2026-09-04 20:08' },
  { id: 8, model: 'claude-sonnet', inbound_endpoint: '/v1/messages', input_tokens: 9000, output_tokens: 4880, actual_cost: 0.0706, created_at: '2026-09-03 14:22' },
  { id: 9, model: 'gemini-2.5-pro', inbound_endpoint: '/v1/chat/completions', input_tokens: 5600, output_tokens: 3040, actual_cost: 0.0384, created_at: '2026-09-02 17:05' },
  { id: 10, model: 'gpt-5.6', inbound_endpoint: '/v1/responses', input_tokens: 12800, output_tokens: 6820, actual_cost: 0.0897, created_at: '2026-09-01 09:37' },
]

function parseTime(value?: string) {
  if (!value) return 0
  const normalized = value.includes('T') ? value : value.replace(' ', 'T')
  const timestamp = new Date(normalized).getTime()
  return Number.isNaN(timestamp) ? 0 : timestamp
}

function startOfDay(value: number) {
  const date = new Date(value)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}

function endOfDay(value: number) {
  const date = new Date(value)
  date.setHours(23, 59, 59, 999)
  return date.getTime()
}

function inputDate(value: number) {
  const date = new Date(value)
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

const referenceTime = computed(() => {
  const timestamps = usage.value.map((item) => parseTime(item.created_at)).filter(Boolean)
  return timestamps.length ? Math.max(...timestamps) : Date.now()
})

function selectPeriod(next: Period) {
  period.value = next
  if (next !== 'custom') return

  if (!customEnd.value) customEnd.value = inputDate(referenceTime.value)
  if (!customStart.value) {
    const start = new Date(referenceTime.value)
    start.setDate(start.getDate() - 6)
    customStart.value = inputDate(start.getTime())
  }
}

const selectedBounds = computed(() => {
  const referenceEnd = endOfDay(referenceTime.value)

  if (period.value === 'all') {
    const timestamps = usage.value.map((item) => parseTime(item.created_at)).filter(Boolean)
    if (!timestamps.length) return { start: startOfDay(referenceTime.value), end: referenceEnd }
    return { start: startOfDay(Math.min(...timestamps)), end: endOfDay(Math.max(...timestamps)) }
  }

  if (period.value === 'custom') {
    const startCandidate = customStart.value ? new Date(`${customStart.value}T00:00:00`).getTime() : startOfDay(referenceTime.value)
    const endCandidate = customEnd.value ? new Date(`${customEnd.value}T23:59:59.999`).getTime() : referenceEnd
    const low = Math.min(startCandidate, endCandidate)
    const high = Math.max(startCandidate, endCandidate)
    return { start: startOfDay(low), end: endOfDay(high) }
  }

  const days = period.value === 'today' ? 1 : period.value === '7d' ? 7 : period.value === '30d' ? 30 : 90
  const start = new Date(referenceTime.value)
  start.setDate(start.getDate() - (days - 1))
  return { start: startOfDay(start.getTime()), end: referenceEnd }
})

const periodUsage = computed(() => {
  const { start, end } = selectedBounds.value
  return usage.value.filter((item) => {
    const timestamp = parseTime(item.created_at)
    return timestamp >= start && timestamp <= end
  })
})

const periodLabel = computed(() => {
  if (period.value === 'today') return t('usage.period.today')
  if (period.value === '7d') return t('usage.period.last7')
  if (period.value === '30d') return t('usage.period.last30')
  if (period.value === '90d') return t('usage.period.last90')
  if (period.value === 'all') return t('usage.period.all')
  return `${customStart.value || t('usage.period.start')} — ${customEnd.value || t('usage.period.end')}`
})

const modelOptions = computed(() => Array.from(new Set(periodUsage.value.map((item) => item.model).filter(Boolean) as string[])))

const filteredUsage = computed(() => {
  const keyword = search.value.trim().toLowerCase()
  return periodUsage.value.filter((item) => {
    if (modelFilter.value !== 'all' && item.model !== modelFilter.value) return false
    if (!keyword) return true
    return `${item.model || ''} ${usageEndpoint(item)}`.toLowerCase().includes(keyword)
  })
})

const totalRequests = computed(() => periodUsage.value.length)
const totalTokens = computed(() => periodUsage.value.reduce((sum, item) => sum + usageTotalTokens(item), 0))
const totalCost = computed(() => periodUsage.value.reduce((sum, item) => sum + Number(item.actual_cost || 0), 0))
const averageCost = computed(() => totalRequests.value ? totalCost.value / totalRequests.value : 0)
const averageTokens = computed(() => totalRequests.value ? Math.round(totalTokens.value / totalRequests.value) : 0)

function distributionBy(key: 'model' | 'endpoint') {
  const totals = new Map<string, { tokens: number; cost: number; requests: number }>()
  periodUsage.value.forEach((item) => {
    const label = usageGroupLabel(item, key)
    const current = totals.get(label) || { tokens: 0, cost: 0, requests: 0 }
    current.tokens += usageTotalTokens(item)
    current.cost += Number(item.actual_cost || 0)
    current.requests += 1
    totals.set(label, current)
  })
  const denominator = metric.value === 'tokens' ? Math.max(1, totalTokens.value) : Math.max(0.000001, totalCost.value)
  return Array.from(totals.entries())
    .map(([label, value]) => ({
      label,
      ...value,
      amount: metric.value === 'tokens' ? value.tokens : value.cost,
      percent: Math.round(((metric.value === 'tokens' ? value.tokens : value.cost) / denominator) * 100),
    }))
    .sort((a, b) => b.amount - a.amount)
}

const modelBreakdown = computed(() => distributionBy('model').slice(0, 5))
const endpointBreakdown = computed(() => distributionBy('endpoint').slice(0, 5))

interface TrendBucket {
  label: string
  fullLabel: string
  tokens: number
  cost: number
  requests: number
  value: number
  showLabel: boolean
}

const trendData = computed<TrendBucket[]>(() => {
  const { start, end } = selectedBounds.value

  if (period.value === 'today') {
    const dayStart = startOfDay(end)
    return Array.from({ length: 6 }, (_, index) => {
      const bucketStart = dayStart + index * 4 * 60 * 60 * 1000
      const bucketEnd = Math.min(bucketStart + 4 * 60 * 60 * 1000 - 1, end)
      const items = periodUsage.value.filter((item) => {
        const timestamp = parseTime(item.created_at)
        return timestamp >= bucketStart && timestamp <= bucketEnd
      })
      const tokens = items.reduce((sum, item) => sum + usageTotalTokens(item), 0)
      const cost = items.reduce((sum, item) => sum + Number(item.actual_cost || 0), 0)
      return {
        label: `${String(index * 4).padStart(2, '0')}:00`,
        fullLabel: `${inputDate(bucketStart)} ${String(index * 4).padStart(2, '0')}:00`,
        tokens,
        cost,
        requests: items.length,
        value: metric.value === 'tokens' ? tokens : cost,
        showLabel: true,
      }
    })
  }

  const totalDays = Math.max(1, Math.floor((end - start) / (24 * 60 * 60 * 1000)) + 1)
  const stepDays = Math.max(1, Math.ceil(totalDays / 30))
  const bucketCount = Math.ceil(totalDays / stepDays)
  const labelEvery = Math.max(1, Math.ceil(bucketCount / 7))

  return Array.from({ length: bucketCount }, (_, index) => {
    const bucketStart = new Date(start)
    bucketStart.setDate(bucketStart.getDate() + index * stepDays)
    const bucketEnd = new Date(bucketStart)
    bucketEnd.setDate(bucketEnd.getDate() + stepDays - 1)
    bucketEnd.setHours(23, 59, 59, 999)
    if (bucketEnd.getTime() > end) bucketEnd.setTime(end)

    const items = periodUsage.value.filter((item) => {
      const timestamp = parseTime(item.created_at)
      return timestamp >= bucketStart.getTime() && timestamp <= bucketEnd.getTime()
    })
    const tokens = items.reduce((sum, item) => sum + usageTotalTokens(item), 0)
    const cost = items.reduce((sum, item) => sum + Number(item.actual_cost || 0), 0)
    const label = `${bucketStart.getMonth() + 1}/${bucketStart.getDate()}`

    return {
      label,
      fullLabel: stepDays === 1
        ? inputDate(bucketStart.getTime())
        : `${inputDate(bucketStart.getTime())} — ${inputDate(bucketEnd.getTime())}`,
      tokens,
      cost,
      requests: items.length,
      value: metric.value === 'tokens' ? tokens : cost,
      showLabel: index % labelEvery === 0 || index === bucketCount - 1,
    }
  })
})

const chartWidth = 1000
const chartTop = 16
const chartBottom = 166
const chartLeft = 20
const chartRight = 980

const trendPeakValue = computed(() => Math.max(...trendData.value.map((item) => item.value), 0))
const trendScaleMax = computed(() => Math.max(trendPeakValue.value, 1))
const trendAverageValue = computed(() => {
  const rows = trendData.value
  return rows.length ? rows.reduce((sum, item) => sum + item.value, 0) / rows.length : 0
})
const trendTicks = computed(() => [1, 2 / 3, 1 / 3, 0].map((ratio) => ({
  ratio,
  value: trendPeakValue.value * ratio,
  y: chartBottom - ratio * (chartBottom - chartTop),
})))

const trendPoints = computed(() => {
  const rows = trendData.value
  const max = trendScaleMax.value
  return rows.map((item, index) => {
    const x = rows.length === 1
      ? chartWidth / 2
      : chartLeft + (index / (rows.length - 1)) * (chartRight - chartLeft)
    const y = chartBottom - (item.value / max) * (chartBottom - chartTop)
    return { ...item, x, y }
  })
})

const activeTrendPoint = computed(() => {
  if (hoveredTrendIndex.value === null) return null
  return trendPoints.value[hoveredTrendIndex.value] || null
})

const trendLinePath = computed(() => {
  const points = trendPoints.value
  if (!points.length) return ''
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`

  let path = `M ${points[0].x} ${points[0].y}`
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1]
    const current = points[index]
    const middleX = (previous.x + current.x) / 2
    path += ` C ${middleX} ${previous.y}, ${middleX} ${current.y}, ${current.x} ${current.y}`
  }
  return path
})

const trendAreaPath = computed(() => {
  const points = trendPoints.value
  if (points.length < 2) return ''
  return `${trendLinePath.value} L ${points[points.length - 1].x} ${chartBottom} L ${points[0].x} ${chartBottom} Z`
})

const topModel = computed(() => modelBreakdown.value[0]?.label || '—')
const topEndpoint = computed(() => endpointBreakdown.value[0]?.label || '—')

function compact(value: number) {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  if (value >= 1000) return `${(value / 1000).toFixed(1)}K`
  return value.toLocaleString()
}

function money(value: number) {
  return `$${value.toFixed(4)}`
}

function formatTime(value?: string) {
  if (!value) return '—'
  const normalized = value.includes('T') ? value : value.replace(' ', 'T')
  const date = new Date(normalized)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString(locale.value, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
}

function trendValue(item: TrendBucket) {
  return metric.value === 'tokens' ? `${compact(item.tokens)} Tokens` : money(item.cost)
}

function formatTrendMetric(value: number) {
  return metric.value === 'tokens' ? compact(value) : money(value)
}

async function load() {
  error.value = ''
  loading.value = true
  try {
    if (previewMode) {
      usage.value = previewRows
      return
    }
    const data = (await api.get<{ items?: UsageRecord[] } | UsageRecord[]>('/usage', { params: { page: 1, page_size: 100 } })).data
    usage.value = Array.isArray(data) ? data : (data.items || [])
  } catch (caught) {
    error.value = getErrorMessage(caught)
  } finally {
    loading.value = false
  }
}

onMounted(() => void load())
</script>

<template>
  <section class="workspace-page user-usage-page">
    <header class="usage-heading">
      <div class="usage-heading-copy">
        <span class="usage-eyebrow"><i></i>USAGE ANALYTICS</span>
        <h1>{{ t('usage.title') }}</h1>
        <p>{{ t('usage.lead') }}</p>
      </div>
      <div class="usage-heading-actions">
        <div class="period-switch" :data-period="period" :aria-label="t('usage.period.aria')">
          <button :class="{ active: period === 'today' }" :aria-pressed="period === 'today'" type="button" @click="selectPeriod('today')">{{ t('usage.period.today') }}</button>
          <button :class="{ active: period === '7d' }" :aria-pressed="period === '7d'" type="button" @click="selectPeriod('7d')">{{ t('usage.period.d7') }}</button>
          <button :class="{ active: period === '30d' }" :aria-pressed="period === '30d'" type="button" @click="selectPeriod('30d')">{{ t('usage.period.d30') }}</button>
          <button :class="{ active: period === '90d' }" :aria-pressed="period === '90d'" type="button" @click="selectPeriod('90d')">{{ t('usage.period.d90') }}</button>
          <button :class="{ active: period === 'custom' }" :aria-pressed="period === 'custom'" type="button" @click="selectPeriod('custom')">{{ t('usage.period.custom') }}</button>
          <button :class="{ active: period === 'all' }" :aria-pressed="period === 'all'" type="button" @click="selectPeriod('all')">{{ t('usage.period.all') }}</button>
        </div>
        <button class="usage-refresh" type="button" :disabled="loading" :aria-label="t('usage.refresh')" @click="load">
          <WorkspaceNavIcon name="refresh" />
        </button>
      </div>
    </header>

    <Transition name="custom-range">
      <div v-if="period === 'custom'" class="custom-range-row">
        <span>{{ t('usage.custom.title') }}</span>
        <label>
          <small>{{ t('usage.custom.from') }}</small>
          <input v-model="customStart" type="date" :max="customEnd || undefined" />
        </label>
        <i>—</i>
        <label>
          <small>{{ t('usage.period.end') }}</small>
          <input v-model="customEnd" type="date" :min="customStart || undefined" />
        </label>
      </div>
    </Transition>

    <p v-if="error" class="inline-error">{{ error }}</p>

    <AsyncDataReveal :ready="!loading" class="usage-data-boundary">
      <template #loading>
        <div class="usage-summary-grid" aria-hidden="true">
          <article v-for="index in 4" :key="index" class="usage-summary-card usage-loading-metric">
            <i class="async-data-skeleton" /><div><i class="async-data-skeleton" /><i class="async-data-skeleton" /></div>
          </article>
        </div>
        <div class="analytics-grid" aria-hidden="true">
          <article class="analytics-panel trend-panel usage-loading-chart">
            <i class="async-data-skeleton" /><i class="async-data-skeleton" />
          </article>
          <article class="analytics-panel usage-loading-chart">
            <i class="async-data-skeleton" /><i class="async-data-skeleton" />
          </article>
        </div>
      </template>
    <div class="usage-summary-grid">
      <article class="usage-summary-card">
        <div class="summary-icon"><WorkspaceNavIcon name="activity" /></div>
        <div class="summary-copy">
          <span>{{ t('usage.cards.requests') }}</span>
          <strong>{{ totalRequests.toLocaleString() }}</strong>
          <small>{{ t('usage.cards.requestsHint') }}</small>
        </div>
      </article>
      <article class="usage-summary-card">
        <div class="summary-icon"><WorkspaceNavIcon name="chart" /></div>
        <div class="summary-copy">
          <span>{{ t('usage.cards.tokens') }}</span>
          <strong>{{ compact(totalTokens) }}</strong>
          <small>{{ t('usage.cards.avgTokens', { value: compact(averageTokens) }) }}</small>
        </div>
      </article>
      <article class="usage-summary-card">
        <div class="summary-icon"><WorkspaceNavIcon name="wallet" /></div>
        <div class="summary-copy">
          <span>{{ t('usage.cards.cost') }}</span>
          <strong>{{ money(totalCost) }}</strong>
          <small>{{ t('usage.cards.costHint') }}</small>
        </div>
      </article>
      <article class="usage-summary-card">
        <div class="summary-icon"><WorkspaceNavIcon name="receipt" /></div>
        <div class="summary-copy">
          <span>{{ t('usage.cards.avgCost') }}</span>
          <strong>{{ money(averageCost) }}</strong>
          <small>{{ t('usage.cards.avgCostHint') }}</small>
        </div>
      </article>
    </div>

    <section class="analytics-toolbar">
      <div class="toolbar-context">
        <WorkspaceNavIcon name="chart" />
        <span>{{ t('usage.analysis.title') }}</span>
        <b>{{ t('usage.analysis.records', { count: totalRequests }) }}</b>
      </div>
      <div class="metric-switch" :aria-label="t('usage.analysis.aria')">
        <button :class="{ active: metric === 'tokens' }" type="button" @click="metric = 'tokens'">{{ t('usage.analysis.byTokens') }}</button>
        <button :class="{ active: metric === 'cost' }" type="button" @click="metric = 'cost'">{{ t('usage.analysis.byCost') }}</button>
      </div>
    </section>

    <div class="analytics-grid">
      <article class="analytics-panel trend-panel">
        <header class="panel-heading trend-heading">
          <div>
            <small>TREND</small>
            <h2>{{ metric === 'tokens' ? t('usage.trend.tokens') : t('usage.trend.cost') }}</h2>
          </div>
          <div class="panel-total">
            <span>{{ periodLabel }}</span>
            <strong>{{ metric === 'tokens' ? compact(totalTokens) : money(totalCost) }}</strong>
          </div>
        </header>

        <div class="trend-chart">
          <div class="trend-chart-meta" aria-hidden="true">
            <span><em>PEAK</em><strong>{{ formatTrendMetric(trendPeakValue) }}</strong></span>
            <span><em>AVG</em><strong>{{ formatTrendMetric(trendAverageValue) }}</strong></span>
          </div>

          <svg
            class="trend-line-svg"
            :viewBox="`0 0 ${chartWidth} 190`"
            preserveAspectRatio="none"
            role="img"
            :aria-label="metric === 'tokens' ? t('usage.trend.tokensAria') : t('usage.trend.costAria')"
          >
            <defs>
              <linearGradient id="usageTrendArea" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="currentColor" stop-opacity=".18" />
                <stop offset="54%" stop-color="currentColor" stop-opacity=".065" />
                <stop offset="100%" stop-color="currentColor" stop-opacity="0" />
              </linearGradient>
            </defs>

            <g class="trend-grid-svg" aria-hidden="true">
              <line
                v-for="tick in trendTicks"
                :key="`grid-${tick.ratio}`"
                :x1="chartLeft"
                :x2="chartRight"
                :y1="tick.y"
                :y2="tick.y"
              />
            </g>

            <path
              v-if="trendAreaPath"
              :key="`area-${period}-${metric}-${trendData.length}`"
              class="trend-area"
              :d="trendAreaPath"
            />
            <line
              v-if="activeTrendPoint"
              class="trend-crosshair"
              :x1="activeTrendPoint.x"
              :x2="activeTrendPoint.x"
              :y1="chartTop"
              :y2="chartBottom"
            />
            <path
              v-if="trendLinePath"
              :key="`line-${period}-${metric}-${trendData.length}`"
              class="trend-line"
              :d="trendLinePath"
              pathLength="1"
            />
          </svg>

          <div class="trend-y-axis" aria-hidden="true">
            <small
              v-for="tick in trendTicks"
              :key="`y-${tick.ratio}`"
              :style="{ top: `${(tick.y / 190) * 100}%` }"
            >{{ formatTrendMetric(tick.value) }}</small>
          </div>

          <div class="trend-point-layer" aria-hidden="true">
            <span
              v-for="(point, index) in trendPoints"
              :key="`dot-${point.fullLabel}`"
              class="trend-dot"
              :class="{ 'is-active': hoveredTrendIndex === index, 'is-latest': index === trendPoints.length - 1 }"
              :style="{
                left: `${(point.x / chartWidth) * 100}%`,
                top: `${(point.y / 190) * 100}%`,
                animationDelay: `${Math.min(index * 26, 180)}ms`,
              }"
              :title="`${point.fullLabel} · ${trendValue(point)} · ${t('usage.trend.requests', { count: point.requests })}`"
              @mouseenter="hoveredTrendIndex = index"
              @mouseleave="hoveredTrendIndex = null"
            ></span>
          </div>

          <Transition name="trend-inspector">
            <div v-if="activeTrendPoint" class="trend-inspector">
              <span>{{ activeTrendPoint.fullLabel }}</span>
              <strong>{{ trendValue(activeTrendPoint) }}</strong>
              <small>{{ t('usage.trend.requests', { count: activeTrendPoint.requests }) }}</small>
            </div>
          </Transition>

          <div class="trend-axis" aria-hidden="true">
            <small
              v-for="(point, index) in trendPoints"
              v-show="point.showLabel"
              :key="`axis-${point.fullLabel}`"
              :class="{ 'is-first': index === 0, 'is-last': index === trendPoints.length - 1 }"
              :style="{ left: `${(point.x / chartWidth) * 100}%` }"
            >{{ point.label }}</small>
          </div>
        </div>
      </article>

      <article class="analytics-panel distribution-panel model-distribution-panel">
        <header class="panel-heading">
          <div>
            <small>MODEL MIX</small>
            <h2>{{ t('usage.models.title') }}</h2>
          </div>
          <span class="panel-caption model-distribution-caption">{{ metric === 'tokens' ? t('usage.analysis.byTokens') : t('usage.analysis.byCost') }}</span>
        </header>
        <div v-if="modelBreakdown.length" class="distribution-list model-distribution-list">
          <div
            v-for="(item, index) in modelBreakdown"
            :key="item.label"
            class="distribution-row model-distribution-row"
          >
            <div class="distribution-head">
              <span>
                <i class="distribution-rank">{{ String(index + 1).padStart(2, '0') }}</i>
                <strong>{{ item.label }}</strong>
              </span>
              <b class="distribution-share">{{ item.percent }}%</b>
            </div>
            <div class="distribution-track model-distribution-track">
              <i :style="{ width: `${item.percent}%` }"></i>
            </div>
            <small>{{ metric === 'tokens' ? `${compact(item.tokens)} Tokens` : money(item.cost) }} · {{ t('usage.models.times', { count: item.requests }) }}</small>
          </div>
        </div>
        <div v-else class="panel-empty compact"><strong>{{ t('usage.models.empty') }}</strong></div>
      </article>

      <article class="analytics-panel distribution-panel endpoint-panel">
        <header class="panel-heading">
          <div>
            <small>ENDPOINT</small>
            <h2>{{ t('usage.endpoints.title') }}</h2>
          </div>
          <span class="panel-caption">{{ t('usage.endpoints.count', { count: endpointBreakdown.length }) }}</span>
        </header>
        <div v-if="endpointBreakdown.length" class="distribution-list endpoint-list">
          <div v-for="item in endpointBreakdown" :key="item.label" class="distribution-row">
            <div class="distribution-head">
              <code>{{ item.label }}</code>
              <b>{{ item.percent }}%</b>
            </div>
            <div class="distribution-track"><i :style="{ width: `${item.percent}%` }"></i></div>
            <small>{{ t('usage.trend.requests', { count: item.requests }) }} · {{ metric === 'tokens' ? `${compact(item.tokens)} Tokens` : money(item.cost) }}</small>
          </div>
        </div>
        <div v-else class="panel-empty compact"><strong>{{ t('usage.endpoints.empty') }}</strong></div>
      </article>

      <article class="analytics-panel overview-panel">
        <header class="panel-heading">
          <div>
            <small>PROFILE</small>
            <h2>{{ t('usage.overview.title') }}</h2>
          </div>
          <span class="panel-caption">{{ t('usage.overview.range') }}</span>
        </header>
        <dl class="usage-profile-list">
          <div><dt>{{ t('usage.overview.topModel') }}</dt><dd>{{ topModel }}</dd></div>
          <div><dt>{{ t('usage.overview.topEndpoint') }}</dt><dd><code>{{ topEndpoint }}</code></dd></div>
          <div><dt>{{ t('usage.overview.avgTokens') }}</dt><dd>{{ compact(averageTokens) }}</dd></div>
          <div><dt>{{ t('usage.overview.avgCost') }}</dt><dd>{{ money(averageCost) }}</dd></div>
        </dl>
      </article>
    </div>

    <section class="usage-log-panel">
      <header class="usage-log-heading">
        <div>
          <small>REQUEST LOG</small>
          <h2>{{ t('usage.records.title') }}</h2>
          <p>{{ t('usage.records.lead') }}</p>
        </div>
        <div class="log-filters">
          <label class="usage-search">
            <WorkspaceNavIcon name="search" />
            <input v-model="search" type="search" :placeholder="t('usage.records.search')" />
          </label>
          <UiSelect
            v-model="modelFilter"
            :options="[{ label: t('usage.records.allModels'), value: 'all' }, ...modelOptions.map((model) => ({ label: model, value: model }))]"
            :aria-label="t('usage.records.filterModel')"
            min-width="156px"
          />
        </div>
      </header>

      <div class="usage-table-scroll">
        <div class="usage-table">
          <div class="usage-row usage-table-head">
            <span>{{ t('usage.records.time') }}</span><span>{{ t('usage.records.model') }}</span><span>Endpoint</span><span>Token</span><span>{{ t('usage.records.cost') }}</span>
          </div>
          <div v-for="(item, index) in filteredUsage" :key="item.id || index" class="usage-row">
            <time>{{ formatTime(item.created_at) }}</time>
            <div class="usage-model-cell"><i></i><strong>{{ item.model || '—' }}</strong></div>
            <code>{{ usageEndpoint(item) || '—' }}</code>
            <span class="usage-number">{{ usageTotalTokens(item).toLocaleString() }}</span>
            <strong class="usage-cost">{{ money(Number(item.actual_cost || 0)) }}</strong>
          </div>
          <div v-if="!filteredUsage.length && !loading" class="usage-empty">{{ t('usage.records.empty') }}</div>
        </div>
      </div>
      <footer class="log-footer">
        <span>{{ t('usage.records.showing', { shown: filteredUsage.length, total: periodUsage.length }) }}</span>
        <span>{{ t('usage.records.billingNote') }}</span>
      </footer>
    </section>
    </AsyncDataReveal>
  </section>
</template>

<style scoped>
.usage-loading-metric { min-height: 134px; display: flex; align-items: center; gap: 20px; }
.usage-loading-metric > i { width: 39px; height: 39px; border-radius: 11px; }
.usage-loading-metric > div { flex: 1; display: grid; gap: 13px; }
.usage-loading-metric > div i:first-child { width: 42%; height: 11px; }
.usage-loading-metric > div i:last-child { width: 61%; height: 22px; }
.usage-loading-chart { min-height: 290px; padding: 24px; display: flex; flex-direction: column; gap: 24px; }
.usage-loading-chart i:first-child { width: 40%; height: 13px; }
.usage-loading-chart i:last-child { width: 88%; height: 165px; margin-top: 12px; }
.user-usage-page {
  width: 100%;
  max-width: 1320px;
  margin: 0 auto;
  padding-bottom: 42px;
}

.usage-heading {
  min-height: 116px;
  margin-bottom: 28px;
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 28px;
}

.usage-heading-copy { min-width: 0; }
.usage-eyebrow {
  margin-bottom: 12px;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: #69727c;
  font: 700 .64rem/1 var(--font-mono);
  letter-spacing: .12em;
}
.usage-eyebrow i { width: 6px; height: 6px; border-radius: 50%; background: #54c99a; box-shadow: 0 0 0 4px rgba(84,201,154,.06); }
.usage-heading h1 { margin: 0; color: #f5f6f7; font-size: 2.25rem; line-height: 1.03; font-weight: 720; letter-spacing: -.045em; }
.usage-heading p { margin: 10px 0 0; color: #7b838d; font-size: .88rem; line-height: 1.65; }
.usage-heading-actions { display: flex; align-items: center; gap: 9px; }

.period-switch {
  --period-index: 1;
  --period-shell: #0c0f13;
  --period-border: #29313a;
  --period-thumb-bg: #18212a;
  --period-thumb-border: #344351;
  --period-thumb-shadow: 0 5px 14px rgba(0, 0, 0, .28), inset 0 1px rgba(255, 255, 255, .035);
  --period-text: #77838f;
  --period-hover: #c6cfd8;
  --period-active: #a9d9f8;
  --period-focus: rgba(72, 169, 232, .18);

  position: relative;
  isolation: isolate;
  min-width: 454px;
  height: 46px;
  padding: 4px;
  border: 1px solid var(--period-border);
  border-radius: 13px;
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  align-items: stretch;
  overflow: hidden;
  background: var(--period-shell);
  box-shadow: inset 0 1px rgba(255, 255, 255, .018);
}

.period-switch[data-period='today'] { --period-index: 0; }
.period-switch[data-period='7d'] { --period-index: 1; }
.period-switch[data-period='30d'] { --period-index: 2; }
.period-switch[data-period='90d'] { --period-index: 3; }
.period-switch[data-period='custom'] { --period-index: 4; }
.period-switch[data-period='all'] { --period-index: 5; }

.period-switch::before {
  content: '';
  position: absolute;
  z-index: 0;
  top: 4px;
  bottom: 4px;
  left: 4px;
  width: calc((100% - 8px) / 6);
  border: 1px solid var(--period-thumb-border);
  border-radius: 9px;
  background: var(--period-thumb-bg);
  box-shadow: var(--period-thumb-shadow);
  transform: translateX(calc(var(--period-index) * 100%));
  transition:
    transform .34s cubic-bezier(.22, 1, .36, 1),
    background-color .2s ease,
    border-color .2s ease,
    box-shadow .2s ease;
  pointer-events: none;
}

.period-switch button {
  position: relative;
  z-index: 1;
  min-width: 0;
  min-height: 36px;
  padding: 0 11px;
  border: 0;
  border-radius: 9px;
  color: var(--period-text);
  background: transparent;
  box-shadow: none;
  font: inherit;
  font-size: .77rem;
  font-weight: 650;
  letter-spacing: .005em;
  cursor: pointer;
  transition:
    color .2s ease,
    transform .16s cubic-bezier(.2, .75, .25, 1);
}

.period-switch button:hover:not(.active) {
  color: var(--period-hover);
}

.period-switch button.active {
  color: var(--period-active);
  background: transparent;
  box-shadow: none;
  transform: translateY(-.5px);
}

.period-switch button:active {
  transform: scale(.965);
}

.period-switch button:focus-visible {
  outline: none;
  box-shadow: inset 0 0 0 2px var(--period-focus);
}

.metric-switch {
  padding: 3px;
  border: 1px solid #272b31;
  border-radius: 9px;
  display: flex;
  align-items: center;
  background: #0f1114;
}

.metric-switch button {
  min-height: 33px;
  padding: 0 13px;
  border: 0;
  border-radius: 6px;
  color: #777f89;
  background: transparent;
  font: inherit;
  font-size: .72rem;
  cursor: pointer;
}

.metric-switch button.active {
  color: #eef0f2;
  background: #202329;
  box-shadow: inset 0 1px rgba(255,255,255,.04);
}

.custom-range-row {
  min-height: 54px;
  margin: -14px 0 18px;
  padding: 9px 12px 9px 16px;
  border: 1px solid #23272d;
  border-radius: 10px;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  background: #0d0f12;
}
.custom-range-row > span { margin-right: auto; color: #7b838d; font-size: .7rem; font-weight: 600; }
.custom-range-row > i { color: #4f5862; font-style: normal; }
.custom-range-row label { display: flex; align-items: center; gap: 8px; }
.custom-range-row label small { color: #626b75; font-size: .61rem; }
.custom-range-row input {
  height: 34px;
  padding: 0 9px;
  border: 1px solid #292e35;
  border-radius: 7px;
  color: #b9c0c8;
  color-scheme: dark;
  background: #111317;
  font: inherit;
  font-size: .68rem;
}

.custom-range-enter-active,
.custom-range-leave-active {
  overflow: hidden;
  transition:
    opacity .2s ease,
    transform .28s cubic-bezier(.22, 1, .36, 1),
    max-height .28s cubic-bezier(.22, 1, .36, 1),
    margin .28s cubic-bezier(.22, 1, .36, 1),
    padding .28s cubic-bezier(.22, 1, .36, 1);
}

.custom-range-enter-from,
.custom-range-leave-to {
  min-height: 0;
  max-height: 0;
  margin-top: -14px;
  margin-bottom: 0;
  padding-top: 0;
  padding-bottom: 0;
  opacity: 0;
  transform: translateY(-8px) scale(.992);
}

.custom-range-enter-to,
.custom-range-leave-from {
  max-height: 140px;
  opacity: 1;
  transform: translateY(0) scale(1);
}

.usage-refresh { width: 41px; height: 41px; flex: 0 0 41px; border: 1px solid #272b31; border-radius: 9px; display: grid; place-items: center; color: #8c949e; background: #0f1114; cursor: pointer; }
.usage-refresh:hover:not(:disabled) { color: #f0f2f4; border-color: #363b43; }
.usage-refresh:disabled { opacity: .5; cursor: wait; }
.usage-refresh :deep(.workspace-nav-icon) { width: 15px; height: 15px; }

.usage-summary-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.usage-summary-card {
  min-height: 118px;
  padding: 20px;
  border: 1px solid #23272e;
  border-radius: 12px;
  display: flex;
  align-items: flex-start;
  gap: 16px;
  background: #0f1115;
  box-shadow: inset 0 1px rgba(255,255,255,.012);
}
.summary-icon { width: 38px; height: 38px; flex: 0 0 38px; border: 1px solid #2b3038; border-radius: 9px; display: grid; place-items: center; color: #87919c; background: #14171b; }
.summary-icon :deep(.workspace-nav-icon) { width: 17px; height: 17px; }
.summary-copy { min-width: 0; display: flex; flex-direction: column; }
.summary-copy > span { color: #818995; font-size: .76rem; font-weight: 600; }
.summary-copy > strong { margin-top: 8px; color: #f1f3f5; font-size: 1.52rem; line-height: 1; font-weight: 680; letter-spacing: -.03em; }
.summary-copy > small { margin-top: 10px; color: #626b75; font-size: .65rem; }

.analytics-toolbar { margin-top: 13px; min-height: 56px; padding: 0 10px 0 17px; border: 1px solid #23272d; border-radius: 11px; display: flex; align-items: center; justify-content: space-between; gap: 18px; background: #0d0f12; }
.toolbar-context { display: flex; align-items: center; gap: 9px; color: #9aa1aa; font-size: .75rem; font-weight: 600; }
.toolbar-context :deep(.workspace-nav-icon) { width: 15px; height: 15px; color: #68727d; }
.toolbar-context b { min-height: 23px; padding: 0 8px; border: 1px solid #282d34; border-radius: 999px; display: inline-flex; align-items: center; color: #626b75; font-size: .61rem; font-weight: 600; }
.metric-switch button { min-height: 29px; padding: 0 11px; font-size: .68rem; }

.analytics-grid { margin-top: 13px; display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(330px, .8fr); gap: 13px; }
.analytics-panel { min-width: 0; border: 1px solid #23272e; border-radius: 12px; background: #0e1013; overflow: hidden; }
.panel-heading { min-height: 74px; padding: 17px 20px; border-bottom: 1px solid #20242a; display: flex; align-items: center; justify-content: space-between; gap: 18px; }
.panel-heading small { display: block; margin-bottom: 6px; color: #606974; font: 700 .58rem/1 var(--font-mono); letter-spacing: .11em; }
.panel-heading h2 { margin: 0; color: #e9ebee; font-size: .95rem; font-weight: 650; letter-spacing: -.01em; }
.panel-caption { color: #666f79; font-size: .66rem; }
.panel-total { text-align: right; }
.panel-total span { display: block; margin-bottom: 4px; color: #626b75; font-size: .63rem; }
.panel-total strong { color: #e5e8eb; font-size: .94rem; }

.trend-panel { min-height: 330px; }
.trend-chart { position: relative; height: 255px; padding: 24px 22px 18px; color: #8e98a3; }
.trend-grid-lines { position: absolute; inset: 24px 22px 53px; display: flex; flex-direction: column; justify-content: space-between; pointer-events: none; }
.trend-grid-lines i { height: 1px; border-top: 1px dashed #242931; opacity: .92; }
.trend-line-svg { position: absolute; inset: 18px 22px 39px; width: calc(100% - 44px); height: calc(100% - 57px); overflow: visible; }
.trend-area { fill: url(#usageTrendArea); color: #818b96; }
.trend-line {
  fill: none;
  stroke: #949eaa;
  stroke-width: 2.4;
  stroke-linecap: round;
  stroke-linejoin: round;
  vector-effect: non-scaling-stroke;
  filter: drop-shadow(0 0 5px rgba(148,158,170,.1));
}
.trend-point circle {
  fill: #111419;
  stroke: #a2acb7;
  stroke-width: 2;
  vector-effect: non-scaling-stroke;
  opacity: .92;
  cursor: crosshair;
  transition: r .12s ease, opacity .12s ease;
}
.trend-point:hover circle { r: 8; opacity: 1; }
.trend-axis { position: absolute; left: 22px; right: 22px; bottom: 15px; display: grid; align-items: center; }
.trend-axis small { min-width: 0; color: #68717b; font-size: .61rem; text-align: center; white-space: nowrap; }
.trend-axis small.muted { visibility: hidden; }

.distribution-panel { min-height: 330px; }
.distribution-list { padding: 8px 20px 16px; }
.distribution-row { padding: 13px 0 11px; border-bottom: 1px solid #1d2025; }
.distribution-row:last-child { border-bottom: 0; }
.distribution-head { display: flex; align-items: center; justify-content: space-between; gap: 14px; }
.distribution-head > span { min-width: 0; display: flex; align-items: center; gap: 9px; }
.distribution-head > span i { color: #4f5862; font: 600 .56rem/1 var(--font-mono); font-style: normal; }
.distribution-head strong { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #bdc3ca; font-size: .72rem; font-weight: 600; }
.distribution-head b { color: #d9dde1; font-size: .7rem; font-weight: 650; }
.distribution-head code { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #a8b0b8; font: 500 .66rem/1 var(--font-mono); }
.distribution-track { margin-top: 8px; height: 4px; border-radius: 99px; overflow: hidden; background: #1c2025; }
.distribution-track i { display: block; height: 100%; border-radius: inherit; background: #626c76; }
.distribution-row > small { margin-top: 6px; display: block; color: #5f6872; font-size: .6rem; }

/* Model distribution card ------------------------------------------------ */
.model-distribution-panel {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  background:
    radial-gradient(circle at 94% -8%, rgba(89, 160, 211, .075), transparent 34%),
    #0e1013;
}

.model-distribution-panel::before {
  content: '';
  position: absolute;
  z-index: 0;
  inset: 0 56px auto;
  height: 1px;
  background: linear-gradient(90deg, transparent, rgba(103, 184, 238, .34), transparent);
  pointer-events: none;
}

.model-distribution-panel > * {
  position: relative;
  z-index: 1;
}

.model-distribution-panel .panel-heading {
  min-height: 82px;
  padding: 18px 20px;
  background: linear-gradient(180deg, rgba(255, 255, 255, .018), transparent);
}

.model-distribution-panel .panel-heading small {
  margin-bottom: 7px;
  color: #72808d;
  letter-spacing: .15em;
}

.model-distribution-panel .panel-heading h2 {
  font-size: 1.08rem;
  font-weight: 690;
  letter-spacing: -.025em;
}

.model-distribution-caption {
  min-height: 29px;
  padding: 0 11px;
  border: 1px solid #2a323b;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  color: #93a2af;
  background: rgba(255, 255, 255, .025);
  font-size: .66rem;
  font-weight: 650;
}

.model-distribution-list {
  padding: 12px 14px 14px;
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.model-distribution-row {
  position: relative;
  padding: 12px 11px 11px;
  border: 1px solid #202831;
  border-radius: 12px;
  background: rgba(255, 255, 255, .012);
  box-shadow:
    inset 0 1px rgba(255, 255, 255, .012),
    0 1px 1px rgba(0, 0, 0, .08);
  transition:
    transform .18s cubic-bezier(.2, .75, .25, 1),
    border-color .18s ease,
    background-color .18s ease,
    box-shadow .18s ease;
}

.model-distribution-row:hover {
  border-color: #2b3641;
  background: rgba(255, 255, 255, .024);
  box-shadow:
    inset 0 1px rgba(255, 255, 255, .018),
    0 8px 22px rgba(0, 0, 0, .11);
  transform: translateY(-1px);
}

.model-distribution-row .distribution-head > span {
  gap: 10px;
}

.model-distribution-row .distribution-rank {
  width: 27px;
  height: 27px;
  flex: 0 0 27px;
  border: 1px solid #2a333d;
  border-radius: 8px;
  display: inline-grid;
  place-items: center;
  color: #7f8c99;
  background: #13171c;
  font: 680 .6rem/1 var(--font-mono);
  font-style: normal;
  letter-spacing: .025em;
}

.model-distribution-row .distribution-head strong {
  color: #d8dde2;
  font-size: .76rem;
  font-weight: 640;
}

.model-distribution-row .distribution-share {
  min-width: 49px;
  min-height: 27px;
  padding: 0 9px;
  border: 1px solid #2e3d49;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #b9d8ec;
  background: rgba(63, 139, 191, .09);
  font-size: .68rem;
  font-weight: 690;
  font-variant-numeric: tabular-nums;
}

.model-distribution-track {
  height: 6px;
  margin-top: 10px;
  overflow: hidden;
  background: #1d232a;
  box-shadow: inset 0 1px 2px rgba(0, 0, 0, .22);
}

.model-distribution-track i {
  position: relative;
  background: linear-gradient(90deg, #738797 0%, #8fa6b8 58%, #7bb4da 100%);
  box-shadow: 0 0 12px rgba(91, 155, 198, .15);
  transform-origin: left center;
  animation: model-distribution-grow .5s cubic-bezier(.22, 1, .36, 1) both;
}

.model-distribution-row:nth-child(2) .model-distribution-track i { animation-delay: .035s; }
.model-distribution-row:nth-child(3) .model-distribution-track i { animation-delay: .07s; }
.model-distribution-row:nth-child(4) .model-distribution-track i { animation-delay: .105s; }
.model-distribution-row:nth-child(5) .model-distribution-track i { animation-delay: .14s; }
.model-distribution-row:nth-child(6) .model-distribution-track i { animation-delay: .175s; }

.model-distribution-row > small {
  margin-top: 8px;
  color: #75818d;
  font-size: .63rem;
  line-height: 1.45;
}

@keyframes model-distribution-grow {
  from {
    opacity: .28;
    transform: scaleX(.08);
  }
  to {
    opacity: 1;
    transform: scaleX(1);
  }
}

.endpoint-panel { min-height: 285px; }
.endpoint-list { padding-top: 6px; }

.overview-panel { min-height: 285px; }
.usage-profile-list { margin: 0; padding: 7px 20px 14px; }
.usage-profile-list > div { min-height: 48px; display: grid; grid-template-columns: 150px minmax(0, 1fr); align-items: center; gap: 16px; border-bottom: 1px solid #1d2025; }
.usage-profile-list > div:last-child { border-bottom: 0; }
.usage-profile-list dt { color: #68717b; font-size: .68rem; }
.usage-profile-list dd { margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #d7dbe0; font-size: .72rem; font-weight: 600; text-align: right; }
.usage-profile-list code { color: #aeb6be; font: 500 .65rem/1 var(--font-mono); }

.panel-empty { min-height: 250px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; color: #555e68; }
.panel-empty :deep(.workspace-nav-icon) { width: 27px; height: 27px; color: #3f464e; }
.panel-empty strong { color: #717a84; font-size: .78rem; }
.panel-empty span { color: #505862; font-size: .65rem; }
.panel-empty.compact { min-height: 190px; }

.usage-log-panel { margin-top: 13px; border: 1px solid #23272e; border-radius: 12px; overflow: hidden; background: #0e1013; }
.usage-log-heading { min-height: 86px; padding: 17px 20px; border-bottom: 1px solid #20242a; display: flex; align-items: center; justify-content: space-between; gap: 24px; }
.usage-log-heading small { display: block; margin-bottom: 5px; color: #606974; font: 700 .58rem/1 var(--font-mono); letter-spacing: .11em; }
.usage-log-heading h2 { margin: 0; color: #e9ebee; font-size: .95rem; font-weight: 650; }
.usage-log-heading p { margin: 6px 0 0; color: #626b75; font-size: .65rem; }
.log-filters { display: flex; align-items: center; gap: 8px; }
.usage-search { width: 220px; height: 36px; padding: 0 11px; border: 1px solid #292e35; border-radius: 8px; display: flex; align-items: center; gap: 8px; background: #111317; }
.usage-search :deep(.workspace-nav-icon) { width: 14px; height: 14px; color: #616a74; }
.usage-search input { width: 100%; border: 0; outline: none; color: #d7dbe0; background: transparent; font: inherit; font-size: .68rem; }
.usage-search input::placeholder { color: #525a64; }
.log-filters select { min-width: 126px; height: 36px; padding: 0 28px 0 10px; border: 1px solid #292e35; border-radius: 8px; color: #a4abb4; background-color: #111317; font: inherit; font-size: .68rem; }
.log-filters .select-control { position: relative; min-width: 126px; height: 36px; padding: 0 28px 0 10px; border: 1px solid #292e35; border-radius: 8px; background: #111317; display: inline-flex; align-items: center; cursor: pointer; }
.log-filters .select-control select { flex: 1; min-width: 0; height: 100%; padding: 0; border: 0; outline: 0; background: transparent; color: #a4abb4; font: inherit; font-size: .68rem; appearance: none; -webkit-appearance: none; cursor: pointer; }
.log-filters .select-control svg { position: absolute; right: 10px; top: 50%; width: 12px; height: 12px; fill: none; stroke: #7d8691; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; pointer-events: none; transform: translateY(-50%); }

.usage-table-scroll { overflow-x: auto; }
.usage-table { min-width: 820px; }
.usage-row { min-height: 56px; padding: 0 20px; display: grid; grid-template-columns: 1fr 1.25fr 1.4fr .75fr .72fr; align-items: center; gap: 18px; border-bottom: 1px solid #1d2025; color: #8b939d; font-size: .71rem; }
.usage-row:last-child { border-bottom: 0; }
.usage-table-head { min-height: 42px; color: #59626c; font-size: .61rem; font-weight: 650; letter-spacing: .035em; }
.usage-row time { color: #737c86; }
.usage-model-cell { min-width: 0; display: flex; align-items: center; gap: 8px; }
.usage-model-cell i { width: 5px; height: 5px; flex: 0 0 5px; border-radius: 50%; background: #69747e; }
.usage-model-cell strong { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #dce0e4; font-size: .72rem; font-weight: 620; }
.usage-row code { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #9ba4ad; font: 500 .66rem/1 var(--font-mono); }
.usage-number { color: #aeb5bd; font-variant-numeric: tabular-nums; }
.usage-cost { color: #d8dce0; font-size: .71rem; font-weight: 620; font-variant-numeric: tabular-nums; }
.usage-empty { min-height: 140px; display: grid; place-items: center; color: #606974; font-size: .72rem; }
.log-footer { min-height: 45px; padding: 0 20px; border-top: 1px solid #20242a; display: flex; align-items: center; justify-content: space-between; gap: 16px; color: #59626c; font-size: .61rem; }

@media (max-width: 1120px) {
  .usage-summary-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .analytics-grid { grid-template-columns: 1fr; }
  .trend-panel, .distribution-panel, .endpoint-panel, .overview-panel { min-height: auto; }
}

@media (max-width: 860px) {
  .usage-heading { align-items: flex-start; flex-direction: column; }
  .usage-heading-actions { width: 100%; }
  .period-switch { flex: 1; justify-content: flex-start; }
}

@media (max-width: 760px) {
  .usage-heading { min-height: auto; padding-top: 16px; }
  .usage-heading-actions { align-items: stretch; overflow-x: auto; padding-bottom: 2px; }
  .period-switch { min-width: 420px; flex: 1 0 420px; }
  .period-switch button { padding: 0 8px; font-size: .73rem; }
  .usage-heading h1 { font-size: 1.9rem; }
  .custom-range-row { margin-top: -8px; align-items: stretch; flex-wrap: wrap; justify-content: flex-start; }
  .custom-range-row > span { width: 100%; margin: 0; }
  .custom-range-row label { flex: 1; min-width: 130px; }
  .custom-range-row input { width: 100%; }
  .usage-summary-grid { grid-template-columns: 1fr; }
  .analytics-toolbar { align-items: flex-start; flex-direction: column; padding: 12px; }
  .metric-switch { width: 100%; }
  .metric-switch button { flex: 1; }
  .trend-chart { height: 230px; padding-inline: 14px; }
  .trend-grid-lines { left: 14px; right: 14px; }
  .trend-line-svg { left: 14px; right: 14px; width: calc(100% - 28px); }
  .trend-axis { left: 14px; right: 14px; }
  .usage-log-heading { align-items: flex-start; flex-direction: column; }
  .log-filters { width: 100%; }
  .usage-search { width: auto; flex: 1; }
  .usage-profile-list > div { grid-template-columns: 1fr; gap: 5px; padding: 10px 0; }
  .usage-profile-list dd { text-align: left; }
  .log-footer { align-items: flex-start; flex-direction: column; justify-content: center; padding: 10px 20px; }
}

@media (prefers-reduced-motion: reduce) {
  .model-distribution-row,
  .model-distribution-track i {
    animation: none;
    transition: none;
  }

  .period-switch::before,
  .period-switch button,
  .custom-range-enter-active,
  .custom-range-leave-active {
    transition: none;
  }
}

</style>
