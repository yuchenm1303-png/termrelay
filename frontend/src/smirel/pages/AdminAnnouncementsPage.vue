<script setup lang="ts">
// Announcement management (/admin/announcements CRUD).
// Targeting rules (subscription / balance conditions) are kept as-is when an
// existing announcement is edited; new announcements go to everyone.
import { useI18n } from 'vue-i18n'
import { computed, onMounted, ref } from 'vue'
import UiDialog from '../components/ui/UiDialog.vue'
import { api, getErrorMessage } from '../core/api'
import '../styles/console-table.css'

const { t, locale } = useI18n()

type Targeting = { any_of?: Array<{ all_of?: unknown[] }> }

export type Announcement = {
  id: number
  title: string
  content: string
  status: 'draft' | 'active' | 'archived' | string
  notify_mode: 'silent' | 'popup' | string
  targeting?: Targeting
  starts_at?: string | null
  ends_at?: string | null
  created_at: string
  updated_at: string
}

type Paged<T> = { items: T[]; total: number; page: number; page_size: number; pages: number }

const PAGE_SIZE = 20

const statusLabels = computed<Record<string, string>>(() => ({ draft: t('announcementsAdmin.status.draft'), active: t('announcementsAdmin.status.active'), archived: t('announcementsAdmin.status.archived') }))
const notifyLabels = computed<Record<string, string>>(() => ({ silent: t('announcementsAdmin.notify.silent'), popup: t('announcementsAdmin.notify.popup') }))

const items = ref<Announcement[]>([])
const total = ref(0)
const page = ref(1)
const pages = ref(1)
const loading = ref(false)
const error = ref('')
const notice = ref('')
const search = ref('')
const statusFilter = ref('')

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const params: Record<string, string | number> = { page: page.value, page_size: PAGE_SIZE }
    if (search.value.trim()) params.search = search.value.trim()
    if (statusFilter.value) params.status = statusFilter.value
    const { data } = await api.get<Paged<Announcement>>('/admin/announcements', { params })
    items.value = Array.isArray(data?.items) ? data.items : []
    total.value = Number(data?.total || 0)
    pages.value = Math.max(1, Number(data?.pages || 1))
  } catch (caught) {
    error.value = getErrorMessage(caught)
    items.value = []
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

function formatTime(value?: string | null): string {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(locale.value, { hour12: false })
}

function statusClass(item: Announcement): string {
  if (item.status === 'active') return isLive(item) ? 'ok' : 'warn'
  if (item.status === 'archived') return ''
  return 'info'
}

function isLive(item: Announcement): boolean {
  const now = Date.now()
  if (item.starts_at && Date.parse(item.starts_at) > now) return false
  if (item.ends_at && Date.parse(item.ends_at) <= now) return false
  return true
}

function windowLabel(item: Announcement): string {
  if (!item.starts_at && !item.ends_at) return t('announcementsAdmin.window.always')
  return `${item.starts_at ? formatTime(item.starts_at) : t('announcementsAdmin.window.now')} → ${item.ends_at ? formatTime(item.ends_at) : t('announcementsAdmin.window.never')}`
}

function hasTargeting(item?: Pick<Announcement, 'targeting'> | null): boolean {
  return Boolean(item?.targeting?.any_of?.length)
}

// ---- Editor ----
const editing = ref<Announcement | null>(null)
const showEditor = ref(false)
const saving = ref(false)
const editorError = ref('')
const form = ref({ title: '', content: '', status: 'draft', notifyMode: 'silent', startsAt: '', endsAt: '' })

function toLocalInput(value?: string | null): string {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function toUnixSeconds(value: string): number {
  if (!value) return 0
  const ms = new Date(value).getTime()
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0
}

function openEditor(item?: Announcement): void {
  editing.value = item || null
  editorError.value = ''
  form.value = item
    ? { title: item.title, content: item.content, status: item.status, notifyMode: item.notify_mode || 'silent', startsAt: toLocalInput(item.starts_at), endsAt: toLocalInput(item.ends_at) }
    : { title: '', content: '', status: 'draft', notifyMode: 'silent', startsAt: '', endsAt: '' }
  showEditor.value = true
}

function closeEditor(): void {
  showEditor.value = false
  editing.value = null
}

const editorTitle = computed(() => editing.value ? t('announcementsAdmin.editor.edit') : t('announcementsAdmin.editor.create'))

async function save(): Promise<void> {
  const f = form.value
  if (!f.title.trim() || !f.content.trim()) {
    editorError.value = t('announcementsAdmin.errors.required')
    return
  }
  const startsAt = toUnixSeconds(f.startsAt)
  const endsAt = toUnixSeconds(f.endsAt)
  if (startsAt && endsAt && endsAt <= startsAt) {
    editorError.value = t('announcementsAdmin.errors.window')
    return
  }
  saving.value = true
  editorError.value = ''
  const body = { title: f.title.trim(), content: f.content, status: f.status, notify_mode: f.notifyMode, starts_at: startsAt, ends_at: endsAt }
  try {
    if (editing.value) {
      await api.put(`/admin/announcements/${editing.value.id}`, body)
      notice.value = t('announcementsAdmin.notice.saved', { title: body.title })
    } else {
      await api.post('/admin/announcements', body)
      notice.value = t('announcementsAdmin.notice.created', { title: body.title })
      page.value = 1
    }
    closeEditor()
    await load()
  } catch (caught) {
    editorError.value = getErrorMessage(caught)
  } finally {
    saving.value = false
  }
}

async function setStatus(item: Announcement, status: string): Promise<void> {
  error.value = ''
  try {
    await api.put(`/admin/announcements/${item.id}`, { status })
    const key = ['active', 'archived', 'draft'].includes(status) ? status : 'updated'
    notice.value = t(`announcementsAdmin.notice.${key}`, { title: item.title })
    await load()
  } catch (caught) {
    error.value = getErrorMessage(caught)
  }
}

async function remove(item: Announcement): Promise<void> {
  if (!window.confirm(t('announcementsAdmin.notice.confirmDelete', { title: item.title }))) return
  error.value = ''
  try {
    await api.delete(`/admin/announcements/${item.id}`)
    notice.value = t('announcementsAdmin.notice.deleted', { title: item.title })
    if (items.value.length === 1 && page.value > 1) page.value -= 1
    await load()
  } catch (caught) {
    error.value = getErrorMessage(caught)
  }
}

onMounted(load)
</script>

<template>
  <section class="workspace-page ct-page announcements-admin-page">
    <header class="ct-heading">
      <div>
        <div class="ct-eyebrow"><i></i><span>ANNOUNCEMENTS</span></div>
        <h1>{{ t('announcementsAdmin.title') }}</h1>
        <p>{{ t('announcementsAdmin.lead') }}</p>
      </div>
      <div class="ct-heading-actions">
        <button type="button" class="ct-button primary" @click="openEditor()">{{ t('announcementsAdmin.editor.create') }}</button>
      </div>
    </header>

    <form class="ct-filters" @submit.prevent="applyFilters">
      <label class="ct-field ct-field--wide">
        <span>{{ t('announcementsAdmin.filters.search') }}</span>
        <input v-model="search" type="search" :placeholder="t('announcementsAdmin.filters.searchPlaceholder')" />
      </label>
      <label class="ct-field">
        <span>{{ t('announcementsAdmin.filters.status') }}</span>
        <select v-model="statusFilter">
          <option value="">{{ t('common.all') }}</option>
          <option v-for="(label, key) in statusLabels" :key="key" :value="key">{{ label }}</option>
        </select>
      </label>
      <div class="ct-filter-actions">
        <button type="submit" class="ct-button primary">{{ t('common.query') }}</button>
      </div>
    </form>

    <p v-if="error" class="ct-error" role="alert">{{ error }}</p>
    <p v-else-if="notice" class="ct-notice" role="status">{{ notice }}</p>

    <div class="ct-table-wrap">
      <table class="ct-table announcements-table">
        <thead>
          <tr>
            <th>{{ t('announcementsAdmin.columns.title') }}</th>
            <th>{{ t('announcementsAdmin.filters.status') }}</th>
            <th>{{ t('announcementsAdmin.columns.notify') }}</th>
            <th class="hide-narrow">{{ t('announcementsAdmin.columns.window') }}</th>
            <th class="hide-narrow">{{ t('announcementsAdmin.columns.updated') }}</th>
            <th>{{ t('announcementsAdmin.columns.actions') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in items" :key="item.id">
            <td>
              <strong :title="item.title">{{ item.title }}</strong>
              <small>{{ hasTargeting(item) ? t('announcementsAdmin.audience.targeted') : t('announcementsAdmin.audience.all') }}</small>
            </td>
            <td>
              <span class="ct-badge" :class="statusClass(item)">{{ statusLabels[item.status] || item.status }}</span>
              <small v-if="item.status === 'active' && !isLive(item)">{{ t('announcementsAdmin.outOfWindow') }}</small>
            </td>
            <td>{{ notifyLabels[item.notify_mode] || item.notify_mode }}</td>
            <td class="hide-narrow mono">{{ windowLabel(item) }}</td>
            <td class="hide-narrow mono nowrap">{{ formatTime(item.updated_at) }}</td>
            <td>
              <div class="ct-row-actions">
                <button type="button" class="ct-button small" @click="openEditor(item)">{{ t('common.edit') }}</button>
                <button v-if="item.status !== 'active'" type="button" class="ct-button small" @click="setStatus(item, 'active')">{{ t('announcementsAdmin.actions.publish') }}</button>
                <button v-else type="button" class="ct-button small" @click="setStatus(item, 'archived')">{{ t('announcementsAdmin.actions.archive') }}</button>
                <button type="button" class="ct-button small danger" @click="remove(item)">{{ t('common.delete') }}</button>
              </div>
            </td>
          </tr>
          <tr v-if="!loading && !items.length">
            <td colspan="6" class="ct-empty">{{ t('announcementsAdmin.empty') }}</td>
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
      <UiDialog :open="showEditor" :close-on-backdrop="false" class="ct-overlay modal" @close="closeEditor">
        <section class="ct-modal announcement-editor" role="dialog" aria-modal="true" aria-labelledby="announcement-editor-title">
          <header>
            <div>
              <span class="ct-eyebrow"><i></i><span>{{ editing ? `#${editing.id}` : 'NEW' }}</span></span>
              <h2 id="announcement-editor-title">{{ editorTitle }}</h2>
            </div>
            <button type="button" class="ct-button" @click="closeEditor">{{ t('common.close') }}</button>
          </header>
          <form class="ct-form" @submit.prevent="save">
            <label class="ct-field ct-field--full">
              <span>{{ t('announcementsAdmin.columns.title') }}</span>
              <input v-model="form.title" type="text" maxlength="200" />
            </label>
            <label class="ct-field ct-field--full">
              <span>{{ t('announcementsAdmin.form.content') }}</span>
              <textarea v-model="form.content" rows="8"></textarea>
            </label>
            <label class="ct-field">
              <span>{{ t('announcementsAdmin.filters.status') }}</span>
              <select v-model="form.status">
                <option v-for="(label, key) in statusLabels" :key="key" :value="key">{{ label }}</option>
              </select>
            </label>
            <label class="ct-field">
              <span>{{ t('announcementsAdmin.columns.notify') }}</span>
              <select v-model="form.notifyMode">
                <option v-for="(label, key) in notifyLabels" :key="key" :value="key">{{ label }}</option>
              </select>
            </label>
            <label class="ct-field">
              <span>{{ t('announcementsAdmin.form.start') }}</span>
              <input v-model="form.startsAt" type="datetime-local" />
              <small>{{ t('announcementsAdmin.form.startHint') }}</small>
            </label>
            <label class="ct-field">
              <span>{{ t('announcementsAdmin.form.end') }}</span>
              <input v-model="form.endsAt" type="datetime-local" />
              <small>{{ t('announcementsAdmin.form.endHint') }}</small>
            </label>
            <p v-if="hasTargeting(editing)" class="ct-muted ct-field--full">{{ t('announcementsAdmin.form.targeting') }}</p>
            <p v-if="editorError" class="ct-error ct-field--full" role="alert">{{ editorError }}</p>
            <div class="ct-form-actions">
              <button type="button" class="ct-button" @click="closeEditor">{{ t('common.cancel') }}</button>
              <button type="submit" class="ct-button primary" :disabled="saving">{{ saving ? t('common.saving') : t('common.save') }}</button>
            </div>
          </form>
        </section>
      </UiDialog>
    </Teleport>
  </section>
</template>
