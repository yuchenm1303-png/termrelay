<script setup lang="ts">
import QRCode from 'qrcode'
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { api, getErrorMessage, previewMode } from '../core/api'
import { pushNotification } from '../core/notifications'

/**
 * TOTP two-factor enrollment for the signed-in user (backend: /user/totp/*).
 * Required before an administrator can pass step-up checks on sensitive
 * operations.
 */

type TotpStatus = { enabled: boolean; enabled_at?: number; feature_enabled: boolean }
type SetupResult = { secret: string; qr_code_url: string; setup_token: string; countdown: number }
type Stage = 'idle' | 'identify-enable' | 'scan' | 'identify-disable'

const { t } = useI18n()
const status = ref<TotpStatus | null>(null)
const loading = ref(true)
const loadError = ref('')
const stage = ref<Stage>('idle')
const method = ref<'email' | 'password'>('password')
const password = ref('')
const emailCode = ref('')
const sendingCode = ref(false)
const codeSent = ref(false)
const busy = ref(false)
const error = ref('')
const setup = ref<SetupResult | null>(null)
const qrDataUrl = ref('')
const totpCode = ref('')

const enabledSince = computed(() => {
  if (!status.value?.enabled_at) return ''
  return new Date(status.value.enabled_at * 1000).toLocaleDateString()
})

async function loadStatus() {
  loading.value = true
  loadError.value = ''
  try {
    if (previewMode) {
      status.value = { enabled: false, feature_enabled: true }
      return
    }
    const { data } = await api.get<TotpStatus>('/user/totp/status')
    status.value = data
  } catch (caught) {
    loadError.value = getErrorMessage(caught)
  } finally {
    loading.value = false
  }
}

function reset() {
  stage.value = 'idle'
  password.value = ''
  emailCode.value = ''
  codeSent.value = false
  error.value = ''
  setup.value = null
  qrDataUrl.value = ''
  totpCode.value = ''
}

async function beginIdentify(next: 'identify-enable' | 'identify-disable') {
  reset()
  error.value = ''
  try {
    const { data } = await api.get<{ method?: string }>('/user/totp/verification-method')
    method.value = data?.method === 'email' ? 'email' : 'password'
    stage.value = next
  } catch (caught) {
    error.value = getErrorMessage(caught)
  }
}

async function sendEmailCode() {
  if (sendingCode.value) return
  sendingCode.value = true
  error.value = ''
  try {
    await api.post('/user/totp/send-code')
    codeSent.value = true
  } catch (caught) {
    error.value = getErrorMessage(caught)
  } finally {
    sendingCode.value = false
  }
}

function identityPayload() {
  return method.value === 'email' ? { email_code: emailCode.value.trim() } : { password: password.value }
}

const identityReady = computed(() => method.value === 'email' ? emailCode.value.trim().length > 0 : password.value.length > 0)

async function startSetup() {
  if (busy.value || !identityReady.value) return
  busy.value = true
  error.value = ''
  try {
    const { data } = await api.post<SetupResult>('/user/totp/setup', identityPayload())
    setup.value = data
    qrDataUrl.value = await QRCode.toDataURL(data.qr_code_url, { margin: 1, width: 196 })
    password.value = ''
    emailCode.value = ''
    stage.value = 'scan'
  } catch (caught) {
    error.value = getErrorMessage(caught)
  } finally {
    busy.value = false
  }
}

function onCodeInput(event: Event) {
  const target = event.target as HTMLInputElement
  totpCode.value = target.value.replace(/\D/g, '').slice(0, 6)
  target.value = totpCode.value
}

async function confirmEnable() {
  if (busy.value || !setup.value || totpCode.value.length !== 6) return
  busy.value = true
  error.value = ''
  try {
    await api.post('/user/totp/enable', { totp_code: totpCode.value, setup_token: setup.value.setup_token })
    reset()
    await loadStatus()
    pushNotification({ title: t('security.totp.enabledTitle'), message: t('security.totp.enabledMessage'), tone: 'success' })
  } catch (caught) {
    error.value = getErrorMessage(caught)
    totpCode.value = ''
  } finally {
    busy.value = false
  }
}

async function confirmDisable() {
  if (busy.value || !identityReady.value) return
  busy.value = true
  error.value = ''
  try {
    await api.post('/user/totp/disable', identityPayload())
    reset()
    await loadStatus()
    pushNotification({ title: t('security.totp.disabledTitle'), message: t('security.totp.disabledMessage'), tone: 'info' })
  } catch (caught) {
    error.value = getErrorMessage(caught)
  } finally {
    busy.value = false
  }
}

onMounted(loadStatus)
</script>

<template>
  <section class="account-card totp-card">
    <header class="totp-head">
      <div>
        <span class="totp-kicker">TWO-FACTOR</span>
        <h3>{{ t('security.totp.title') }}</h3>
        <p>{{ t('security.totp.lead') }}</p>
      </div>
      <span v-if="status" class="totp-badge" :class="{ on: status.enabled }">{{ status.enabled ? t('security.totp.on') : t('security.totp.off') }}</span>
    </header>

    <p v-if="loading" class="totp-muted">{{ t('security.totp.loading') }}</p>
    <p v-else-if="loadError" class="totp-error" role="alert">{{ loadError }}</p>

    <template v-else-if="status">
      <p v-if="!status.feature_enabled && !status.enabled" class="totp-muted">
        {{ t('security.totp.unavailable') }}
      </p>

      <template v-else-if="stage === 'idle'">
        <p v-if="status.enabled" class="totp-muted">{{ enabledSince ? t('security.totp.enabledOn', { date: enabledSince }) : t('security.totp.enabled') }}</p>
        <footer class="totp-footer">
          <button v-if="!status.enabled" type="button" class="totp-button primary" @click="beginIdentify('identify-enable')">{{ t('security.totp.enable') }}</button>
          <button v-else type="button" class="totp-button danger" @click="beginIdentify('identify-disable')">{{ t('security.totp.disable') }}</button>
        </footer>
      </template>

      <template v-else-if="stage === 'identify-enable' || stage === 'identify-disable'">
        <p class="totp-muted">{{ stage === 'identify-enable' ? t('security.totp.identifyEnable') : t('security.totp.identifyDisable') }}</p>
        <div class="totp-fields">
          <label v-if="method === 'password'" class="totp-field">
            <span>{{ t('security.totp.password') }}</span>
            <input v-model="password" type="password" autocomplete="current-password" :placeholder="t('security.totp.passwordPlaceholder')"
              @keydown.enter="stage === 'identify-enable' ? startSetup() : confirmDisable()" />
          </label>
          <label v-else class="totp-field">
            <span>{{ t('security.totp.emailCode') }}</span>
            <div class="totp-inline">
              <input v-model="emailCode" inputmode="numeric" autocomplete="one-time-code" :placeholder="t('security.totp.emailCodePlaceholder')"
                @keydown.enter="stage === 'identify-enable' ? startSetup() : confirmDisable()" />
              <button type="button" class="totp-button" :disabled="sendingCode" @click="sendEmailCode">
                {{ sendingCode ? t('security.totp.sending') : codeSent ? t('security.totp.resend') : t('security.totp.send') }}
              </button>
            </div>
          </label>
        </div>
        <p v-if="error" class="totp-error" role="alert">{{ error }}</p>
        <footer class="totp-footer">
          <button type="button" class="totp-button" :disabled="busy" @click="reset">{{ t('security.common.cancel') }}</button>
          <button v-if="stage === 'identify-enable'" type="button" class="totp-button primary" :disabled="busy || !identityReady" @click="startSetup">
            {{ busy ? t('security.common.processing') : t('security.totp.next') }}
          </button>
          <button v-else type="button" class="totp-button danger" :disabled="busy || !identityReady" @click="confirmDisable">
            {{ busy ? t('security.common.processing') : t('security.totp.confirmDisable') }}
          </button>
        </footer>
      </template>

      <template v-else-if="stage === 'scan' && setup">
        <div class="totp-scan">
          <img v-if="qrDataUrl" :src="qrDataUrl" :alt="t('security.totp.qrAlt')" width="196" height="196" />
          <div class="totp-scan-copy">
            <p>{{ t('security.totp.scanStep') }}</p>
            <code class="totp-secret">{{ setup.secret }}</code>
            <p>{{ t('security.totp.codeStep') }}</p>
            <label class="totp-field">
              <span>{{ t('security.common.codeLabel') }}</span>
              <input :value="totpCode" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000"
                class="totp-code" @input="onCodeInput" @keydown.enter="confirmEnable" />
            </label>
          </div>
        </div>
        <p v-if="error" class="totp-error" role="alert">{{ error }}</p>
        <footer class="totp-footer">
          <button type="button" class="totp-button" :disabled="busy" @click="reset">{{ t('security.common.cancel') }}</button>
          <button type="button" class="totp-button primary" :disabled="busy || totpCode.length !== 6" @click="confirmEnable">
            {{ busy ? t('security.common.verifying') : t('security.totp.finish') }}
          </button>
        </footer>
      </template>
    </template>
  </section>
</template>

<style scoped>
/* Colours come from AccountSettingsPage's --account-* tokens, which the
 * account-settings light stylesheet remaps, so both themes are covered. */
.totp-card { grid-column: 1 / -1; min-width: 0; border-radius: 12px; padding: 22px; color: var(--account-text, #eef2f6); }
.totp-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
.totp-kicker { color: var(--account-subtle, #67717d); font-size: .63rem; font-weight: 700; letter-spacing: .12em; }
.totp-head h3 { margin: 6px 0 0; font-size: 1rem; }
.totp-head p { margin: 6px 0 0; color: var(--account-muted, #858e99); font-size: .74rem; line-height: 1.6; max-width: 620px; }
.totp-badge { flex: none; padding: 4px 10px; border: 1px solid var(--account-border, #242a31); border-radius: 999px; color: var(--account-muted, #858e99); font-size: .68rem; font-weight: 650; }
.totp-badge.on { border-color: rgba(67, 205, 152, .4); color: #43b98a; }
.totp-muted { margin: 14px 0 0; color: var(--account-muted, #858e99); font-size: .74rem; line-height: 1.6; }
.totp-error { margin: 14px 0 0; padding: 9px 11px; border: 1px solid rgba(225, 108, 115, .35); border-radius: 8px; background: rgba(225, 108, 115, .08); color: var(--account-danger, #ef858d); font-size: .73rem; }
.totp-fields { margin-top: 14px; display: grid; gap: 12px; max-width: 420px; }
.totp-field { display: flex; flex-direction: column; gap: 7px; }
.totp-field > span { color: var(--account-muted, #a8b0ba); font-size: .73rem; font-weight: 590; }
.totp-field input { width: 100%; height: 40px; padding: 0 11px; border: 1px solid var(--account-border, #282e36); border-radius: 8px; outline: none; background: var(--account-input, #0c1015); color: var(--account-text, #eef2f6); font: inherit; font-size: .8rem; }
.totp-field input:focus { border-color: #3d7eab; box-shadow: 0 0 0 3px rgba(69, 151, 209, .1); }
.totp-field input.totp-code { max-width: 200px; font: 600 1.1rem/1 ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: .35em; text-align: center; }
.totp-inline { display: flex; gap: 8px; }
.totp-inline input { flex: 1; min-width: 0; }
.totp-scan { margin-top: 16px; display: flex; gap: 20px; align-items: flex-start; }
.totp-scan img { flex: none; border-radius: 8px; background: #fff; padding: 6px; }
.totp-scan-copy { min-width: 0; display: grid; gap: 10px; }
.totp-scan-copy p { margin: 0; color: var(--account-muted, #858e99); font-size: .74rem; line-height: 1.55; }
.totp-secret { padding: 8px 10px; border: 1px dashed var(--account-border, #2b3038); border-radius: 8px; font: 600 .78rem ui-monospace, SFMono-Regular, Menlo, monospace; overflow-wrap: anywhere; user-select: all; }
.totp-footer { margin-top: 16px; display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
.totp-button { min-height: 36px; padding: 0 13px; border: 1px solid var(--account-border, #2b3038); border-radius: 7px; background: transparent; color: var(--account-text, #eef2f6); font: inherit; font-size: .73rem; font-weight: 620; cursor: pointer; }
.totp-button.primary { border-color: transparent; background: var(--account-text, #eef2f6); color: var(--account-input, #0c1015); }
.totp-button.danger { border-color: rgba(225, 108, 115, .4); color: var(--account-danger, #ef858d); }
.totp-button:disabled { opacity: .5; cursor: not-allowed; }
@media (max-width: 640px) {
  .totp-head { flex-direction: column; }
  .totp-scan { flex-direction: column; align-items: center; }
  .totp-scan-copy { width: 100%; }
  .totp-inline { flex-direction: column; }
}
</style>
