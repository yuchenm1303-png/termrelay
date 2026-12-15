<script setup lang="ts">
// Service status (/monitor): read-only view of the channel monitors an
// administrator set up, with the latest check per model and a short timeline.
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { api, getErrorMessage } from '../core/api'
import '../styles/console-table.css'

const { t, locale } = useI18n()

type MonitorStatus = 'operational' | 'degraded' | 'failed' | 'error' | ''

type TimelinePoint = { status: MonitorStatus; latency_ms?: number | null; checked_at: string }

type StatusItem = {
  id: number
  name: string
  provider: string
  group_name: string
  primary_model: string
  primary_status: MonitorStatus
  primary_latency_ms?: number | null
  availability_7d: number
  extra_models: Array<{ model: string; status: MonitorStatus; latency_ms?: number | null }>
  timeline: TimelinePoint[]
}

type ModelStat = {
  model: string
  latest_status: MonitorStatus
  latest_latency_ms?: number | null
  availability_7d: number
  availability_15d: number
  availability_30d: number
  avg_latency_7d_ms?: number | null
}

const REFRESH_MS = 60_000

const items = ref<StatusItem[]>([])
const loading = ref(false)
const loaded = ref(false)
const error = ref('')
const updatedAt = ref<Date | null>(null)
const expanded = ref<number | null>(null)
const details = ref<Record<number, ModelStat[]>>({})
const detailError = ref('')
let timer: ReturnType<typeof setInterval> | null = null

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const { data } = await api.get<{ items: StatusItem[] }>('/channel-monitors')
    items.value = Array.isArray(data?.items) ? data.items : []
    updatedAt.value = new Date()
  } catch (caught) {
    error.value = getErrorMessage(caught)
  } finally {
    loading.value = false
    loaded.value = true
  }
}

async function toggle(item: StatusItem): Promise<void> {
  if (expanded.value === item.id) {
    expanded.value = null
    return
  }
  expanded.value = item.id
  detailError.value = ''
  try {
    const { data } = await api.get<{ models: ModelStat[] }>(`/channel-monitors/${item.id}/status`)
    details.value = { ...details.value, [item.id]: Array.isArray(data?.models) ? data.models : [] }
  } catch (caught) {
    detailError.value = getErrorMessage(caught)
  }
}

const overall = computed<MonitorStatus>(() => {
  if (!items.value.length) return ''
  const statuses = items.value.map((item) => item.primary_status)
  if (statuses.every((status) => status === 'operational')) return 'operational'
  if (statuses.some((status) => status === 'failed' || status === 'error')) return 'failed'
  return 'degraded'
})

function statusLabel(status: MonitorStatus): string {
  return status ? t(`serviceStatus.status.${status}`) : t('serviceStatus.status.unknown')
}

function tone(status: MonitorStatus): string {
  if (status === 'operational') return 'ok'
  if (status === 'degraded') return 'warn'
  if (status === 'failed' || status === 'error') return 'bad'
  return ''
}

function latency(value?: number | null): string {
  return typeof value === 'number' ? `${value} ms` : '—'
}

function percent(value: number): string {
  const number = Number(value || 0)
  return `${number.toFixed(number >= 99.95 || number === 0 ? 0 : 1)}%`
}

function formatTime(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString(locale.value, { hour12: false })
}

function points(item: StatusItem): TimelinePoint[] {
  return [...(item.timeline || [])].sort((a, b) => new Date(a.checked_at).getTime() - new Date(b.checked_at).getTime())
}

function pointTitle(point: TimelinePoint): string {
  return `${formatTime(point.checked_at)} · ${statusLabel(point.status)} · ${latency(point.latency_ms)}`
}

onMounted(() => {
  void load()
  timer = setInterval(() => { if (!document.hidden) void load() }, REFRESH_MS)
})
onBeforeUnmount(() => { if (timer) clearInterval(timer) })
</script>

<template>
  <section class="workspace-page ct-page status-page">
    <header class="ct-heading">
      <div>
        <div class="ct-eyebrow"><i></i><span>STATUS</span></div>
        <h1>{{ t('serviceStatus.title') }}</h1>
        <p>{{ t('serviceStatus.lead') }}</p>
      </div>
      <div class="ct-heading-actions">
        <button type="button" class="ct-button" :disabled="loading" @click="load">{{ loading ? t('common.refreshing') : t('common.refresh') }}</button>
      </div>
    </header>

    <p v-if="error" class="ct-error" role="alert">{{ error }}</p>

    <div v-if="items.length" class="ct-panel status-overall" :class="tone(overall)">
      <span class="status-dot" aria-hidden="true"></span>
      <div>
        <strong>{{ t(`serviceStatus.overall.${overall}`) }}</strong>
        <small v-if="updatedAt">{{ t('serviceStatus.updatedAt', { time: formatTime(updatedAt) }) }}</small>
      </div>
    </div>

    <ul v-if="items.length" class="status-list">
      <li v-for="item in items" :key="item.id" class="ct-panel status-item">
        <button type="button" class="status-head" :aria-expanded="expanded === item.id" @click="toggle(item)">
          <div class="status-name">
            <strong>{{ item.name }}</strong>
            <small>{{ item.primary_model }}<template v-if="item.group_name"> · {{ item.group_name }}</template></small>
          </div>
          <div class="status-meta">
            <span class="ct-badge" :class="tone(item.primary_status)">{{ statusLabel(item.primary_status) }}</span>
            <small class="mono">{{ latency(item.primary_latency_ms) }}</small>
            <small class="mono">{{ t('serviceStatus.availability', { value: percent(item.availability_7d) }) }}</small>
          </div>
        </button>
        <div v-if="item.timeline?.length" class="status-timeline" role="img" :aria-label="t('serviceStatus.timeline')">
          <span v-for="(point, index) in points(item)" :key="index" class="status-bar" :class="tone(point.status)" :title="pointTitle(point)"></span>
        </div>
        <div v-if="item.extra_models?.length" class="status-extra">
          <span v-for="extra in item.extra_models" :key="extra.model" class="status-chip" :class="tone(extra.status)">
            <i aria-hidden="true"></i>{{ extra.model }}
          </span>
        </div>
        <div v-if="expanded === item.id" class="status-detail">
          <p v-if="detailError" class="ct-error" role="alert">{{ detailError }}</p>
          <div v-else-if="details[item.id]" class="ct-table-wrap">
            <table class="ct-table status-table">
              <thead>
                <tr>
                  <th>{{ t('serviceStatus.columns.model') }}</th>
                  <th>{{ t('serviceStatus.columns.status') }}</th>
                  <th class="num">{{ t('serviceStatus.columns.latency') }}</th>
                  <th class="num">7d</th>
                  <th class="num">15d</th>
                  <th class="num">30d</th>
                  <th class="num">{{ t('serviceStatus.columns.avgLatency') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="model in details[item.id]" :key="model.model">
                  <td class="mono">{{ model.model }}</td>
                  <td><span class="ct-badge" :class="tone(model.latest_status)">{{ statusLabel(model.latest_status) }}</span></td>
                  <td class="num mono">{{ latency(model.latest_latency_ms) }}</td>
                  <td class="num mono">{{ percent(model.availability_7d) }}</td>
                  <td class="num mono">{{ percent(model.availability_15d) }}</td>
                  <td class="num mono">{{ percent(model.availability_30d) }}</td>
                  <td class="num mono">{{ latency(model.avg_latency_7d_ms) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p v-else class="ct-muted">{{ t('common.loading') }}</p>
        </div>
      </li>
    </ul>
    <p v-else-if="loaded && !error" class="ct-panel ct-empty">{{ t('serviceStatus.empty') }}</p>
  </section>
</template>

<style scoped>
.status-overall { display: flex; align-items: center; gap: 12px; margin-bottom: 14px; }
.status-overall strong { display: block; font-size: .92rem; }
.status-overall small { display: block; margin-top: 3px; color: var(--ct-muted); font-size: .72rem; }
.status-dot { width: 10px; height: 10px; flex: 0 0 10px; border-radius: 50%; background: var(--ct-muted); }
.status-overall.ok .status-dot { background: var(--ct-ok); }
.status-overall.warn .status-dot { background: var(--ct-warn); }
.status-overall.bad .status-dot { background: var(--ct-bad); }
.status-list { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; }
.status-list .ct-panel + .ct-panel { margin-top: 0; }
.status-head { display: flex; align-items: center; justify-content: space-between; gap: 16px; width: 100%; padding: 0; border: 0; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.status-name { min-width: 0; }
.status-name strong { display: block; font-size: .9rem; overflow-wrap: anywhere; }
.status-name small { display: block; margin-top: 3px; color: var(--ct-muted); font-size: .72rem; overflow-wrap: anywhere; }
.status-meta { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 10px; }
.status-meta small { color: var(--ct-muted); font-size: .72rem; white-space: nowrap; }
.status-timeline { display: flex; gap: 2px; height: 22px; margin-top: 12px; }
.status-bar { flex: 1 1 0; min-width: 2px; max-width: 10px; border-radius: 2px; background: var(--ct-border-strong); }
.status-bar.ok { background: var(--ct-ok); }
.status-bar.warn { background: var(--ct-warn); }
.status-bar.bad { background: var(--ct-bad); }
.status-extra { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
.status-chip { display: inline-flex; align-items: center; gap: 6px; padding: 2px 8px; border: 1px solid var(--ct-border); border-radius: 999px; font: 600 .7rem/1.6 var(--ct-mono); }
.status-chip i { width: 6px; height: 6px; border-radius: 50%; background: var(--ct-muted); }
.status-chip.ok i { background: var(--ct-ok); }
.status-chip.warn i { background: var(--ct-warn); }
.status-chip.bad i { background: var(--ct-bad); }
.status-detail { margin-top: 12px; }
.status-table { min-width: 620px; }
@media (max-width: 640px) {
  .status-head { flex-direction: column; align-items: flex-start; }
  .status-meta { justify-content: flex-start; }
}
</style>
