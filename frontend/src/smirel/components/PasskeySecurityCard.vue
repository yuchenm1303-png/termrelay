<script setup lang="ts">
// Passkeys for the signed-in user (backend: /user/passkeys/*). Adding and
// removing one asks for the account password, as the backend requires.
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { getErrorMessage, previewMode } from '../core/api'
import { loadPublicFlags, publicFlags } from '../core/feature-flags'
import { pushNotification } from '../core/notifications'
import {
  PasskeyCancelledError,
  deletePasskey,
  listPasskeys,
  passkeysSupported,
  registerPasskey,
  renamePasskey,
  type PasskeySummary,
} from '../core/passkey'

type Mode = { kind: 'idle' } | { kind: 'add' } | { kind: 'rename'; id: number } | { kind: 'delete'; id: number }

const { t, locale } = useI18n()
const passkeys = ref<PasskeySummary[]>([])
const loading = ref(true)
const loadError = ref('')
const mode = ref<Mode>({ kind: 'idle' })
const name = ref('')
const password = ref('')
const busy = ref(false)
const error = ref('')
const supported = passkeysSupported()

// Existing passkeys stay manageable even after an administrator turns the feature off.
const visible = computed(() => publicFlags.passkey_enabled || passkeys.value.length > 0)
const canAdd = computed(() => publicFlags.passkey_enabled && supported)

function formatDate(value?: string | null): string {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(locale.value)
}

function defaultName(): string {
  const platform = typeof navigator !== 'undefined' ? (navigator.platform || '').trim() : ''
  return platform ? t('security.passkey.defaultName', { device: platform }) : t('security.passkey.defaultNamePlain')
}

async function load(): Promise<void> {
  loading.value = true
  loadError.value = ''
  try {
    if (previewMode) {
      passkeys.value = []
      return
    }
    await loadPublicFlags()
    passkeys.value = await listPasskeys()
  } catch (caught) {
    loadError.value = getErrorMessage(caught)
  } finally {
    loading.value = false
  }
}

function reset(): void {
  mode.value = { kind: 'idle' }
  name.value = ''
  password.value = ''
  error.value = ''
}

function startAdd(): void {
  reset()
  name.value = defaultName()
  mode.value = { kind: 'add' }
}

function startRename(item: PasskeySummary): void {
  reset()
  name.value = item.name
  mode.value = { kind: 'rename', id: item.id }
}

function startDelete(item: PasskeySummary): void {
  reset()
  mode.value = { kind: 'delete', id: item.id }
}

async function run(action: () => Promise<void>): Promise<void> {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await action()
  } catch (caught) {
    error.value = caught instanceof PasskeyCancelledError ? t('security.passkey.cancelled') : getErrorMessage(caught)
  } finally {
    busy.value = false
  }
}

function submitAdd(): Promise<void> {
  return run(async () => {
    const created = await registerPasskey(name.value.trim() || defaultName(), password.value)
    reset()
    await load()
    pushNotification({ title: t('security.passkey.addedTitle'), message: t('security.passkey.addedMessage', { name: created.name }), tone: 'success' })
  })
}

function submitRename(id: number): Promise<void> {
  return run(async () => {
    if (!name.value.trim()) {
      error.value = t('security.passkey.nameRequired')
      return
    }
    await renamePasskey(id, name.value.trim())
    reset()
    await load()
  })
}

function submitDelete(item: PasskeySummary): Promise<void> {
  return run(async () => {
    await deletePasskey(item.id, password.value)
    reset()
    await load()
    pushNotification({ title: t('security.passkey.removedTitle'), message: t('security.passkey.removedMessage', { name: item.name }), tone: 'info' })
  })
}

onMounted(load)
</script>

<template>
  <section v-if="loading || loadError || visible" class="account-card pk-card">
    <header class="pk-head">
      <div>
        <span class="pk-kicker">PASSKEYS</span>
        <h3>{{ t('security.passkey.title') }}</h3>
        <p>{{ t('security.passkey.lead') }}</p>
      </div>
      <button v-if="!loading && canAdd && mode.kind === 'idle'" type="button" class="pk-button primary" @click="startAdd">{{ t('security.passkey.add') }}</button>
    </header>

    <p v-if="loading" class="pk-muted">{{ t('security.passkey.loading') }}</p>
    <p v-else-if="loadError" class="pk-error" role="alert">{{ loadError }}</p>
    <template v-else>
      <p v-if="!publicFlags.passkey_enabled" class="pk-muted">{{ t('security.passkey.featureOff') }}</p>
      <p v-else-if="!supported" class="pk-muted">{{ t('security.passkey.unsupported') }}</p>

      <form v-if="mode.kind === 'add'" class="pk-form" @submit.prevent="submitAdd">
        <label class="pk-field">
          <span>{{ t('security.passkey.name') }}</span>
          <input v-model="name" type="text" maxlength="64" />
        </label>
        <label class="pk-field">
          <span>{{ t('security.passkey.password') }}</span>
          <input v-model="password" type="password" autocomplete="current-password" :placeholder="t('security.passkey.passwordPlaceholder')" />
        </label>
        <p v-if="error" class="pk-error" role="alert">{{ error }}</p>
        <footer class="pk-footer">
          <button type="button" class="pk-button" :disabled="busy" @click="reset">{{ t('security.common.cancel') }}</button>
          <button type="submit" class="pk-button primary" :disabled="busy || !password">{{ busy ? t('security.passkey.waiting') : t('security.passkey.create') }}</button>
        </footer>
      </form>

      <ul v-if="passkeys.length" class="pk-list">
        <li v-for="item in passkeys" :key="item.id">
          <div class="pk-row">
            <div class="pk-meta">
              <strong>{{ item.name }}</strong>
              <span>
                {{ t('security.passkey.createdOn', { date: formatDate(item.created_at) }) }}
                · {{ item.last_used_at ? t('security.passkey.lastUsed', { date: formatDate(item.last_used_at) }) : t('security.passkey.neverUsed') }}
                <template v-if="item.backup"> · {{ t('security.passkey.synced') }}</template>
              </span>
            </div>
            <div v-if="mode.kind === 'idle'" class="pk-actions">
              <button type="button" class="pk-button" @click="startRename(item)">{{ t('security.passkey.rename') }}</button>
              <button type="button" class="pk-button danger" @click="startDelete(item)">{{ t('security.passkey.remove') }}</button>
            </div>
          </div>
          <form v-if="mode.kind === 'rename' && mode.id === item.id" class="pk-form inline" @submit.prevent="submitRename(item.id)">
            <label class="pk-field">
              <span>{{ t('security.passkey.name') }}</span>
              <input v-model="name" type="text" maxlength="64" />
            </label>
            <p v-if="error" class="pk-error" role="alert">{{ error }}</p>
            <footer class="pk-footer">
              <button type="button" class="pk-button" :disabled="busy" @click="reset">{{ t('security.common.cancel') }}</button>
              <button type="submit" class="pk-button primary" :disabled="busy">{{ t('security.passkey.save') }}</button>
            </footer>
          </form>
          <form v-if="mode.kind === 'delete' && mode.id === item.id" class="pk-form inline" @submit.prevent="submitDelete(item)">
            <p class="pk-muted">{{ t('security.passkey.removeLead', { name: item.name }) }}</p>
            <label class="pk-field">
              <span>{{ t('security.passkey.password') }}</span>
              <input v-model="password" type="password" autocomplete="current-password" :placeholder="t('security.passkey.passwordPlaceholder')" />
            </label>
            <p v-if="error" class="pk-error" role="alert">{{ error }}</p>
            <footer class="pk-footer">
              <button type="button" class="pk-button" :disabled="busy" @click="reset">{{ t('security.common.cancel') }}</button>
              <button type="submit" class="pk-button danger" :disabled="busy || !password">{{ busy ? t('security.common.processing') : t('security.passkey.confirmRemove') }}</button>
            </footer>
          </form>
        </li>
      </ul>
      <p v-else-if="mode.kind !== 'add' && canAdd" class="pk-muted">{{ t('security.passkey.empty') }}</p>
    </template>
  </section>
</template>

<style scoped>
/* Same --account-* tokens as the TOTP card, so both themes are covered. */
.pk-card { grid-column: 1 / -1; min-width: 0; border-radius: 12px; padding: 22px; color: var(--account-text, #eef2f6); }
.pk-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
.pk-kicker { color: var(--account-subtle, #67717d); font-size: .63rem; font-weight: 700; letter-spacing: .12em; }
.pk-head h3 { margin: 6px 0 0; font-size: 1rem; }
.pk-head p { margin: 6px 0 0; color: var(--account-muted, #858e99); font-size: .74rem; line-height: 1.6; max-width: 620px; }
.pk-muted { margin: 14px 0 0; color: var(--account-muted, #858e99); font-size: .74rem; line-height: 1.6; }
.pk-error { margin: 0; padding: 9px 11px; border: 1px solid rgba(225, 108, 115, .35); border-radius: 8px; background: rgba(225, 108, 115, .08); color: var(--account-danger, #ef858d); font-size: .73rem; }
.pk-card > .pk-error { margin-top: 14px; }
.pk-form { margin-top: 14px; display: grid; gap: 12px; max-width: 420px; }
.pk-form.inline { margin: 12px 0 4px; }
.pk-form .pk-muted { margin: 0; }
.pk-field { display: flex; flex-direction: column; gap: 7px; }
.pk-field > span { color: var(--account-muted, #a8b0ba); font-size: .73rem; font-weight: 590; }
.pk-field input { width: 100%; height: 40px; padding: 0 11px; border: 1px solid var(--account-border, #282e36); border-radius: 8px; outline: none; background: var(--account-input, #0c1015); color: var(--account-text, #eef2f6); font: inherit; font-size: .8rem; }
.pk-field input:focus { border-color: #3d7eab; box-shadow: 0 0 0 3px rgba(69, 151, 209, .1); }
.pk-list { margin: 16px 0 0; padding: 0; list-style: none; display: grid; gap: 8px; }
.pk-list > li { padding: 12px 14px; border: 1px solid var(--account-border, #242a31); border-radius: 10px; }
.pk-row { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
.pk-meta { min-width: 0; display: grid; gap: 4px; }
.pk-meta strong { font-size: .82rem; overflow-wrap: anywhere; }
.pk-meta span { color: var(--account-muted, #858e99); font-size: .7rem; }
.pk-actions, .pk-footer { display: flex; gap: 8px; flex-wrap: wrap; }
.pk-footer { justify-content: flex-end; }
.pk-button { flex: none; min-height: 34px; padding: 0 13px; border: 1px solid var(--account-border, #2b3038); border-radius: 7px; background: transparent; color: var(--account-text, #eef2f6); font: inherit; font-size: .73rem; font-weight: 620; cursor: pointer; }
.pk-button.primary { border-color: transparent; background: var(--account-text, #eef2f6); color: var(--account-input, #0c1015); }
.pk-button.danger { border-color: rgba(225, 108, 115, .4); color: var(--account-danger, #ef858d); }
.pk-button:disabled { opacity: .5; cursor: not-allowed; }
@media (max-width: 640px) {
  .pk-head, .pk-row { flex-direction: column; align-items: stretch; }
}
</style>
