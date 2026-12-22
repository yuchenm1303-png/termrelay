<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { computed, reactive, ref, watch } from 'vue'
import UiDialog from './ui/UiDialog.vue'
import { api, getErrorMessage } from '../core/api'

const { t } = useI18n()

type MediaKind = 'image_generation' | 'image_edit' | 'video_generation'
type CatalogItem = {
  id: string; kind: 'image_generation' | 'video_generation'
  billing_mode: string; model_price: number; request_unit: string; tiered: boolean
}
type Catalog = { pricing_version: string; items: CatalogItem[] }
type PriceSnapshot = {
  pricing_version: string; currency: string; tier: string; units: number
  unit_sale_price_usd: string; unit_provider_cost_usd: string; verified_by_admin: boolean
}
type PriceRule = {
  id: string; model: string; kind: MediaKind
  options: Record<string, unknown>; snapshot: PriceSnapshot; enabled: boolean
}

const props = defineProps<{ show: boolean }>()
const emit = defineEmits<{ close: [] }>()
const loading = ref(false)
const saving = ref(false)
const deleting = ref('')
const error = ref('')
const notice = ref('')
const query = ref('')
const catalog = ref<Catalog | null>(null)
const rules = ref<PriceRule[]>([])
const editorOpen = ref(false)
const editOriginalId = ref('')
const reviewed = ref(false)
const optionsJSON = ref('{"n":1}')
const draft = reactive({
  id: '', model: '', kind: 'image_generation' as MediaKind,
  tier: '', pricingVersion: '', units: 1, salePrice: '', providerCost: '',
  enabled: false,
})
const filteredCatalog = computed(() => {
  const q = query.value.trim().toLowerCase()
  return (catalog.value?.items || []).filter(item =>
    (!q || item.id.toLowerCase().includes(q)) &&
    (draft.kind !== 'video_generation' || item.kind === 'video_generation') &&
    (draft.kind === 'video_generation' || item.kind === 'image_generation'),
  ).slice(0, query.value.trim() ? 24 : 8)
})
const activeCount = computed(() => rules.value.filter(rule => rule.enabled).length)
const editing = computed(() => Boolean(editOriginalId.value))

async function load() {
  loading.value = true
  error.value = ''
  try {
    const result = await api.get<{ data: PriceRule[] }>('/admin/cangyuan-media/prices')
    rules.value = Array.isArray(result.data?.data) ? result.data.data : []
  } catch (caught) {
    error.value = t('mediaPrices.errors.load', { message: getErrorMessage(caught) })
    loading.value = false
    return
  }
  try {
    const response = await api.get<Catalog>('/admin/cangyuan-media/catalog')
    catalog.value = response.data
  } catch (caught) {
    catalog.value = null
    notice.value = t('mediaPrices.catalogUnavailable')
  } finally {
    loading.value = false
  }
}

watch(() => props.show, visible => {
  if (visible) {
    notice.value = ''
    editorOpen.value = false
    void load()
  }
}, { immediate: true })

function resetDraft() {
  editOriginalId.value = ''
  reviewed.value = false
  Object.assign(draft, {
    id: '', model: '', kind: 'image_generation', tier: '',
    pricingVersion: catalog.value?.pricing_version || '', units: 1,
    salePrice: '', providerCost: '', enabled: false,
  })
  optionsJSON.value = '{"n":1}'
  editorOpen.value = true
  error.value = ''
}

function editRule(rule: PriceRule) {
  editOriginalId.value = rule.id
  reviewed.value = false
  Object.assign(draft, {
    id: rule.id, model: rule.model, kind: rule.kind,
    tier: rule.snapshot.tier, pricingVersion: rule.snapshot.pricing_version,
    units: rule.snapshot.units,
    salePrice: rule.snapshot.unit_sale_price_usd,
    providerCost: rule.snapshot.unit_provider_cost_usd,
    enabled: rule.enabled,
  })
  optionsJSON.value = JSON.stringify(rule.options, null, 2)
  error.value = ''
  editorOpen.value = true
}

function chooseModel(item: CatalogItem) {
  draft.model = item.id
  // Image models can be sold under either generation or edit endpoints.
  // Keep an explicitly selected image_edit kind rather than silently
  // changing it back to image_generation when selecting a model.
  if (item.kind === 'video_generation') draft.kind = 'video_generation'
  else if (draft.kind !== 'image_edit') draft.kind = 'image_generation'
  if (!draft.id && !editing.value) {
    const prefix = draft.kind === 'image_edit' ? 'edit-' : draft.kind === 'video_generation' ? 'video-' : ''
    draft.id = (prefix + item.id.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').slice(0, 60) + '-v1').slice(0, 80)
  }
}

function changeKind() {
  if (!editing.value) {
    draft.model = ''
    draft.id = ''
    optionsJSON.value = draft.kind === 'video_generation' ? '{}' : '{"n":1}'
    draft.units = 1
  }
}

async function save() {
  if (saving.value) return
  error.value = ''
  notice.value = ''
  if (!/^[a-z0-9][a-z0-9_-]{0,79}$/.test(draft.id)) {
    error.value = t('mediaPrices.errors.ruleId')
    return
  }
  if (!draft.model.trim() || !draft.tier.trim() || !draft.pricingVersion.trim()) {
    error.value = t('mediaPrices.errors.modelTier')
    return
  }
  const money = /^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,8})?$/
  if (!money.test(draft.salePrice) || !money.test(draft.providerCost) ||
    Number(draft.salePrice) <= 0 || Number(draft.providerCost) < 0) {
    error.value = t('mediaPrices.errors.prices')
    return
  }
  if (!Number.isInteger(Number(draft.units)) || draft.units < 1 || draft.units > 16 ||
    (draft.kind === 'video_generation' && draft.units !== 1)) {
    error.value = t('mediaPrices.errors.units')
    return
  }
  if (draft.enabled && !reviewed.value) {
    error.value = t('mediaPrices.errors.confirm')
    return
  }
  let options: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(optionsJSON.value)
    if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw Error('not object')
    options = parsed as Record<string, unknown>
  } catch {
    error.value = t('mediaPrices.errors.json', { example: '{"n":1}' })
    return
  }
  if (draft.kind !== 'video_generation' && options.n !== draft.units) {
    error.value = t('mediaPrices.errors.n')
    return
  }
  const body: PriceRule = {
    id: draft.id.trim(), model: draft.model.trim(), kind: draft.kind, options,
    snapshot: {
      pricing_version: draft.pricingVersion.trim(), currency: 'USD',
      tier: draft.tier.trim(), units: Number(draft.units),
      unit_sale_price_usd: draft.salePrice,
      unit_provider_cost_usd: draft.providerCost,
      verified_by_admin: false,
    },
    enabled: draft.enabled,
  }
  saving.value = true
  try {
    await api.put('/admin/cangyuan-media/prices/' + encodeURIComponent(body.id), body)
    if (editing.value && editOriginalId.value !== body.id) {
      notice.value = t('mediaPrices.savedAsNew')
    } else {
      notice.value = body.enabled ? t('mediaPrices.savedEnabled') : t('mediaPrices.savedDraft')
    }
    editorOpen.value = false
    await load()
    // load() does not overwrite the success message unless catalog is offline.
    if (catalog.value) notice.value = body.enabled ? t('mediaPrices.savedEnabled') : t('mediaPrices.savedDraft')
  } catch (caught) {
    error.value = t('mediaPrices.errors.save', { message: getErrorMessage(caught) })
  } finally {
    saving.value = false
  }
}

async function removeRule(rule: PriceRule) {
  if (deleting.value || !window.confirm(t('mediaPrices.confirmDelete', { id: rule.id }))) return
  deleting.value = rule.id
  error.value = ''
  try {
    await api.delete('/admin/cangyuan-media/prices/' + encodeURIComponent(rule.id))
    await load()
    notice.value = t('mediaPrices.deleted')
  } catch (caught) {
    error.value = t('mediaPrices.errors.delete', { message: getErrorMessage(caught) })
  } finally {
    deleting.value = ''
  }
}

function close() {
  if (!saving.value && !deleting.value) emit('close')
}
</script>

<template>
  <Teleport to="body">
    <UiDialog :open="show" :close-on-backdrop="false" class="cy-pricing-overlay" @close="close">
      <section class="cy-pricing-panel" role="dialog" aria-modal="true" :aria-label="t('mediaPrices.dialogLabel')">
        <header class="cy-pricing-head">
          <div>
            <span class="cy-pricing-kicker">CANGYUAN · MEDIA PRICING</span>
            <h2>{{ t('mediaPrices.title') }}</h2>
            <p>{{ t('mediaPrices.lead') }}</p>
          </div>
          <button type="button" class="cy-pricing-close" :aria-label="t('mediaPrices.closeLabel')" @click="close">×</button>
        </header>
        <div class="cy-pricing-stats">
          <i18n-t keypath="mediaPrices.stats.saved" tag="span" scope="global"><template #count><strong>{{ rules.length }}</strong></template></i18n-t>
          <i18n-t keypath="mediaPrices.stats.enabled" tag="span" scope="global"><template #count><strong>{{ activeCount }}</strong></template></i18n-t>
          <i18n-t keypath="mediaPrices.stats.catalog" tag="span" scope="global"><template #count><strong>{{ catalog?.items?.length ?? '—' }}</strong></template></i18n-t>
        </div>
        <div class="cy-pricing-alert">
          <strong>{{ t('mediaPrices.safety.title') }}</strong>
          <i18n-t keypath="mediaPrices.safety.body" tag="span" scope="global"><template #code><code>model_price</code></template></i18n-t>
        </div>
        <p v-if="error" class="cy-pricing-error" role="alert">{{ error }}</p>
        <p v-if="notice" class="cy-pricing-notice" role="status">{{ notice }}</p>
        <div class="cy-pricing-actions">
          <button type="button" class="cy-pricing-primary" :disabled="loading" @click="resetDraft">{{ t('mediaPrices.newRule') }}</button>
          <button type="button" :disabled="loading" @click="load">{{ loading ? t('mediaPrices.loading') : t('mediaPrices.refresh') }}</button>
          <a href="https://ai.cangyuansuanli.cn/pricing" target="_blank" rel="noopener noreferrer">{{ t('mediaPrices.checkOfficial') }}</a>
        </div>
        <div v-if="editorOpen" class="cy-pricing-editor">
          <div class="cy-pricing-editor-head">
            <strong>{{ editing ? t('mediaPrices.editor.edit') : t('mediaPrices.editor.create') }}</strong>
            <button type="button" @click="editorOpen = false">{{ t('mediaPrices.editor.collapse') }}</button>
          </div>
          <div class="cy-pricing-form">
            <label class="cy-pricing-field">{{ t('mediaPrices.editor.type') }}
              <select v-model="draft.kind" :disabled="editing" @change="changeKind">
                <option value="image_generation">{{ t('mediaPrices.kind.image_generation') }}</option>
                <option value="image_edit">{{ t('mediaPrices.kind.image_edit') }}</option>
                <option value="video_generation">{{ t('mediaPrices.kind.video_generation') }}</option>
              </select>
            </label>
            <label class="cy-pricing-field">{{ t('mediaPrices.editor.search') }}
              <input v-model="query" type="search" :placeholder="t('mediaPrices.editor.searchPlaceholder')" />
            </label>
            <div v-if="!editing && catalog?.items?.length" class="cy-pricing-model-picker">
              <p class="cy-pricing-model-hint">{{ t('mediaPrices.editor.modelHint') }}</p>
              <div class="cy-pricing-models" role="group" :aria-label="t('mediaPrices.editor.modelsLabel')">
              <button v-for="item in filteredCatalog" :key="item.kind + ':' + item.id" type="button" :aria-pressed="draft.model === item.id" :class="{ picked: draft.model === item.id }" @click="chooseModel(item)">
                <span>{{ item.id }}</span>
                <small>{{ t('mediaPrices.editor.modelMeta', { kind: item.tiered ? t('mediaPrices.tier') : t('mediaPrices.perCall'), price: item.model_price, unit: item.request_unit }) }}</small>
              </button>
              <p v-if="!filteredCatalog.length" class="cy-pricing-model-empty">{{ t('mediaPrices.editor.noMatch') }}</p>
              </div>
            </div>
            <label class="cy-pricing-field">{{ t('mediaPrices.editor.model') }}
              <input v-model="draft.model" :readonly="editing" type="text" :placeholder="t('mediaPrices.editor.modelPlaceholder')" />
            </label>
            <label class="cy-pricing-field">{{ t('mediaPrices.editor.ruleId') }}
              <input v-model="draft.id" :readonly="editing" type="text" placeholder="image-1k-v1" />
            </label>
            <label class="cy-pricing-field">{{ t('mediaPrices.editor.version') }}
              <input v-model="draft.pricingVersion" type="text" :placeholder="t('mediaPrices.editor.versionPlaceholder')" />
            </label>
            <label class="cy-pricing-field">{{ t('mediaPrices.editor.tier') }}
              <input v-model="draft.tier" type="text" :placeholder="t('mediaPrices.editor.tierPlaceholder')" />
            </label>
            <label class="cy-pricing-field">{{ t('mediaPrices.editor.units') }}
              <input v-model.number="draft.units" type="number" min="1" max="16" :readonly="draft.kind === 'video_generation'" />
            </label>
            <label class="cy-pricing-field">{{ t('mediaPrices.editor.sale') }}
              <input v-model.trim="draft.salePrice" type="text" inputmode="decimal" :placeholder="t('mediaPrices.editor.salePlaceholder')" />
            </label>
            <label class="cy-pricing-field">{{ t('mediaPrices.editor.cost') }}
              <input v-model.trim="draft.providerCost" type="text" inputmode="decimal" :placeholder="t('mediaPrices.editor.costPlaceholder')" />
            </label>
            <label class="cy-pricing-field cy-pricing-wide">{{ t('mediaPrices.editor.params') }}
              <textarea v-model="optionsJSON" rows="3" spellcheck="false" placeholder='{"n":1}'></textarea>
              <small>{{ t('mediaPrices.editor.paramsHelp') }}</small>
            </label>
          </div>
          <label class="cy-pricing-check">
            <input v-model="draft.enabled" type="checkbox" />
            <span>{{ t('mediaPrices.editor.enableNow') }}</span>
          </label>
          <label v-if="draft.enabled" class="cy-pricing-check cy-pricing-reviewed">
            <input v-model="reviewed" type="checkbox" />
            <span>{{ t('mediaPrices.editor.confirm') }}</span>
          </label>
          <footer class="cy-pricing-editor-footer">
            <span>{{ draft.enabled ? t('mediaPrices.editor.enabledNote') : t('mediaPrices.editor.draftNote') }}</span>
            <button type="button" class="cy-pricing-primary" :disabled="saving" @click="save">{{ saving ? t('mediaPrices.saving') : t('mediaPrices.editor.save') }}</button>
          </footer>
        </div>
        <div class="cy-pricing-list-head">
          <strong>{{ t('mediaPrices.rules.title') }}</strong>
          <span>{{ t('mediaPrices.rules.hint') }}</span>
        </div>
        <div v-if="!loading && !rules.length" class="cy-pricing-empty">{{ t('mediaPrices.rules.empty') }}</div>
        <div v-for="rule in rules" :key="rule.id" class="cy-pricing-rule">
          <div>
            <strong>{{ rule.model }}</strong>
            <small>{{ rule.id }} · {{ rule.snapshot.tier }} · {{ rule.kind }}</small>
            <small>{{ t('mediaPrices.rules.meta', { sale: rule.snapshot.unit_sale_price_usd, cost: rule.snapshot.unit_provider_cost_usd, units: rule.snapshot.units }) }}</small>
          </div>
          <span class="cy-pricing-state" :class="{ enabled: rule.enabled }">{{ rule.enabled ? t('mediaPrices.rules.enabled') : t('mediaPrices.rules.disabled') }}</span>
          <button type="button" @click="editRule(rule)">{{ t('common.edit') }}</button>
          <button type="button" class="cy-pricing-remove" :disabled="deleting === rule.id" @click="removeRule(rule)">{{ t('common.delete') }}</button>
        </div>
      </section>
    </UiDialog>
  </Teleport>
</template>

<style scoped>
.cy-pricing-overlay { position:fixed; inset:0; z-index:1100; display:grid; place-items:center; padding:16px; background:rgba(4,8,13,.72); backdrop-filter:blur(16px); }
.cy-pricing-panel { width:min(920px,100%); max-height:min(94vh,980px); overflow:auto; border:1px solid var(--border-color,rgba(155,166,172,.24)); border-radius:20px; background:var(--bg-card,#151b22); color:var(--text-primary,#f0f3f5); padding:24px; box-shadow:0 34px 100px rgba(0,0,0,.32); }
.cy-pricing-head { display:flex; justify-content:space-between; align-items:flex-start; gap:20px; }
.cy-pricing-kicker { font-size:10px; font-weight:700; letter-spacing:.13em; color:var(--text-secondary,#9da8b0); }
.cy-pricing-head h2 { font-size:22px; margin:5px 0 8px; letter-spacing:-.025em; }
.cy-pricing-head p { font-size:12px; max-width:650px; color:var(--text-secondary,#9da8b0); line-height:1.6; margin:0; }
.cy-pricing-close { border:0; background:transparent; font-size:27px; color:inherit; padding:0 8px; cursor:pointer; }
.cy-pricing-stats { display:flex; flex-wrap:wrap; gap:10px 24px; margin:18px 0; font-size:12px; color:var(--text-secondary,#9da8b0); }
.cy-pricing-stats strong { color:var(--text-primary,#f0f3f5); font-size:16px; margin-left:5px; }
.cy-pricing-alert { display:flex; flex-wrap:wrap; gap:7px; padding:13px 15px; border:1px solid rgba(201,151,75,.35); border-radius:12px; background:rgba(181,126,48,.06); font-size:12px; line-height:1.65; }
.cy-pricing-alert strong { color:var(--text-primary,#e6e8eb); }
.cy-pricing-alert span { flex:1 1 380px; color:var(--text-secondary,#b7c2ca); }
.cy-pricing-actions { display:flex; gap:10px; flex-wrap:wrap; margin:16px 0; }
.cy-pricing-actions button,.cy-pricing-actions a,.cy-pricing-editor button,.cy-pricing-rule button { border:1px solid var(--border-color,#3b444c); background:transparent; color:inherit; border-radius:10px; padding:9px 13px; font-size:12px; text-decoration:none; cursor:pointer; }
.cy-pricing-primary { background:var(--text-primary,#e9eef0) !important; border-color:transparent !important; color:var(--bg-primary,#12181c) !important; font-weight:650; }
.cy-pricing-actions button:disabled,.cy-pricing-editor button:disabled,.cy-pricing-rule button:disabled { opacity:.5; cursor:not-allowed; }
.cy-pricing-error,.cy-pricing-notice { font-size:12px; border-radius:9px; padding:10px 12px; margin:8px 0; line-height:1.5; }
.cy-pricing-error { border:1px solid rgba(222,111,111,.4); color:#e88d8d; }
.cy-pricing-notice { border:1px solid rgba(98,175,148,.35); color:var(--text-secondary,#aad5c4); }
.cy-pricing-editor { border:1px solid var(--border-color,#3b444c); border-radius:15px; padding:18px; margin:16px 0 20px; }
.cy-pricing-editor-head,.cy-pricing-editor-footer { display:flex; justify-content:space-between; align-items:center; gap:12px; }
.cy-pricing-editor-head strong { font-size:14px; }
.cy-pricing-editor-head button { border:0; }
.cy-pricing-form { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:13px; margin:16px 0; }
.cy-pricing-field { min-width:0; display:flex; flex-direction:column; gap:6px; font-size:11px; color:var(--text-secondary,#aeb9c2); }
.cy-pricing-field input,.cy-pricing-field select,.cy-pricing-field textarea { box-sizing:border-box; width:100%; border:1px solid var(--border-color,#3b444c); background:var(--bg-primary,#10161b); border-radius:9px; color:var(--text-primary,#f0f3f5); padding:10px 11px; font-size:12px; outline-offset:2px; }
.cy-pricing-field textarea { resize:vertical; font-family:ui-monospace,monospace; }
.cy-pricing-field small { line-height:1.5; }
/* iPad Safari: a max-height grid with many implicit rows compresses buttons into
   overlapping lines. A non-shrinking flex list keeps each touch target readable. */
.cy-pricing-wide,.cy-pricing-model-picker { grid-column:1/-1; min-width:0; }
.cy-pricing-model-picker { display:flex; flex-direction:column; gap:7px; }
.cy-pricing-model-hint,.cy-pricing-model-empty { font-size:11px; line-height:1.5; color:var(--text-secondary,#a7b2b9); margin:0; }
.cy-pricing-models { display:flex; flex-direction:column; flex-wrap:nowrap; gap:8px; min-height:0; max-height:288px; overflow-y:auto; overflow-x:hidden; padding:4px; overscroll-behavior:contain; -webkit-overflow-scrolling:touch; }
.cy-pricing-editor .cy-pricing-models button { box-sizing:border-box; display:flex; flex:0 0 auto; flex-direction:row; align-items:center; justify-content:space-between; gap:12px; width:100%; height:auto; min-height:58px; max-height:none; padding:10px 12px; text-align:left; font-size:12px; line-height:1.45; white-space:normal; overflow:visible; }
.cy-pricing-models button span { min-width:0; flex:1 1 auto; overflow-wrap:anywhere; }
.cy-pricing-models button small { min-width:0; max-width:48%; flex:0 1 48%; font-size:11px; line-height:1.4; text-align:right; overflow-wrap:anywhere; color:var(--text-secondary,#b6bec4); }
.cy-pricing-editor .cy-pricing-models button.picked { border-color:var(--text-primary,#c3d0d2); background:rgba(130,150,160,.08); }
.cy-pricing-model-empty { padding:12px; }
.cy-pricing-check { display:flex; gap:9px; align-items:flex-start; font-size:12px; margin:12px 0; line-height:1.6; cursor:pointer; }
.cy-pricing-check input { margin-top:3px; }
.cy-pricing-reviewed { padding:10px; border-radius:9px; border:1px solid rgba(201,151,75,.4); }
.cy-pricing-editor-footer span { font-size:11px; color:var(--text-secondary,#9da8b0); }
.cy-pricing-list-head { display:flex; justify-content:space-between; flex-wrap:wrap; gap:10px; margin:23px 0 12px; font-size:13px; }
.cy-pricing-list-head span,.cy-pricing-empty { font-size:11px; color:var(--text-secondary,#9da8b0); }
.cy-pricing-empty { padding:18px; border:1px dashed var(--border-color,#3b444c); border-radius:11px; }
.cy-pricing-rule { display:flex; align-items:center; gap:12px; padding:12px 0; border-top:1px solid var(--border-color,rgba(155,166,172,.2)); }
.cy-pricing-rule > div { flex:1; min-width:0; display:grid; gap:5px; }
.cy-pricing-rule strong { overflow-wrap:anywhere; font-size:13px; }
.cy-pricing-rule small { font-size:11px; color:var(--text-secondary,#a7b2b9); overflow-wrap:anywhere; }
.cy-pricing-state { font-size:10px; white-space:nowrap; border-radius:10px; padding:4px 7px; background:rgba(155,166,172,.12); }
.cy-pricing-state.enabled { color:#5ebf9b; background:rgba(71,168,132,.12); }
.cy-pricing-rule .cy-pricing-remove { color:#d88686; }
@media (max-width:640px) {
 .cy-pricing-panel { padding:16px; max-height:96vh; border-radius:14px; }
 .cy-pricing-form { grid-template-columns:1fr; }
 .cy-pricing-editor .cy-pricing-models button { flex-direction:column; align-items:flex-start; justify-content:center; gap:3px; min-height:64px; }
 .cy-pricing-models button small { flex:0 0 auto; max-width:100%; text-align:left; }
 .cy-pricing-rule { flex-wrap:wrap; }
 .cy-pricing-rule > div { flex:1 1 100%; }
}
</style>
