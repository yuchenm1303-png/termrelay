<script setup lang="ts">
import QRCode from 'qrcode'
import { computed, onMounted, ref } from 'vue'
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
    pushNotification({ title: '两步验证已启用', message: '之后执行敏感操作时会要求输入动态验证码。', tone: 'success' })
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
    pushNotification({ title: '两步验证已关闭', message: '如管理员开启了敏感操作二次验证，相关操作将无法执行。', tone: 'info' })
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
        <h3>两步验证（TOTP）</h3>
        <p>绑定 Google Authenticator、1Password 等验证器 App。管理员开启「敏感操作二次验证」后，修改余额、支付配置、退款等操作需要输入动态码。</p>
      </div>
      <span v-if="status" class="totp-badge" :class="{ on: status.enabled }">{{ status.enabled ? '已启用' : '未启用' }}</span>
    </header>

    <p v-if="loading" class="totp-muted">正在读取两步验证状态…</p>
    <p v-else-if="loadError" class="totp-error" role="alert">{{ loadError }}</p>

    <template v-else-if="status">
      <p v-if="!status.feature_enabled && !status.enabled" class="totp-muted">
        站点尚未开放 TOTP 两步验证。管理员可在「系统设置 → 安全」中开启后再来绑定。
      </p>

      <template v-else-if="stage === 'idle'">
        <p v-if="status.enabled" class="totp-muted">已启用<span v-if="enabledSince">，启用于 {{ enabledSince }}</span>。</p>
        <footer class="totp-footer">
          <button v-if="!status.enabled" type="button" class="totp-button primary" @click="beginIdentify('identify-enable')">启用两步验证</button>
          <button v-else type="button" class="totp-button danger" @click="beginIdentify('identify-disable')">关闭两步验证</button>
        </footer>
      </template>

      <template v-else-if="stage === 'identify-enable' || stage === 'identify-disable'">
        <p class="totp-muted">{{ stage === 'identify-enable' ? '先确认是你本人操作。' : '关闭两步验证前需要确认身份。' }}</p>
        <div class="totp-fields">
          <label v-if="method === 'password'" class="totp-field">
            <span>当前登录密码</span>
            <input v-model="password" type="password" autocomplete="current-password" placeholder="输入当前密码"
              @keydown.enter="stage === 'identify-enable' ? startSetup() : confirmDisable()" />
          </label>
          <label v-else class="totp-field">
            <span>邮箱验证码</span>
            <div class="totp-inline">
              <input v-model="emailCode" inputmode="numeric" autocomplete="one-time-code" placeholder="输入邮件中的验证码"
                @keydown.enter="stage === 'identify-enable' ? startSetup() : confirmDisable()" />
              <button type="button" class="totp-button" :disabled="sendingCode" @click="sendEmailCode">
                {{ sendingCode ? '发送中…' : codeSent ? '重新发送' : '发送验证码' }}
              </button>
            </div>
          </label>
        </div>
        <p v-if="error" class="totp-error" role="alert">{{ error }}</p>
        <footer class="totp-footer">
          <button type="button" class="totp-button" :disabled="busy" @click="reset">取消</button>
          <button v-if="stage === 'identify-enable'" type="button" class="totp-button primary" :disabled="busy || !identityReady" @click="startSetup">
            {{ busy ? '处理中…' : '下一步' }}
          </button>
          <button v-else type="button" class="totp-button danger" :disabled="busy || !identityReady" @click="confirmDisable">
            {{ busy ? '处理中…' : '确认关闭' }}
          </button>
        </footer>
      </template>

      <template v-else-if="stage === 'scan' && setup">
        <div class="totp-scan">
          <img v-if="qrDataUrl" :src="qrDataUrl" alt="TOTP 绑定二维码" width="196" height="196" />
          <div class="totp-scan-copy">
            <p>1. 用验证器 App 扫描二维码；无法扫码时手动输入密钥：</p>
            <code class="totp-secret">{{ setup.secret }}</code>
            <p>2. 输入 App 显示的 6 位动态码完成绑定。</p>
            <label class="totp-field">
              <span>动态验证码</span>
              <input :value="totpCode" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000"
                class="totp-code" @input="onCodeInput" @keydown.enter="confirmEnable" />
            </label>
          </div>
        </div>
        <p v-if="error" class="totp-error" role="alert">{{ error }}</p>
        <footer class="totp-footer">
          <button type="button" class="totp-button" :disabled="busy" @click="reset">取消</button>
          <button type="button" class="totp-button primary" :disabled="busy || totpCode.length !== 6" @click="confirmEnable">
            {{ busy ? '验证中…' : '完成绑定' }}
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
