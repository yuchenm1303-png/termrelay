<script setup lang="ts">
// Announcement management (/admin/announcements CRUD).
// Targeting rules (subscription / balance conditions) are kept as-is when an
// existing announcement is edited; new announcements go to everyone.
import { computed, onMounted, ref } from 'vue'
import { api, getErrorMessage } from '../core/api'
import '../styles/console-table.css'

type Targeting = { any_of?: Array<{ all_of?: unknown[] }> }

export type Announcement = {
  id: number
  title: string
  content: string
  status: 'draft' | 'active' | 'archived' | string
  notify_mode: 'silent' | 'popup' | string
  targeting?: Targeting
  starts_at?: string | null
  ends_at?: string | null
  created_at: string
  updated_at: string
}

type Paged<T> = { items: T[]; total: number; page: number; page_size: number; pages: number }

const PAGE_SIZE = 20

const statusLabels: Record<string, string> = { draft: '草稿', active: '已发布', archived: '已归档' }
const notifyLabels: Record<string, string> = { silent: '静默', popup: '弹窗提醒' }

const items = ref<Announcement[]>([])
const total = ref(0)
const page = ref(1)
const pages = ref(1)
const loading = ref(false)
const error = ref('')
const notice = ref('')
const search = ref('')
const statusFilter = ref('')

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const params: Record<string, string | number> = { page: page.value, page_size: PAGE_SIZE }
    if (search.value.trim()) params.search = search.value.trim()
    if (statusFilter.value) params.status = statusFilter.value
    const { data } = await api.get<Paged<Announcement>>('/admin/announcements', { params })
    items.value = Array.isArray(data?.items) ? data.items : []
    total.value = Number(data?.total || 0)
    pages.value = Math.max(1, Number(data?.pages || 1))
  } catch (caught) {
    error.value = getErrorMessage(caught)
    items.value = []
  } finally {
    loading.value = false
  }
}

function applyFilters(): void {
  page.value = 1
  void load()
}

function goTo(next: number): void {
  if (next < 1 || next > pages.value || next === page.value) return
  page.value = next
  void load()
}

function formatTime(value?: string | null): string {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false })
}

function statusClass(item: Announcement): string {
  if (item.status === 'active') return isLive(item) ? 'ok' : 'warn'
  if (item.status === 'archived') return ''
  return 'info'
}

function isLive(item: Announcement): boolean {
  const now = Date.now()
  if (item.starts_at && Date.parse(item.starts_at) > now) return false
  if (item.ends_at && Date.parse(item.ends_at) <= now) return false
  return true
}

function windowLabel(item: Announcement): string {
  if (!item.starts_at && !item.ends_at) return '长期'
  return `${item.starts_at ? formatTime(item.starts_at) : '立即'} → ${item.ends_at ? formatTime(item.ends_at) : '不结束'}`
}

function hasTargeting(item?: Pick<Announcement, 'targeting'> | null): boolean {
  return Boolean(item?.targeting?.any_of?.length)
}

// ---- Editor ----
const editing = ref<Announcement | null>(null)
const showEditor = ref(false)
const saving = ref(false)
const editorError = ref('')
const form = ref({ title: '', content: '', status: 'draft', notifyMode: 'silent', startsAt: '', endsAt: '' })

function toLocalInput(value?: string | null): string {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function toUnixSeconds(value: string): number {
  if (!value) return 0
  const ms = new Date(value).getTime()
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0
}

function openEditor(item?: Announcement): void {
  editing.value = item || null
  editorError.value = ''
  form.value = item
    ? { title: item.title, content: item.content, status: item.status, notifyMode: item.notify_mode || 'silent', startsAt: toLocalInput(item.starts_at), endsAt: toLocalInput(item.ends_at) }
    : { title: '', content: '', status: 'draft', notifyMode: 'silent', startsAt: '', endsAt: '' }
  showEditor.value = true
}

function closeEditor(): void {
  showEditor.value = false
  editing.value = null
}

const editorTitle = computed(() => editing.value ? '编辑公告' : '新建公告')

async function save(): Promise<void> {
  const f = form.value
  if (!f.title.trim() || !f.content.trim()) {
    editorError.value = '标题和内容不能为空'
    return
  }
  const startsAt = toUnixSeconds(f.startsAt)
  const endsAt = toUnixSeconds(f.endsAt)
  if (startsAt && endsAt && endsAt <= startsAt) {
    editorError.value = '结束时间必须晚于开始时间'
    return
  }
  saving.value = true
  editorError.value = ''
  const body = { title: f.title.trim(), content: f.content, status: f.status, notify_mode: f.notifyMode, starts_at: startsAt, ends_at: endsAt }
  try {
    if (editing.value) {
      await api.put(`/admin/announcements/${editing.value.id}`, body)
      notice.value = `已保存「${body.title}」`
    } else {
      await api.post('/admin/announcements', body)
      notice.value = `已创建「${body.title}」`
      page.value = 1
    }
    closeEditor()
    await load()
  } catch (caught) {
    editorError.value = getErrorMessage(caught)
  } finally {
    saving.value = false
  }
}

async function setStatus(item: Announcement, status: string): Promise<void> {
  error.value = ''
  try {
    await api.put(`/admin/announcements/${item.id}`, { status })
    const verb: Record<string, string> = { active: '已发布', archived: '已归档', draft: '已设为草稿' }
    notice.value = `「${item.title}」${verb[status] || '已更新'}`
    await load()
  } catch (caught) {
    error.value = getErrorMessage(caught)
  }
}

async function remove(item: Announcement): Promise<void> {
  if (!window.confirm(`确定删除公告「${item.title}」？此操作不可撤销。`)) return
  error.value = ''
  try {
    await api.delete(`/admin/announcements/${item.id}`)
    notice.value = `已删除「${item.title}」`
    if (items.value.length === 1 && page.value > 1) page.value -= 1
    await load()
  } catch (caught) {
    error.value = getErrorMessage(caught)
  }
}

onMounted(load)
</script>

<template>
  <section class="workspace-page ct-page announcements-admin-page">
    <header class="ct-heading">
      <div>
        <div class="ct-eyebrow"><i></i><span>ANNOUNCEMENTS</span></div>
        <h1>公告</h1>
        <p>发布给用户的系统公告。只有「已发布」且在展示时间内的公告会出现在用户的公告页；「弹窗提醒」会在用户登录后主动提示。</p>
      </div>
      <div class="ct-heading-actions">
        <button type="button" class="ct-button primary" @click="openEditor()">新建公告</button>
      </div>
    </header>

    <form class="ct-filters" @submit.prevent="applyFilters">
      <label class="ct-field ct-field--wide">
        <span>搜索</span>
        <input v-model="search" type="search" placeholder="标题或内容" />
      </label>
      <label class="ct-field">
        <span>状态</span>
        <select v-model="statusFilter">
          <option value="">全部</option>
          <option v-for="(label, key) in statusLabels" :key="key" :value="key">{{ label }}</option>
        </select>
      </label>
      <div class="ct-filter-actions">
        <button type="submit" class="ct-button primary">查询</button>
      </div>
    </form>

    <p v-if="error" class="ct-error" role="alert">{{ error }}</p>
    <p v-else-if="notice" class="ct-notice" role="status">{{ notice }}</p>

    <div class="ct-table-wrap">
      <table class="ct-table announcements-table">
        <thead>
          <tr>
            <th>标题</th>
            <th>状态</th>
            <th>提醒方式</th>
            <th class="hide-narrow">展示时间</th>
            <th class="hide-narrow">更新于</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in items" :key="item.id">
            <td>
              <strong :title="item.title">{{ item.title }}</strong>
              <small>{{ hasTargeting(item) ? '定向用户' : '所有用户' }}</small>
            </td>
            <td>
              <span class="ct-badge" :class="statusClass(item)">{{ statusLabels[item.status] || item.status }}</span>
              <small v-if="item.status === 'active' && !isLive(item)">不在展示时间内</small>
            </td>
            <td>{{ notifyLabels[item.notify_mode] || item.notify_mode }}</td>
            <td class="hide-narrow mono">{{ windowLabel(item) }}</td>
            <td class="hide-narrow mono nowrap">{{ formatTime(item.updated_at) }}</td>
            <td>
              <div class="ct-row-actions">
                <button type="button" class="ct-button small" @click="openEditor(item)">编辑</button>
                <button v-if="item.status !== 'active'" type="button" class="ct-button small" @click="setStatus(item, 'active')">发布</button>
                <button v-else type="button" class="ct-button small" @click="setStatus(item, 'archived')">归档</button>
                <button type="button" class="ct-button small danger" @click="remove(item)">删除</button>
              </div>
            </td>
          </tr>
          <tr v-if="!loading && !items.length">
            <td colspan="6" class="ct-empty">还没有公告</td>
          </tr>
        </tbody>
      </table>
    </div>

    <footer class="ct-pager">
      <span>共 {{ total }} 条 · 第 {{ page }} / {{ pages }} 页</span>
      <div>
        <button type="button" class="ct-button" :disabled="loading || page <= 1" @click="goTo(page - 1)">上一页</button>
        <button type="button" class="ct-button" :disabled="loading || page >= pages" @click="goTo(page + 1)">下一页</button>
      </div>
    </footer>

    <Teleport to="body">
      <div v-if="showEditor" class="ct-overlay modal" role="presentation" @keydown.esc="closeEditor">
        <section class="ct-modal announcement-editor" role="dialog" aria-modal="true" aria-labelledby="announcement-editor-title">
          <header>
            <div>
              <span class="ct-eyebrow"><i></i><span>{{ editing ? `#${editing.id}` : 'NEW' }}</span></span>
              <h2 id="announcement-editor-title">{{ editorTitle }}</h2>
            </div>
            <button type="button" class="ct-button" @click="closeEditor">关闭</button>
          </header>
          <form class="ct-form" @submit.prevent="save">
            <label class="ct-field ct-field--full">
              <span>标题</span>
              <input v-model="form.title" type="text" maxlength="200" />
            </label>
            <label class="ct-field ct-field--full">
              <span>内容</span>
              <textarea v-model="form.content" rows="8"></textarea>
            </label>
            <label class="ct-field">
              <span>状态</span>
              <select v-model="form.status">
                <option v-for="(label, key) in statusLabels" :key="key" :value="key">{{ label }}</option>
              </select>
            </label>
            <label class="ct-field">
              <span>提醒方式</span>
              <select v-model="form.notifyMode">
                <option v-for="(label, key) in notifyLabels" :key="key" :value="key">{{ label }}</option>
              </select>
            </label>
            <label class="ct-field">
              <span>开始展示</span>
              <input v-model="form.startsAt" type="datetime-local" />
              <small>留空表示立即</small>
            </label>
            <label class="ct-field">
              <span>结束展示</span>
              <input v-model="form.endsAt" type="datetime-local" />
              <small>留空表示不结束</small>
            </label>
            <p v-if="hasTargeting(editing)" class="ct-muted ct-field--full">这条公告设置了定向条件，保存时保持不变。</p>
            <p v-if="editorError" class="ct-error ct-field--full" role="alert">{{ editorError }}</p>
            <div class="ct-form-actions">
              <button type="button" class="ct-button" @click="closeEditor">取消</button>
              <button type="submit" class="ct-button primary" :disabled="saving">{{ saving ? '保存中…' : '保存' }}</button>
            </div>
          </form>
        </section>
      </div>
    </Teleport>
  </section>
</template>
