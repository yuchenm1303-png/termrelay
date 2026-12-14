<script setup lang="ts">
// User announcement list: GET /announcements, POST /announcements/:id/read.
// Content is rendered as plain text (pre-wrap), never as HTML.
import { computed, onMounted, ref } from 'vue'
import { api, getErrorMessage } from '../core/api'
import '../styles/console-table.css'

export type UserAnnouncement = {
  id: number
  title: string
  content: string
  notify_mode?: string
  starts_at?: string | null
  read_at?: string | null
  created_at: string
}

const items = ref<UserAnnouncement[]>([])
const loading = ref(false)
const error = ref('')
const unreadOnly = ref(false)
const expanded = ref<number | null>(null)

const unreadCount = computed(() => items.value.filter((item) => !item.read_at).length)
const visible = computed(() => unreadOnly.value ? items.value.filter((item) => !item.read_at) : items.value)

function formatTime(value?: string | null): string {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false })
}

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const { data } = await api.get<UserAnnouncement[]>('/announcements')
    items.value = Array.isArray(data) ? data : []
  } catch (caught) {
    error.value = getErrorMessage(caught)
  } finally {
    loading.value = false
  }
}

async function markRead(item: UserAnnouncement): Promise<void> {
  if (item.read_at) return
  item.read_at = new Date().toISOString()
  try {
    await api.post(`/announcements/${item.id}/read`)
  } catch {
    item.read_at = null
  }
}

function toggle(item: UserAnnouncement): void {
  expanded.value = expanded.value === item.id ? null : item.id
  if (expanded.value === item.id) void markRead(item)
}

async function markAllRead(): Promise<void> {
  await Promise.all(items.value.filter((item) => !item.read_at).map(markRead))
}

onMounted(load)
</script>

<template>
  <section class="workspace-page ct-page announcements-user-page">
    <header class="ct-heading">
      <div>
        <div class="ct-eyebrow"><i></i><span>ANNOUNCEMENTS</span></div>
        <h1>系统公告</h1>
        <p>平台维护、价格调整和新功能等通知。点开即标记为已读。</p>
      </div>
      <div class="ct-heading-actions">
        <label class="ct-check"><input v-model="unreadOnly" type="checkbox" /> 只看未读</label>
        <button type="button" class="ct-button" :disabled="!unreadCount" @click="markAllRead">全部标为已读</button>
      </div>
    </header>

    <p v-if="error" class="ct-error" role="alert">{{ error }}</p>

    <ul class="announcement-list">
      <li v-for="item in visible" :key="item.id" class="ct-panel announcement" :class="{ unread: !item.read_at, open: expanded === item.id }">
        <button type="button" class="announcement-head" :aria-expanded="expanded === item.id" @click="toggle(item)">
          <span class="dot" aria-hidden="true"></span>
          <strong>{{ item.title }}</strong>
          <time class="mono">{{ formatTime(item.starts_at || item.created_at) }}</time>
        </button>
        <p v-if="expanded === item.id" class="announcement-body">{{ item.content }}</p>
      </li>
    </ul>
    <p v-if="!loading && !visible.length" class="ct-panel ct-empty">{{ unreadOnly ? '没有未读公告' : '暂时没有公告' }}</p>
  </section>
</template>

<style scoped>
.announcement-list { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; }
.announcement-list .ct-panel + .ct-panel { margin-top: 0; }
.announcement { padding: 0; }
.announcement-head { display: flex; align-items: center; gap: 12px; width: 100%; padding: 16px; border: 0; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.announcement-head strong { flex: 1; min-width: 0; font-size: .9rem; font-weight: 600; overflow-wrap: anywhere; }
.announcement-head time { color: var(--ct-muted); font-size: .72rem; white-space: nowrap; }
.dot { width: 7px; height: 7px; flex: 0 0 7px; border-radius: 50%; background: transparent; }
.announcement.unread .dot { background: var(--ct-accent); }
.announcement.unread strong { font-weight: 700; }
.announcement-body { margin: 0; padding: 0 16px 18px 35px; color: var(--ct-text); font-size: .84rem; line-height: 1.7; white-space: pre-wrap; overflow-wrap: anywhere; }
@media (max-width: 640px) {
  .announcement-head { flex-wrap: wrap; }
  .announcement-head time { width: 100%; padding-left: 19px; }
  .announcement-body { padding-left: 16px; }
}
</style>
