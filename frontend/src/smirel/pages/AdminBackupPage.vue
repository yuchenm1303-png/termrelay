<script setup lang="ts">
// Database backups (/admin/backup): S3-compatible storage, a backup
// schedule, and on-demand backups that can be downloaded or restored.
// Saving storage, creating, downloading and restoring are step-up gated on
// the server; the global step-up dialog handles the prompt and retry.
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import UiDialog from '../components/ui/UiDialog.vue'
import { api, getErrorMessage } from '../core/api'
import '../styles/console-table.css'

const { t, locale } = useI18n()

type S3Config = {
  endpoint: string
  region: string
  bucket: string
  access_key_id: string
  secret_access_key?: string
  prefix: string
  force_path_style: boolean
}

type Schedule = { enabled: boolean; cron_expr: string; retain_days: number; retain_count: number }

type BackupRecord = {
  id: string
  status: 'pending' | 'running' | 'completed' | 'failed'
  file_name: string
  size_bytes: number
  triggered_by: 'manual' | 'scheduled' | string
  error_message?: string
  started_at: string
  finished_at?: string
  expires_at?: string
  progress?: string
  restore_status?: '' | 'running' | 'completed' | 'failed'
  restore_error?: string
  restored_at?: string
}

const POLL_MS = 4000

const error = ref('')
const notice = ref('')

// ---- Storage ----
const s3 = ref<S3Config>({ endpoint: '', region: 'auto', bucket: '', access_key_id: '', prefix: 'backups/', force_path_style: false })
const secret = ref('')
const s3Configured = ref(false)
const s3Saving = ref(false)
const s3Testing = ref(false)
const s3Result = ref<{ ok: boolean; message: string } | null>(null)

async function loadS3(): Promise<void> {
  try {
    const { data } = await api.get<S3Config>('/admin/backups/s3-config')
    if (data) {
      s3.value = { ...s3.value, ...data, secret_access_key: undefined }
      s3Configured.value = Boolean(data.bucket && data.access_key_id)
    }
  } catch (caught) {
    error.value = getErrorMessage(caught)
  }
}

function s3Payload(): S3Config {
  const body: S3Config = {
    endpoint: s3.value.endpoint.trim(),
    region: s3.value.region.trim(),
    bucket: s3.value.bucket.trim(),
    access_key_id: s3.value.access_key_id.trim(),
    prefix: s3.value.prefix.trim(),
    force_path_style: s3.value.force_path_style,
  }
  if (secret.value.trim()) body.secret_access_key = secret.value.trim()
  return body
}

async function testS3(): Promise<void> {
  s3Testing.value = true
  s3Result.value = null
  try {
    const { data } = await api.post<{ ok: boolean; message: string }>('/admin/backups/s3-config/test', s3Payload())
    s3Result.value = { ok: Boolean(data?.ok), message: data?.ok ? t('backupAdmin.storage.testOk') : String(data?.message || '') }
  } catch (caught) {
    s3Result.value = { ok: false, message: getErrorMessage(caught) }
  } finally {
    s3Testing.value = false
  }
}

async function saveS3(): Promise<void> {
  if (!s3.value.bucket.trim() || !s3.value.access_key_id.trim() || (!s3Configured.value && !secret.value.trim())) {
    s3Result.value = { ok: false, message: t('backupAdmin.storage.required') }
    return
  }
  s3Saving.value = true
  s3Result.value = null
  error.value = ''
  try {
    await api.put('/admin/backups/s3-config', s3Payload())
    secret.value = ''
    s3Configured.value = true
    notice.value = t('backupAdmin.storage.saved')
  } catch (caught) {
    s3Result.value = { ok: false, message: getErrorMessage(caught) }
  } finally {
    s3Saving.value = false
  }
}

// ---- Schedule ----
const schedule = ref<Schedule>({ enabled: false, cron_expr: '0 2 * * *', retain_days: 14, retain_count: 0 })
const scheduleSaving = ref(false)
const scheduleError = ref('')

async function loadSchedule(): Promise<void> {
  try {
    const { data } = await api.get<Schedule>('/admin/backups/schedule')
    if (data) schedule.value = { ...schedule.value, ...data, cron_expr: data.cron_expr || schedule.value.cron_expr }
  } catch (caught) {
    error.value = getErrorMessage(caught)
  }
}

async function saveSchedule(): Promise<void> {
  const s = schedule.value
  if (s.enabled && s.cron_expr.trim().split(/\s+/).length !== 5) {
    scheduleError.value = t('backupAdmin.schedule.cronInvalid')
    return
  }
  if (!Number.isInteger(s.retain_days) || s.retain_days < 0 || !Number.isInteger(s.retain_count) || s.retain_count < 0) {
    scheduleError.value = t('backupAdmin.schedule.retainInvalid')
    return
  }
  scheduleSaving.value = true
  scheduleError.value = ''
  try {
    await api.put('/admin/backups/schedule', { ...s, cron_expr: s.cron_expr.trim() })
    notice.value = t('backupAdmin.schedule.saved')
  } catch (caught) {
    scheduleError.value = getErrorMessage(caught)
  } finally {
    scheduleSaving.value = false
  }
}

// ---- Backups ----
const records = ref<BackupRecord[]>([])
const loading = ref(false)
const creating = ref(false)
const expireDays = ref(14)
let pollTimer: ReturnType<typeof setTimeout> | null = null

const busy = computed(() => records.value.some((record) =>
  record.status === 'pending' || record.status === 'running' || record.restore_status === 'running'))

async function loadRecords(): Promise<void> {
  loading.value = true
  try {
    const { data } = await api.get<{ items: BackupRecord[] }>('/admin/backups')
    records.value = Array.isArray(data?.items) ? data.items : []
  } catch (caught) {
    error.value = getErrorMessage(caught)
  } finally {
    loading.value = false
    schedulePoll()
  }
}

function schedulePoll(): void {
  if (pollTimer) clearTimeout(pollTimer)
  pollTimer = busy.value ? setTimeout(() => void loadRecords(), POLL_MS) : null
}

async function createBackup(): Promise<void> {
  creating.value = true
  error.value = ''
  try {
    await api.post('/admin/backups', { expire_days: expireDays.value })
    notice.value = t('backupAdmin.list.started')
    await loadRecords()
  } catch (caught) {
    error.value = getErrorMessage(caught)
  } finally {
    creating.value = false
  }
}

async function download(record: BackupRecord): Promise<void> {
  error.value = ''
  try {
    const { data } = await api.get<{ url: string }>(`/admin/backups/${encodeURIComponent(record.id)}/download-url`)
    // Navigating (not a popup) so the browser does not block it after the await.
    if (data?.url) window.location.assign(data.url)
  } catch (caught) {
    error.value = getErrorMessage(caught)
  }
}

async function remove(record: BackupRecord): Promise<void> {
  if (!window.confirm(t('backupAdmin.list.confirmDelete', { name: record.file_name || record.id }))) return
  error.value = ''
  try {
    await api.delete(`/admin/backups/${encodeURIComponent(record.id)}`)
    notice.value = t('backupAdmin.list.deleted')
    await loadRecords()
  } catch (caught) {
    error.value = getErrorMessage(caught)
  }
}

// ---- Restore dialog ----
const restoring = ref<BackupRecord | null>(null)
const restorePassword = ref('')
const restoreConfirm = ref('')
const restoreError = ref('')
const restoreSubmitting = ref(false)
const CONFIRM_WORD = 'RESTORE'

function openRestore(record: BackupRecord): void {
  restoring.value = record
  restorePassword.value = ''
  restoreConfirm.value = ''
  restoreError.value = ''
}

async function submitRestore(): Promise<void> {
  if (!restoring.value) return
  if (restoreConfirm.value.trim() !== CONFIRM_WORD) {
    restoreError.value = t('backupAdmin.restore.confirmMismatch', { word: CONFIRM_WORD })
    return
  }
  if (!restorePassword.value) {
    restoreError.value = t('backupAdmin.restore.passwordRequired')
    return
  }
  restoreSubmitting.value = true
  restoreError.value = ''
  try {
    await api.post(`/admin/backups/${encodeURIComponent(restoring.value.id)}/restore`, { password: restorePassword.value })
    notice.value = t('backupAdmin.restore.started')
    restoring.value = null
    await loadRecords()
  } catch (caught) {
    restoreError.value = getErrorMessage(caught)
  } finally {
    restorePassword.value = ''
    restoreSubmitting.value = false
  }
}

// ---- Formatting ----
function formatTime(value?: string): string {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(locale.value, { hour12: false })
}

function formatSize(bytes: number): string {
  if (!bytes) return '—'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value.toFixed(unit ? 1 : 0)} ${units[unit]}`
}

function statusText(record: BackupRecord): string {
  if (record.status === 'running' && (record.progress === 'dumping' || record.progress === 'uploading')) return t(`backupAdmin.progress.${record.progress}`)
  return t(`backupAdmin.status.${record.status}`)
}

function statusTone(status: string): string {
  if (status === 'completed') return 'ok'
  if (status === 'failed') return 'bad'
  return 'info'
}

onMounted(() => {
  void loadS3()
  void loadSchedule()
  void loadRecords()
})
onBeforeUnmount(() => { if (pollTimer) clearTimeout(pollTimer) })
</script>

<template>
  <section class="workspace-page ct-page backup-page">
    <header class="ct-heading">
      <div>
        <div class="ct-eyebrow"><i></i><span>BACKUPS</span></div>
        <h1>{{ t('backupAdmin.title') }}</h1>
        <p>{{ t('backupAdmin.lead') }}</p>
      </div>
    </header>

    <p v-if="error" class="ct-error" role="alert">{{ error }}</p>
    <p v-else-if="notice" class="ct-notice" role="status">{{ notice }}</p>

    <section class="ct-panel backup-list">
      <div class="backup-section-head">
        <div>
          <h2>{{ t('backupAdmin.list.title') }}</h2>
          <p class="ct-muted">{{ s3Configured ? t('backupAdmin.list.lead') : t('backupAdmin.list.needStorage') }}</p>
        </div>
        <div class="backup-create">
          <label class="ct-field">
            <span>{{ t('backupAdmin.list.keep') }}</span>
            <select v-model.number="expireDays">
              <option :value="7">{{ t('backupAdmin.list.days', { days: 7 }) }}</option>
              <option :value="14">{{ t('backupAdmin.list.days', { days: 14 }) }}</option>
              <option :value="30">{{ t('backupAdmin.list.days', { days: 30 }) }}</option>
              <option :value="90">{{ t('backupAdmin.list.days', { days: 90 }) }}</option>
              <option :value="0">{{ t('backupAdmin.list.forever') }}</option>
            </select>
          </label>
          <button type="button" class="ct-button primary" :disabled="creating || !s3Configured" @click="createBackup">{{ creating ? t('backupAdmin.list.creating') : t('backupAdmin.list.create') }}</button>
        </div>
      </div>
      <div class="ct-table-wrap">
        <table class="ct-table">
          <thead>
            <tr>
              <th>{{ t('backupAdmin.list.columns.file') }}</th>
              <th>{{ t('backupAdmin.list.columns.status') }}</th>
              <th class="num">{{ t('backupAdmin.list.columns.size') }}</th>
              <th class="hide-narrow">{{ t('backupAdmin.list.columns.time') }}</th>
              <th>{{ t('backupAdmin.list.columns.actions') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="record in records" :key="record.id">
              <td>
                <strong class="mono" :title="record.file_name">{{ record.file_name || record.id }}</strong>
                <small>{{ record.triggered_by === 'scheduled' ? t('backupAdmin.list.scheduled') : t('backupAdmin.list.manual') }}</small>
              </td>
              <td>
                <span class="ct-badge" :class="statusTone(record.status)">{{ statusText(record) }}</span>
                <small v-if="record.error_message" class="backup-error">{{ record.error_message }}</small>
                <small v-if="record.restore_status" :class="{ 'backup-error': record.restore_status === 'failed' }">
                  {{ t(`backupAdmin.restoreStatus.${record.restore_status}`) }}<template v-if="record.restored_at"> · {{ formatTime(record.restored_at) }}</template>
                </small>
                <small v-if="record.restore_error" class="backup-error">{{ record.restore_error }}</small>
              </td>
              <td class="num mono">{{ formatSize(record.size_bytes) }}</td>
              <td class="hide-narrow mono nowrap">
                {{ formatTime(record.started_at) }}
                <small v-if="record.status === 'completed'">{{ record.expires_at ? t('backupAdmin.list.expires', { time: formatTime(record.expires_at) }) : t('backupAdmin.list.neverExpires') }}</small>
              </td>
              <td>
                <div class="ct-row-actions">
                  <button v-if="record.status === 'completed'" type="button" class="ct-button small" @click="download(record)">{{ t('backupAdmin.list.download') }}</button>
                  <button v-if="record.status === 'completed'" type="button" class="ct-button small danger" :disabled="busy" @click="openRestore(record)">{{ t('backupAdmin.list.restore') }}</button>
                  <button type="button" class="ct-button small danger" :disabled="record.status === 'running' || record.restore_status === 'running'" @click="remove(record)">{{ t('common.delete') }}</button>
                </div>
              </td>
            </tr>
            <tr v-if="!loading && !records.length">
              <td colspan="5" class="ct-empty">{{ t('backupAdmin.list.empty') }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <div class="backup-grid">
      <section class="ct-panel">
        <h2>{{ t('backupAdmin.storage.title') }}</h2>
        <p class="ct-muted">{{ t('backupAdmin.storage.lead') }}</p>
        <form class="ct-form backup-form" @submit.prevent="saveS3">
          <label class="ct-field ct-field--full">
            <span>{{ t('backupAdmin.storage.endpoint') }}</span>
            <input v-model="s3.endpoint" type="url" placeholder="https://<account>.r2.cloudflarestorage.com" />
            <small>{{ t('backupAdmin.storage.endpointHint') }}</small>
          </label>
          <label class="ct-field">
            <span>{{ t('backupAdmin.storage.region') }}</span>
            <input v-model="s3.region" type="text" placeholder="auto" />
          </label>
          <label class="ct-field">
            <span>{{ t('backupAdmin.storage.bucket') }}</span>
            <input v-model="s3.bucket" type="text" />
          </label>
          <label class="ct-field">
            <span>Access Key ID</span>
            <input v-model="s3.access_key_id" type="text" autocomplete="off" />
          </label>
          <label class="ct-field">
            <span>Secret Access Key</span>
            <input v-model="secret" type="password" autocomplete="new-password" :placeholder="s3Configured ? t('backupAdmin.storage.secretKeep') : ''" />
          </label>
          <label class="ct-field">
            <span>{{ t('backupAdmin.storage.prefix') }}</span>
            <input v-model="s3.prefix" type="text" placeholder="backups/" />
          </label>
          <label class="ct-check">
            <input v-model="s3.force_path_style" type="checkbox" /> {{ t('backupAdmin.storage.pathStyle') }}
          </label>
          <p v-if="s3Result" class="ct-field--full" :class="s3Result.ok ? 'ct-notice' : 'ct-error'" role="status">{{ s3Result.message }}</p>
          <div class="ct-form-actions">
            <button type="button" class="ct-button" :disabled="s3Testing" @click="testS3">{{ s3Testing ? t('backupAdmin.storage.testing') : t('backupAdmin.storage.test') }}</button>
            <button type="submit" class="ct-button primary" :disabled="s3Saving">{{ s3Saving ? t('common.saving') : t('common.save') }}</button>
          </div>
        </form>
      </section>

      <section class="ct-panel">
        <h2>{{ t('backupAdmin.schedule.title') }}</h2>
        <p class="ct-muted">{{ t('backupAdmin.schedule.lead') }}</p>
        <form class="ct-form backup-form" @submit.prevent="saveSchedule">
          <label class="ct-check ct-field--full">
            <input v-model="schedule.enabled" type="checkbox" /> {{ t('backupAdmin.schedule.enabled') }}
          </label>
          <label class="ct-field ct-field--full">
            <span>{{ t('backupAdmin.schedule.cron') }}</span>
            <input v-model="schedule.cron_expr" type="text" class="mono" placeholder="0 2 * * *" />
            <small>{{ t('backupAdmin.schedule.cronHint') }}</small>
          </label>
          <label class="ct-field">
            <span>{{ t('backupAdmin.schedule.retainDays') }}</span>
            <input v-model.number="schedule.retain_days" type="number" min="0" step="1" />
            <small>{{ t('backupAdmin.schedule.zeroKeeps') }}</small>
          </label>
          <label class="ct-field">
            <span>{{ t('backupAdmin.schedule.retainCount') }}</span>
            <input v-model.number="schedule.retain_count" type="number" min="0" step="1" />
            <small>{{ t('backupAdmin.schedule.zeroUnlimited') }}</small>
          </label>
          <p v-if="scheduleError" class="ct-error ct-field--full" role="alert">{{ scheduleError }}</p>
          <div class="ct-form-actions">
            <button type="submit" class="ct-button primary" :disabled="scheduleSaving">{{ scheduleSaving ? t('common.saving') : t('common.save') }}</button>
          </div>
        </form>
      </section>
    </div>

    <Teleport to="body">
      <UiDialog :open="!!restoring" class="ct-overlay modal" @close="restoring = null">
        <section v-if="restoring" class="ct-modal" role="dialog" aria-modal="true" aria-labelledby="backup-restore-title">
          <header>
            <div>
              <span class="ct-eyebrow"><i></i><span>RESTORE</span></span>
              <h2 id="backup-restore-title">{{ t('backupAdmin.restore.title') }}</h2>
            </div>
            <button type="button" class="ct-button" @click="restoring = null">{{ t('common.close') }}</button>
          </header>
          <p class="ct-error backup-warning">{{ t('backupAdmin.restore.warning', { name: restoring.file_name, time: formatTime(restoring.started_at) }) }}</p>
          <form class="ct-form" @submit.prevent="submitRestore">
            <label class="ct-field ct-field--full">
              <span>{{ t('backupAdmin.restore.confirmLabel', { word: CONFIRM_WORD }) }}</span>
              <input v-model="restoreConfirm" type="text" autocomplete="off" :placeholder="CONFIRM_WORD" />
            </label>
            <label class="ct-field ct-field--full">
              <span>{{ t('backupAdmin.restore.password') }}</span>
              <input v-model="restorePassword" type="password" autocomplete="current-password" />
            </label>
            <p v-if="restoreError" class="ct-error ct-field--full" role="alert">{{ restoreError }}</p>
            <div class="ct-form-actions">
              <button type="button" class="ct-button" @click="restoring = null">{{ t('common.cancel') }}</button>
              <button type="submit" class="ct-button danger" :disabled="restoreSubmitting">{{ restoreSubmitting ? t('backupAdmin.restore.submitting') : t('backupAdmin.restore.submit') }}</button>
            </div>
          </form>
        </section>
      </UiDialog>
    </Teleport>
  </section>
</template>

<style scoped>
.backup-list { margin-bottom: 14px; }
.backup-list .ct-table-wrap { margin-top: 12px; }
.backup-section-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
.backup-section-head h2 { margin-bottom: 6px; }
.backup-create { display: flex; align-items: flex-end; gap: 8px; }
.backup-create .ct-field { min-width: 120px; }
.backup-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(360px, 1fr)); gap: 14px; }
.backup-grid .ct-panel + .ct-panel { margin-top: 0; }
.backup-form { margin-top: 12px; }
.backup-error { color: var(--ct-bad); overflow-wrap: anywhere; }
.backup-warning { margin-top: 14px; }
@media (max-width: 640px) {
  .backup-grid { grid-template-columns: 1fr; }
}
</style>
