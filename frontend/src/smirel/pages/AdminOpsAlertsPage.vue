<script setup lang="ts">
// Alert events (resolve / silence) and the rules that raise them.
import { computed, onMounted, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import UiDialog from '../components/ui/UiDialog.vue'
import OpsTabs from '../components/OpsTabs.vue'
import { api, getErrorMessage } from '../core/api'
import { formatNumber, formatOpsTime } from '../core/ops'
import '../styles/console-table.css'

type Severity = 'P0' | 'P1' | 'P2' | 'P3'
type EventStatus = 'firing' | 'resolved' | 'manual_resolved'

interface AlertEvent {
  id: number
  rule_id: number
  severity: Severity
  status: EventStatus
  title: string
  description?: string
  metric_value?: number | null
  threshold_value?: number | null
  fired_at: string
  email_sent: boolean
  dimensions?: { platform?: string; group_id?: number } | null
}

interface AlertRule {
  id: number
  name: string
  description?: string
  enabled: boolean
  severity: Severity
  metric_type: string
  operator: string
  threshold: number
  window_minutes: number
  sustained_minutes: number
  cooldown_minutes: number
  notify_email: boolean
  filters?: Record<string, unknown> | null
}

const METRICS = [
  'success_rate', 'error_rate', 'upstream_error_rate', 'cpu_usage_percent', 'memory_usage_percent',
  'concurrency_queue_depth', 'group_available_accounts', 'group_available_ratio', 'group_rate_limit_ratio',
  'account_rate_limited_count', 'account_error_count', 'account_error_ratio', 'account_temp_unscheduled_count',
  'overload_account_count', 'proxy_expired_count', 'proxy_expiring_soon_count',
] as const
const OPERATORS = ['>', '>=', '<', '<=', '==', '!='] as const
const SEVERITIES: Severity[] = ['P0', 'P1', 'P2', 'P3']
const SILENCE_HOURS = [1, 24] as const
const PLATFORMS = ['anthropic', 'openai', 'gemini', 'antigravity', 'grok']

const { t, te, locale } = useI18n()

const events = ref<AlertEvent[]>([])
const rules = ref<AlertRule[]>([])
const statusFilter = ref<EventStatus | ''>('firing')
const severityFilter = ref<Severity | ''>('')
const error = ref('')
const notice = ref('')
const busyEvent = ref<number | null>(null)

const showForm = ref(false)
const editing = ref<AlertRule | null>(null)
const saving = ref(false)
const formError = ref('')
const form = reactive({
  name: '',
  description: '',
  metric_type: 'error_rate' as string,
  operator: '>' as string,
  threshold: '' as string | number,
  severity: 'P2' as Severity,
  window_minutes: 5,
  sustained_minutes: 1,
  cooldown_minutes: 10,
  enabled: true,
  notify_email: true,
  platform: '',
})

const rulesById = computed(() => new Map(rules.value.map((rule) => [rule.id, rule])))

function rulePlatform(rule?: AlertRule): string {
  const value = rule?.filters?.platform
  return typeof value === 'string' ? value : ''
}

/** Silences match on the rule's platform scope, so only scoped events can be silenced. */
function silenceScope(event: AlertEvent) {
  const rule = rulesById.value.get(event.rule_id)
  const platform = event.dimensions?.platform || rulePlatform(rule)
  if (!platform) return null
  const groupId = event.dimensions?.group_id ?? (typeof rule?.filters?.group_id === 'number' ? rule.filters.group_id : undefined)
  const region = typeof rule?.filters?.region === 'string' ? rule.filters.region : undefined
  return { platform, group_id: groupId, region }
}

// Older installs seeded rules (e.g. p95_latency_ms) the backend no longer evaluates or accepts.
function metricSupported(metric: string): boolean {
  return (METRICS as readonly string[]).includes(metric)
}

function metricLabel(metric: string): string {
  const key = `opsCenter.alerts.metrics.${metric}`
  if (te(key)) return t(key)
  return metricSupported(metric) ? metric : t('opsCenter.alerts.unsupportedMetric', { metric })
}

async function loadEvents(): Promise<void> {
  const params: Record<string, string | number> = { limit: 100 }
  if (statusFilter.value) params.status = statusFilter.value
  if (severityFilter.value) params.severity = severityFilter.value
  const { data } = await api.get<AlertEvent[]>('/admin/ops/alert-events', { params })
  events.value = Array.isArray(data) ? data : []
}

async function loadRules(): Promise<void> {
  const { data } = await api.get<AlertRule[]>('/admin/ops/alert-rules')
  rules.value = Array.isArray(data) ? data : []
}

async function load(): Promise<void> {
  error.value = ''
  try {
    await Promise.all([loadEvents(), loadRules()])
  } catch (caught) {
    error.value = getErrorMessage(caught)
  }
}

async function refreshEvents(): Promise<void> {
  error.value = ''
  notice.value = ''
  try {
    await loadEvents()
  } catch (caught) {
    error.value = getErrorMessage(caught)
  }
}

async function resolveEvent(event: AlertEvent): Promise<void> {
  busyEvent.value = event.id
  error.value = ''
  try {
    await api.put(`/admin/ops/alert-events/${event.id}/status`, { status: 'manual_resolved' })
    await loadEvents()
    notice.value = t('opsCenter.alerts.resolvedNotice')
  } catch (caught) {
    error.value = getErrorMessage(caught)
  } finally {
    busyEvent.value = null
  }
}

async function silence(event: AlertEvent, hours: number): Promise<void> {
  const scope = silenceScope(event)
  if (!scope) return
  busyEvent.value = event.id
  error.value = ''
  try {
    const until = new Date(Date.now() + hours * 3600_000).toISOString()
    await api.post('/admin/ops/alert-silences', { rule_id: event.rule_id, ...scope, until, reason: event.title })
    notice.value = t('opsCenter.alerts.silenced', { hours })
  } catch (caught) {
    error.value = getErrorMessage(caught)
  } finally {
    busyEvent.value = null
  }
}

function openForm(rule?: AlertRule): void {
  editing.value = rule || null
  formError.value = ''
  Object.assign(form, rule ? {
    name: rule.name,
    description: rule.description || '',
    metric_type: metricSupported(rule.metric_type) ? rule.metric_type : '',
    operator: rule.operator,
    threshold: rule.threshold,
    severity: rule.severity,
    window_minutes: rule.window_minutes,
    sustained_minutes: rule.sustained_minutes,
    cooldown_minutes: rule.cooldown_minutes,
    enabled: rule.enabled,
    notify_email: rule.notify_email,
    platform: rulePlatform(rule),
  } : {
    name: '', description: '', metric_type: 'error_rate', operator: '>', threshold: '', severity: 'P2',
    window_minutes: 5, sustained_minutes: 1, cooldown_minutes: 10, enabled: true, notify_email: true, platform: '',
  })
  showForm.value = true
}

function closeForm(): void {
  if (!saving.value) showForm.value = false
}

// The update endpoint replaces the whole rule, so the stored filters travel with every save.
function rulePayload(source: Omit<AlertRule, 'id'>) {
  return {
    name: source.name.trim(),
    description: (source.description || '').trim(),
    enabled: source.enabled,
    severity: source.severity,
    metric_type: source.metric_type,
    operator: source.operator,
    threshold: Number(source.threshold),
    window_minutes: Math.max(1, Math.round(Number(source.window_minutes) || 1)),
    sustained_minutes: Math.max(1, Math.round(Number(source.sustained_minutes) || 1)),
    cooldown_minutes: Math.max(0, Math.round(Number(source.cooldown_minutes) || 0)),
    notify_email: source.notify_email,
    filters: source.filters && Object.keys(source.filters).length ? source.filters : undefined,
  }
}

function formFilters(): Record<string, unknown> {
  const filters: Record<string, unknown> = { ...(editing.value?.filters || {}) }
  if (form.platform) filters.platform = form.platform
  else delete filters.platform
  return filters
}

async function submitForm(): Promise<void> {
  formError.value = ''
  if (!form.name.trim()) {
    formError.value = t('opsCenter.alerts.form.nameRequired')
    return
  }
  if (!metricSupported(form.metric_type)) {
    formError.value = t('opsCenter.alerts.form.metricRequired')
    return
  }
  if (form.threshold === '' || !Number.isFinite(Number(form.threshold))) {
    formError.value = t('opsCenter.alerts.form.thresholdRequired')
    return
  }
  saving.value = true
  try {
    const payload = rulePayload({ ...form, threshold: Number(form.threshold), filters: formFilters() })
    if (editing.value) await api.put(`/admin/ops/alert-rules/${editing.value.id}`, payload)
    else await api.post('/admin/ops/alert-rules', payload)
    showForm.value = false
    await loadRules()
    notice.value = t('opsCenter.alerts.ruleSaved')
  } catch (caught) {
    formError.value = getErrorMessage(caught)
  } finally {
    saving.value = false
  }
}

async function toggleRule(rule: AlertRule): Promise<void> {
  error.value = ''
  try {
    await api.put(`/admin/ops/alert-rules/${rule.id}`, rulePayload({ ...rule, enabled: !rule.enabled }))
    await loadRules()
  } catch (caught) {
    error.value = getErrorMessage(caught)
  }
}

async function deleteRule(rule: AlertRule): Promise<void> {
  if (!window.confirm(t('opsCenter.alerts.deleteConfirm', { name: rule.name }))) return
  error.value = ''
  try {
    await api.delete(`/admin/ops/alert-rules/${rule.id}`)
    await loadRules()
    notice.value = t('opsCenter.alerts.ruleDeleted')
  } catch (caught) {
    error.value = getErrorMessage(caught)
  }
}

onMounted(() => { void load() })
</script>

<template>
  <section class="workspace-page ct-page ops-alerts-page">
    <header class="ct-heading">
      <div>
        <div class="ct-eyebrow"><i></i><span>ALERTS</span></div>
        <h1>{{ t('opsCenter.alerts.title') }}</h1>
        <p>{{ t('opsCenter.alerts.lead') }}</p>
      </div>
    </header>
    <OpsTabs />

    <p v-if="error" class="ct-error ct-notice" role="alert">{{ error }}</p>
    <p v-else-if="notice" class="ct-notice" role="status">{{ notice }}</p>

    <section class="ops-section" aria-labelledby="ops-alert-events">
      <div class="ops-section-head">
        <h2 id="ops-alert-events">{{ t('opsCenter.alerts.events') }}</h2>
        <form class="ops-inline-filters" @submit.prevent="refreshEvents">
          <label class="ct-field">
            <span>{{ t('opsCenter.alerts.status.label') }}</span>
            <select v-model="statusFilter" @change="refreshEvents">
              <option value="firing">{{ t('opsCenter.alerts.status.firing') }}</option>
              <option value="resolved">{{ t('opsCenter.alerts.status.resolved') }}</option>
              <option value="manual_resolved">{{ t('opsCenter.alerts.status.manual_resolved') }}</option>
              <option value="">{{ t('opsCenter.alerts.status.all') }}</option>
            </select>
          </label>
          <label class="ct-field">
            <span>{{ t('opsCenter.alerts.severity') }}</span>
            <select v-model="severityFilter" @change="refreshEvents">
              <option value="">{{ t('opsCenter.alerts.allSeverities') }}</option>
              <option v-for="item in SEVERITIES" :key="item" :value="item">{{ item }}</option>
            </select>
          </label>
          <button type="submit" class="ct-button">{{ t('common.refresh') }}</button>
        </form>
      </div>
      <div class="ct-table-wrap">
        <table class="ct-table">
          <thead>
            <tr>
              <th>{{ t('opsCenter.alerts.columns.time') }}</th>
              <th>{{ t('opsCenter.alerts.columns.severity') }}</th>
              <th>{{ t('opsCenter.alerts.columns.title') }}</th>
              <th class="num">{{ t('opsCenter.alerts.columns.value') }}</th>
              <th>{{ t('opsCenter.alerts.columns.status') }}</th>
              <th>{{ t('opsCenter.alerts.columns.email') }}</th>
              <th>{{ t('opsCenter.alerts.columns.actions') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="event in events" :key="event.id">
              <td class="mono">{{ formatOpsTime(event.fired_at, locale) }}</td>
              <td><span class="ct-badge" :class="`sev-${event.severity.toLowerCase()}`">{{ event.severity }}</span></td>
              <td>
                <strong>{{ event.title }}</strong>
                <small v-if="event.description" class="ct-muted ops-sub">{{ event.description }}</small>
                <small v-else-if="rulesById.get(event.rule_id)" class="ct-muted ops-sub">{{ metricLabel(rulesById.get(event.rule_id)!.metric_type) }}</small>
              </td>
              <td class="num mono">{{ formatNumber(event.metric_value, 2) }} / {{ formatNumber(event.threshold_value, 2) }}</td>
              <td><span class="ct-badge" :class="{ firing: event.status === 'firing', ok: event.status !== 'firing' }">{{ t(`opsCenter.alerts.status.${event.status}`) }}</span></td>
              <td>{{ event.email_sent ? t('opsCenter.alerts.emailSent') : t('opsCenter.alerts.emailNotSent') }}</td>
              <td>
                <div v-if="event.status === 'firing'" class="ct-row-actions">
                  <button type="button" class="ct-button small" :disabled="busyEvent === event.id" @click="resolveEvent(event)">{{ t('opsCenter.alerts.resolve') }}</button>
                  <button v-for="hours in (silenceScope(event) ? SILENCE_HOURS : [])" :key="hours" type="button" class="ct-button small" :disabled="busyEvent === event.id" @click="silence(event, hours)">
                    {{ t('opsCenter.alerts.silenceFor', { hours }) }}
                  </button>
                </div>
                <span v-else class="ct-muted">—</span>
              </td>
            </tr>
            <tr v-if="!events.length"><td colspan="7" class="ct-empty">{{ t('opsCenter.alerts.noEvents') }}</td></tr>
          </tbody>
        </table>
      </div>
    </section>

    <section class="ops-section" aria-labelledby="ops-alert-rules">
      <div class="ops-section-head">
        <h2 id="ops-alert-rules">{{ t('opsCenter.alerts.rules') }}</h2>
        <button type="button" class="ct-button primary" @click="openForm()">{{ t('opsCenter.alerts.createRule') }}</button>
      </div>
      <div class="ct-table-wrap">
        <table class="ct-table">
          <thead>
            <tr>
              <th>{{ t('opsCenter.alerts.columns.name') }}</th>
              <th>{{ t('opsCenter.alerts.columns.severity') }}</th>
              <th>{{ t('opsCenter.alerts.columns.condition') }}</th>
              <th>{{ t('opsCenter.alerts.columns.window') }}</th>
              <th>{{ t('opsCenter.alerts.columns.email') }}</th>
              <th>{{ t('opsCenter.alerts.columns.enabled') }}</th>
              <th>{{ t('opsCenter.alerts.columns.actions') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="rule in rules" :key="rule.id">
              <td><strong>{{ rule.name }}</strong><small v-if="rule.description" class="ct-muted ops-sub">{{ rule.description }}</small></td>
              <td><span class="ct-badge" :class="`sev-${rule.severity.toLowerCase()}`">{{ rule.severity }}</span></td>
              <td>
                {{ metricLabel(rule.metric_type) }} <span class="mono">{{ rule.operator }} {{ formatNumber(rule.threshold, 2) }}</span>
                <small class="ct-muted ops-sub">{{ rulePlatform(rule) || t('opsCenter.alerts.scopeAll') }}</small>
              </td>
              <td>{{ t('opsCenter.alerts.windowValue', { window: rule.window_minutes, sustained: rule.sustained_minutes }) }}</td>
              <td>{{ rule.notify_email ? t('opsCenter.alerts.emailSent') : '—' }}</td>
              <td>
                <label class="ct-check">
                  <input type="checkbox" :checked="rule.enabled" :disabled="!metricSupported(rule.metric_type)" :aria-label="t('opsCenter.alerts.form.enabled') + ' ' + rule.name" @change="toggleRule(rule)" />
                </label>
              </td>
              <td>
                <div class="ct-row-actions">
                  <button type="button" class="ct-button small" @click="openForm(rule)">{{ t('common.edit') }}</button>
                  <button type="button" class="ct-button small danger" @click="deleteRule(rule)">{{ t('common.delete') }}</button>
                </div>
              </td>
            </tr>
            <tr v-if="!rules.length"><td colspan="7" class="ct-empty">{{ t('opsCenter.alerts.noRules') }}</td></tr>
          </tbody>
        </table>
      </div>
    </section>

    <Teleport to="body">
      <UiDialog :open="showForm" class="ct-overlay modal" @close="closeForm">
        <section class="ct-modal" role="dialog" aria-modal="true" aria-labelledby="ops-rule-form-title">
          <header>
            <div>
              <span class="ct-eyebrow"><i></i><span>{{ editing ? 'EDIT' : 'CREATE' }}</span></span>
              <h2 id="ops-rule-form-title">{{ editing ? t('opsCenter.alerts.editRule') : t('opsCenter.alerts.createRule') }}</h2>
            </div>
            <button type="button" class="ct-button" @click="closeForm">{{ t('common.close') }}</button>
          </header>
          <form class="ct-form" @submit.prevent="submitForm">
            <label class="ct-field ct-field--full">
              <span>{{ t('opsCenter.alerts.form.name') }}</span>
              <input v-model="form.name" type="text" maxlength="128" />
            </label>
            <label class="ct-field ct-field--full">
              <span>{{ t('opsCenter.alerts.form.description') }}</span>
              <input v-model="form.description" type="text" maxlength="500" />
            </label>
            <label class="ct-field ct-field--full">
              <span>{{ t('opsCenter.alerts.form.metric') }}</span>
              <select v-model="form.metric_type">
                <option v-if="!form.metric_type" value="" disabled>{{ t('common.choose') }}</option>
                <option v-for="metric in METRICS" :key="metric" :value="metric">{{ metricLabel(metric) }}</option>
              </select>
            </label>
            <label class="ct-field">
              <span>{{ t('opsCenter.alerts.form.operator') }}</span>
              <select v-model="form.operator">
                <option v-for="op in OPERATORS" :key="op" :value="op">{{ op }}</option>
              </select>
            </label>
            <label class="ct-field">
              <span>{{ t('opsCenter.alerts.form.threshold') }}</span>
              <input v-model="form.threshold" type="number" step="any" />
            </label>
            <label class="ct-field">
              <span>{{ t('opsCenter.alerts.form.severity') }}</span>
              <select v-model="form.severity">
                <option v-for="item in SEVERITIES" :key="item" :value="item">{{ item }}</option>
              </select>
            </label>
            <label class="ct-field">
              <span>{{ t('opsCenter.alerts.form.platform') }}</span>
              <select v-model="form.platform">
                <option value="">{{ t('opsCenter.alerts.scopeAll') }}</option>
                <option v-for="item in PLATFORMS" :key="item" :value="item">{{ item }}</option>
              </select>
              <small>{{ t('opsCenter.alerts.form.platformHint') }}</small>
            </label>
            <label class="ct-field">
              <span>{{ t('opsCenter.alerts.form.window') }}</span>
              <input v-model.number="form.window_minutes" type="number" min="1" max="1440" step="1" />
            </label>
            <label class="ct-field">
              <span>{{ t('opsCenter.alerts.form.sustained') }}</span>
              <input v-model.number="form.sustained_minutes" type="number" min="1" max="1440" step="1" />
            </label>
            <label class="ct-field">
              <span>{{ t('opsCenter.alerts.form.cooldown') }}</span>
              <input v-model.number="form.cooldown_minutes" type="number" min="0" max="10080" step="1" />
              <small>{{ t('opsCenter.alerts.form.cooldownHint') }}</small>
            </label>
            <label class="ct-check">
              <input v-model="form.enabled" type="checkbox" /> {{ t('opsCenter.alerts.form.enabled') }}
            </label>
            <label class="ct-check">
              <input v-model="form.notify_email" type="checkbox" /> {{ t('opsCenter.alerts.form.notifyEmail') }}
            </label>
            <p v-if="formError" class="ct-error ct-notice ct-field--full" role="alert">{{ formError }}</p>
            <div class="ct-form-actions">
              <button type="button" class="ct-button" :disabled="saving" @click="closeForm">{{ t('common.cancel') }}</button>
              <button type="submit" class="ct-button primary" :disabled="saving">{{ saving ? t('common.saving') : t('common.save') }}</button>
            </div>
          </form>
        </section>
      </UiDialog>
    </Teleport>
  </section>
</template>

<style scoped>
.ops-section { display: grid; gap: 10px; margin-top: 18px; }
.ops-section-head { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 12px; }
.ops-section-head h2 { margin: 0; font-size: .95rem; }
.ops-inline-filters { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 10px; }
.ops-inline-filters .ct-field { min-width: 140px; }
.ops-sub { display: block; margin-top: 2px; font-size: .7rem; }
.ct-badge.ok { color: var(--ct-ok); }
.ct-badge.firing, .ct-badge.sev-p0, .ct-badge.sev-p1 { color: var(--ct-bad); }
</style>
