<script setup lang="ts">
// Connects an upstream account through the provider's OAuth sign-in, or
// re-authorizes an existing OAuth account when `account` is passed.
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import UiDialog from './ui/UiDialog.vue'
import { api, getErrorMessage } from '../core/api'
import {
  OAUTH_PROVIDERS,
  buildCredentials,
  buildExtra,
  exchangeCode,
  generateAuthUrl,
  oauthProvider,
  tokenEmail,
  type AuthSession,
  type GeminiOAuthType,
  type OAuthProviderId,
} from '../core/upstream-oauth'
import '../styles/console-table.css'

export interface ReauthAccount {
  id: number
  name: string
  platform: string
  type: string
  proxy_id?: number | null
  credentials?: Record<string, unknown> | null
}

const props = defineProps<{ show: boolean; account?: ReauthAccount | null; initialProvider?: OAuthProviderId | null }>()
const emit = defineEmits<{ close: []; done: [] }>()
const { t } = useI18n()

type Option = { id: number; name?: string; platform?: string; status?: string }

const reauth = computed(() => Boolean(props.account))
const providerId = ref<OAuthProviderId>('claude')
const provider = computed(() => oauthProvider(providerId.value))
const name = ref('')
const notes = ref('')
const concurrency = ref(3)
const priority = ref(10)
const proxyId = ref<number | null>(null)
const groupIds = ref<number[]>([])
const groups = ref<Option[]>([])
const proxies = ref<Option[]>([])
const geminiType = ref<GeminiOAuthType>('code_assist')
const geminiProjectId = ref('')
const session = ref<AuthSession | null>(null)
const callback = ref('')
const generating = ref(false)
const finishing = ref(false)
const error = ref('')
const copied = ref(false)

const canGenerate = computed(() => !generating.value && !finishing.value)
const canFinish = computed(() => Boolean(session.value && callback.value.trim()) && !finishing.value)

function reset(): void {
  providerId.value = props.initialProvider || 'claude'
  name.value = ''
  notes.value = ''
  concurrency.value = 3
  priority.value = 10
  proxyId.value = props.account?.proxy_id ?? null
  groupIds.value = []
  geminiType.value = props.account?.credentials?.oauth_type === 'google_one' || props.account?.credentials?.oauth_type === 'ai_studio'
    ? props.account.credentials.oauth_type as GeminiOAuthType
    : 'code_assist'
  geminiProjectId.value = ''
  session.value = null
  callback.value = ''
  error.value = ''
  copied.value = false
}

async function loadOptions(): Promise<void> {
  const [proxyList] = await Promise.all([
    api.get<Option[]>('/admin/proxies/all').then((res) => res.data).catch(() => [] as Option[]),
    reauth.value ? Promise.resolve() : loadGroups(),
  ])
  proxies.value = Array.isArray(proxyList) ? proxyList : []
}

async function loadGroups(): Promise<void> {
  const platform = provider.value.platform
  try {
    const { data } = await api.get<Option[]>('/admin/groups/all', { params: { platform } })
    groups.value = (Array.isArray(data) ? data : []).filter((group) => String(group.platform || '').toLowerCase() === platform)
  } catch {
    groups.value = []
  }
  groupIds.value = groupIds.value.filter((id) => groups.value.some((group) => group.id === id))
}

function selectProvider(id: OAuthProviderId): void {
  if (id === providerId.value) return
  const samePlatform = oauthProvider(id).platform === provider.value.platform
  providerId.value = id
  session.value = null
  callback.value = ''
  error.value = ''
  if (!samePlatform) {
    groupIds.value = []
    void loadGroups()
  }
}

function toggleGroup(id: number): void {
  groupIds.value = groupIds.value.includes(id) ? groupIds.value.filter((item) => item !== id) : [...groupIds.value, id]
}

async function generate(): Promise<void> {
  generating.value = true
  error.value = ''
  callback.value = ''
  copied.value = false
  try {
    session.value = await generateAuthUrl(providerId.value, {
      proxyId: proxyId.value,
      geminiType: geminiType.value,
      geminiProjectId: geminiProjectId.value,
    })
    if (!session.value.authUrl) throw new Error(t('upstreamOAuth.errors.noUrl'))
  } catch (caught) {
    session.value = null
    error.value = getErrorMessage(caught)
  } finally {
    generating.value = false
  }
}

async function copyLink(): Promise<void> {
  if (!session.value) return
  try {
    await navigator.clipboard.writeText(session.value.authUrl)
    copied.value = true
  } catch {
    copied.value = false
  }
}

// Keep the account's non-secret settings (model mapping, base URL, …) when
// swapping in new tokens; secrets come back masked, so never resend them.
function preservedCredentials(): Record<string, unknown> {
  const existing = props.account?.credentials || {}
  return Object.fromEntries(Object.entries(existing).filter(([key]) => !/token|secret|key|password|cookie/i.test(key)))
}

async function finish(): Promise<void> {
  if (!session.value) return
  finishing.value = true
  error.value = ''
  try {
    const token = await exchangeCode(providerId.value, {
      session: session.value,
      callback: callback.value,
      proxyId: proxyId.value,
      geminiType: geminiType.value,
    })
    const credentials = buildCredentials(providerId.value, token)
    const extra = buildExtra(providerId.value, token)
    if (props.account) {
      await api.post(`/admin/accounts/${props.account.id}/apply-oauth-credentials`, {
        type: provider.value.accountType,
        credentials: { ...preservedCredentials(), ...credentials },
        extra,
      })
    } else {
      await api.post('/admin/accounts', {
        name: name.value.trim() || tokenEmail(token) || t(`upstreamOAuth.providers.${providerId.value}.name`),
        notes: notes.value.trim() || undefined,
        platform: provider.value.platform,
        type: provider.value.accountType,
        credentials,
        extra,
        proxy_id: proxyId.value || undefined,
        concurrency: Math.max(1, Math.round(Number(concurrency.value) || 1)),
        priority: Math.max(0, Math.round(Number(priority.value) || 0)),
        group_ids: groupIds.value,
      })
    }
    emit('done')
    emit('close')
  } catch (caught) {
    const message = caught instanceof Error ? caught.message : ''
    error.value = message === 'missing_code'
      ? t('upstreamOAuth.errors.noCode')
      : message === 'missing_state'
        ? t('upstreamOAuth.errors.noState')
        : getErrorMessage(caught)
  } finally {
    finishing.value = false
  }
}

function close(): void {
  if (finishing.value) return
  emit('close')
}

watch(() => props.show, (visible) => {
  if (!visible) return
  reset()
  void loadOptions()
})
</script>

<template>
  <Teleport to="body">
    <UiDialog :open="show" class="ct-overlay modal" @close="close">
      <section class="ct-modal oauth-modal" role="dialog" aria-modal="true" aria-labelledby="oauth-modal-title">
        <header>
          <div>
            <span class="ct-eyebrow"><i></i><span>OAUTH</span></span>
            <h2 id="oauth-modal-title">{{ account ? t('upstreamOAuth.reauthTitle', { name: account.name }) : t('upstreamOAuth.title') }}</h2>
          </div>
          <button type="button" class="ct-button" :disabled="finishing" @click="close">{{ t('common.close') }}</button>
        </header>

        <p class="ct-muted oauth-lead">{{ account ? t('upstreamOAuth.reauthLead') : t('upstreamOAuth.lead') }}</p>

        <div v-if="!account" class="oauth-providers" role="radiogroup" :aria-label="t('upstreamOAuth.provider')">
          <button
            v-for="item in OAUTH_PROVIDERS"
            :key="item.id"
            type="button"
            role="radio"
            class="oauth-provider"
            :class="{ active: providerId === item.id }"
            :aria-checked="providerId === item.id"
            @click="selectProvider(item.id)"
          >
            <strong>{{ t(`upstreamOAuth.providers.${item.id}.name`) }}</strong>
            <small>{{ t(`upstreamOAuth.providers.${item.id}.hint`) }}</small>
          </button>
        </div>
        <p v-else class="oauth-current">
          <strong>{{ t(`upstreamOAuth.providers.${providerId}.name`) }}</strong>
          <small>{{ t(`upstreamOAuth.providers.${providerId}.hint`) }}</small>
        </p>

        <div class="ct-form">
          <label v-if="!account" class="ct-field ct-field--full">
            <span>{{ t('upstreamOAuth.name') }}</span>
            <input v-model="name" type="text" maxlength="100" :placeholder="t('upstreamOAuth.namePlaceholder')" />
          </label>
          <template v-if="providerId === 'gemini'">
            <label class="ct-field">
              <span>{{ t('upstreamOAuth.gemini.type') }}</span>
              <select v-model="geminiType" :disabled="Boolean(session)">
                <option value="code_assist">{{ t('upstreamOAuth.gemini.codeAssist') }}</option>
                <option value="google_one">{{ t('upstreamOAuth.gemini.googleOne') }}</option>
                <option value="ai_studio">{{ t('upstreamOAuth.gemini.aiStudio') }}</option>
              </select>
            </label>
            <label class="ct-field">
              <span>{{ t('upstreamOAuth.gemini.projectId') }}</span>
              <input v-model="geminiProjectId" type="text" :disabled="Boolean(session) || geminiType !== 'code_assist'" :placeholder="t('upstreamOAuth.gemini.projectIdPlaceholder')" />
            </label>
          </template>
          <label class="ct-field">
            <span>{{ t('upstreamOAuth.proxy') }}</span>
            <select v-model="proxyId" :disabled="Boolean(session)">
              <option :value="null">{{ t('upstreamOAuth.noProxy') }}</option>
              <option v-for="proxy in proxies" :key="proxy.id" :value="proxy.id">{{ proxy.name || `#${proxy.id}` }}</option>
            </select>
            <small>{{ t('upstreamOAuth.proxyHint') }}</small>
          </label>
          <template v-if="!account">
            <label class="ct-field">
              <span>{{ t('upstreamOAuth.concurrency') }}</span>
              <input v-model.number="concurrency" type="number" min="1" step="1" />
            </label>
            <label class="ct-field">
              <span>{{ t('upstreamOAuth.priority') }}</span>
              <input v-model.number="priority" type="number" min="0" step="1" />
              <small>{{ t('upstreamOAuth.priorityHint') }}</small>
            </label>
            <div class="ct-field ct-field--full">
              <span>{{ t('upstreamOAuth.groups') }}</span>
              <div v-if="groups.length" class="oauth-groups">
                <button
                  v-for="group in groups"
                  :key="group.id"
                  type="button"
                  class="ct-button small"
                  :class="{ primary: groupIds.includes(group.id) }"
                  :aria-pressed="groupIds.includes(group.id)"
                  @click="toggleGroup(group.id)"
                >{{ group.name || `#${group.id}` }}</button>
              </div>
              <small v-else>{{ t('upstreamOAuth.noGroups') }}</small>
              <small v-if="groups.length && !groupIds.length" class="oauth-warn">{{ t('upstreamOAuth.noGroupSelected') }}</small>
            </div>
            <label class="ct-field ct-field--full">
              <span>{{ t('upstreamOAuth.notes') }}</span>
              <input v-model="notes" type="text" maxlength="500" />
            </label>
          </template>
        </div>

        <ol class="oauth-steps">
          <li>
            <div class="oauth-step-head">
              <strong>{{ t('upstreamOAuth.step1') }}</strong>
              <button type="button" class="ct-button small" :class="{ primary: !session }" :disabled="!canGenerate" @click="generate">
                {{ generating ? t('upstreamOAuth.generating') : session ? t('upstreamOAuth.regenerate') : t('upstreamOAuth.generate') }}
              </button>
            </div>
            <template v-if="session">
              <code class="oauth-url">{{ session.authUrl }}</code>
              <div class="ct-row-actions">
                <a class="ct-button small primary" :href="session.authUrl" target="_blank" rel="noopener noreferrer">{{ t('upstreamOAuth.open') }}</a>
                <button type="button" class="ct-button small" @click="copyLink">{{ copied ? t('upstreamOAuth.copied') : t('upstreamOAuth.copy') }}</button>
              </div>
            </template>
          </li>
          <li>
            <label class="ct-field">
              <strong>{{ t('upstreamOAuth.step2') }}</strong>
              <small>{{ t(`upstreamOAuth.providers.${providerId}.callback`) }}</small>
              <textarea v-model="callback" rows="3" :disabled="!session" :placeholder="t('upstreamOAuth.callbackPlaceholder')" :aria-label="t('upstreamOAuth.step2')"></textarea>
            </label>
          </li>
        </ol>

        <p v-if="error" class="ct-error" role="alert">{{ error }}</p>

        <div class="ct-form-actions">
          <button type="button" class="ct-button" :disabled="finishing" @click="close">{{ t('common.cancel') }}</button>
          <button type="button" class="ct-button primary" :disabled="!canFinish" @click="finish">
            {{ finishing ? t('upstreamOAuth.finishing') : account ? t('upstreamOAuth.finishReauth') : t('upstreamOAuth.finishCreate') }}
          </button>
        </div>
      </section>
    </UiDialog>
  </Teleport>
</template>

<style scoped>
.oauth-modal { width: min(640px, 100%); }
.oauth-lead { margin-top: 10px; line-height: 1.6; }
.oauth-providers { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin-top: 16px; }
.oauth-provider { display: flex; flex-direction: column; gap: 4px; padding: 10px 12px; border: 1px solid var(--ct-border); border-radius: 10px; background: transparent; color: var(--ct-text); font: inherit; text-align: left; cursor: pointer; }
.oauth-provider strong { font-size: .8rem; }
.oauth-provider small, .oauth-current small { color: var(--ct-muted); font-size: .7rem; line-height: 1.45; }
.oauth-provider.active { border-color: var(--ct-accent); box-shadow: inset 0 0 0 1px var(--ct-accent); }
.oauth-current { display: flex; flex-direction: column; gap: 4px; margin: 16px 0 0; }
.oauth-groups { display: flex; flex-wrap: wrap; gap: 6px; }
.oauth-warn { color: #d9a648; }
.oauth-steps { display: grid; gap: 14px; margin: 18px 0 0; padding: 14px 14px 14px 32px; border: 1px solid var(--ct-border); border-radius: 12px; }
.oauth-steps li { display: grid; gap: 8px; font-size: .78rem; }
.oauth-step-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.oauth-url { display: block; max-height: 72px; overflow: auto; padding: 8px 10px; border-radius: 8px; background: rgba(127, 127, 127, .08); font-size: .7rem; word-break: break-all; }
.oauth-steps textarea { width: 100%; box-sizing: border-box; padding: 8px 10px; border: 1px solid var(--ct-border-strong); border-radius: 8px; background: transparent; color: var(--ct-text); font: inherit; font-size: .75rem; resize: vertical; }
.oauth-steps small { color: var(--ct-muted); font-size: .72rem; line-height: 1.5; }
@media (max-width: 640px) { .oauth-providers { grid-template-columns: 1fr 1fr; } }
</style>
