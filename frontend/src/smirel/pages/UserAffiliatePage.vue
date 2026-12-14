<script setup lang="ts">
// User invite & rebate page: GET /user/aff, POST /user/aff/transfer.
// Hidden behind the public `affiliate_enabled` switch (off by default).
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { api, getErrorMessage } from '../core/api'
import { restoreSession } from '../core/session'
import { inviteLink } from '../core/referral'
import '../styles/console-table.css'

const { t, locale } = useI18n()

type Invitee = { user_id: number; email: string; username?: string; created_at?: string; total_rebate: number }

export type AffiliateDetail = {
  aff_code: string
  aff_count: number
  aff_quota: number
  aff_frozen_quota: number
  aff_history_quota: number
  effective_rebate_rate_percent: number
  invitees: Invitee[]
}

const enabled = ref<boolean | null>(null)
const detail = ref<AffiliateDetail | null>(null)
const loading = ref(false)
const transferring = ref(false)
const error = ref('')
const notice = ref('')

const link = computed(() => detail.value?.aff_code ? inviteLink(detail.value.aff_code) : '')

function money(value?: number): string {
  return `$${Number(value || 0).toFixed(2)}`
}

function formatDate(value?: string): string {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(locale.value)
}

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const { data: settings } = await api.get<{ affiliate_enabled?: boolean }>('/settings/public')
    enabled.value = Boolean(settings?.affiliate_enabled)
    if (!enabled.value) return
    const { data } = await api.get<AffiliateDetail>('/user/aff')
    detail.value = data
  } catch (caught) {
    error.value = getErrorMessage(caught)
  } finally {
    loading.value = false
  }
}

async function copy(text: string, message: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    notice.value = message
  } catch {
    error.value = t('affiliate.copyFailed')
  }
}

async function transfer(): Promise<void> {
  if (!detail.value || detail.value.aff_quota <= 0) return
  if (!window.confirm(t('affiliate.transferConfirm', { amount: money(detail.value.aff_quota) }))) return
  transferring.value = true
  error.value = ''
  try {
    const { data } = await api.post<{ transferred_quota: number; balance: number }>('/user/aff/transfer')
    notice.value = t('affiliate.transferred', { amount: money(data.transferred_quota), balance: money(data.balance) })
    void restoreSession()
    await load()
  } catch (caught) {
    error.value = getErrorMessage(caught)
  } finally {
    transferring.value = false
  }
}

onMounted(load)
</script>

<template>
  <section class="workspace-page ct-page affiliate-user-page">
    <header class="ct-heading">
      <div>
        <div class="ct-eyebrow"><i></i><span>INVITE &amp; REBATE</span></div>
        <h1>{{ t('affiliate.title') }}</h1>
        <p v-if="detail">{{ t('affiliate.lead', { rate: detail.effective_rebate_rate_percent }) }}</p>
        <p v-else>{{ t('affiliate.leadFallback') }}</p>
      </div>
    </header>

    <p v-if="error" class="ct-error" role="alert">{{ error }}</p>
    <p v-else-if="notice" class="ct-notice" role="status">{{ notice }}</p>

    <p v-if="enabled === false" class="ct-panel ct-empty">{{ t('affiliate.disabled') }}</p>

    <template v-if="detail">
      <div class="ct-panel invite-card">
        <div class="ct-field">
          <span>{{ t('affiliate.linkLabel') }}</span>
          <div class="invite-row">
            <input :value="link" type="text" readonly @focus="($event.target as HTMLInputElement).select()" />
            <button type="button" class="ct-button primary" @click="copy(link, t('affiliate.linkCopied'))">{{ t('affiliate.copyLink') }}</button>
          </div>
          <small>{{ t('affiliate.codeLabel') }} <b class="mono">{{ detail.aff_code }}</b> · <button type="button" class="link-button" @click="copy(detail.aff_code, t('affiliate.codeCopied'))">{{ t('affiliate.copyCode') }}</button></small>
        </div>
      </div>

      <div class="ct-stats">
        <div class="ct-stat"><span>{{ t('affiliate.invited') }}</span><strong>{{ detail.aff_count }}</strong><small>{{ t('affiliate.people') }}</small></div>
        <div class="ct-stat"><span>{{ t('affiliate.available') }}</span><strong>{{ money(detail.aff_quota) }}</strong>
          <small><button type="button" class="ct-button small" :disabled="transferring || detail.aff_quota <= 0" @click="transfer">{{ transferring ? t('affiliate.transferring') : t('affiliate.transfer') }}</button></small>
        </div>
        <div class="ct-stat"><span>{{ t('affiliate.frozen') }}</span><strong>{{ money(detail.aff_frozen_quota) }}</strong><small>{{ t('affiliate.frozenHint') }}</small></div>
        <div class="ct-stat"><span>{{ t('affiliate.total') }}</span><strong>{{ money(detail.aff_history_quota) }}</strong></div>
      </div>

      <div class="ct-table-wrap">
        <table class="ct-table invitees-table">
          <thead>
            <tr><th>{{ t('affiliate.columns.friend') }}</th><th>{{ t('affiliate.columns.registeredAt') }}</th><th class="num">{{ t('affiliate.columns.rebate') }}</th></tr>
          </thead>
          <tbody>
            <tr v-for="invitee in detail.invitees" :key="invitee.user_id">
              <td>{{ invitee.email || invitee.username || t('affiliate.userFallback', { id: invitee.user_id }) }}</td>
              <td class="mono">{{ formatDate(invitee.created_at) }}</td>
              <td class="num mono">{{ money(invitee.total_rebate) }}</td>
            </tr>
            <tr v-if="!detail.invitees?.length">
              <td colspan="3" class="ct-empty">{{ t('affiliate.empty') }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </section>
</template>

<style scoped>
.invite-card { margin-bottom: 14px; }
.invite-row { display: flex; gap: 8px; }
.invite-row input { flex: 1; font-family: var(--ct-mono); }
.invite-row .ct-button { min-height: 40px; }
.link-button { padding: 0; border: 0; background: none; color: var(--ct-accent); font: inherit; cursor: pointer; }
.invitees-table { min-width: 480px; }
.ct-stat small .ct-button { margin-top: 2px; }
@media (max-width: 640px) {
  .invite-row { flex-direction: column; }
}
</style>
