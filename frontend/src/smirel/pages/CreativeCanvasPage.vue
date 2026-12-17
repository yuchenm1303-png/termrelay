<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { api, getErrorMessage, previewMode } from '../core/api'
import { useSession } from '../core/session'
import {
  blankProject, canConnect, creativeId, importCreativeProject, loadCreativeShelf,
  makeNode, normalizeProject, safeMediaUrl, saveCreativeShelf,
  type CanvasNodeKind, type CanvasTaskStatus, type CreativeNode, type CreativeProject, type CreativeShelf,
} from '../core/creative-canvas'
import { readCreativeAsset, storeCreativeAsset } from '../core/creative-assets'
import {
  listCloudProjects, getCloudProject, putCloudProject, deleteCloudProject, getCreativeMediaQuote,
  getCreativeMediaPresets, type CreativeMediaPreset, type CreativeMediaQuote,
} from '../core/creative-cloud'
import '../styles/creative-canvas.css'

const { t } = useI18n()

type KeyOption = {
  id: number
  name?: string
  key?: string
  status?: string
  group_id?: number | null
  group?: { id: number; name: string; platform?: string }
}
type TaskResponse = {
  id?: string
  task_id?: string
  status?: CanvasTaskStatus
  video_url?: string
  data?: Array<{ url?: string }>
  expires_at?: number
  refunded?: boolean
  submitted?: boolean
  error?: { message?: string; type?: string; code?: string }
}
type PointerDrag =
  | { mode: 'pan'; pointerId: number; clientX: number; clientY: number; panX: number; panY: number }
  | { mode: 'node'; pointerId: number; clientX: number; clientY: number; x: number; y: number; nodeId: string; moved: boolean }

const { state } = useSession()
const userId = computed(() => state.user?.id ?? 0)
// Keep the owner bound to its shelf even during logout/fast account changes.
// Otherwise an unmount could write the previous user's draft under user 0.
let shelfOwnerId = userId.value
const shelf = ref<CreativeShelf>(loadCreativeShelf(shelfOwnerId))
const project = computed(() => shelf.value.projects.find(p => p.id === shelf.value.activeId) || shelf.value.projects[0])
const selectedId = ref('')
const selectedNode = computed(() => project.value?.nodes.find(node => node.id === selectedId.value) || null)
const connectionFrom = ref('')
const viewport = ref<HTMLElement | null>(null)
const assetInput = ref<HTMLInputElement | null>(null)
const importInput = ref<HTMLInputElement | null>(null)
const assetTarget = ref('')
const assetUrls = reactive<Record<string, string>>({})
const zoom = ref(0.86)
const panX = ref(65)
const panY = ref(92)
const notice = ref(t('canvas.state.autosave'))
const error = ref('')
const saveState = ref(t('canvas.state.savedLocal'))
const cloudState = ref(t('canvas.cloud.connecting'))
const cloudReady = ref(false)
const cloudConflict = ref(false)
const cloudVersions = new Map<string, number>()
const cloudHashes = new Map<string, string>()
let cloudEpoch = 0
let cloudSaveChain: Promise<void> = Promise.resolve()
const apiKeys = ref<KeyOption[]>([])
const selectedKeyId = ref('')
const keyLoading = ref(false)
let keyRequestEpoch = 0
const presets = ref<CreativeMediaPreset[]>([])
const presetsLoading = ref(false)
const keyProblem = ref('')
let presetEpoch = 0
const quoteLoading = ref(false)
const latestQuote = ref<CreativeMediaQuote | null>(null)
const quotedNodeId = ref('')
const quotedPayloadJSON = ref('')
const runningNodes = reactive<Record<string, boolean>>({})
const pollingNodes = reactive<Record<string, boolean>>({})
const undoStack = ref<string[]>([])
const redoStack = ref<string[]>([])
let drag: PointerDrag | null = null
const touchPoints = new Map<number, { x: number; y: number }>()
let pinch: { initialDistance: number; initialZoom: number; worldX: number; worldY: number } | null = null
let saveHandle: number | undefined
let destroyed = false
let hydrationVersion = 0
const pollingTimers = new Set<number>()
const maxProjects = 20

const toolIcons: Record<CanvasNodeKind, string> = { prompt: 'Aa', image: '▧', video: '▷', note: '✎' }
const tools = computed(() => (Object.keys(toolIcons) as CanvasNodeKind[]).map((kind) => ({
  kind, icon: toolIcons[kind], label: t(`canvas.tools.${kind}`), hint: t(`canvas.tools.${kind}Hint`),
})))
const kindName = (kind: CanvasNodeKind) => t(`canvas.kinds.${kind}`)
const statusName = (status: CanvasTaskStatus) => t(`canvas.status.${status}`)
const nodeWidth = 294
const nodePortY = 104
const stageStyle = computed(() => ({
  transform: `translate3d(${panX.value}px,${panY.value}px,0) scale(${zoom.value})`,
}))
// Tile the backdrop in screen coordinates rather than clipping it to the
// finite SVG layer; this keeps the dotted canvas visually infinite.
const gridStyle = computed(() => ({
  backgroundSize: `${23 * zoom.value}px ${23 * zoom.value}px`,
  backgroundPosition: `${panX.value}px ${panY.value}px`,
}))
const edges = computed(() => {
  const map = new Map(project.value?.nodes.map(node => [node.id, node]) || [])
  return (project.value?.links || []).flatMap(link => {
    const a = map.get(link.from)
    const b = map.get(link.to)
    if (!a || !b) return []
    const x1 = a.x + nodeWidth
    const y1 = a.y + nodePortY
    const x2 = b.x
    const y2 = b.y + nodePortY
    const dx = Math.max(65, Math.abs(x2 - x1) * 0.48)
    return [{ id: link.id, from: link.from, to: link.to, d: `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}` }]
  })
})
const activeKey = computed(() => apiKeys.value.find(k => String(k.id) === selectedKeyId.value) || null)
// Media billing only runs through OpenAI-platform groups; other keys stay
// visible (so nothing looks "missing") but are labelled and sorted last.
function keyUsable(key: KeyOption) { return !key.group?.platform || key.group.platform === 'openai' }
const sortedKeys = computed(() => [...apiKeys.value].sort((a, b) => Number(keyUsable(b)) - Number(keyUsable(a))))
const nodePresets = computed(() => selectedNode.value
  ? presets.value.filter(item => item.kind === selectedNode.value!.kind) : [])
const selectedPresetId = computed(() => {
  const node = selectedNode.value
  if (!node) return ''
  return nodePresets.value.find(item => item.model === node.model && presetMatches(item, node.options))?.id || ''
})
// Preview 01: keep paid generation out of the general public UI until
// authenticated exact USD price quotes are implemented.
const isRunReady = computed(() => Boolean(state.user?.role === 'admin' &&
  activeKey.value?.key && activeKey.value.status === 'active' && !previewMode))
const canUndo = computed(() => undoStack.value.length > 0)
const canRedo = computed(() => redoStack.value.length > 0)

function feedback(text: string) { notice.value = text; error.value = '' }
function problem(text: string) { error.value = text }
function snapshot() {
  if (!project.value) return
  touchProject()
  undoStack.value.push(JSON.stringify({ nodes: project.value.nodes, links: project.value.links }))
  if (undoStack.value.length > 35) undoStack.value.shift()
  redoStack.value = []
}
function history(action: 'undo' | 'redo') {
  if (!project.value) return
  const source = action === 'undo' ? undoStack.value : redoStack.value
  const target = action === 'undo' ? redoStack.value : undoStack.value
  const previous = source.pop()
  if (!previous) return
  target.push(JSON.stringify({ nodes: project.value.nodes, links: project.value.links }))
  const state = JSON.parse(previous) as Pick<CreativeProject, 'nodes' | 'links'>
  project.value.nodes = state.nodes
  project.value.links = state.links
  if (!project.value.nodes.some(node => node.id === selectedId.value)) selectedId.value = ''
  void hydrateAssets()
}
function touchProject() {
  if (project.value) project.value.updatedAt = new Date().toISOString()
}
function saveNow() {
  if (!project.value) return
  try {
    saveCreativeShelf(shelfOwnerId, shelf.value)
    saveState.value = t('canvas.state.savedLocal')
    if (cloudReady.value) queueCloudSave()
  } catch (err) {
    saveState.value = t('canvas.state.saveFailed')
    problem(getErrorMessage(err))
  }
}

// Local persistence is always the fallback. Cloud writes are serialized and
// version-gated, so an outdated device cannot silently overwrite revisions.
function queueCloudSave(targetId = project.value?.id) {
  if (!cloudReady.value || !targetId || previewMode) return
  const owner = shelfOwnerId
  const epoch = cloudEpoch
  const id = targetId
  const candidate = shelf.value.projects.find(item => item.id === id)
  if (!candidate) return
  const content = JSON.stringify(candidate)
  if (cloudHashes.get(id) === content) return
  cloudSaveChain = cloudSaveChain.catch(() => {}).then(async () => {
    if (destroyed || !cloudReady.value || cloudEpoch !== epoch || shelfOwnerId !== owner) return
    const current = shelf.value.projects.find(p => p.id === id)
    if (!current) return
    const latest = JSON.stringify(current)
    if (cloudHashes.get(id) === latest) return
    cloudState.value = t('canvas.cloud.syncing')
    try {
      const version = cloudVersions.get(id) || 0
      const saved = await putCloudProject(JSON.parse(latest) as CreativeProject, version)
      if (destroyed || cloudEpoch !== epoch || shelfOwnerId !== owner) return
      cloudVersions.set(id, saved.version)
      cloudHashes.set(id, latest)
      cloudState.value = t('canvas.cloud.synced')
      if (JSON.stringify(shelf.value.projects.find(p => p.id === id)) !== latest) {
        queueCloudSave(id) // A second edit arrived while the first write was pending.
      }
    } catch (caught) {
      if (destroyed || cloudEpoch !== epoch || shelfOwnerId !== owner) return
      cloudReady.value = false
      cloudConflict.value = true
      cloudState.value = t('canvas.cloud.paused')
      problem(t('canvas.msg.cloudSaveFailed') +
        getErrorMessage(caught).slice(0, 95))
    }
  })
}

async function connectCloud() {
  const owner = shelfOwnerId
  const epoch = ++cloudEpoch
  cloudReady.value = false
  cloudConflict.value = false
  cloudState.value = previewMode ? t('canvas.cloud.previewOnly') : t('canvas.cloud.connecting')
  cloudVersions.clear()
  cloudHashes.clear()
  if (previewMode || owner <= 0) return
  try {
    const metas = await listCloudProjects()
    if (destroyed || cloudEpoch !== epoch || shelfOwnerId !== owner) return
    const remote = await Promise.all(metas.map(async item => ({
      meta: item, snapshot: await getCloudProject(item.id),
    })))
    if (destroyed || cloudEpoch !== epoch || shelfOwnerId !== owner) return

    const current = shelf.value.projects
    const remoteIds = new Set(remote.map(item => item.meta.id))
    const merged: CreativeProject[] = []
    let recoveryCount = 0
    for (const item of remote) {
      const verified = normalizeProject(item.snapshot.project)
      if (!verified || verified.id !== item.meta.id || item.snapshot.version !== item.meta.version) {
        throw Error(t('canvas.msg.cloudIncomplete'))
      }
      const local = current.find(p => p.id === verified.id)
      if (local && JSON.stringify(local) !== JSON.stringify(verified)) {
        // Never overwrite an unsynced local edit. Fork it as an independent
        // project rather than replaying stale versions over a remote document.
        // This is a same-user recovery copy, not an untrusted JSON import:
        // retain owned task IDs and local asset refs so an uncertain paid job
        // can still be queried without ever resubmitting it.
        const recovery: CreativeProject = {
          ...JSON.parse(JSON.stringify(local)) as CreativeProject,
          id: creativeId(),
          title: (local.title.slice(0, 72) + t('canvas.msg.localRecovery')).slice(0, 90),
          updatedAt: new Date().toISOString(),
        }
        merged.push(recovery)
        recoveryCount += 1
      }
      merged.push(verified)
      cloudVersions.set(verified.id, item.meta.version)
      cloudHashes.set(verified.id, JSON.stringify(verified))
    }
    for (const item of current) if (!remoteIds.has(item.id)) merged.push(item)
    if (merged.length > maxProjects) {
      throw Error(t('canvas.msg.tooManyProjects'))
    }
    const active = shelf.value.activeId
    shelf.value = {
      projects: merged.length ? merged : [blankProject()],
      activeId: merged.some(item => item.id === active) ? active : (merged[0]?.id || ''),
    }
    if (!merged.length) shelf.value.activeId = shelf.value.projects[0].id
    cloudReady.value = true
    cloudState.value = t('canvas.cloud.connected')
    saveCreativeShelf(owner, shelf.value)
    if (recoveryCount) {
      feedback(t('canvas.msg.recoveryCopies', { count: recoveryCount }))
    }
    // Upload any local-only projects that have never been stored remotely,
    // not just whichever canvas happens to be selected on this device.
    for (const item of shelf.value.projects) {
      if (!cloudVersions.has(item.id)) queueCloudSave(item.id)
    }
    void hydrateAssets()
  } catch (caught) {
    if (destroyed || cloudEpoch !== epoch || shelfOwnerId !== owner) return
    cloudReady.value = false
    cloudState.value = t('canvas.cloud.offline')
    problem(t('canvas.msg.cloudUnavailable') + getErrorMessage(caught))
  }
}

function resetView() {
  zoom.value = 0.86
  panX.value = 70
  panY.value = 105
}
function switchProject(id: string) {
  if (!shelf.value.projects.some(item => item.id === id)) return
  shelf.value.activeId = id
  selectedId.value = ''
  connectionFrom.value = ''
  undoStack.value = []
  redoStack.value = []
  resetView()
  void hydrateAssets()
}
function makeProject() {
  if (shelf.value.projects.length >= maxProjects) return problem(t('canvas.msg.maxLocal'))
  const next = blankProject()
  shelf.value.projects.unshift(next)
  switchProject(next.id)
  feedback(t('canvas.msg.created'))
}
function copyProject() {
  if (!project.value || shelf.value.projects.length >= maxProjects) return
  const old = project.value
  const ids = new Map<string, string>()
  const nodes = old.nodes.map(node => {
    const id = creativeId()
    ids.set(node.id, id)
    return { ...node, id, taskId: '', taskKeyId: null, status: 'idle' as CanvasTaskStatus, failureReason: '' }
  })
  const copy = { ...blankProject(old.title + t('canvas.msg.copySuffix')), nodes,
    links: old.links.map(link => ({ id: creativeId(), from: ids.get(link.from)!, to: ids.get(link.to)! })) }
  shelf.value.projects.unshift(copy)
  switchProject(copy.id)
  feedback(t('canvas.msg.copied'))
}
async function removeProject() {
  if (!project.value || !window.confirm(t('canvas.msg.confirmDelete'))) return
  const id = project.value.id
  if (!cloudReady.value && !previewMode) return problem(t('canvas.msg.deleteNeedsCloud'))
  try {
    const version = cloudVersions.get(id)
    if (version && !previewMode) {
      await cloudSaveChain
      const currentVersion = cloudVersions.get(id)
      if (!currentVersion) throw Error(t('canvas.msg.noVersion'))
      await deleteCloudProject(id, currentVersion)
      cloudVersions.delete(id)
      cloudHashes.delete(id)
    }
    shelf.value.projects = shelf.value.projects.filter(p => p.id !== id)
    if (shelf.value.projects.length === 0) shelf.value.projects.push(blankProject())
    switchProject(shelf.value.projects[0].id)
    feedback(t('canvas.msg.deleted'))
  } catch (caught) { problem(t('canvas.msg.deleteFailed') + getErrorMessage(caught)) }
}
function insert(kind: CanvasNodeKind) {
  if (!project.value) return
  if (project.value.nodes.length >= 120) return problem(t('canvas.msg.maxNodes'))
  const bounds = viewport.value?.getBoundingClientRect()
  const centerX = bounds ? (bounds.width * 0.48 - panX.value) / zoom.value : 440
  const centerY = bounds ? (bounds.height * 0.48 - panY.value) / zoom.value : 300
  snapshot()
  const spot = freeSpot(centerX - nodeWidth / 2, centerY - nodeHeight / 2)
  const node = makeNode(kind, spot.x, spot.y)
  project.value.nodes.push(node)
  selectedId.value = node.id
  feedback(t('canvas.msg.nodeAdded', { kind: kindName(kind) }))
}
// Search outward from the viewport centre for a slot that does not cover an
// existing node, so a new node never hides the ones already on the board.
const nodeHeight = 236
function freeSpot(x: number, y: number): { x: number; y: number } {
  const taken = project.value?.nodes || []
  const overlaps = (px: number, py: number) => taken.some(n =>
    px < n.x + nodeWidth + 24 && n.x < px + nodeWidth + 24 && py < n.y + nodeHeight + 24 && n.y < py + nodeHeight + 24)
  for (let ring = 0; ring < 7; ring += 1) {
    for (let step = 0; step < Math.max(1, ring * 8); step += 1) {
      const angle = ring === 0 ? 0 : (step / (ring * 8)) * Math.PI * 2
      const px = Math.round((x + Math.cos(angle) * ring * (nodeWidth + 36)) / 8) * 8
      const py = Math.round((y + Math.sin(angle) * ring * (nodeHeight + 36)) / 8) * 8
      if (!overlaps(px, py)) return { x: px, y: py }
    }
  }
  return { x: x + 24, y: y + 24 }
}
function choose(id: string) { selectedId.value = id; error.value = '' }
function duplicateNode() {
  if (!project.value || !selectedNode.value || project.value.nodes.length >= 120) return
  snapshot()
  const original = selectedNode.value
  const item: CreativeNode = {
    ...original, id: creativeId(), x: original.x + 42, y: original.y + 55,
    taskId: '', taskKeyId: null, status: 'idle', resultUrl: '', resultExpiresAt: 0, failureReason: '',
  }
  project.value.nodes.push(item)
  selectedId.value = item.id
}
function deleteNode() {
  if (!project.value || !selectedNode.value) return
  snapshot()
  const id = selectedNode.value.id
  project.value.nodes = project.value.nodes.filter(node => node.id !== id)
  project.value.links = project.value.links.filter(link => link.from !== id && link.to !== id)
  selectedId.value = ''
  connectionFrom.value = connectionFrom.value === id ? '' : connectionFrom.value
  touchProject()
}
function clearLinks() {
  if (!project.value || !selectedNode.value) return
  snapshot()
  const id = selectedNode.value.id
  project.value.links = project.value.links.filter(link => link.from !== id && link.to !== id)
}
function beginConnect(id: string) {
  connectionFrom.value = connectionFrom.value === id ? '' : id
  if (connectionFrom.value) feedback(t('canvas.msg.connecting'))
}
function endConnect(id: string) {
  if (!project.value || !connectionFrom.value) return
  if (!canConnect(project.value, connectionFrom.value, id)) return problem(t('canvas.msg.cannotConnect'))
  snapshot()
  project.value.links.push({ id: creativeId(), from: connectionFrom.value, to: id })
  connectionFrom.value = ''
  feedback(t('canvas.msg.connected'))
}
function clearConnection() { connectionFrom.value = '' }

function touchMidpoint() {
  const [a, b] = [...touchPoints.values()]
  if (!a || !b) return null
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.hypot(b.x - a.x, b.y - a.y) }
}
function trackPointerDown(event: PointerEvent) {
  if (event.pointerType !== 'touch') return
  touchPoints.set(event.pointerId, { x: event.clientX, y: event.clientY })
  if (touchPoints.size < 2) return
  const midpoint = touchMidpoint()
  const bounds = viewport.value?.getBoundingClientRect()
  if (!midpoint || !bounds || midpoint.distance < 12) return
  pinch = {
    initialDistance: midpoint.distance, initialZoom: zoom.value,
    worldX: (midpoint.x - bounds.left - panX.value) / zoom.value,
    worldY: (midpoint.y - bounds.top - panY.value) / zoom.value,
  }
  drag = null
}
function trackPointerMove(event: PointerEvent) {
  if (!touchPoints.has(event.pointerId)) return
  touchPoints.set(event.pointerId, { x: event.clientX, y: event.clientY })
  if (!pinch || touchPoints.size < 2) return
  const midpoint = touchMidpoint()
  const bounds = viewport.value?.getBoundingClientRect()
  if (!midpoint || !bounds) return
  zoom.value = Math.min(1.7, Math.max(.4, pinch.initialZoom * midpoint.distance / pinch.initialDistance))
  panX.value = midpoint.x - bounds.left - pinch.worldX * zoom.value
  panY.value = midpoint.y - bounds.top - pinch.worldY * zoom.value
}
function trackPointerEnd(event: PointerEvent) {
  touchPoints.delete(event.pointerId)
  if (touchPoints.size < 2) pinch = null
}
function pointerStartPan(event: PointerEvent) {
  if (touchPoints.size > 1) return
  if (event.button !== 0 && event.pointerType === 'mouse') return
  selectedId.value = ''
  drag = { mode: 'pan', pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY, panX: panX.value, panY: panY.value }
  ;(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId)
}
function pointerStartNode(event: PointerEvent, node: CreativeNode) {
  if (touchPoints.size > 1) return
  if (event.button !== 0 && event.pointerType === 'mouse') return
  if ((event.target as HTMLElement).closest('button, input, textarea, a')) return
  choose(node.id)
  drag = { mode: 'node', pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY,
    x: node.x, y: node.y, nodeId: node.id, moved: false }
  ;(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId)
}
function pointerMove(event: PointerEvent) {
  if (pinch || !drag || drag.pointerId !== event.pointerId) return
  const dx = event.clientX - drag.clientX
  const dy = event.clientY - drag.clientY
  if (drag.mode === 'pan') {
    panX.value = drag.panX + dx
    panY.value = drag.panY + dy
  } else {
    const movement = drag
    if (!movement.moved && Math.abs(dx) + Math.abs(dy) > 4) {
      snapshot()
      movement.moved = true
    }
    if (!movement.moved) return
    const node = project.value.nodes.find(n => n.id === movement.nodeId)
    if (!node) return
    const oldX = movement.x
    const oldY = movement.y
    node.x = Math.max(-8000, Math.min(8000, Math.round((oldX + dx / zoom.value) / 8) * 8))
    node.y = Math.max(-8000, Math.min(8000, Math.round((oldY + dy / zoom.value) / 8) * 8))
  }
}
function finishPointer(event: PointerEvent) {
  if (!drag || drag.pointerId !== event.pointerId) return
  if (drag.mode === 'node' && drag.moved) touchProject()
  drag = null
}
function zoomTo(next: number, pivotX?: number, pivotY?: number) {
  const old = zoom.value
  const scale = Math.min(1.7, Math.max(0.4, Number(next.toFixed(2))))
  const bounds = viewport.value?.getBoundingClientRect()
  const cx = pivotX ?? (bounds?.width || 880) / 2
  const cy = pivotY ?? (bounds?.height || 550) / 2
  panX.value = cx - (cx - panX.value) * (scale / old)
  panY.value = cy - (cy - panY.value) * (scale / old)
  zoom.value = scale
}
function onWheel(event: WheelEvent) {
  if (event.ctrlKey || event.metaKey) {
    const box = viewport.value?.getBoundingClientRect()
    zoomTo(zoom.value * (event.deltaY > 0 ? 0.92 : 1.08),
      event.clientX - (box?.left || 0), event.clientY - (box?.top || 0))
  } else {
    panX.value -= event.deltaX
    panY.value -= event.deltaY
  }
}
function onKeyboard(event: KeyboardEvent) {
  const target = event.target as HTMLElement | null
  if (target?.closest('input,textarea,select,[contenteditable="true"]')) return
  if (event.key === 'Escape') clearConnection()
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
    event.preventDefault()
    history(event.shiftKey ? 'redo' : 'undo')
  }
  if (event.key === 'Delete' || event.key === 'Backspace') {
    if (selectedNode.value) { event.preventDefault(); deleteNode() }
  }
}
function downloadProject() {
  if (!project.value) return
  const blob = new Blob([JSON.stringify(project.value, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = 'muxway-canvas-' + new Date().toISOString().slice(0, 10) + '.json'
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 2000)
  feedback(t('canvas.msg.exported'))
}
function importPick() { importInput.value?.click() }
async function onImport(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  try {
    if (shelf.value.projects.length >= maxProjects) throw Error(t('canvas.msg.localLimit'))
    if (file.size > 500_000) throw Error(t('canvas.msg.fileTooLarge'))
    const incoming = importCreativeProject(await file.text())
    shelf.value.projects.unshift(incoming)
    switchProject(incoming.id)
    feedback(t('canvas.msg.imported'))
  } catch (err) { problem(getErrorMessage(err)) }
  finally { input.value = '' }
}
function pickAsset() {
  if (!selectedNode.value) return
  assetTarget.value = selectedNode.value.id
  assetInput.value?.click()
}
async function onAsset(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file || !assetTarget.value) return
  const node = project.value.nodes.find(n => n.id === assetTarget.value)
  try {
    if (!node) throw Error(t('canvas.msg.noNode'))
    if (node.kind !== 'image' && node.kind !== 'video') throw Error(t('canvas.msg.assetKinds'))
    if (node.kind === 'image' && !file.type.startsWith('image/')) throw Error(t('canvas.msg.assetImage'))
    if (node.kind === 'video' && !file.type.startsWith('video/')) throw Error(t('canvas.msg.assetVideo'))
    const assetId = creativeId()
    await storeCreativeAsset(shelfOwnerId, assetId, file)
    snapshot()
    node.assetId = assetId
    if (assetUrls[node.id]) URL.revokeObjectURL(assetUrls[node.id])
    assetUrls[node.id] = URL.createObjectURL(file)
    feedback(t('canvas.msg.assetSaved'))
  } catch (err) { problem(getErrorMessage(err)) }
  finally { (event.target as HTMLInputElement).value = ''; assetTarget.value = '' }
}
async function hydrateAssets() {
  const version = ++hydrationVersion
  await nextTick()
  if (destroyed || version !== hydrationVersion) return
  const ownerId = shelfOwnerId
  const projectId = project.value.id
  for (const key of Object.keys(assetUrls)) {
    URL.revokeObjectURL(assetUrls[key])
    delete assetUrls[key]
  }
  for (const node of project.value.nodes) {
    if (!node.assetId) continue
    try {
      const data = await readCreativeAsset(ownerId, node.assetId)
      // Never attach another user's local asset after a fast account switch.
      if (!destroyed && version === hydrationVersion && ownerId === shelfOwnerId &&
        project.value.id === projectId && data) {
        assetUrls[node.id] = URL.createObjectURL(data)
      }
    } catch { /* a missing local binary should not prevent editing the project */ }
  }
}
function displayMedia(node: CreativeNode): string {
  return assetUrls[node.id] || (resultExpired(node) ? '' : safeMediaUrl(node.resultUrl))
}
function typeOfMedia(node: CreativeNode): 'image' | 'video' {
  return node.kind === 'video' ? 'video' : 'image'
}
function inputPrompt(node: CreativeNode): string {
  const prior = project.value.links
    .map(link => link.to === node.id ? project.value.nodes.find(n => n.id === link.from) : null)
    .find((n): n is CreativeNode => Boolean(n?.kind === 'prompt'))
  return (prior?.prompt || node.prompt).trim()
}

// The selected key ID (never the secret) is remembered per signed-in user so
// a reload can resume task polling and keep the same billing choice.
function keyPrefKey(owner = shelfOwnerId) { return 'muxway.creation.key.v1:' + owner }
async function loadKeys() {
  if (previewMode) return
  const epoch = ++keyRequestEpoch
  const owner = shelfOwnerId
  keyLoading.value = true
  try {
    const response = await api.get<KeyOption[] | { items?: KeyOption[] }>('/keys', { params: { page: 1, page_size: 100 } })
    // Old account's JWT request may resolve after logout/relogin.
    // Never rehydrate keys or update selection across that boundary.
    if (destroyed || owner !== shelfOwnerId || epoch !== keyRequestEpoch) return
    const list = Array.isArray(response.data) ? response.data : (response.data.items || [])
    apiKeys.value = list.filter(key => key.status === 'active' && typeof key.key === 'string' && key.key.startsWith('sk-'))
    const remembered = localStorage.getItem(keyPrefKey(owner)) || ''
    const usable = apiKeys.value.filter(keyUsable)
    if (apiKeys.value.some(key => String(key.id) === selectedKeyId.value)) {
      // keep the user's current choice
    } else if (apiKeys.value.some(key => String(key.id) === remembered)) {
      selectedKeyId.value = remembered
    } else if (usable.length === 1) {
      selectedKeyId.value = String(usable[0].id)
    }
    resumePolling()
  } catch (err) {
    if (!destroyed && owner === shelfOwnerId && epoch === keyRequestEpoch) {
      problem(t('canvas.msg.keysFailed') + getErrorMessage(err))
    }
  } finally {
    if (epoch === keyRequestEpoch) keyLoading.value = false
  }
}

async function loadPresets() {
  if (previewMode) return
  const epoch = ++presetEpoch
  const owner = shelfOwnerId
  const keyID = activeKey.value?.id
  presetsLoading.value = true
  try {
    const result = await getCreativeMediaPresets(keyID)
    if (destroyed || epoch !== presetEpoch || owner !== shelfOwnerId) return
    presets.value = result.presets
    keyProblem.value = result.key_problem
  } catch {
    if (destroyed || epoch !== presetEpoch) return
    presets.value = []
    keyProblem.value = ''
  } finally {
    if (epoch === presetEpoch) presetsLoading.value = false
  }
}
function canonicalOptions(value: Record<string, unknown>): string {
  return JSON.stringify(Object.keys(value).sort().reduce<Record<string, unknown>>((out, name) => {
    out[name] = value[name]
    return out
  }, {}))
}
function presetMatches(preset: CreativeMediaPreset, optionsText: string): boolean {
  try {
    const parsed = JSON.parse(optionsText || '{}') as Record<string, unknown>
    const own = { ...parsed }
    delete own.canvas_use_input_image
    if (preset.kind === 'image' && own.n === undefined) own.n = 1
    const wanted = { ...preset.options }
    if (preset.kind === 'image' && wanted.n === undefined) wanted.n = 1
    return canonicalOptions(own) === canonicalOptions(wanted)
  } catch { return false }
}
function applyPreset(node: CreativeNode, id: string) {
  const preset = nodePresets.value.find(item => item.id === id)
  if (!preset) return
  snapshot()
  const options: Record<string, unknown> = { ...preset.options }
  if (node.kind === 'image' && options.n === undefined) options.n = 1
  if (node.kind === 'video' && preset.needs_reference) options.canvas_use_input_image = true
  node.model = preset.model
  node.options = JSON.stringify(options)
  latestQuote.value = null
  feedback(t('canvas.media.presetApplied', { model: preset.model }))
}
function presetLabel(preset: CreativeMediaPreset): string {
  const price = preset.total_sale_usd ? ' · $' + preset.total_sale_usd.replace(/0+$/, '').replace(/\.$/, '') : ''
  const options = Object.entries(preset.options).filter(([name]) => name !== 'n')
    .map(([name, value]) => name + '=' + String(value)).join(', ')
  const reference = preset.needs_reference ? ' · ' + t('canvas.media.needsReference') : ''
  const blocked = activeKey.value && !preset.available ? ' · ' + t('canvas.media.unavailable') : ''
  return preset.model + (options ? ' (' + options + ')' : '') + price + reference + blocked
}

// Turn server messages (English, stable) into an explanation with a fix.
const mediaErrorHints: Array<[RegExp, string]> = [
  [/requests-per-minute|rate.?limit|too many requests/i, 'rateLimited'],
  [/not eligible for media billing|Media group is unavailable/i, 'keyNotEligible'],
  [/image generation/i, 'imageDisabled'],
  [/balance-billed|subscription/i, 'subscriptionGroup'],
  [/No schedulable media account|No available media account/i, 'noAccount'],
  [/approved price|verified price|no enabled verified/i, 'noPrice'],
  [/Insufficient balance|insufficient/i, 'balance'],
  [/price changed|quote must be refreshed|Refresh the quote/i, 'priceChanged'],
  [/API Key not found|Invalid API key/i, 'keyMissing'],
  [/content|moderation|policy|safety|blocked/i, 'contentBlocked'],
]
function explainMediaError(message: string, status = 0): string {
  const text = String(message || '')
  if (status === 429) return t('canvas.media.err.rateLimited')
  for (const [pattern, key] of mediaErrorHints) {
    if (pattern.test(text)) return t('canvas.media.err.' + key) + (text ? '（' + text.slice(0, 120) + '）' : '')
  }
  return text || t('canvas.media.err.unknown', { status })
}
const keyProblemText = computed(() => keyProblem.value ? t('canvas.media.keyProblem.' + keyProblem.value) : '')

function safeTaskId(value: unknown): string {
  return typeof value === 'string' && /^cyjob_[a-zA-Z0-9_-]{1,72}$/.test(value) ? value : ''
}
function resultExpired(node: CreativeNode): boolean {
  return node.resultExpiresAt > 0 && node.resultExpiresAt * 1000 < Date.now()
}
function expiryText(node: CreativeNode): string {
  if (!node.resultExpiresAt) return ''
  return new Date(node.resultExpiresAt * 1000).toLocaleString()
}
type TaskCheck = 'running' | 'done' | 'retry' | 'stop'
// One GET of the owner-scoped task. Never re-POSTs; transient failures and
// rate limits ask the caller to back off instead of marking the node failed.
async function fetchTask(node: CreativeNode, manual = true): Promise<TaskCheck> {
  const key = apiKeys.value.find(item => item.id === node.taskKeyId)
  if (!key?.key) { if (manual) problem(t('canvas.msg.originalKey')); return 'stop' }
  if (!safeTaskId(node.taskId) || pollingNodes[node.id]) return 'stop'
  pollingNodes[node.id] = true
  try {
    const path = node.kind === 'video'
      ? '/v1/videos/' + encodeURIComponent(node.taskId)
      : '/v1/images/generations/' + encodeURIComponent(node.taskId)
    const response = await fetch(path, {
      headers: { Authorization: 'Bearer ' + key.key, Accept: 'application/json' },
      method: 'GET', cache: 'no-store', credentials: 'omit',
    })
    if (response.status === 429 || response.status >= 500) return 'retry'
    const data = await response.json() as TaskResponse
    if (!response.ok) {
      if (manual) problem(explainMediaError(data.error?.message || '', response.status))
      return response.status === 404 ? 'stop' : 'retry'
    }
    if (data.status) node.status = data.status
    if (node.status === 'completed') {
      const result = node.kind === 'video' ? data.video_url : data.data?.[0]?.url
      node.resultUrl = safeMediaUrl(result)
      node.resultExpiresAt = Number.isSafeInteger(data.expires_at) ? Number(data.expires_at) : 0
      node.failureReason = ''
      saveNow()
      feedback(node.resultUrl ? t('canvas.msg.done') : t('canvas.msg.doneNoUrl'))
      return 'done'
    }
    if (node.status === 'failed') {
      const reason = explainMediaError(data.error?.message || '')
      node.failureReason = reason.slice(0, 240)
      saveNow()
      problem(t('canvas.media.taskFailed', { reason }) +
        (data.refunded ? t('canvas.media.refunded') : t('canvas.media.refundPending')))
      return 'done'
    }
    if (manual) feedback(t('canvas.media.stillRunning', { status: statusName(node.status) }))
    return 'running'
  } catch {
    return 'retry'
  } finally {
    pollingNodes[node.id] = false
  }
}
// Videos routinely take minutes; images seconds. Poll on a per-kind budget
// with exponential backoff on 429/5xx, and only one loop per node.
const pollingLoops = new Set<string>()
function startPolling(node: CreativeNode) {
  if (pollingLoops.has(node.id) || !safeTaskId(node.taskId)) return
  pollingLoops.add(node.id)
  const base = node.kind === 'video' ? 10000 : 5000
  const deadline = Date.now() + (node.kind === 'video' ? 25 : 4) * 60000
  const owner = shelfOwnerId
  let delay = base
  const tick = () => {
    const timer = window.setTimeout(async () => {
      pollingTimers.delete(timer)
      if (destroyed || owner !== shelfOwnerId || !project.value?.nodes.includes(node)) {
        pollingLoops.delete(node.id); return
      }
      const outcome = await fetchTask(node, false)
      if (outcome === 'done' || outcome === 'stop') { pollingLoops.delete(node.id); return }
      if (Date.now() > deadline) {
        pollingLoops.delete(node.id)
        feedback(t('canvas.media.pollTimeout'))
        return
      }
      delay = outcome === 'retry' ? Math.min(delay * 2, 60000) : base
      tick()
    }, delay)
    pollingTimers.add(timer)
  }
  tick()
}
function resumePolling() {
  for (const node of project.value?.nodes || []) {
    if (safeTaskId(node.taskId) && ['reserved', 'queued', 'in_progress'].includes(node.status) &&
      apiKeys.value.some(key => key.id === node.taskKeyId)) startPolling(node)
  }
}
function unlockUnknown(node: CreativeNode) {
  if (node.status !== 'submit_unknown') return
  if (!window.confirm(t('canvas.media.unlockConfirm'))) return
  node.status = 'idle'
  node.taskId = ''
  saveNow()
  feedback(t('canvas.media.unlocked'))
}
function nodePayload(node: CreativeNode): Record<string, unknown> {
  if (!['image', 'video'].includes(node.kind)) throw Error(t('canvas.msg.cannotRun'))
  const prompt = inputPrompt(node)
  if (!prompt || prompt.length > 6000) throw Error(t('canvas.msg.promptInvalid'))
  if (!node.model.trim() || node.model.length > 200) throw Error(t('canvas.msg.modelRequired'))
  let options: Record<string, unknown>
  try {
    const value: unknown = JSON.parse(node.options || '{}')
    if (!value || Array.isArray(value) || typeof value !== 'object') throw Error()
    options = { ...(value as Record<string, unknown>) }
  } catch { throw Error(t('canvas.msg.optionsJson')) }
  if (Object.keys(options).some(k => ['model','prompt','idempotency_key','async','response_format'].includes(k))) {
    throw Error(t('canvas.msg.reserved'))
  }
  if (node.kind === 'image' && options.n !== 1) throw Error(t('canvas.msg.imageN', { example: '{"n":1}' }))
  const wantsImageReference = options.canvas_use_input_image === true
  delete options.canvas_use_input_image
  if (node.kind !== 'video' && wantsImageReference) throw Error(t('canvas.msg.videoOnlyRef'))
  if (wantsImageReference) {
    const reference = project.value.links
      .filter(link => link.to === node.id)
      .map(link => project.value.nodes.find(item => item.id === link.from))
      .find(parent => parent?.kind === 'image' && parent.status === 'completed' &&
        Boolean(parent.taskId && safeMediaUrl(parent.resultUrl)))
    if (!reference) throw Error(t('canvas.msg.needImageRef'))
    if (options.first_image_url || options.reference_image_urls) {
      throw Error(t('canvas.msg.duplicateRef'))
    }
    options.first_image_url = reference.resultUrl
  }
  const payload: Record<string, unknown> = { ...options, model: node.model.trim(), prompt }
  if (node.kind === 'image') Object.assign(payload, { async: true, response_format: 'url' })
  return payload
}
async function quoteNode(node: CreativeNode): Promise<CreativeMediaQuote> {
  const key = activeKey.value
  if (!key?.key || key.status !== 'active') throw Error(t('canvas.msg.needKey'))
  const payload = nodePayload(node)
  return getCreativeMediaQuote({
    api_key_id: key.id,
    kind: node.kind === 'video' ? 'video' : 'image',
    model: node.model.trim(),
    payload,
  })
}
async function previewPrice(node: CreativeNode) {
  if (quoteLoading.value) return
  quoteLoading.value = true
  latestQuote.value = null
  try {
    const payload = nodePayload(node)
    const keyID = activeKey.value?.id || 0
    const value = await quoteNode(node)
    if (keyID !== activeKey.value?.id || JSON.stringify(nodePayload(node)) !== JSON.stringify(payload)) return
    latestQuote.value = value
    quotedNodeId.value = node.id
    quotedPayloadJSON.value = JSON.stringify(payload)
    feedback(t('canvas.msg.quoted'))
  } catch (caught) {
    problem(t('canvas.msg.quoteFailed') + getErrorMessage(caught))
  } finally { quoteLoading.value = false }
}
const selectedQuote = computed(() => {
  if (!selectedNode.value || !latestQuote.value || selectedNode.value.id !== quotedNodeId.value ||
    activeKey.value?.id !== latestQuote.value.api_key_id) return null
  try {
    if (JSON.stringify(nodePayload(selectedNode.value)) !== quotedPayloadJSON.value) return null
    return latestQuote.value
  } catch { return null }
})

async function runNode(node: CreativeNode) {
  if (state.user?.role !== 'admin') return problem(t('canvas.msg.adminOnly'))
  // A finished (completed/failed) task may be run again as a new paid job;
  // a running or ambiguous one must never be resubmitted.
  if (!['image','video'].includes(node.kind) || runningNodes[node.id] ||
    (node.taskId && !['completed', 'failed'].includes(node.status)) ||
    node.status === 'submitting' || node.status === 'submit_unknown') return
  const key = activeKey.value
  if (!key?.key || key.status !== 'active') return problem(t('canvas.msg.needKeyDot'))
  let payload: Record<string, unknown>
  try { payload = nodePayload(node) }
  catch (caught) { return problem(getErrorMessage(caught)) }
  const owner = shelfOwnerId
  const keyID = key.id
  runningNodes[node.id] = true
  try {
    // Quote is mandatory, even when the user has already previewed a price.
    // No paid POST is sent if the server cannot verify this exact request.
    let quote: CreativeMediaQuote
    try {
      quote = await getCreativeMediaQuote({
        api_key_id: keyID, kind: node.kind === 'video' ? 'video' : 'image',
        model: node.model.trim(), payload,
      })
    } catch (caught) {
      return problem(t('canvas.msg.cancelledNoQuote') + explainMediaError(getErrorMessage(caught)))
    }
    if (destroyed || owner !== shelfOwnerId || keyID !== activeKey.value?.id ||
      !project.value.nodes.includes(node)) return problem(t('canvas.msg.switched'))
    let currentPayload: Record<string, unknown>
    try { currentPayload = nodePayload(node) } catch { return problem(t('canvas.msg.nodeChanged')) }
    if (JSON.stringify(currentPayload) !== JSON.stringify(payload)) return problem(t('canvas.msg.optionsChanged'))
    const displayUSD = quote.total_sale_usd.replace(/0+$/, '').replace(/\.$/, '')
    if (!window.confirm(t('canvas.msg.confirmRun', { kind: kindName(node.kind), price: displayUSD, tier: quote.tier, units: quote.units }))) return

    snapshot()
    node.status = 'submitting'
    node.taskId = ''
    node.taskKeyId = key.id
    node.resultUrl = ''
    node.resultExpiresAt = 0
    node.failureReason = ''
    saveNow() // Persist uncertain state BEFORE the paid request.
    let response: Response
    let data: TaskResponse = {}
    try {
      response = await fetch(node.kind === 'image' ? '/v1/images/generations' : '/v1/videos', {
        method: 'POST', cache: 'no-store', credentials: 'omit',
        headers: {
          Authorization: 'Bearer ' + key.key, 'Content-Type': 'application/json',
          Accept: 'application/json', 'Idempotency-Key': 'canvas-' + creativeId(),
          'X-Canvas-Quoted-Sale-USD': quote.total_sale_usd,
          'X-Canvas-Quoted-Pricing-Version': quote.pricing_version,
        },
        body: JSON.stringify(payload),
      })
    } catch {
      node.status = 'submit_unknown'
      saveNow()
      return problem(t('canvas.msg.network'))
    }
    try { data = await response.json() as TaskResponse } catch { data = {} }
    try {
      if (!response.ok) {
        const rejectedTask = safeTaskId(data.task_id)
        // These answers are given before any upstream POST (or after a
        // definite upstream refusal), so the node can be fixed and retried.
        const definite = data.submitted === false || rejectedTask !== '' ||
          [400, 401, 402, 403, 404, 413, 415, 422, 429].includes(response.status) ||
          (response.status === 409 && ['price_changed', 'media_error'].includes(data.error?.type || ''))
        if (definite) {
          const reason = explainMediaError(data.error?.message || '', response.status)
          node.taskId = rejectedTask
          node.status = rejectedTask ? 'failed' : 'idle'
          node.failureReason = reason.slice(0, 240)
          return problem(reason)
        }
        node.status = 'submit_unknown'
        return problem(t('canvas.msg.uncertain', { status: response.status }))
      }
      const id = safeTaskId(data.task_id || data.id)
      if (!id) {
        node.status = 'submit_unknown'
        return problem(t('canvas.msg.noTaskId'))
      }
      node.taskId = id
      node.status = data.status === 'submit_unknown' ? 'submit_unknown' : (data.status || 'queued')
      if (node.status === 'submit_unknown') return problem(t('canvas.msg.uncertain', { status: response.status }))
      feedback(t('canvas.msg.submitted'))
      startPolling(node)
    } finally {
      saveNow()
    }
  } finally {
    runningNodes[node.id] = false
  }
}

watch(shelf, () => {
  saveState.value = t('canvas.state.saving')
  if (saveHandle) window.clearTimeout(saveHandle)
  saveHandle = window.setTimeout(() => saveNow(), 420)
}, { deep: true })
watch(selectedKeyId, (id) => {
  try { if (id) localStorage.setItem(keyPrefKey(), id) } catch { /* storage may be full or blocked */ }
  latestQuote.value = null
  void loadPresets()
})
watch(() => shelf.value.activeId, () => resumePolling())
watch(userId, (nextOwner) => {
  if (nextOwner === shelfOwnerId) return
  keyRequestEpoch += 1
  keyLoading.value = false
  cloudReady.value = false
  cloudEpoch += 1
  cloudVersions.clear()
  cloudHashes.clear()
  if (saveHandle) window.clearTimeout(saveHandle)
  try { saveCreativeShelf(shelfOwnerId, shelf.value) } catch { /* best-effort flush of old owner's draft */ }
  shelfOwnerId = nextOwner
  shelf.value = loadCreativeShelf(shelfOwnerId)
  selectedId.value = ''
  selectedKeyId.value = ''
  apiKeys.value = []
  undoStack.value = []
  redoStack.value = []
  for (const timer of pollingTimers) window.clearTimeout(timer)
  pollingTimers.clear()
  presets.value = []
  keyProblem.value = ''
  pollingLoops.clear()
  void hydrateAssets()
  void loadKeys()
  void loadPresets()
  void connectCloud()
})
onMounted(() => {
  window.addEventListener('keydown', onKeyboard)
  saveNow() // Persist starter project even if the user does not edit it.
  void hydrateAssets()
  void loadKeys()
  void loadPresets()
  void connectCloud()
})
onBeforeUnmount(() => {
  destroyed = true
  keyRequestEpoch += 1
  cloudReady.value = false
  cloudEpoch += 1
  hydrationVersion += 1
  window.removeEventListener('keydown', onKeyboard)
  if (saveHandle) window.clearTimeout(saveHandle)
  touchPoints.clear()
  pinch = null
  saveNow() // Never lose the final <420ms of edits when navigating away.
  for (const timer of pollingTimers) window.clearTimeout(timer)
  for (const key of Object.keys(assetUrls)) URL.revokeObjectURL(assetUrls[key])
})
</script>

<template>
  <div class="cc-page">
    <header class="cc-header">
      <div class="cc-heading">
        <span class="cc-eyebrow"><span class="cc-orbit"></span> MUXWAY / CREATIVE STUDIO <i>PREVIEW 02</i></span>
        <h1>{{ t('canvas.title') }}</h1>
        <p>{{ t('canvas.lead') }}</p>
      </div>
      <div class="cc-head-right">
        <span class="cc-save-indicator"><span></span>{{ saveState }}</span>
        <button type="button" class="cc-outline-button" @click="downloadProject">{{ t('canvas.toolbar.export') }}</button>
        <button type="button" class="cc-outline-button" @click="importPick">{{ t('canvas.toolbar.import') }}</button>
        <input ref="importInput" type="file" accept=".json,application/json" hidden @change="onImport" />
        <input ref="assetInput" type="file" accept="image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm" hidden @change="onAsset" />
      </div>
    </header>
    <div class="cc-toolbar">
      <div class="cc-project-select">
        <span class="cc-label-kicker">CURRENT BOARD</span>
        <select :value="shelf.activeId" :aria-label="t('canvas.toolbar.select')" @change="switchProject(($event.target as HTMLSelectElement).value)">
          <option v-for="item in shelf.projects" :key="item.id" :value="item.id">{{ item.title }}</option>
        </select>
      </div>
      <div class="cc-toolbar-divider"></div>
      <button type="button" :title="t('canvas.toolbar.newTitle')" @click="makeProject">{{ t('canvas.toolbar.new') }}</button>
      <button type="button" :title="t('canvas.toolbar.copyTitle')" @click="copyProject">{{ t('canvas.toolbar.copy') }}</button>
      <button type="button" :title="t('canvas.toolbar.deleteTitle')" class="cc-danger-text" @click="removeProject">{{ t('canvas.toolbar.delete') }}</button>
      <div class="cc-grow"></div>
      <span class="cc-local-pill">{{ cloudState }}</span>
      <button v-if="!cloudReady && !previewMode" type="button" :title="t('canvas.toolbar.reconnectTitle')" @click="connectCloud">{{ cloudConflict ? t('canvas.toolbar.resolve') : t('canvas.toolbar.reconnect') }}</button>
      <button type="button" :title="t('canvas.toolbar.undo')" :disabled="!canUndo" @click="history('undo')">↶</button>
      <button type="button" :title="t('canvas.toolbar.redo')" :disabled="!canRedo" @click="history('redo')">↷</button>
    </div>

    <section class="cc-studio">
      <aside class="cc-toolrail">
        <div class="cc-rail-section">
          <span class="cc-rail-title">CREATION TOOLS</span>
          <h2>{{ t('canvas.rail.title') }}</h2>
          <p>{{ t('canvas.rail.lead') }}</p>
        </div>
        <button v-for="item in tools" :key="item.kind" type="button" class="cc-tool" @click="insert(item.kind)">
          <span class="cc-tool-symbol" :class="'cc-symbol-' + item.kind">{{ item.icon }}</span>
          <span><strong>{{ item.label }}</strong><small>{{ item.hint }}</small></span>
          <span class="cc-add-glyph">+</span>
        </button>
        <div class="cc-rail-divider"></div>
        <div class="cc-rail-section cc-rail-guide">
          <span class="cc-rail-title">WORKFLOW</span>
          <strong>{{ t('canvas.rail.flow') }}</strong>
          <p>{{ t('canvas.rail.flowHint') }}</p>
          <div class="cc-step-mark"><b>01</b> {{ t('canvas.rail.step1') }}</div>
          <div class="cc-step-mark"><b>02</b> {{ t('canvas.rail.step2') }}</div>
          <div class="cc-step-mark"><b>03</b> {{ t('canvas.rail.step3') }}</div>
        </div>
        <div class="cc-rail-bottom"><span class="cc-pulse"></span> NODE ENGINE <b>v1</b></div>
      </aside>

      <div class="cc-center">
        <div class="cc-canvas-subbar">
          <div class="cc-breadcrumb"><span class="cc-live-dot"></span><strong>{{ project.title }}</strong><span>{{ t('canvas.board.nodes', { count: project.nodes.length }) }}</span></div>
          <div class="cc-quick-add">
            <button type="button" @click="insert('prompt')">{{ t('canvas.board.addPrompt') }}</button>
            <button type="button" @click="insert('image')">{{ t('canvas.board.addImage') }}</button>
            <button type="button" @click="insert('video')">{{ t('canvas.board.addVideo') }}</button>
          </div>
        </div>
        <div ref="viewport" class="cc-viewport" role="application" :aria-label="t('canvas.board.aria')" :style="gridStyle"
          @pointerdown.capture="trackPointerDown" @pointermove.capture="trackPointerMove"
          @pointerup.capture="trackPointerEnd" @pointercancel.capture="trackPointerEnd"
          @pointerdown.self="pointerStartPan" @pointermove="pointerMove" @pointerup="finishPointer"
          @pointercancel="finishPointer" @wheel.prevent="onWheel">
          <div class="cc-stage" :style="stageStyle" @pointerdown.self="pointerStartPan">
            <svg class="cc-connectors" width="2800" height="1900" viewBox="0 0 2800 1900" aria-hidden="true">
              <defs><marker id="cc-arrow" markerWidth="9" markerHeight="8" refX="7.5" refY="4" orient="auto"><path d="M 0 0 L 8 4 L 0 8 Z" fill="#7c97aa" /></marker></defs>
              <path v-for="edge in edges" :key="edge.id" :d="edge.d" fill="none" stroke="#7897ae" stroke-opacity=".75" stroke-width="2" marker-end="url(#cc-arrow)"/>
            </svg>
            <article v-for="node in project.nodes" :key="node.id"
              class="cc-node" :class="['cc-node-' + node.kind, { 'cc-node-selected': selectedId === node.id }]"
              :style="{ left: node.x + 'px', top: node.y + 'px' }"
              @pointerdown.stop="pointerStartNode($event,node)" @click.stop="choose(node.id)">
              <button v-if="node.kind !== 'prompt'" type="button" class="cc-port cc-port-in"
                :aria-label="t('canvas.board.connectTo') + node.title" :title="t('canvas.board.connectToTitle')"
                @pointerdown.stop @click.stop="endConnect(node.id)"></button>
              <button v-if="node.kind !== 'video'" type="button" class="cc-port cc-port-out"
                :class="{ 'cc-port-pending': connectionFrom === node.id }"
                :aria-label="t('canvas.board.connectFrom', { title: node.title })" :title="t('canvas.board.connectFromTitle')"
                @pointerdown.stop @click.stop="beginConnect(node.id)"></button>
              <header class="cc-node-header">
                <span class="cc-node-type-icon">{{ tools.find(t => t.kind === node.kind)?.icon }}</span>
                <span class="cc-node-name"><small>{{ kindName(node.kind) }}</small><strong>{{ node.title }}</strong></span>
                <span class="cc-node-more">•••</span>
              </header>
              <div class="cc-node-body">
                <template v-if="node.kind === 'prompt' || node.kind === 'note'">
                  <p :class="{ 'cc-placeholder': !node.prompt }">{{ node.prompt || (node.kind === 'prompt' ? t('canvas.board.promptPlaceholder') : t('canvas.board.notePlaceholder')) }}</p>
                </template>
                <template v-else>
                  <template v-if="displayMedia(node)">
                    <video v-if="typeOfMedia(node) === 'video'" :src="displayMedia(node)" muted playsinline preload="metadata"></video>
                    <img v-else :src="displayMedia(node)" :alt="node.title" loading="lazy" referrerpolicy="no-referrer" />
                  </template>
                  <div v-else class="cc-media-placeholder">
                    <span>{{ node.kind === 'video' ? '▷' : '▧' }}</span>
                    <small v-if="node.status === 'completed' && resultExpired(node)">{{ t('canvas.media.expired') }}</small>
                    <small v-else-if="node.status === 'failed' && node.failureReason" class="cc-node-failure">{{ node.failureReason }}</small>
                    <small v-else>{{ node.status === 'idle' ? t('canvas.board.waiting') : statusName(node.status) }}</small>
                  </div>
                </template>
              </div>
              <footer class="cc-node-footer">
                <span>{{ node.kind === 'image' || node.kind === 'video' ? node.model || t('canvas.board.chooseModel') : 'TEXT / INPUT' }}</span>
                <span class="cc-node-status" :class="'cc-status-' + node.status">{{ statusName(node.status) }}</span>
              </footer>
            </article>
          </div>
          <div v-if="connectionFrom" class="cc-connecting"><span>{{ t('canvas.board.connectingLabel') }}</span> {{ t('canvas.board.connectingHint') }} <button type="button" @click="clearConnection">{{ t('canvas.board.cancel') }}</button></div>
          <div v-if="project.nodes.length === 0" class="cc-canvas-empty">
            <span>＋</span><strong>{{ t('canvas.board.emptyTitle') }}</strong>
            <p>{{ t('canvas.board.emptyHint') }}</p>
          </div>
          <div class="cc-canvas-bottom">
            <div class="cc-canvas-tips"><span>✦</span> {{ t('canvas.board.tips') }}</div>
            <div class="cc-zoom-controls">
              <button type="button" :title="t('canvas.board.zoomOut')" @click="zoomTo(zoom - 0.12)">−</button>
              <span>{{ Math.round(zoom * 100) }}%</span>
              <button type="button" :title="t('canvas.board.zoomIn')" @click="zoomTo(zoom + 0.12)">+</button>
              <button type="button" :title="t('canvas.board.resetTitle')" @click="resetView">{{ t('canvas.board.fit') }}</button>
            </div>
          </div>
        </div>
        <div class="cc-workspace-foot">
          <span><b>●</b> {{ t('canvas.board.draft') }}</span>
          <span>{{ t('canvas.board.draftHint') }}</span>
        </div>
      </div>

      <aside class="cc-inspector">
        <template v-if="selectedNode">
          <div class="cc-inspector-header"><span>NODE INSPECTOR</span><button type="button" @click="selectedId = ''">×</button></div>
          <h2>{{ kindName(selectedNode.kind) }}</h2>
          <p class="cc-inspector-intro">{{ t('canvas.inspector.intro') }}</p>
          <label class="cc-field">{{ t('canvas.inspector.name') }}
            <input v-model="selectedNode.title" type="text" maxlength="90" :placeholder="t('canvas.inspector.namePlaceholder')" />
          </label>
          <label class="cc-field">{{ t('canvas.inspector.content') }}
            <textarea v-model="selectedNode.prompt" rows="6" maxlength="6000"
              :placeholder="selectedNode.kind === 'prompt' ? t('canvas.inspector.promptPlaceholder') : selectedNode.kind === 'note' ? t('canvas.inspector.notePlaceholder') : t('canvas.inspector.linkedPlaceholder')"></textarea>
          </label>
          <template v-if="selectedNode.kind === 'image' || selectedNode.kind === 'video'">
            <div class="cc-inspector-rule"></div>
            <div class="cc-inspector-group-title"><span>GENERATION</span><strong>{{ t('canvas.inspector.generation') }}</strong></div>
            <label v-if="nodePresets.length" class="cc-field">{{ t('canvas.media.preset') }}
              <select :value="selectedPresetId" @change="applyPreset(selectedNode!, ($event.target as HTMLSelectElement).value)">
                <option value="">{{ selectedPresetId ? '' : t('canvas.media.presetCustom') }}</option>
                <option v-for="item in nodePresets" :key="item.id" :value="item.id" :disabled="Boolean(activeKey) && !item.available">{{ presetLabel(item) }}</option>
              </select>
            </label>
            <p v-else-if="!presetsLoading" class="cc-small-hint">{{ t('canvas.media.noPresets') }}</p>
            <label class="cc-field">{{ t('canvas.inspector.model') }}
              <input v-model="selectedNode.model" type="text" maxlength="200" :placeholder="selectedNode.kind === 'image' ? 'gpt-image-2.6' : 'omni-fast'" />
            </label>
            <label class="cc-field">{{ t('canvas.inspector.options') }}
              <textarea v-model="selectedNode.options" rows="3" spellcheck="false" maxlength="2500" placeholder='{"n":1}'></textarea>
            </label>
            <p class="cc-small-hint">{{ t('canvas.inspector.optionsHint', { image: '{"n":1}', video: '"canvas_use_input_image":true' }) }}</p>
            <label class="cc-field">{{ t('canvas.inspector.reference') }}
              <button type="button" class="cc-asset-button" @click="pickAsset">{{ t('canvas.inspector.upload') }}</button>
            </label>
            <label class="cc-field">{{ t('canvas.inspector.externalUrl') }}
              <input :value="selectedNode.resultUrl" type="url" placeholder="https://..." @change="selectedNode!.resultUrl = safeMediaUrl(($event.target as HTMLInputElement).value)" />
            </label>
            <p class="cc-small-hint">{{ t('canvas.inspector.uploadHint') }}</p>
            <div class="cc-inspector-rule"></div>
            <div class="cc-inspector-group-title"><span>API / BILLING</span><strong>{{ t('canvas.inspector.credentials') }}</strong></div>
            <label class="cc-field">{{ t('canvas.inspector.myKey') }}
              <select v-model="selectedKeyId">
                <option value="">{{ t('canvas.inspector.chooseGroup') }}</option>
                <option v-for="key in sortedKeys" :key="key.id" :value="String(key.id)">{{ key.name || 'API Key #' + key.id }} · {{ key.group?.name || t('canvas.inspector.groupFallback') + key.group_id }}{{ keyUsable(key) ? '' : ' · ' + t('canvas.media.keyNotMedia') }}</option>
              </select>
            </label>
            <p v-if="activeKey && !keyUsable(activeKey)" class="cc-task-warning">{{ t('canvas.media.keyProblem.group_platform') }}</p>
            <p v-else-if="keyProblemText" class="cc-task-warning">{{ keyProblemText }}</p>
            <button type="button" class="cc-key-refresh" :disabled="keyLoading" @click="loadKeys">{{ keyLoading ? t('canvas.inspector.loadingKeys') : t('canvas.inspector.refreshKeys') }}</button>
            <p v-if="!apiKeys.length" class="cc-small-hint">{{ t('canvas.inspector.noKeysBefore') }} <RouterLink to="/keys">{{ t('canvas.inspector.keysLink') }}</RouterLink> {{ t('canvas.inspector.noKeysAfter') }}</p>
            <div v-if="selectedNode.taskId" class="cc-task-info">{{ t('canvas.inspector.taskId') }} <strong>{{ selectedNode.taskId }}</strong><span>{{ t('canvas.inspector.taskStatus', { status: statusName(selectedNode.status) }) }}</span></div>
            <div v-if="selectedNode.status === 'submit_unknown'" class="cc-task-warning">{{ t('canvas.inspector.submitUnknown') }}
              <button type="button" class="cc-key-refresh" @click="unlockUnknown(selectedNode)">{{ t('canvas.media.unlock') }}</button>
            </div>
            <div v-if="selectedNode.status === 'failed' && selectedNode.failureReason" class="cc-task-warning">{{ t('canvas.media.failedReason', { reason: selectedNode.failureReason }) }}</div>
            <div v-if="selectedNode.status === 'completed' && selectedNode.resultUrl" class="cc-task-info">
              <template v-if="resultExpired(selectedNode)">{{ t('canvas.media.expiredHint') }}</template>
              <template v-else>
                <span v-if="selectedNode.resultExpiresAt">{{ t('canvas.media.expiresAt', { time: expiryText(selectedNode) }) }}</span>
                <a :href="selectedNode.resultUrl" target="_blank" rel="noopener noreferrer" download>{{ t('canvas.media.download') }}</a>
              </template>
            </div>
            <template v-if="!selectedNode.taskId || ['completed', 'failed'].includes(selectedNode.status)">
              <button type="button" class="cc-asset-button" :disabled="quoteLoading || !activeKey" @click="previewPrice(selectedNode)">
                {{ quoteLoading ? t('canvas.inspector.quoting') : t('canvas.inspector.quote') }}
              </button>
              <div v-if="selectedQuote" class="cc-quote-preview">
                <span>ADMIN-APPROVED · USD</span>
                <strong>$ {{ selectedQuote.total_sale_usd }}</strong>
                <small>{{ t('canvas.inspector.outputs', { tier: selectedQuote.tier, units: selectedQuote.units }) }}</small>
                <p>{{ t('canvas.inspector.quoteHint') }}</p>
              </div>
            </template>
            <button v-if="!selectedNode.taskId || ['completed', 'failed'].includes(selectedNode.status)" type="button" class="cc-run-button"
              :disabled="runningNodes[selectedNode.id] || !isRunReady || selectedNode.status === 'submitting' || selectedNode.status === 'submit_unknown'"
              @click="runNode(selectedNode)">
              <span>✦</span> {{ state.user?.role !== 'admin' ? t('canvas.inspector.paidClosed') : runningNodes[selectedNode.id] ? t('canvas.inspector.submitting') : selectedNode.taskId ? t('canvas.media.runAgain') : t('canvas.inspector.run') }}
            </button>
            <button v-else type="button" class="cc-run-button cc-run-secondary" :disabled="pollingNodes[selectedNode.id]" @click="fetchTask(selectedNode).then(outcome => { if (outcome === 'running') startPolling(selectedNode!) })">
              {{ pollingNodes[selectedNode.id] ? t('canvas.inspector.polling') : t('canvas.inspector.poll') }}
            </button>
            <p class="cc-small-hint">{{ t('canvas.inspector.previewHint') }}</p>
          </template>
          <div class="cc-inspector-rule"></div>
          <div class="cc-node-actions"><button type="button" @click="duplicateNode">{{ t('canvas.inspector.duplicate') }}</button><button type="button" @click="clearLinks">{{ t('canvas.inspector.clearLinks') }}</button><button type="button" class="cc-danger-text" @click="deleteNode">{{ t('canvas.inspector.deleteNode') }}</button></div>
        </template>
        <template v-else>
          <div class="cc-inspector-header"><span>WORKSPACE</span><span>◇</span></div>
          <h2>{{ t('canvas.workspace.title') }}</h2>
          <p class="cc-inspector-intro">{{ t('canvas.workspace.intro') }}</p>
          <label class="cc-field">{{ t('canvas.workspace.name') }}
            <input v-model="project.title" type="text" maxlength="90" :placeholder="t('canvas.workspace.untitled')" />
          </label>
          <div class="cc-inspector-rule"></div>
          <div class="cc-stats">
            <div><strong>{{ project.nodes.length }}</strong><small>{{ t('canvas.workspace.nodes') }}</small></div>
            <div><strong>{{ project.links.length }}</strong><small>{{ t('canvas.workspace.links') }}</small></div>
          </div>
          <div class="cc-inspector-rule"></div>
          <div class="cc-info-card"><span>✦ CREATIVE WORKFLOW</span><strong>{{ t('canvas.workspace.cardTitle') }}</strong><p>{{ t('canvas.workspace.cardText') }}</p></div>
          <div class="cc-guide-link"><RouterLink to="/keys">{{ t('canvas.workspace.manageKeys') }}</RouterLink></div>
        </template>
      </aside>
    </section>
    <div class="cc-feedback" role="status"><span v-if="error" class="cc-error">{{ error }}</span><span v-else>{{ notice }}</span></div>
  </div>
</template>
