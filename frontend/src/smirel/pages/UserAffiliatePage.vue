<script setup lang="ts">
// User invite & rebate page: GET /user/aff, POST /user/aff/transfer.
// Hidden behind the public `affiliate_enabled` switch (off by default).
import { computed, onMounted, ref } from 'vue'
import { api, getErrorMessage } from '../core/api'
import { restoreSession } from '../core/session'
import { inviteLink } from '../core/referral'
import '../styles/console-table.css'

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
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('zh-CN')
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
    error.value = '复制失败，请手动选择复制'
  }
}

async function transfer(): Promise<void> {
  if (!detail.value || detail.value.aff_quota <= 0) return
  if (!window.confirm(`将可用返利 ${money(detail.value.aff_quota)} 全部转入账户余额？`)) return
  transferring.value = true
  error.value = ''
  try {
    const { data } = await api.post<{ transferred_quota: number; balance: number }>('/user/aff/transfer')
    notice.value = `已转入 ${money(data.transferred_quota)}，当前余额 ${money(data.balance)}`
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
        <h1>邀请返利</h1>
        <p v-if="detail">分享你的邀请链接，好友注册后每次充值，你都能获得 {{ detail.effective_rebate_rate_percent }}% 的返利，可随时转入余额使用。</p>
        <p v-else>分享邀请链接，好友充值后获得返利。</p>
      </div>
    </header>

    <p v-if="error" class="ct-error" role="alert">{{ error }}</p>
    <p v-else-if="notice" class="ct-notice" role="status">{{ notice }}</p>

    <p v-if="enabled === false" class="ct-panel ct-empty">邀请返利暂未开放</p>

    <template v-if="detail">
      <div class="ct-panel invite-card">
        <div class="ct-field">
          <span>我的邀请链接</span>
          <div class="invite-row">
            <input :value="link" type="text" readonly @focus="($event.target as HTMLInputElement).select()" />
            <button type="button" class="ct-button primary" @click="copy(link, '邀请链接已复制')">复制链接</button>
          </div>
          <small>邀请码 <b class="mono">{{ detail.aff_code }}</b> · <button type="button" class="link-button" @click="copy(detail.aff_code, '邀请码已复制')">复制邀请码</button></small>
        </div>
      </div>

      <div class="ct-stats">
        <div class="ct-stat"><span>已邀请</span><strong>{{ detail.aff_count }}</strong><small>人</small></div>
        <div class="ct-stat"><span>可转余额</span><strong>{{ money(detail.aff_quota) }}</strong>
          <small><button type="button" class="ct-button small" :disabled="transferring || detail.aff_quota <= 0" @click="transfer">{{ transferring ? '转入中…' : '转入余额' }}</button></small>
        </div>
        <div class="ct-stat"><span>冻结中</span><strong>{{ money(detail.aff_frozen_quota) }}</strong><small>到期后自动转为可用</small></div>
        <div class="ct-stat"><span>累计返利</span><strong>{{ money(detail.aff_history_quota) }}</strong></div>
      </div>

      <div class="ct-table-wrap">
        <table class="ct-table invitees-table">
          <thead>
            <tr><th>好友</th><th>注册时间</th><th class="num">为你带来的返利</th></tr>
          </thead>
          <tbody>
            <tr v-for="invitee in detail.invitees" :key="invitee.user_id">
              <td>{{ invitee.email || invitee.username || `用户 #${invitee.user_id}` }}</td>
              <td class="mono">{{ formatDate(invitee.created_at) }}</td>
              <td class="num mono">{{ money(invitee.total_rebate) }}</td>
            </tr>
            <tr v-if="!detail.invitees?.length">
              <td colspan="3" class="ct-empty">还没有好友通过你的链接注册</td>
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
