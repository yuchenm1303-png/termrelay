<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { onBeforeUnmount, onMounted, ref } from 'vue'

const { t } = useI18n()

// Boolean props are cast to false by Vue when omitted. Keep that fail-closed
// default explicit: a parent must pass canSubmit as true
// before this card can send a paid POST.
const props = withDefaults(defineProps<{ apiKey: string; apiKeyId: number; canSubmit?: boolean }>(), { canSubmit: false })
type MediaTask = {
  id?: string
  task_id?: string
  status?: string
  data?: Array<{ url?: string }>
  message?: string
  error?: { message?: string }
}
const sending = ref(false)
const polling = ref(false)
const taskID = ref('')
const status = ref('')
const error = ref('')
const resultURL = ref('')
let alive = true
const savedTaskSlot = 'cangyuan-media-qa-one-shot:' + props.apiKeyId
function remember(value: string) {
  try { window.sessionStorage.setItem(savedTaskSlot, value) } catch { /* private browsing may disable storage */ }
}
function forget() {
  try { window.sessionStorage.removeItem(savedTaskSlot) } catch { /* no-op */ }
}
onMounted(() => {
  try {
    const previous = window.sessionStorage.getItem(savedTaskSlot) || ''
    if (validTaskID(previous)) {
      taskID.value = previous
      status.value = 'previously_submitted'
    } else if (previous === 'submit_unknown') {
      status.value = 'submit_unknown'
      error.value = t('smokeTest.image.uncertain')
    }
  } catch { /* no-op */ }
})
onBeforeUnmount(() => { alive = false })

const target = '/v1/images/generations'
const prompt = 'A minimalist flat icon: one small red circle centered on a pure white background, without words or other elements.'

function validTaskID(value: string): boolean {
  return /^cyjob_[a-zA-Z0-9_-]{1,240}$/.test(value)
}

async function readJson(response: Response): Promise<MediaTask> {
  const body: unknown = await response.json().catch(() => ({}))
  return body && typeof body === 'object' && !Array.isArray(body) ? body as MediaTask : {}
}

async function refreshStatus() {
  if (!validTaskID(taskID.value) || polling.value) return
  if (!props.apiKey.startsWith('sk-')) {
    error.value = t('smokeTest.image.keyUnavailable')
    return
  }
  polling.value = true
  try {
    const response = await fetch(target + '/' + encodeURIComponent(taskID.value), {
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      headers: { Authorization: 'Bearer ' + props.apiKey, Accept: 'application/json' },
    })
    const data = await readJson(response)
    if (!response.ok) {
      error.value = t('smokeTest.image.queryFailed', { status: response.status })
      return
    }
    status.value = data.status || 'unknown'
    if (status.value === 'completed') {
      const url = data.data?.find(item => typeof item?.url === 'string' && /^https:\/\//.test(item.url))?.url
      if (url) resultURL.value = url
    }
    if (status.value === 'failed') error.value = t('smokeTest.image.failed')
  } catch {
    error.value = t('smokeTest.image.retryQuery')
  } finally {
    polling.value = false
  }
}

async function startSingleImage() {
  if (sending.value || taskID.value || props.canSubmit === false) return
  if (!props.apiKey.startsWith('sk-')) {
    error.value = t('smokeTest.image.invalidKey')
    return
  }
  if (!window.confirm(t('smokeTest.image.confirm'))) return
  sending.value = true
  // Persist the uncertain state BEFORE the POST so reload cannot re-submit it.
  remember('submit_unknown')
  error.value = ''
  resultURL.value = ''
  try {
    const idempotencyKey = 'media-qa-' + crypto.randomUUID()
    const response = await fetch(target, {
      method: 'POST',
      credentials: 'omit',
      cache: 'no-store',
      headers: {
        Authorization: 'Bearer ' + props.apiKey,
        'Idempotency-Key': idempotencyKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        model: 'gpt-image-2.6', prompt, n: 1, async: true, response_format: 'url',
      }),
    })
    const data = await readJson(response)
    if (!response.ok) {
      // A 5xx/timeout can be ambiguous: never create a second paid upstream
      // task even when the browser did receive an HTTP response.
      const definitelyRejected = [400, 401, 402, 403, 404, 413, 415, 422].includes(response.status)
      if (definitelyRejected) {
        forget()
        error.value = t('smokeTest.image.rejected', { status: response.status, message: (data.error?.message || t('smokeTest.image.rejectedHint')).slice(0, 180) })
      } else {
        status.value = 'submit_unknown'
        error.value = t('smokeTest.image.unknownResult', { status: response.status })
      }
      return
    }
    const id = data.task_id || data.id || ''
    if (!validTaskID(id)) {
      error.value = t('smokeTest.image.badTaskId')
      status.value = 'submit_unknown'
      return
    }
    taskID.value = id
    remember(id)
    status.value = data.status || 'queued'
  } catch {
    // A dropped response can mean the upstream already accepted the job.
    // Never reissue this POST automatically or allow a second click.
    status.value = 'submit_unknown'
    error.value = t('smokeTest.image.network')
  } finally {
    sending.value = false
  }
  // Only GET polls may be repeated, never the paid POST.
  if (validTaskID(taskID.value) && alive) {
    for (let i = 0; i < 20 && alive; i++) {
      await new Promise(resolve => setTimeout(resolve, 4500))
      if (!alive || status.value === 'completed' || status.value === 'failed') break
      await refreshStatus()
      if (status.value === 'completed' || status.value === 'failed') break
    }
  }
}
</script>

<template>
  <section class="cy-test">
    <div class="cy-test-head">
      <div>
        <span class="cy-test-kicker">CANGYUAN · CONTROLLED QA</span>
        <h3>{{ t('smokeTest.image.title') }}</h3>
        <i18n-t keypath="smokeTest.image.lead" tag="p" scope="global"><template #model><code>gpt-image-2.6</code></template></i18n-t>
      </div>
      <span class="cy-test-mark">1 / 1</span>
    </div>
    <div class="cy-test-note">
      {{ t('smokeTest.image.note') }}
    </div>
    <div class="cy-test-actions">
      <button type="button" class="cy-test-primary" :disabled="canSubmit === false || sending || Boolean(taskID) || Boolean(status === 'submit_unknown')" @click="startSingleImage">
        {{ sending ? t('smokeTest.submitting') : taskID ? t('smokeTest.submittedOnce') : status === 'submit_unknown' ? t('smokeTest.image.noRetry') : canSubmit === false ? t('smokeTest.quotaUsed') : t('smokeTest.image.generate') }}
      </button>
      <button v-if="taskID" type="button" :disabled="polling" @click="refreshStatus">
        {{ polling ? t('smokeTest.polling') : t('smokeTest.poll') }}
      </button>
    </div>
    <p v-if="status" class="cy-test-status" role="status">{{ t('smokeTest.statusLabel') }}<strong>{{ status }}</strong><span v-if="taskID"> · {{ taskID }}</span></p>
    <p v-if="error" class="cy-test-error" role="alert">{{ error }}</p>
    <a v-if="resultURL" :href="resultURL" target="_blank" rel="noopener noreferrer" class="cy-test-result">{{ t('smokeTest.image.view') }}</a>
  </section>
</template>

<style scoped>
.cy-test { margin:20px 0; padding:21px; background:var(--bg-card,rgba(140,150,160,.05)); color:var(--text-primary,inherit); border:1px solid var(--border-color,rgba(140,150,160,.22)); border-radius:17px; }
.cy-test-head { display:flex; justify-content:space-between; align-items:flex-start; gap:15px; }
.cy-test-kicker { font-size:10px; letter-spacing:.15em; font-weight:700; color:var(--text-secondary,#8d999f); }
.cy-test h3 { font-size:16px; margin:6px 0; font-weight:700; }
.cy-test p { font-size:12px; line-height:1.7; margin:0; color:var(--text-secondary,#929da5); }
.cy-test code { font-family:ui-monospace,monospace; font-size:11px; }
.cy-test-mark { border:1px solid var(--border-color,rgba(140,150,160,.22)); border-radius:15px; white-space:nowrap; padding:5px 10px; font-size:12px; font-weight:700; }
.cy-test-note { font-size:12px; line-height:1.65; background:rgba(160,135,75,.07); padding:11px 13px; border:1px solid rgba(160,135,75,.18); border-radius:11px; margin:15px 0; }
.cy-test-actions { display:flex; gap:9px; flex-wrap:wrap; }
.cy-test-actions button { cursor:pointer; padding:9px 15px; border:1px solid var(--border-color,rgba(140,150,160,.24)); border-radius:11px; font-size:12px; background:transparent; color:inherit; font-weight:600; }
.cy-test-actions button:disabled { opacity:.53; cursor:not-allowed; }
.cy-test-actions .cy-test-primary { background:var(--text-primary,#e1e8ee); color:var(--bg-primary,#101820); border-color:transparent; }
.cy-test .cy-test-status { margin-top:13px; overflow-wrap:anywhere; }
.cy-test .cy-test-status strong { color:var(--text-primary,inherit); }
.cy-test .cy-test-error { color:#d57373; margin-top:9px; }
.cy-test-result { display:inline-block; margin-top:11px; font-size:12px; color:inherit; text-decoration:underline; }
@media (max-width:600px) { .cy-test { padding:16px; } .cy-test-head { flex-direction:column; gap:8px; } .cy-test-actions { flex-direction:column; } .cy-test-actions button { width:100%; } }
</style>
