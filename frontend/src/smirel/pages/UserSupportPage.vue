<script setup lang="ts">
// Help & support (/support): a static guide plus the contact details and
// documentation link an administrator sets under Platform settings → General.
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { api } from '../core/api'
import { featureVisible } from '../core/feature-flags'
import '../styles/console-table.css'

const { t } = useI18n()

type SupportSettings = { contact_info?: string; doc_url?: string; api_base_url?: string }

const settings = ref<SupportSettings>({})
const copied = ref('')

onMounted(async () => {
  try {
    const { data } = await api.get<SupportSettings>('/settings/public')
    settings.value = data || {}
  } catch {
    settings.value = {}
  }
})

const contact = computed(() => String(settings.value.contact_info || '').trim())
const contactIsEmail = computed(() => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.value))
const docUrl = computed(() => {
  const value = String(settings.value.doc_url || '').trim()
  return /^https?:\/\//i.test(value) ? value : ''
})

// Gateway origin for API clients: the configured public URL without any
// /api/v1 suffix, falling back to the site the user is on.
const baseUrl = computed(() => {
  const configured = String(settings.value.api_base_url || '').trim().replace(/\/+$/, '').replace(/\/api\/v1$/, '')
  return configured || window.location.origin
})

const endpoints = computed(() => [
  { key: 'openai', value: `${baseUrl.value}/v1` },
  { key: 'anthropic', value: baseUrl.value },
  { key: 'gemini', value: `${baseUrl.value}/v1beta` },
])

const steps = computed(() => [
  { key: 'key', to: '/keys' },
  { key: 'model', to: featureVisible('model-catalog') ? '/model-plaza' : '' },
  { key: 'client', to: '' },
  { key: 'usage', to: '/usage' },
])

const faqKeys = ['unauthorized', 'rateLimit', 'balance', 'leaked', 'lookup', 'billing']

const links = [
  { key: 'announcements', to: '/announcements' },
  { key: 'keyUsage', to: '/key-usage' },
  { key: 'terms', to: '/legal/terms' },
  { key: 'privacy', to: '/legal/privacy' },
]

async function copy(value: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(value)
    copied.value = value
  } catch {
    copied.value = ''
  }
}
</script>

<template>
  <section class="workspace-page ct-page support-page">
    <header class="ct-heading">
      <div>
        <div class="ct-eyebrow"><i></i><span>SUPPORT</span></div>
        <h1>{{ t('helpCenter.title') }}</h1>
        <p>{{ t('helpCenter.lead') }}</p>
      </div>
    </header>

    <div class="support-grid">
      <section class="ct-panel">
        <h2>{{ t('helpCenter.contact.title') }}</h2>
        <template v-if="contact || docUrl">
          <dl class="support-contact">
            <template v-if="contact">
              <dt>{{ t('helpCenter.contact.contact') }}</dt>
              <dd>
                <a v-if="contactIsEmail" :href="`mailto:${contact}`">{{ contact }}</a>
                <span v-else>{{ contact }}</span>
              </dd>
            </template>
            <template v-if="docUrl">
              <dt>{{ t('helpCenter.contact.docs') }}</dt>
              <dd><a :href="docUrl" target="_blank" rel="noopener noreferrer">{{ docUrl }}</a></dd>
            </template>
          </dl>
        </template>
        <p v-else class="ct-muted">{{ t('helpCenter.contact.none') }}</p>
      </section>

      <section class="ct-panel">
        <h2>{{ t('helpCenter.endpoints.title') }}</h2>
        <p class="ct-muted">{{ t('helpCenter.endpoints.lead') }}</p>
        <ul class="support-endpoints">
          <li v-for="item in endpoints" :key="item.key">
            <span>{{ t(`helpCenter.endpoints.${item.key}`) }}</span>
            <code>{{ item.value }}</code>
            <button type="button" class="ct-button small" @click="copy(item.value)">{{ copied === item.value ? t('helpCenter.copied') : t('common.copy') }}</button>
          </li>
        </ul>
      </section>
    </div>

    <section class="ct-panel">
      <h2>{{ t('helpCenter.steps.title') }}</h2>
      <ol class="support-steps">
        <li v-for="(step, index) in steps" :key="step.key">
          <span class="support-step-index mono">{{ index + 1 }}</span>
          <div>
            <strong>{{ t(`helpCenter.steps.${step.key}.title`) }}</strong>
            <p>{{ t(`helpCenter.steps.${step.key}.text`) }}</p>
          </div>
          <RouterLink v-if="step.to" :to="step.to" class="ct-button small">{{ t('helpCenter.open') }}</RouterLink>
        </li>
      </ol>
    </section>

    <section class="ct-panel">
      <h2>{{ t('helpCenter.faq.title') }}</h2>
      <details v-for="key in faqKeys" :key="key" class="support-faq">
        <summary>{{ t(`helpCenter.faq.${key}.q`) }}</summary>
        <p>{{ t(`helpCenter.faq.${key}.a`) }}</p>
      </details>
    </section>

    <section class="ct-panel">
      <h2>{{ t('helpCenter.links.title') }}</h2>
      <div class="support-links">
        <RouterLink v-for="link in links" :key="link.key" :to="link.to" class="ct-button">{{ t(`helpCenter.links.${link.key}`) }}</RouterLink>
      </div>
    </section>
  </section>
</template>

<style scoped>
.support-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 14px; margin-bottom: 14px; }
.support-grid .ct-panel + .ct-panel { margin-top: 0; }
.support-contact { display: grid; grid-template-columns: max-content 1fr; gap: 10px 16px; margin: 0; font-size: .84rem; }
.support-contact dt { color: var(--ct-muted); font-weight: 600; }
.support-contact dd { margin: 0; overflow-wrap: anywhere; }
.support-contact a { color: var(--ct-accent); }
.support-endpoints { display: grid; gap: 8px; margin: 12px 0 0; padding: 0; list-style: none; }
.support-endpoints li { display: grid; grid-template-columns: 140px minmax(0, 1fr) auto; align-items: center; gap: 10px; font-size: .78rem; }
.support-endpoints span { color: var(--ct-muted); font-weight: 600; }
.support-endpoints code { padding: 6px 8px; border-radius: 6px; background: var(--ct-bg-soft); font-family: var(--ct-mono); overflow-wrap: anywhere; }
.support-steps { display: grid; gap: 12px; margin: 0; padding: 0; list-style: none; }
.support-steps li { display: grid; grid-template-columns: 28px minmax(0, 1fr) auto; align-items: center; gap: 12px; }
.support-step-index { display: inline-grid; place-items: center; width: 28px; height: 28px; border-radius: 50%; background: var(--ct-bg-soft); font-size: .78rem; font-weight: 700; }
.support-steps strong { font-size: .86rem; }
.support-steps p { margin: 4px 0 0; color: var(--ct-muted); font-size: .78rem; line-height: 1.55; }
.support-faq { border-top: 1px solid var(--ct-border); }
.support-faq:first-of-type { border-top: 0; }
.support-faq summary { padding: 12px 0; font-size: .84rem; font-weight: 600; cursor: pointer; }
.support-faq p { margin: 0 0 14px; color: var(--ct-muted); font-size: .8rem; line-height: 1.65; }
.support-links { display: flex; flex-wrap: wrap; gap: 8px; }
@media (max-width: 640px) {
  .support-endpoints li { grid-template-columns: minmax(0, 1fr) auto; }
  .support-endpoints span { grid-column: 1 / -1; }
  .support-steps li { grid-template-columns: 28px minmax(0, 1fr); }
  .support-steps .ct-button { grid-column: 2; justify-self: start; }
}
</style>
