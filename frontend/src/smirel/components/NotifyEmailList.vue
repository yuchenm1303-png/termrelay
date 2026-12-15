<script setup lang="ts">
// Extra addresses for balance alerts (backend: /user/notify-email/*). Each
// one is verified with an emailed code before it is added; every change
// returns the updated profile, which is passed back to the page.
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { api, getErrorMessage } from '../core/api'

export interface NotifyEmailEntry {
  email: string
  disabled: boolean
  verified: boolean
}

const MAX_EMAILS = 3
const props = defineProps<{ entries: NotifyEmailEntry[] | null | undefined; primaryEmail: string }>()
const emit = defineEmits<{ updated: [profile: Record<string, unknown>] }>()
const { t } = useI18n()

const adding = ref(false)
const email = ref('')
const code = ref('')
const codeSentTo = ref('')
const busy = ref('')
const error = ref('')
const notice = ref('')

const list = computed(() => props.entries || [])
const full = computed(() => list.value.length >= MAX_EMAILS)

function normalized(value: string): string {
  return value.trim().toLowerCase()
}

function resetForm(): void {
  adding.value = false
  email.value = ''
  code.value = ''
  codeSentTo.value = ''
  error.value = ''
}

async function call(key: string, action: () => Promise<void>): Promise<void> {
  if (busy.value) return
  busy.value = key
  error.value = ''
  notice.value = ''
  try {
    await action()
  } catch (caught) {
    error.value = getErrorMessage(caught)
  } finally {
    busy.value = ''
  }
}

function sendCode(target = email.value): Promise<void> {
  return call('send', async () => {
    const address = target.trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      error.value = t('account.notifyEmails.invalid')
      return
    }
    if (normalized(address) === normalized(props.primaryEmail)) {
      error.value = t('account.notifyEmails.isPrimary')
      return
    }
    await api.post('/user/notify-email/send-code', { email: address })
    email.value = address
    codeSentTo.value = address
    code.value = ''
  })
}

function verify(): Promise<void> {
  return call('verify', async () => {
    const { data } = await api.post<Record<string, unknown>>('/user/notify-email/verify', { email: codeSentTo.value, code: code.value.trim() })
    const added = codeSentTo.value
    resetForm()
    notice.value = t('account.notifyEmails.added', { email: added })
    emit('updated', data)
  })
}

function verifyExisting(entry: NotifyEmailEntry): void {
  adding.value = true
  email.value = entry.email
  void sendCode(entry.email)
}

function toggle(entry: NotifyEmailEntry): Promise<void> {
  return call(`toggle:${entry.email}`, async () => {
    const { data } = await api.put<Record<string, unknown>>('/user/notify-email/toggle', { email: entry.email, disabled: !entry.disabled })
    emit('updated', data)
  })
}

function remove(entry: NotifyEmailEntry): Promise<void> {
  if (!window.confirm(t('account.notifyEmails.removeConfirm', { email: entry.email }))) return Promise.resolve()
  return call(`remove:${entry.email}`, async () => {
    const { data } = await api.delete<Record<string, unknown>>('/user/notify-email', { data: { email: entry.email } })
    emit('updated', data)
  })
}

function onCodeInput(event: Event): void {
  const target = event.target as HTMLInputElement
  code.value = target.value.replace(/\D/g, '').slice(0, 6)
  target.value = code.value
}
</script>

<template>
  <div class="notify-emails">
    <div class="notify-emails-head">
      <div>
        <strong>{{ t('account.notifyEmails.title') }}</strong>
        <span>{{ t('account.notifyEmails.lead', { max: MAX_EMAILS }) }}</span>
      </div>
      <button v-if="!adding && !full" type="button" class="ne-button" @click="adding = true">{{ t('account.notifyEmails.add') }}</button>
    </div>

    <ul v-if="list.length" class="notify-emails-list">
      <li v-for="entry in list" :key="entry.email" :class="{ off: entry.disabled }">
        <span class="notify-email-address">{{ entry.email }}</span>
        <span class="notify-email-state" :class="{ warn: !entry.verified }">
          {{ !entry.verified ? t('account.notifyEmails.unverified') : entry.disabled ? t('account.notifyEmails.paused') : t('account.notifyEmails.active') }}
        </span>
        <div class="notify-email-actions">
          <button v-if="!entry.verified" type="button" class="ne-link" :disabled="Boolean(busy)" @click="verifyExisting(entry)">{{ t('account.notifyEmails.verify') }}</button>
          <button v-else type="button" class="ne-link" :disabled="Boolean(busy)" @click="toggle(entry)">
            {{ entry.disabled ? t('account.notifyEmails.resume') : t('account.notifyEmails.pause') }}
          </button>
          <button type="button" class="ne-link danger" :disabled="Boolean(busy)" @click="remove(entry)">{{ t('account.notifyEmails.remove') }}</button>
        </div>
      </li>
    </ul>

    <form v-if="adding" class="notify-emails-form" @submit.prevent="codeSentTo ? verify() : sendCode()">
      <label class="ne-field">
        <span>{{ t('account.notifyEmails.email') }}</span>
        <input v-model="email" type="email" autocomplete="email" :readonly="Boolean(codeSentTo)" :placeholder="t('account.notifyEmails.emailPlaceholder')" />
      </label>
      <label v-if="codeSentTo" class="ne-field">
        <span>{{ t('account.notifyEmails.code') }}</span>
        <input :value="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000" @input="onCodeInput" />
        <small>{{ t('account.notifyEmails.codeSent', { email: codeSentTo }) }}</small>
      </label>
      <div class="notify-emails-form-actions">
        <button type="button" class="ne-link" :disabled="Boolean(busy)" @click="resetForm">{{ t('account.common.cancel') }}</button>
        <button v-if="codeSentTo" type="button" class="ne-link" :disabled="Boolean(busy)" @click="sendCode(codeSentTo)">{{ t('account.notifyEmails.resend') }}</button>
        <button v-if="!codeSentTo" type="submit" class="ne-button" :disabled="Boolean(busy) || !email.trim()">
          {{ busy === 'send' ? t('account.notifyEmails.sending') : t('account.notifyEmails.sendCode') }}
        </button>
        <button v-else type="submit" class="ne-button" :disabled="Boolean(busy) || code.length !== 6">
          {{ busy === 'verify' ? t('account.notifyEmails.verifying') : t('account.notifyEmails.confirm') }}
        </button>
      </div>
    </form>

    <p v-if="error" class="ne-error" role="alert">{{ error }}</p>
    <p v-else-if="notice" class="notify-emails-notice" role="status">{{ notice }}</p>
  </div>
</template>

<style scoped>
.notify-emails { margin-top: 16px; padding-top: 14px; border-top: 1px solid var(--account-border, #242a31); display: grid; gap: 12px; }
.notify-emails-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
.notify-emails-head > div { display: grid; gap: 4px; }
.notify-emails-head strong { font-size: .8rem; }
.notify-emails-head span { color: var(--account-muted, #858e99); font-size: .72rem; line-height: 1.5; }
.notify-emails-list { margin: 0; padding: 0; list-style: none; display: grid; gap: 6px; }
.notify-emails-list li { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 9px 11px; border: 1px solid var(--account-border, #242a31); border-radius: 8px; font-size: .76rem; }
.notify-emails-list li.off .notify-email-address { color: var(--account-muted, #858e99); }
.notify-email-address { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.notify-email-state { color: #43b98a; font-size: .7rem; }
.notify-email-state.warn { color: #d89614; }
.notify-email-actions { display: flex; gap: 10px; }
.ne-link { padding: 0; border: 0; background: none; color: #3b82c4; font: inherit; font-size: .72rem; font-weight: 600; cursor: pointer; }
.ne-link.danger { color: var(--account-danger, #ef858d); }
.ne-link:disabled, .ne-button:disabled { opacity: .5; cursor: not-allowed; }
.ne-button { flex: none; min-height: 32px; padding: 0 12px; border: 1px solid var(--account-border, #2b3038); border-radius: 7px; background: transparent; color: var(--account-text, #eef2f6); font: inherit; font-size: .72rem; font-weight: 620; cursor: pointer; }
.ne-field { display: flex; flex-direction: column; gap: 6px; }
.ne-field > span { color: var(--account-muted, #a8b0ba); font-size: .72rem; font-weight: 590; }
.ne-field input { width: 100%; height: 38px; padding: 0 11px; border: 1px solid var(--account-border, #282e36); border-radius: 8px; outline: none; background: var(--account-input, #0c1015); color: var(--account-text, #eef2f6); font: inherit; font-size: .8rem; }
.ne-field input:focus { border-color: #3d7eab; box-shadow: 0 0 0 3px rgba(69, 151, 209, .1); }
.ne-field input[readonly] { opacity: .7; }
.ne-field small { color: var(--account-muted, #858e99); font-size: .7rem; }
.ne-error { margin: 0; padding: 9px 11px; border: 1px solid rgba(225, 108, 115, .35); border-radius: 8px; background: rgba(225, 108, 115, .08); color: var(--account-danger, #ef858d); font-size: .73rem; }
.notify-emails-form { display: grid; gap: 10px; max-width: 420px; }
.notify-emails-form-actions { display: flex; justify-content: flex-end; align-items: center; gap: 12px; flex-wrap: wrap; }
.notify-emails-notice { margin: 0; color: #43b98a; font-size: .73rem; }
</style>
