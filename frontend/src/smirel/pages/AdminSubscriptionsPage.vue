<script setup lang="ts">
// User subscription management (/admin/subscriptions).
// Assign a subscription group to a user, extend/shorten (idempotent), reset
// quota windows, revoke and restore.
import { useI18n } from 'vue-i18n'
import { computed, onMounted, ref } from 'vue'
import UiDialog from '../components/ui/UiDialog.vue'
import { api, getErrorMessage } from '../core/api'
import { newIdempotencyKey, resolveUserInput } from '../core/admin-users'
import '../styles/console-table.css'

const { t, locale } = useI18n()

type GroupInfo = {
  id: number
  name: string
  platform?: string
  subscription_type?: string
  daily_limit_usd?: number | null
  weekly_limit_usd?: number | null
  monthly_limit_usd?: number | null
}

export type AdminSubscription = {
  id: number
  user_id: number
  group_id: number
  starts_at: string
  expires_at: string
  status: string
  daily_usage_usd: number
  weekly_usage_usd: number
  monthly_usage_usd: number
  created_at: string
  revoked_at?: string | null
  notes?: string
  user?: { id: number; email?: string; username?: string }
  group?: GroupInfo
}

type Paged<T> = { items: T[]; total: number; page: number; page_size: number; pages: number }

const PAGE_SIZE = 30

const statusLabels = computed<Record<string, string>>(() => ({
  active: t('subscriptionsAdmin.status.active'),
  expired: t('subscriptionsAdmin.status.expired'),
  suspended: t('subscriptionsAdmin.status.suspended'),
  revoked: t('subscriptionsAdmin.status.revoked'),
}))

const items = ref<AdminSubscription[]>([])
const groups = ref<GroupInfo[]>([])
const total = ref(0)
const page = ref(1)
const pages = ref(1)
const loading = ref(false)
const error = ref('')
const notice = ref('')

const userQuery = ref('')
const groupFilter = ref<number | ''>('')
const statusFilter = ref('')
const resolvedUserId = ref<number | null>(null)

const subscriptionGroups = computed(() => {
  const subscriptionOnly = groups.value.filter((group) => group.subscription_type === 'subscription')
  return subscriptionOnly.length ? subscriptionOnly : groups.value
})

async function loadGroups(): Promise<void> {
  try {
    const { data } = await api.get<GroupInfo[]>('/admin/groups/all')
    groups.value = Array.isArray(data) ? data : []
  } catch {
    groups.value = []
  }
}

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const params: Record<string, string | number> = { page: page.value, page_size: PAGE_SIZE }
    if (resolvedUserId.value) params.user_id = resolvedUserId.value
    if (groupFilter.value) params.group_id = groupFilter.value
    if (statusFilter.value) params.status = statusFilter.value
    const { data } = await api.get<Paged<AdminSubscription>>('/admin/subscriptions', { params })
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

async function applyFilters(): Promise<void> {
  page.value = 1
  error.value = ''
  try {
    const result = await resolveUserInput(userQuery.value)
    if (!result.ok) {
      error.value = result.message
      items.value = []
      return
    }
    resolvedUserId.value = result.id
  } catch (caught) {
    error.value = getErrorMessage(caught)
    return
  }
  await load()
}

function goTo(next: number): void {
  if (next < 1 || next > pages.value || next === page.value) return
  page.value = next
  void load()
}

function formatDate(value?: string | null): string {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(locale.value)
}

function daysLeft(sub: AdminSubscription): number {
  return Math.ceil((Date.parse(sub.expires_at) - Date.now()) / 86_400_000)
}

function remainingLabel(sub: AdminSubscription): string {
  if (sub.status !== 'active') return ''
  const days = daysLeft(sub)
  return days > 0 ? t('subscriptionsAdmin.daysLeft', { days }) : t('subscriptionsAdmin.expiresToday')
}

function statusClass(sub: AdminSubscription): string {
  if (sub.status === 'active') return daysLeft(sub) <= 3 ? 'warn' : 'ok'
  if (sub.status === 'revoked') return 'bad'
  return ''
}

function usageLine(used: number, limit?: number | null): string {
  const spent = `$${Number(used || 0).toFixed(2)}`
  return limit ? `${spent} / $${Number(limit).toFixed(0)}` : spent
}

async function runAction(action: () => Promise<unknown>, message: string): Promise<void> {
  error.value = ''
  try {
    await action()
    notice.value = message
    await load()
  } catch (caught) {
    error.value = getErrorMessage(caught)
  }
}

function adjust(sub: AdminSubscription): void {
  const input = window.prompt(t('subscriptionsAdmin.adjustPrompt'), '30')
  if (input === null) return
  const days = Number(input.trim())
  if (!Number.isInteger(days) || days === 0 || Math.abs(days) > 36500) {
    error.value = t('subscriptionsAdmin.errors.days')
    return
  }
  const key = newIdempotencyKey('subscription-extend')
  void runAction(
    () => api.post(`/admin/subscriptions/${sub.id}/extend`, { days }, { headers: { 'Idempotency-Key': key } }),
    t(days > 0 ? 'subscriptionsAdmin.extended' : 'subscriptionsAdmin.shortened', { user: sub.user?.email || t('subscriptionsAdmin.theUser'), days: Math.abs(days) }),
  )
}

function resetQuota(sub: AdminSubscription): void {
  if (!window.confirm(t('subscriptionsAdmin.confirmReset', { user: sub.user?.email || t('subscriptionsAdmin.theUser'), group: sub.group?.name || t('subscriptionsAdmin.theGroup') }))) return
  void runAction(
    () => api.post(`/admin/subscriptions/${sub.id}/reset-quota`, { daily: true, weekly: true, monthly: true }),
    t('subscriptionsAdmin.quotaReset'),
  )
}

function revoke(sub: AdminSubscription): void {
  if (!window.confirm(t('subscriptionsAdmin.confirmRevoke', { user: sub.user?.email || t('subscriptionsAdmin.theUser'), group: sub.group?.name || '' }))) return
  void runAction(() => api.post(`/admin/subscriptions/${sub.id}/revoke`), t('subscriptionsAdmin.revoked'))
}

function restore(sub: AdminSubscription): void {
  void runAction(() => api.post(`/admin/subscriptions/${sub.id}/restore`), t('subscriptionsAdmin.restored'))
}

// ---- Assign dialog ----
const showAssign = ref(false)
const assigning = ref(false)
const assignError = ref('')
const assignForm = ref({ user: '', groupId: '' as number | '', validityDays: 30, notes: '' })

function openAssign(): void {
  assignForm.value = { user: '', groupId: '', validityDays: 30, notes: '' }
  assignError.value = ''
  showAssign.value = true
}

async function submitAssign(): Promise<void> {
  const f = assignForm.value
  if (!f.groupId) {
    assignError.value = t('subscriptionsAdmin.errors.group')
    return
  }
  if (!Number.isInteger(f.validityDays) || f.validityDays < 1 || f.validityDays > 36500) {
    assignError.value = t('subscriptionsAdmin.errors.validity')
    return
  }
  assigning.value = true
  assignError.value = ''
  try {
    const user = await resolveUserInput(f.user)
    if (!user.ok || !user.id) {
      assignError.value = user.ok ? t('subscriptionsAdmin.errors.user') : user.message
      return
    }
    await api.post('/admin/subscriptions/assign', { user_id: user.id, group_id: f.groupId, validity_days: f.validityDays, notes: f.notes.trim() })
    showAssign.value = false
    notice.value = t('subscriptionsAdmin.assigned', { user: user.email || t('subscriptionsAdmin.userFallback', { id: user.id }) })
    page.value = 1
    await load()
  } catch (caught) {
    const reason = (caught as { response?: { data?: { reason?: unknown } } })?.response?.data?.reason
    assignError.value = reason === 'SUBSCRIPTION_ASSIGN_CONFLICT'
      ? t('subscriptionsAdmin.errors.conflict')
      : getErrorMessage(caught)
  } finally {
    assigning.value = false
  }
}

onMounted(() => {
  void loadGroups()
  void load()
})
</script>

<template>
  <section class="workspace-page ct-page subscriptions-admin-page">
    <header class="ct-heading">
      <div>
        <div class="ct-eyebrow"><i></i><span>SUBSCRIPTIONS</span></div>
        <h1>{{ t('subscriptionsAdmin.title') }}</h1>
        <p>{{ t('subscriptionsAdmin.lead') }}</p>
      </div>
      <div class="ct-heading-actions">
        <button type="button" class="ct-button primary" @click="openAssign">{{ t('subscriptionsAdmin.assign') }}</button>
      </div>
    </header>

    <form class="ct-filters" @submit.prevent="applyFilters">
      <label class="ct-field ct-field--wide">
        <span>{{ t('common.user') }}</span>
        <input v-model="userQuery" type="search" :placeholder="t('subscriptionsAdmin.filters.userPlaceholder')" />
      </label>
      <label class="ct-field">
        <span>{{ t('subscriptionsAdmin.group') }}</span>
        <select v-model="groupFilter">
          <option value="">{{ t('common.all') }}</option>
          <option v-for="group in subscriptionGroups" :key="group.id" :value="group.id">{{ group.name }}</option>
        </select>
      </label>
      <label class="ct-field">
        <span>{{ t('common.status') }}</span>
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
      <table class="ct-table subscriptions-table">
        <thead>
          <tr>
            <th>{{ t('common.user') }}</th>
            <th>{{ t('subscriptionsAdmin.group') }}</th>
            <th>{{ t('common.status') }}</th>
            <th>{{ t('subscriptionsAdmin.columns.validity') }}</th>
            <th class="hide-narrow">{{ t('subscriptionsAdmin.columns.usage') }}</th>
            <th>{{ t('common.actions') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="sub in items" :key="sub.id">
            <td>
              <strong :title="sub.user?.email">{{ sub.user?.email || t('subscriptionsAdmin.userFallback', { id: sub.user_id }) }}</strong>
              <small v-if="sub.notes">{{ sub.notes }}</small>
            </td>
            <td>
              <strong>{{ sub.group?.name || t('subscriptionsAdmin.groupFallback', { id: sub.group_id }) }}</strong>
              <small v-if="sub.group?.platform">{{ sub.group.platform }}</small>
            </td>
            <td>
              <span class="ct-badge" :class="statusClass(sub)">{{ statusLabels[sub.status] || sub.status }}</span>
              <small>{{ remainingLabel(sub) }}</small>
            </td>
            <td class="mono nowrap">
              {{ formatDate(sub.starts_at) }} → {{ formatDate(sub.expires_at) }}
            </td>
            <td class="hide-narrow mono">
              <span class="usage-cell">{{ usageLine(sub.daily_usage_usd, sub.group?.daily_limit_usd) }}</span>
              <span class="usage-cell">{{ usageLine(sub.weekly_usage_usd, sub.group?.weekly_limit_usd) }}</span>
              <span class="usage-cell">{{ usageLine(sub.monthly_usage_usd, sub.group?.monthly_limit_usd) }}</span>
            </td>
            <td>
              <div class="ct-row-actions">
                <template v-if="sub.status !== 'revoked'">
                  <button type="button" class="ct-button small" @click="adjust(sub)">{{ t('subscriptionsAdmin.actions.adjust') }}</button>
                  <button type="button" class="ct-button small" @click="resetQuota(sub)">{{ t('subscriptionsAdmin.actions.reset') }}</button>
                  <button type="button" class="ct-button small danger" @click="revoke(sub)">{{ t('subscriptionsAdmin.actions.revoke') }}</button>
                </template>
                <button v-else type="button" class="ct-button small" @click="restore(sub)">{{ t('subscriptionsAdmin.actions.restore') }}</button>
              </div>
            </td>
          </tr>
          <tr v-if="!loading && !items.length">
            <td colspan="6" class="ct-empty">{{ t('subscriptionsAdmin.empty') }}</td>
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
      <UiDialog :open="showAssign" class="ct-overlay modal" @close="showAssign = false">
        <section class="ct-modal subscription-assign" role="dialog" aria-modal="true" aria-labelledby="subscription-assign-title">
          <header>
            <div>
              <span class="ct-eyebrow"><i></i><span>ASSIGN</span></span>
              <h2 id="subscription-assign-title">{{ t('subscriptionsAdmin.assign') }}</h2>
            </div>
            <button type="button" class="ct-button" @click="showAssign = false">{{ t('common.close') }}</button>
          </header>
          <form class="ct-form" @submit.prevent="submitAssign">
            <label class="ct-field ct-field--full">
              <span>{{ t('common.user') }}</span>
              <input v-model="assignForm.user" type="text" :placeholder="t('subscriptionsAdmin.form.userPlaceholder')" />
            </label>
            <label class="ct-field">
              <span>{{ t('subscriptionsAdmin.group') }}</span>
              <select v-model="assignForm.groupId">
                <option value="">{{ t('subscriptionsAdmin.form.choose') }}</option>
                <option v-for="group in subscriptionGroups" :key="group.id" :value="group.id">{{ group.name }}</option>
              </select>
            </label>
            <label class="ct-field">
              <span>{{ t('subscriptionsAdmin.form.days') }}</span>
              <input v-model.number="assignForm.validityDays" type="number" min="1" max="36500" step="1" />
            </label>
            <label class="ct-field ct-field--full">
              <span>{{ t('common.remark') }}</span>
              <input v-model="assignForm.notes" type="text" maxlength="200" :placeholder="t('subscriptionsAdmin.form.notesPlaceholder')" />
            </label>
            <p class="ct-muted ct-field--full">{{ t('subscriptionsAdmin.form.hint') }}</p>
            <p v-if="assignError" class="ct-error ct-field--full" role="alert">{{ assignError }}</p>
            <div class="ct-form-actions">
              <button type="button" class="ct-button" @click="showAssign = false">{{ t('common.cancel') }}</button>
              <button type="submit" class="ct-button primary" :disabled="assigning">{{ assigning ? t('subscriptionsAdmin.assigning') : t('subscriptionsAdmin.submit') }}</button>
            </div>
          </form>
        </section>
      </UiDialog>
    </Teleport>
  </section>
</template>

<style scoped>
.usage-cell { display: block; white-space: nowrap; }
.usage-cell + .usage-cell { margin-top: 2px; color: var(--ct-muted); }
</style>
