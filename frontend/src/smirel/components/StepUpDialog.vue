<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { api, getErrorMessage } from '../core/api'
import { settleStepUp, STEP_UP_VERIFY_PATH, stepUpState } from '../core/step-up'

const router = useRouter()
const { t } = useI18n()
const code = ref('')
const error = ref('')
const verifying = ref(false)
const input = ref<HTMLInputElement | null>(null)

watch(() => stepUpState.open, async (open) => {
  if (!open) return
  code.value = ''
  error.value = ''
  verifying.value = false
  await nextTick()
  input.value?.focus()
})

function onInput(event: Event) {
  const target = event.target as HTMLInputElement
  code.value = target.value.replace(/\D/g, '').slice(0, 6)
  target.value = code.value
  if (code.value.length === 6) void verify()
}

async function verify() {
  if (verifying.value || code.value.length !== 6) return
  verifying.value = true
  error.value = ''
  try {
    await api.post(STEP_UP_VERIFY_PATH, { code: code.value })
    settleStepUp(true)
  } catch (caught) {
    error.value = getErrorMessage(caught)
    code.value = ''
    await nextTick()
    input.value?.focus()
  } finally {
    verifying.value = false
  }
}

function cancel() {
  if (verifying.value) return
  settleStepUp(false)
}

function goEnroll() {
  settleStepUp(false)
  void router.push('/profile')
}
</script>

<template>
  <Teleport to="body">
    <div v-if="stepUpState.open" class="step-up-backdrop" role="presentation" @click.self="cancel" @keydown.esc="cancel">
      <section class="step-up-dialog" role="dialog" aria-modal="true" aria-labelledby="step-up-title">
        <div class="step-up-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24"><path d="M12 3.2 5.2 6v5.1c0 4.5 2.6 7.8 6.8 9.7 4.2-1.9 6.8-5.2 6.8-9.7V6L12 3.2Z" /><path d="m9.3 12.1 1.8 1.8 3.8-4" /></svg>
        </div>

        <template v-if="stepUpState.mode === 'enroll'">
          <h3 id="step-up-title">{{ t('security.stepUp.enrollTitle') }}</h3>
          <p>{{ t('security.stepUp.enrollLead') }}</p>
          <div class="step-up-actions">
            <button type="button" class="step-up-button secondary" @click="cancel">{{ t('security.common.cancel') }}</button>
            <button type="button" class="step-up-button primary" @click="goEnroll">{{ t('security.stepUp.goEnroll') }}</button>
          </div>
        </template>

        <template v-else>
          <h3 id="step-up-title">{{ t('security.stepUp.verifyTitle') }}</h3>
          <p>{{ t('security.stepUp.verifyLead') }}</p>
          <label class="step-up-field">
            <span>{{ t('security.common.codeLabel') }}</span>
            <input
              ref="input"
              :value="code"
              inputmode="numeric"
              autocomplete="one-time-code"
              maxlength="6"
              placeholder="000000"
              :aria-label="t('security.stepUp.codeAria')"
              :disabled="verifying"
              @input="onInput"
              @keydown.enter="verify"
              @keydown.esc="cancel"
            />
          </label>
          <p v-if="error" class="step-up-error" role="alert">{{ error }}</p>
          <div class="step-up-actions">
            <button type="button" class="step-up-button secondary" :disabled="verifying" @click="cancel">{{ t('security.common.cancel') }}</button>
            <button type="button" class="step-up-button primary" :disabled="verifying || code.length !== 6" @click="verify">
              {{ verifying ? t('security.common.verifying') : t('security.stepUp.submit') }}
            </button>
          </div>
        </template>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.step-up-backdrop {
  --su-bg: #11151a;
  --su-border: #2a313a;
  --su-text: #eef2f6;
  --su-muted: #8b94a0;
  --su-input: #0c1015;
  --su-accent: #f2f4f6;
  --su-accent-text: #111318;
  position: fixed;
  inset: 0;
  z-index: 2000;
  padding: 16px;
  background: rgba(3, 5, 8, .72);
  backdrop-filter: blur(6px);
  display: grid;
  place-items: center;
}

/* Whole selector inside :global() — `:global(html) .x` compiles to plain `html`. */
:global(html[data-theme='light'] .step-up-backdrop) {
  --su-bg: #ffffff;
  --su-border: #dce3e9;
  --su-text: #1f2832;
  --su-muted: #687480;
  --su-input: #ffffff;
  --su-accent: #1f2832;
  --su-accent-text: #ffffff;
  background: rgba(30, 40, 50, .28);
}

.step-up-dialog {
  width: min(420px, 100%);
  padding: 24px;
  border: 1px solid var(--su-border);
  border-radius: 13px;
  background: var(--su-bg);
  color: var(--su-text);
  box-shadow: 0 28px 80px rgba(0, 0, 0, .35);
}

.step-up-icon {
  width: 38px;
  height: 38px;
  border: 1px solid var(--su-border);
  border-radius: 10px;
  display: grid;
  place-items: center;
}

.step-up-icon svg {
  width: 20px;
  height: 20px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.step-up-dialog h3 {
  margin: 16px 0 0;
  font-size: 1.06rem;
}

.step-up-dialog > p {
  margin: 8px 0 0;
  color: var(--su-muted);
  font-size: .78rem;
  line-height: 1.65;
}

.step-up-field {
  margin-top: 18px;
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.step-up-field span {
  color: var(--su-muted);
  font-size: .73rem;
  font-weight: 590;
}

.step-up-field input {
  height: 46px;
  padding: 0 12px;
  border: 1px solid var(--su-border);
  border-radius: 8px;
  outline: none;
  background: var(--su-input);
  color: var(--su-text);
  font: 600 1.25rem/1 ui-monospace, SFMono-Regular, Menlo, monospace;
  letter-spacing: .4em;
  text-align: center;
}

.step-up-field input:focus {
  border-color: #3d7eab;
  box-shadow: 0 0 0 3px rgba(69, 151, 209, .12);
}

.step-up-error {
  margin: 12px 0 0;
  padding: 9px 11px;
  border: 1px solid rgba(225, 108, 115, .35);
  border-radius: 8px;
  background: rgba(225, 108, 115, .08);
  color: #e0868d;
  font-size: .74rem;
}

.step-up-actions {
  margin-top: 20px;
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.step-up-button {
  min-height: 38px;
  padding: 0 14px;
  border: 1px solid var(--su-border);
  border-radius: 8px;
  background: transparent;
  color: var(--su-text);
  font: inherit;
  font-size: .76rem;
  font-weight: 620;
  cursor: pointer;
}

.step-up-button.primary {
  border-color: transparent;
  background: var(--su-accent);
  color: var(--su-accent-text);
}

.step-up-button:disabled {
  opacity: .5;
  cursor: not-allowed;
}

@media (max-width: 480px) {
  .step-up-actions { flex-direction: column-reverse; }
  .step-up-button { width: 100%; }
}
</style>
