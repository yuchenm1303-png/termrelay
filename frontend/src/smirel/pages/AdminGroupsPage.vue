<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import UiSelect from '../components/ui/UiSelect.vue'
import { computed, onMounted, reactive, ref } from 'vue'
import UiDialog from '../components/ui/UiDialog.vue'
import { api, getErrorMessage } from '../core/api'

const { t } = useI18n()

type DisplayIcon = 'auto' | 'claude' | 'openai' | 'gemini' | 'grok' | 'antigravity' | 'generic'
type ResolvedDisplayIcon = Exclude<DisplayIcon, 'auto'>
type ModelsListConfig = { enabled?: boolean; models?: string[]; display_icon?: DisplayIcon }
type GroupRow = {
  id: number; name: string; description?: string; platform: string; status: string
  rate_multiplier: number; subscription_type?: string; is_exclusive?: boolean
  models_list_config?: ModelsListConfig; account_count?: number; active_account_count?: number
}
type AccountRow = {
  id: number; name?: string; platform?: string; type?: string; status?: string; schedulable?: boolean
  group_ids?: number[]; credentials?: Record<string, unknown>; current_concurrency?: number; concurrency?: number
}
type ChannelRow = { id: number; name: string; description?: string; status: string; group_ids?: number[] }
type ListResponse<T> = { items?: T[]; total?: number }

const displayIconOptions = computed(() => [
  { label: t('groupsAdmin.icons.auto'), value: 'auto' },
  { label: 'Claude', value: 'claude' },
  { label: 'OpenAI', value: 'openai' },
  { label: 'Gemini', value: 'gemini' },
  { label: 'Grok', value: 'grok' },
  { label: 'Antigravity', value: 'antigravity' },
  { label: t('groupsAdmin.icons.generic'), value: 'generic' },
])

const loading = ref(false)
const busy = ref('')
const error = ref('')
const notice = ref('')
const groups = ref<GroupRow[]>([])
const accounts = ref<AccountRow[]>([])
const channels = ref<ChannelRow[]>([])
const search = ref('')
const platform = ref('')
const expandedId = ref<number | null>(null)
const modelCache = reactive<Record<number, string[]>>({})
const selectedModels = reactive<Record<number, string[]>>({})
const modelSearch = reactive<Record<number, string>>({})
const manualModelInput = reactive<Record<number, string>>({})
const selectedAccounts = reactive<Record<number, number[]>>({})
const showEditor = ref(false)
const editingId = ref<number | null>(null)
const form = reactive({ name: '', description: '', platform: 'openai', rate_multiplier: 1, subscription_type: 'standard', status: 'active', display_icon: 'auto' as DisplayIcon })

const visibleGroups = computed(() => {
  const q = search.value.trim().toLowerCase()
  return groups.value.filter((g) => {
    if (platform.value && g.platform !== platform.value) return false
    if (!q) return true
    return `${g.name} ${g.description || ''} ${g.platform} ${g.id}`.toLowerCase().includes(q)
  })
})
const activeCount = computed(() => groups.value.filter(g => g.status === 'active').length)
const configuredModelCount = computed(() => groups.value.reduce((sum, g) => sum + (g.models_list_config?.models?.length || 0), 0))
const publishedCount = computed(() => groups.value.filter(g => findCatalogChannel(g)).length)

function platformLabel(v: string) {
  return ({ openai: 'OpenAI Compatible', anthropic: 'Anthropic', gemini: 'Gemini', antigravity: 'Antigravity', grok: 'xAI / Grok', composite: 'Composite' } as Record<string,string>)[v] || v
}
function modelsConfig(g: GroupRow): ModelsListConfig { return g.models_list_config || {} }
function configuredModels(g: GroupRow) { return Array.isArray(modelsConfig(g).models) ? modelsConfig(g).models! : [] }
function normalizeDisplayIcon(value: unknown): DisplayIcon {
  return ['auto', 'claude', 'openai', 'gemini', 'grok', 'antigravity', 'generic'].includes(String(value)) ? String(value) as DisplayIcon : 'auto'
}
function fallbackIconForPlatform(v: string): ResolvedDisplayIcon {
  return ({ openai: 'openai', anthropic: 'claude', gemini: 'gemini', antigravity: 'antigravity', grok: 'grok', composite: 'generic' } as Record<string, ResolvedDisplayIcon>)[v] || 'generic'
}
function iconForModel(modelId: string): ResolvedDisplayIcon | null {
  const model = modelId.trim().toLowerCase()
  if (/^claude(?:[-_.]|$)/.test(model)) return 'claude'
  if (/^(?:gpt|chatgpt|o\d+|codex)(?:[-_.]|$)/.test(model)) return 'openai'
  if (/^gemini(?:[-_.]|$)/.test(model)) return 'gemini'
  if (/^grok(?:[-_.]|$)/.test(model)) return 'grok'
  if (/^antigravity(?:[-_.]|$)/.test(model)) return 'antigravity'
  return null
}
function resolvedGroupIcon(g: GroupRow): ResolvedDisplayIcon {
  const configured = normalizeDisplayIcon(modelsConfig(g).display_icon)
  if (configured !== 'auto') return configured
  const models = configuredModels(g).map(model => model.trim()).filter(Boolean)
  if (!models.length) return fallbackIconForPlatform(g.platform)

  const detected = models.map(iconForModel).filter((icon): icon is ResolvedDisplayIcon => icon !== null)
  if (!detected.length) return fallbackIconForPlatform(g.platform)

  const unique = [...new Set(detected)]
  return unique.length === 1 ? unique[0] : 'generic'
}
function displayIconMark(v: ResolvedDisplayIcon) {
  return ({ claude: 'A', openai: 'O', gemini: 'G', grok: 'X', antigravity: 'AG', generic: 'C' } as Record<ResolvedDisplayIcon, string>)[v]
}
function groupAccounts(g: GroupRow) { return accounts.value.filter(a => a.platform === g.platform && a.group_ids?.includes(g.id)) }
function eligibleAccounts(g: GroupRow) { return accounts.value.filter(a => a.platform === g.platform) }
function findCatalogChannel(g: GroupRow) {
  return channels.value.find(c => c.group_ids?.includes(g.id) && (c.description || '').includes('[smirel:auto-catalog]'))
}
function accountMappingModels(a: AccountRow) {
  const raw = a.credentials?.model_mapping
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return []
  return Object.keys(raw as Record<string, unknown>).filter(Boolean)
}
function normalizeModels(value: unknown): string[] {
  const raw = Array.isArray(value) ? value : []
  const out = new Set<string>()
  for (const item of raw) {
    if (typeof item === 'string' && item.trim()) out.add(item.trim())
    else if (item && typeof item === 'object') {
      const id = String((item as Record<string, unknown>).id || (item as Record<string, unknown>).name || '').trim()
      if (id) out.add(id)
    }
  }
  return [...out].sort((a,b) => a.localeCompare(b))
}
function candidateModels(g: GroupRow) {
  const out = new Set<string>([
    ...configuredModels(g),
    ...(modelCache[g.id] || []),
    ...(selectedModels[g.id] || []),
  ])
  return [...out].filter(Boolean).sort((a,b) => a.localeCompare(b))
}
function visibleCandidateModels(g: GroupRow) {
  const q = String(modelSearch[g.id] || '').trim().toLowerCase()
  const models = candidateModels(g)
  return q ? models.filter(model => model.toLowerCase().includes(q)) : models
}
function isModelSelected(g: GroupRow, model: string) {
  return (selectedModels[g.id] || []).includes(model)
}
function toggleModel(g: GroupRow, model: string) {
  const current = new Set(selectedModels[g.id] || [])
  if (current.has(model)) current.delete(model)
  else current.add(model)
  selectedModels[g.id] = [...current].sort((a,b) => a.localeCompare(b))
}
function selectVisibleModels(g: GroupRow) {
  selectedModels[g.id] = [...new Set([...(selectedModels[g.id] || []), ...visibleCandidateModels(g)])].sort((a,b) => a.localeCompare(b))
}
function clearModelSelection(g: GroupRow) {
  selectedModels[g.id] = []
}
function addManualModels(g: GroupRow) {
  const models = String(manualModelInput[g.id] || '')
    .split(/[\n,;]+/)
    .map(item => item.trim())
    .filter(Boolean)
  if (!models.length) return
  modelCache[g.id] = [...new Set([...(modelCache[g.id] || []), ...models])].sort((a,b) => a.localeCompare(b))
  selectedModels[g.id] = [...new Set([...(selectedModels[g.id] || []), ...models])].sort((a,b) => a.localeCompare(b))
  manualModelInput[g.id] = ''
}

async function loadAll() {
  loading.value = true; error.value = ''
  try {
    const [gr, ar, cr] = await Promise.all([
      api.get<ListResponse<GroupRow>>('/admin/groups', { params: { page: 1, page_size: 200, sort_by: 'sort_order', sort_order: 'asc' } }),
      api.get<ListResponse<AccountRow>>('/admin/accounts', { params: { page: 1, page_size: 500, sort_by: 'name', sort_order: 'asc' } }),
      api.get<ListResponse<ChannelRow>>('/admin/channels', { params: { page: 1, page_size: 200, sort_by: 'created_at', sort_order: 'desc' } }),
    ])
    groups.value = Array.isArray(gr.data?.items) ? gr.data.items : []
    accounts.value = Array.isArray(ar.data?.items) ? ar.data.items : []
    channels.value = Array.isArray(cr.data?.items) ? cr.data.items : []
    for (const g of groups.value) {
      selectedAccounts[g.id] = groupAccounts(g).map(a => a.id)
      selectedModels[g.id] = [...configuredModels(g)]
      modelSearch[g.id] ||= ''
      manualModelInput[g.id] ||= ''
    }
  } catch (e) { error.value = getErrorMessage(e) }
  finally { loading.value = false }
}

async function toggleGroup(g: GroupRow) {
  expandedId.value = expandedId.value === g.id ? null : g.id
  if (expandedId.value === g.id && !modelCache[g.id]) await refreshCandidates(g)
}
async function refreshCandidates(g: GroupRow) {
  try {
    const r = await api.get<unknown[]>(`/admin/groups/${g.id}/models-list-candidates`, { params: { platform: g.platform } })
    modelCache[g.id] = [...new Set([
      ...(modelCache[g.id] || []),
      ...configuredModels(g),
      ...normalizeModels(r.data),
    ])].sort((a,b) => a.localeCompare(b))
  } catch (e) { error.value = getErrorMessage(e) }
}
function openCreate() {
  editingId.value = null
  Object.assign(form, { name: '', description: '', platform: 'openai', rate_multiplier: 1, subscription_type: 'standard', status: 'active', display_icon: 'auto' as DisplayIcon })
  showEditor.value = true
}
function openEdit(g: GroupRow) {
  editingId.value = g.id
  Object.assign(form, { name: g.name, description: g.description || '', platform: g.platform, rate_multiplier: Number(g.rate_multiplier || 1), subscription_type: g.subscription_type || 'standard', status: g.status || 'active', display_icon: normalizeDisplayIcon(modelsConfig(g).display_icon) })
  showEditor.value = true
}
async function saveGroup() {
  if (!form.name.trim()) return
  busy.value = 'group'; error.value = ''
  try {
    const payload = { name: form.name.trim(), description: form.description.trim(), platform: form.platform, rate_multiplier: Math.max(0, Number(form.rate_multiplier) || 0), subscription_type: form.subscription_type, status: form.status }
    if (editingId.value) {
      const currentGroup = groups.value.find(g => g.id === editingId.value)
      await api.put(`/admin/groups/${editingId.value}`, {
        ...payload,
        models_list_config: {
          ...(currentGroup?.models_list_config || {}),
          display_icon: form.display_icon,
        },
      })
    } else await api.post('/admin/groups', payload)
    showEditor.value = false; notice.value = editingId.value ? t('groupsAdmin.updated') : t('groupsAdmin.created')
    await loadAll()
  } catch (e) { error.value = getErrorMessage(e) }
  finally { busy.value = '' }
}

async function saveMembership(g: GroupRow) {
  busy.value = `members-${g.id}`; error.value = ''
  const selected = new Set(selectedAccounts[g.id] || [])
  try {
    for (const a of eligibleAccounts(g)) {
      const before = new Set(a.group_ids || [])
      const should = selected.has(a.id)
      if (before.has(g.id) === should) continue
      if (should) before.add(g.id); else before.delete(g.id)
      await api.put(`/admin/accounts/${a.id}`, { group_ids: [...before] })
    }
    notice.value = t('groupsAdmin.membershipSaved', { name: g.name })
    await loadAll()
    await refreshCandidates(g)
  } catch (e) { error.value = getErrorMessage(e) }
  finally { busy.value = '' }
}

async function publishCatalog(g: GroupRow, explicitModels?: string[]) {
  const models = (explicitModels?.length ? explicitModels : configuredModels(g)).filter(Boolean)
  if (!models.length) throw new Error(t('groupsAdmin.errors.noModels'))
  const map = Object.fromEntries(models.map(m => [m, m]))
  const payload = {
    name: `${g.name} Catalog`,
    description: `[smirel:auto-catalog] ${g.description || g.name}`,
    group_ids: [g.id],
    model_mapping: { [g.platform]: map },
    model_pricing: [],
    billing_model_source: 'requested',
    // Auto-catalogs do not carry channel_model_pricing rows. Enabling
    // channel restriction here would reject every request before account
    // model-mapping checks can run.
    restrict_models: false,
    features: '',
    features_config: {},
    apply_pricing_to_account_stats: false,
  }
  const existing = findCatalogChannel(g)
  if (existing) await api.put(`/admin/channels/${existing.id}`, { ...payload, status: 'active' })
  else await api.post('/admin/channels', payload)
}

async function syncModelCandidates(g: GroupRow) {
  busy.value = `sync-${g.id}`; error.value = ''; notice.value = ''
  try {
    const linked = groupAccounts(g).filter(a => a.status === 'active' && a.schedulable !== false)
    const all = new Set<string>([...configuredModels(g), ...(modelCache[g.id] || [])])
    let syncedAccounts = 0
    for (const a of linked) {
      accountMappingModels(a).forEach(m => all.add(m))
      if (a.type !== 'apikey') continue
      try {
        const r = await api.post<{ models?: unknown[] }>(`/admin/accounts/${a.id}/models/sync-upstream`)
        const models = normalizeModels(r.data?.models)
        if (!models.length) continue
        const mapping = Object.fromEntries(models.map(m => [m, m]))
        await api.put(`/admin/accounts/${a.id}`, { credentials: { ...(a.credentials || {}), model_mapping: mapping } })
        models.forEach(m => all.add(m)); syncedAccounts += 1
      } catch {
        // Some API-key providers cannot enumerate models reliably. Existing
        // mappings and manual Model IDs remain available as fallback candidates.
      }
    }
    try {
      const r = await api.get<unknown[]>(`/admin/groups/${g.id}/models-list-candidates`, { params: { platform: g.platform } })
      normalizeModels(r.data).forEach(m => all.add(m))
    } catch {
      // Keep upstream/account candidates even if the aggregate endpoint is unavailable.
    }
    if (!all.size) throw new Error(t('groupsAdmin.errors.noCandidates'))
    modelCache[g.id] = [...all].sort((a,b) => a.localeCompare(b))
    notice.value = syncedAccounts ? t('groupsAdmin.discoveredSynced', { count: all.size, accounts: syncedAccounts }) : t('groupsAdmin.discovered', { count: all.size })
  } catch (e) { error.value = getErrorMessage(e) }
  finally { busy.value = '' }
}

async function saveModelWhitelist(g: GroupRow) {
  const models = [...new Set(selectedModels[g.id] || [])].map(model => model.trim()).filter(Boolean).sort((a,b) => a.localeCompare(b))
  if (!models.length) {
    error.value = t('groupsAdmin.errors.selectOne')
    return
  }
  busy.value = `models-${g.id}`; error.value = ''; notice.value = ''
  try {
    await api.put(`/admin/groups/${g.id}`, { models_list_config: { ...modelsConfig(g), enabled: true, models } })
    await publishCatalog(g, models)
    modelCache[g.id] = [...new Set([...(modelCache[g.id] || []), ...models])].sort((a,b) => a.localeCompare(b))
    notice.value = t('groupsAdmin.modelsSaved', { count: models.length, name: g.name })
    await loadAll()
  } catch (e) { error.value = getErrorMessage(e) }
  finally { busy.value = '' }
}

async function setGroupStatus(g: GroupRow) {
  busy.value = `status-${g.id}`
  try {
    await api.put(`/admin/groups/${g.id}`, { status: g.status === 'active' ? 'inactive' : 'active' })
    await loadAll()
  } catch (e) { error.value = getErrorMessage(e) }
  finally { busy.value = '' }
}

async function deleteGroup(g: GroupRow) {
  const linkedAccounts = groupAccounts(g).length
  const models = configuredModels(g).length
  const warning = linkedAccounts || models
    ? t('groupsAdmin.confirmDeleteLinked', { name: g.name, accounts: linkedAccounts, models })
    : t('groupsAdmin.confirmDeleteEmpty', { name: g.name })
  if (!window.confirm(warning)) return
  busy.value = `delete-${g.id}`; error.value = ''; notice.value = ''
  try {
    await api.delete(`/admin/groups/${g.id}`)
    if (expandedId.value === g.id) expandedId.value = null
    notice.value = t('groupsAdmin.deleted', { name: g.name })
    await loadAll()
  } catch (e) {
    const message = getErrorMessage(e)
    if (message.includes('still bound to subscription plans') || message.includes('referenced by subscription plans')) {
      error.value = t('groupsAdmin.errors.plansBound')
    } else if (message.includes('active user subscriptions')) {
      error.value = t('groupsAdmin.errors.activeSubs')
    } else {
      error.value = message
    }
  } finally { busy.value = '' }
}

onMounted(() => void loadAll())
</script>

<template>
  <section class="groups-page">
    <header class="page-head">
      <div><span class="kicker">ROUTING GROUPS</span><h1>{{ t('groupsAdmin.title') }}</h1><p>{{ t('groupsAdmin.lead') }}</p></div>
      <div class="head-actions"><button class="ghost" :disabled="loading" @click="loadAll">{{ loading ? t('common.refreshing') : t('common.refresh') }}</button><button class="primary" @click="openCreate">{{ t('groupsAdmin.newGroup') }}</button></div>
    </header>

    <section class="overview">
      <article><span>{{ t('groupsAdmin.stats.groups') }}</span><strong>{{ groups.length }}</strong><small>{{ t('groupsAdmin.stats.activeCount', { count: activeCount }) }}</small></article>
      <article><span>{{ t('groupsAdmin.upstreamAccounts') }}</span><strong>{{ accounts.length }}</strong><small>{{ t('groupsAdmin.stats.pool') }}</small></article>
      <article><span>{{ t('groupsAdmin.stats.configured') }}</span><strong>{{ configuredModelCount }}</strong><small>{{ t('groupsAdmin.stats.allowlist') }}</small></article>
      <article><span>{{ t('groupsAdmin.stats.published') }}</span><strong>{{ publishedCount }}</strong><small>{{ t('groupsAdmin.stats.marketplace') }}</small></article>
    </section>

    <div v-if="error" class="alert danger">{{ error }}</div>
    <div v-if="notice" class="alert success">{{ notice }}</div>

    <section class="panel">
      <header class="toolbar">
        <div><strong>{{ t('groupsAdmin.list.title') }}</strong><span>{{ visibleGroups.length }} / {{ groups.length }}</span></div>
        <div class="filters"><input v-model="search" :placeholder="t('groupsAdmin.list.search')" /><UiSelect v-model="platform" :options="[{ label: t('groupsAdmin.list.allProtocols'), value: '' }, { label: 'OpenAI Compatible', value: 'openai' }, { label: 'Anthropic', value: 'anthropic' }, { label: 'Gemini', value: 'gemini' }, { label: 'Antigravity', value: 'antigravity' }, { label: 'xAI / Grok', value: 'grok' }, { label: 'Composite', value: 'composite' }]" :aria-label="t('groupsAdmin.list.protocolFilter')" min-width="168px" /></div>
      </header>

      <div class="group-list">
        <article v-for="g in visibleGroups" :key="g.id" class="group-card" :class="{ open: expandedId === g.id }">
          <button class="group-main" :aria-expanded="expandedId === g.id" @click="toggleGroup(g)">
            <span class="mark group-provider-mark" :data-icon="resolvedGroupIcon(g)">{{ displayIconMark(resolvedGroupIcon(g)) }}</span>
            <span class="identity"><strong>{{ g.name }}</strong><small>{{ platformLabel(g.platform) }} · #{{ g.id }}</small></span>
            <span class="state" :class="g.status"><i></i>{{ g.status === 'active' ? t('common.enabled') : t('common.disabled') }}</span>
            <span class="metric"><small>{{ t('groupsAdmin.upstreamAccounts') }}</small><b>{{ groupAccounts(g).length }}</b></span>
            <span class="metric"><small>{{ t('groupsAdmin.models') }}</small><b>{{ configuredModels(g).length || modelCache[g.id]?.length || 0 }}</b></span>
            <span class="metric"><small>{{ t('groupsAdmin.rate') }}</small><b>{{ Number(g.rate_multiplier || 1).toFixed(2) }}×</b></span>
            <span class="publish" :class="{ on: !!findCatalogChannel(g) }"><i></i>{{ findCatalogChannel(g) ? t('groupsAdmin.published') : t('groupsAdmin.unpublished') }}</span>
            <span class="chev">›</span>
          </button>

          <div class="detail-shell" :class="{ open: expandedId === g.id }" :aria-hidden="expandedId !== g.id">
            <div class="detail-clip" :inert="expandedId !== g.id">
              <div class="detail">
            <div class="detail-top">
              <div><span>{{ t('groupsAdmin.detail.description') }}</span><strong>{{ g.description || t('groupsAdmin.detail.noDescription') }}</strong></div>
              <div class="detail-actions"><button @click="openEdit(g)">{{ t('groupsAdmin.detail.edit') }}</button><button @click="setGroupStatus(g)">{{ g.status === 'active' ? t('groupsAdmin.actions.disable') : t('groupsAdmin.actions.enable') }}</button><button class="danger-action" :disabled="busy === `delete-${g.id}`" @click="deleteGroup(g)">{{ busy === `delete-${g.id}` ? t('groupsAdmin.deleting') : t('common.delete') }}</button><button class="accent" :disabled="busy === `sync-${g.id}`" @click="syncModelCandidates(g)">{{ busy === `sync-${g.id}` ? t('groupsAdmin.syncing') : t('groupsAdmin.detail.sync') }}</button></div>
            </div>

            <div class="detail-grid">
              <section class="subpanel">
                <header><div><strong>{{ t('groupsAdmin.members.title') }}</strong><small>{{ t('groupsAdmin.members.hint') }}</small></div><button :disabled="busy === `members-${g.id}`" @click="saveMembership(g)">{{ t('groupsAdmin.members.save') }}</button></header>
                <label v-for="a in eligibleAccounts(g)" :key="a.id" class="account-option">
                  <input v-model="selectedAccounts[g.id]" type="checkbox" :value="a.id" />
                  <span><b>{{ a.name || `Account #${a.id}` }}</b><small>{{ platformLabel(a.platform || g.platform) }} · {{ a.type }} · #{{ a.id }}</small></span>
                  <em :class="{ ok: a.status === 'active' && a.schedulable !== false }">{{ a.status === 'active' && a.schedulable !== false ? t('groupsAdmin.members.schedulable') : t('groupsAdmin.members.unschedulable') }}</em>
                </label>
                <p v-if="!eligibleAccounts(g).length" class="empty">{{ t('groupsAdmin.members.empty') }}</p>
              </section>

              <section class="subpanel models-panel">
                <header>
                  <div><strong>{{ t('groupsAdmin.whitelist.title') }}</strong><small>{{ t('groupsAdmin.whitelist.hint') }}</small></div>
                  <div class="model-header-actions">
                    <button @click="refreshCandidates(g)">{{ t('groupsAdmin.whitelist.refresh') }}</button>
                    <button class="model-save" :disabled="busy === `models-${g.id}` || !(selectedModels[g.id]?.length)" @click="saveModelWhitelist(g)">{{ busy === `models-${g.id}` ? t('common.saving') : t('groupsAdmin.whitelist.save') }}</button>
                  </div>
                </header>
                <div class="model-summary"><b>{{ selectedModels[g.id]?.length || 0 }}</b><span>{{ t('groupsAdmin.whitelist.selected') }}</span><em>{{ t('groupsAdmin.whitelist.summary', { count: candidateModels(g).length, state: findCatalogChannel(g) ? t('groupsAdmin.whitelist.synced') : t('groupsAdmin.whitelist.notPublished') }) }}</em></div>

                <div class="model-toolbar">
                  <input v-model="modelSearch[g.id]" type="search" :placeholder="t('groupsAdmin.whitelist.search')" />
                  <div><button @click="selectVisibleModels(g)">{{ modelSearch[g.id] ? t('groupsAdmin.whitelist.selectResults') : t('groupsAdmin.whitelist.selectAll') }}</button><button @click="clearModelSelection(g)">{{ t('groupsAdmin.whitelist.clear') }}</button></div>
                </div>

                <div v-if="candidateModels(g).length" class="model-options">
                  <label v-for="model in visibleCandidateModels(g)" :key="model" class="model-option" :class="{ selected: isModelSelected(g, model) }">
                    <input type="checkbox" :checked="isModelSelected(g, model)" @change="toggleModel(g, model)" />
                    <code>{{ model }}</code>
                  </label>
                  <p v-if="!visibleCandidateModels(g).length" class="model-empty">{{ t('groupsAdmin.whitelist.noMatch', { query: modelSearch[g.id] }) }}</p>
                </div>
                <p v-else class="model-empty">{{ t('groupsAdmin.whitelist.none') }}</p>

                <div class="manual-model-entry">
                  <textarea v-model="manualModelInput[g.id]" rows="2" :placeholder="t('groupsAdmin.whitelist.manualPlaceholder')"></textarea>
                  <button :disabled="!manualModelInput[g.id]?.trim()" @click="addManualModels(g)">{{ t('groupsAdmin.whitelist.add') }}</button>
                </div>
                <p class="model-hint">{{ t('groupsAdmin.whitelist.footnote') }}</p>
              </section>
            </div>
              </div>
            </div>
          </div>
        </article>
        <div v-if="!visibleGroups.length && !loading" class="empty big">{{ t('groupsAdmin.empty') }}</div>
      </div>
    </section>

    <UiDialog :open="showEditor" class="overlay" @close="showEditor = false">
      <form class="dialog" @submit.prevent="saveGroup">
        <header><div><span>GROUP CONFIGURATION</span><h2>{{ editingId ? t('groupsAdmin.editor.edit') : t('groupsAdmin.editor.create') }}</h2></div><button type="button" @click="showEditor = false">×</button></header>
        <div class="form-grid">
          <label class="wide"><span>{{ t('groupsAdmin.editor.name') }}</span><input v-model="form.name" required :placeholder="t('groupsAdmin.editor.namePlaceholder')" /></label>
          <label class="protocol-field"><span>{{ t('groupsAdmin.editor.protocol') }}</span><UiSelect v-model="form.platform" :options="[{ label: 'OpenAI Compatible', value: 'openai' }, { label: 'Anthropic', value: 'anthropic' }, { label: 'Gemini', value: 'gemini' }, { label: 'Antigravity', value: 'antigravity' }, { label: 'xAI / Grok', value: 'grok' }, { label: 'Composite', value: 'composite' }]" :aria-label="t('groupsAdmin.editor.protocol')" fluid /><small class="protocol-help">{{ t('groupsAdmin.editor.protocolHelp') }}</small></label>
          <label v-if="editingId" class="display-icon-field"><span>{{ t('groupsAdmin.editor.icon') }}</span><UiSelect v-model="form.display_icon" :options="displayIconOptions" :aria-label="t('groupsAdmin.editor.icon')" fluid /><small class="display-icon-help">{{ t('groupsAdmin.editor.iconHelp') }}</small></label>
          <label><span>{{ t('groupsAdmin.editor.billing') }}</span><UiSelect v-model="form.subscription_type" :options="[{ label: t('groupsAdmin.editor.balance'), value: 'standard' }, { label: t('groupsAdmin.editor.subscription'), value: 'subscription' }]" :aria-label="t('groupsAdmin.editor.billing')" fluid /></label>
          <label><span>{{ t('groupsAdmin.editor.rate') }}</span><input v-model.number="form.rate_multiplier" type="number" min="0" step="0.01" /></label>
          <label v-if="editingId"><span>{{ t('common.status') }}</span><UiSelect v-model="form.status" :options="[{ label: t('common.enabled'), value: 'active' }, { label: t('common.disabled'), value: 'inactive' }]" :aria-label="t('common.status')" fluid /></label>
          <label class="wide"><span>{{ t('groupsAdmin.editor.description') }}</span><textarea v-model="form.description" rows="3" :placeholder="t('groupsAdmin.editor.descriptionPlaceholder')"></textarea></label>
        </div>
        <footer><button type="button" class="ghost" @click="showEditor = false">{{ t('common.cancel') }}</button><button class="primary" :disabled="busy === 'group'">{{ busy === 'group' ? t('common.saving') : t('groupsAdmin.editor.save') }}</button></footer>
      </form>
    </UiDialog>
  </section>
</template>

<style scoped>
.groups-page{--bg:#0b0d11;--panel:#101217;--panel2:#0d0f13;--border:#252931;--border2:#343943;--text:#f4f6f8;--soft:#c6ccd3;--muted:#77818c;--green:#43cd98;--blue:#78aee8;width:100%;color:var(--text);font-size:14px}.page-head{display:flex;align-items:flex-start;justify-content:space-between;gap:24px;padding:2px 0 24px}.kicker,.dialog header span{color:#66717d;font-size:.66rem;font-weight:700;letter-spacing:.12em}.page-head h1{margin:8px 0 0;font-size:2.05rem;line-height:1;font-weight:700;letter-spacing:-.045em}.page-head p{margin:11px 0 0;color:#858e99;font-size:.84rem}.head-actions,.detail-actions{display:flex;gap:8px}button{font:inherit}.ghost,.primary,.detail-actions button,.subpanel header button{height:40px;padding:0 14px;border:1px solid var(--border2);border-radius:8px;background:#13161b;color:#cbd1d7;cursor:pointer}.primary,.detail-actions .accent{border-color:#e2e6ea;background:#f2f4f6;color:#111318;font-weight:680}.primary:hover,.detail-actions .accent:hover{background:#fff}.ghost:hover,.detail-actions button:hover,.subpanel header button:hover{border-color:#4a515c;color:#fff}.overview{display:grid;grid-template-columns:repeat(4,1fr);border:1px solid var(--border);border-radius:12px;background:linear-gradient(180deg,#111318,#0e1014);overflow:hidden}.overview article{min-height:112px;padding:20px 22px;display:flex;flex-direction:column;justify-content:center;position:relative}.overview article+article:before{content:"";position:absolute;left:0;top:20px;bottom:20px;width:1px;background:#272b32}.overview span{color:#7a838e;font-size:.7rem}.overview strong{margin-top:8px;font-size:1.8rem;line-height:1;font-weight:700}.overview small{margin-top:8px;color:#626b76;font-size:.65rem}.alert{margin-top:12px;padding:10px 13px;border-radius:8px;font-size:.74rem}.alert.danger{border:1px solid rgba(225,108,115,.28);background:rgba(225,108,115,.07);color:#e7a2a7}.alert.success{border:1px solid rgba(67,205,152,.22);background:rgba(67,205,152,.06);color:#91dabd}.panel{margin-top:14px;border:1px solid var(--border);border-radius:12px;background:#0f1115;overflow:hidden}.toolbar{min-height:68px;padding:12px 14px 12px 18px;display:flex;align-items:center;justify-content:space-between;gap:16px;border-bottom:1px solid var(--border);background:#101217}.toolbar>div:first-child{display:flex;align-items:baseline;gap:9px}.toolbar strong{font-size:.9rem}.toolbar span{color:#66717c;font-size:.67rem}.filters{display:flex;gap:7px;align-items:center}.filters input,.form-grid input,.form-grid select,.form-grid textarea{border:1px solid #2b3038;border-radius:8px;background:#0b0d11;color:#e8ebee;outline:none}.filters input{width:280px;height:40px;padding:0 12px}.filters .select-control{position:relative;display:inline-flex;align-items:center;height:40px;min-width:152px;padding:0 30px 0 11px;border:1px solid #2b3038;border-radius:8px;background:#0b0d11;color:#e8ebee;gap:7px;cursor:pointer}.filters .select-control>span{color:#626b76;font-size:.66rem;font-weight:600;pointer-events:none}.filters .select-control select{flex:1;min-width:0;height:100%;padding:0;border:0;outline:0;background:transparent;color:#cfd5dc;font:inherit;font-size:.74rem;appearance:none;-webkit-appearance:none;cursor:pointer}.filters .select-control svg{position:absolute;right:10px;top:50%;width:13px;height:13px;fill:none;stroke:#7d8691;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round;pointer-events:none;transform:translateY(-50%)}.group-list{min-height:300px}.group-card+.group-card{border-top:1px solid #20242a}.group-card.open{background:#0d0f13}.group-main{width:100%;min-height:72px;padding:0 18px;border:0;background:transparent;color:inherit;display:grid;grid-template-columns:38px minmax(230px,1.4fr) 105px repeat(3,85px) 92px 24px;align-items:center;gap:13px;text-align:left;cursor:pointer}.group-main:hover{background:#14171c}.mark{width:34px;height:34px;border:1px solid #343943;border-radius:10px;background:#171a1f;display:grid;place-items:center;font:700 .66rem var(--font-mono);color:#cfd5db}.group-provider-mark[data-icon="claude"]{border-color:rgba(209,171,132,.32);background:rgba(185,140,92,.11);color:#d1ab84}.group-provider-mark[data-icon="openai"]{border-color:rgba(168,201,188,.3);background:rgba(118,160,144,.1);color:#a8c9bc}.group-provider-mark[data-icon="gemini"]{border-color:rgba(169,196,225,.3);background:rgba(88,128,176,.1);color:#a9c4e1}.group-provider-mark[data-icon="grok"]{border-color:rgba(198,198,198,.25);background:rgba(165,165,165,.08);color:#c6c6c6}.group-provider-mark[data-icon="antigravity"]{border-color:rgba(201,166,215,.3);background:rgba(155,101,177,.1);color:#c9a6d7}.group-provider-mark[data-icon="generic"]{border-color:rgba(201,182,222,.28);background:rgba(145,120,184,.1);color:#c9b6de}.identity{min-width:0;display:flex;flex-direction:column}.identity strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.identity small{margin-top:5px;color:#69737e;font-size:.65rem}.state,.publish{display:inline-flex;align-items:center;gap:6px;width:max-content;color:#b8bfc7;font-size:.67rem}.state i,.publish i{width:6px;height:6px;border-radius:50%;background:#727b86}.state.active{color:#8fd9bb}.state.active i,.publish.on i{background:var(--green)}.publish.on{color:#8fd9bb}.metric{display:flex;flex-direction:column;gap:5px}.metric small{color:#68727d;font-size:.62rem}.metric b{font-size:.75rem}.chev{justify-self:end;color:#6b7580;font-size:1.3rem;transform:rotate(0);transition:.15s}.open .chev{transform:rotate(90deg)}.detail{padding:0 18px 18px 69px}.detail-top{padding:15px 0;display:flex;align-items:center;justify-content:space-between;gap:16px;border-top:1px solid #20242a}.detail-top>div:first-child{display:flex;flex-direction:column;gap:5px}.detail-top span{color:#68727d;font-size:.63rem}.detail-top strong{color:#cbd1d7;font-size:.74rem;font-weight:560}.detail-actions button{height:34px;padding:0 11px;font-size:.67rem}.detail-actions .danger-action{border-color:rgba(225,108,115,.32);background:rgba(225,108,115,.07);color:#d99a9f}.detail-actions .danger-action:hover{border-color:rgba(225,108,115,.55);background:rgba(225,108,115,.12);color:#efb0b4}.detail-actions button:disabled{opacity:.55;cursor:not-allowed}.detail-grid{display:grid;grid-template-columns:1fr 1.25fr;gap:12px}.subpanel{border:1px solid #242830;border-radius:10px;background:#0a0c10;overflow:hidden}.subpanel header{min-height:54px;padding:0 13px;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid #22262c}.subpanel header>div{display:flex;flex-direction:column;gap:3px}.subpanel header strong{font-size:.76rem}.subpanel header small{color:#68727d;font-size:.61rem}.subpanel header button{height:30px;padding:0 9px;font-size:.63rem}.account-option{min-height:48px;padding:0 13px;display:grid;grid-template-columns:18px 1fr auto;align-items:center;gap:9px;border-bottom:1px solid #1c2026;cursor:pointer}.account-option:last-child{border-bottom:0}.account-option input{accent-color:#7e8791}.account-option span{display:flex;flex-direction:column;gap:3px}.account-option b{font-size:.7rem}.account-option small{color:#68727d;font-size:.6rem}.account-option em{font-style:normal;color:#9c7e5a;font-size:.61rem}.account-option em.ok{color:#83cdb0}.model-summary{padding:15px 14px 10px;display:flex;align-items:baseline;gap:7px}.model-summary b{font-size:1.5rem}.model-summary span{color:#707a85;font-size:.67rem}.model-summary em{margin-left:auto;font-style:normal;color:#6f7984;font-size:.61rem}.model-header-actions{display:flex!important;flex-direction:row!important;gap:6px!important}.model-header-actions .model-save{border-color:rgba(67,205,152,.32);background:rgba(67,205,152,.08);color:#8fd9bb}.model-header-actions .model-save:disabled{opacity:.42;cursor:not-allowed}.model-toolbar{padding:0 14px 10px;display:flex;align-items:center;justify-content:space-between;gap:8px}.model-toolbar>input{min-width:0;flex:1;height:34px;padding:0 10px;border:1px solid #293039;border-radius:7px;background:#0d1014;color:#d9dee3;outline:none;font-size:.65rem}.model-toolbar>input:focus{border-color:#424a55}.model-toolbar>div{display:flex;gap:6px}.model-toolbar button,.manual-model-entry button{height:34px;padding:0 9px;border:1px solid #303640;border-radius:7px;background:#14181d;color:#aeb7c1;font-size:.62rem;cursor:pointer}.model-toolbar button:hover,.manual-model-entry button:hover:not(:disabled){border-color:#49525e;color:#fff}.model-options{margin:0 14px 10px;border:1px solid #242b33;border-radius:8px;background:#0d1014;max-height:210px;overflow:auto}.model-option{min-height:36px;padding:0 10px;display:flex;align-items:center;gap:8px;border-bottom:1px solid #1d232a;color:#9ea8b3;cursor:pointer}.model-option:last-of-type{border-bottom:0}.model-option:hover{background:#12161b}.model-option.selected{background:rgba(67,205,152,.045);color:#c9e5da}.model-option input{accent-color:#43cd98}.model-option code{font:560 .6rem var(--font-mono);overflow-wrap:anywhere}.model-empty{margin:0;padding:12px 14px;color:#66717c;font-size:.62rem;line-height:1.5}.manual-model-entry{margin:0 14px 10px;display:grid;grid-template-columns:1fr auto;gap:8px;align-items:stretch}.manual-model-entry textarea{min-width:0;min-height:58px;padding:8px 10px;border:1px solid #293039;border-radius:8px;background:#0d1014;color:#d7dde3;outline:none;resize:vertical;font:560 .61rem/1.5 var(--font-mono)}.manual-model-entry textarea:focus{border-color:#424a55}.manual-model-entry button{height:auto;min-height:58px}.manual-model-entry button:disabled{opacity:.42;cursor:not-allowed}.model-hint{margin:5px 14px 14px;color:#65707b;font-size:.62rem;line-height:1.55}.empty{padding:18px;color:#68727d;font-size:.68rem}.empty.big{min-height:240px;display:grid;place-items:center}.overlay{position:fixed;inset:0;z-index:80;padding:24px;background:rgba(0,0,0,.68);backdrop-filter:blur(8px);display:grid;place-items:center}.dialog{width:min(620px,100%);border:1px solid #333842;border-radius:14px;background:#111318;box-shadow:0 28px 90px rgba(0,0,0,.55);overflow:hidden}.dialog header{padding:20px 22px;display:flex;justify-content:space-between;border-bottom:1px solid #262a31}.dialog h2{margin:6px 0 0;font-size:1.25rem}.dialog header button{width:34px;height:34px;border:1px solid #30353d;border-radius:8px;background:#171a1f;color:#98a1ac;cursor:pointer}.form-grid{padding:20px 22px;display:grid;grid-template-columns:1fr 1fr;gap:14px}.form-grid label{display:flex;flex-direction:column;gap:7px}.form-grid label.wide{grid-column:1/-1}.form-grid label>span{color:#858e98;font-size:.68rem}.protocol-help,.display-icon-help{margin-top:-1px;color:#697682;font-size:.61rem;line-height:1.5}.form-grid input,.form-grid select{height:42px;padding:0 11px}.form-grid textarea{padding:10px 11px;resize:vertical}.dialog footer{padding:14px 22px;border-top:1px solid #262a31;display:flex;justify-content:flex-end;gap:8px}@media(max-width:1050px){.overview{grid-template-columns:1fr 1fr}.overview article:nth-child(3):before{display:none}.overview article:nth-child(n+3){border-top:1px solid #272b32}.group-main{grid-template-columns:38px 1fr 90px 70px 70px 24px}.group-main>.metric:nth-of-type(3),.publish{display:none}.detail{padding-left:18px}.detail-grid{grid-template-columns:1fr}}@media(max-width:680px){.page-head{flex-direction:column}.head-actions{width:100%}.head-actions button{flex:1}.overview{grid-template-columns:1fr 1fr}.toolbar{align-items:flex-start;flex-direction:column}.filters{width:100%;flex-direction:column;align-items:stretch}.filters input,.filters .select-control{width:100%}.group-main{grid-template-columns:38px 1fr 24px}.group-main>.state,.group-main>.metric,.group-main>.publish{display:none}.detail-top{align-items:flex-start;flex-direction:column}.detail-actions{width:100%;flex-wrap:wrap}.detail-actions button{flex:1}.form-grid{grid-template-columns:1fr}.form-grid label.wide{grid-column:auto}.model-toolbar,.manual-model-entry{grid-template-columns:1fr;flex-direction:column;align-items:stretch}.model-toolbar>div{width:100%}.model-toolbar button{flex:1}.model-header-actions{width:100%}.model-header-actions button{flex:1}}
</style>
