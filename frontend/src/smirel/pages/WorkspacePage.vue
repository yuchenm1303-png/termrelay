<script setup lang="ts">
// Host for the workspace views without a dedicated route page: user dashboard,
// account settings, admin ops and admin settings (see router workspacePageFeatures).
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { pageTitle } from '../core/page-title'
import { useRoute } from 'vue-router'
import AccountSettingsPage from '../components/AccountSettingsPage.vue'
import AdminOpsPage from '../components/AdminOpsPage.vue'
import AdminSettingsPage from '../components/AdminSettingsPage.vue'
import UserDashboardPage from '../components/UserDashboardPage.vue'
import { api, getErrorMessage, previewMode } from '../core/api'
import { useSession } from '../core/session'
import '../styles/api-keys.css'
import '../styles/admin-users-commercial.css'

interface DashboardStats { total_api_keys?: number; active_api_keys?: number; total_requests?: number; total_tokens?: number; total_actual_cost?: number; today_requests?: number; today_tokens?: number; today_actual_cost?: number; [key: string]: unknown }

const route = useRoute()
const { t } = useI18n()
const { state } = useSession()
const feature = computed(() => String(route.meta.feature || 'module'))
const loading = ref(false)
const dashboardReady = ref(false)
const error = ref('')
const stats = ref<DashboardStats | null>(null)

const isDashboard = computed(() => feature.value === 'dashboard')
const isProfile = computed(() => feature.value === 'profile')
const isAdminOps = computed(() => feature.value === 'admin-ops')
const isAdminSettings = computed(() => feature.value === 'admin-settings')
const accountBalance = computed(() => Number(state.user?.balance || 0))

const featureTitleKeys: Record<string, string> = {
  dashboard: 'nav.dashboard',
  profile: 'nav.profile',
  'admin-ops': 'nav.adminOps',
  'admin-settings': 'nav.adminSettings',
}

const featureDescriptionKeys: Record<string, string> = {
  dashboard: 'workspace.descriptions.dashboard',
  profile: 'workspace.descriptions.profile',
  'admin-ops': 'workspace.descriptions.adminOps',
  'admin-settings': 'workspace.descriptions.adminSettings',
}

const title = computed(() => {
  const key = featureTitleKeys[feature.value]
  return key ? t(key) : pageTitle(route, 'Workspace')
})

const pageDescription = computed(() => {
  const key = featureDescriptionKeys[feature.value]
  return key ? t(key) : t('workspace.descriptions.generic')
})

async function load() {
  error.value = ''
  if (!isDashboard.value) return
  if (previewMode) {
    stats.value = { total_api_keys: 4, active_api_keys: 3, total_requests: 12480, total_tokens: 8294000, total_actual_cost: 18.72, today_requests: 842, today_tokens: 612340, today_actual_cost: 1.94 }
    dashboardReady.value = true
    return
  }
  loading.value = true
  try {
    stats.value = (await api.get<DashboardStats>('/usage/dashboard/stats')).data
  } catch (caught) { error.value = getErrorMessage(caught) } finally {
    loading.value = false
    dashboardReady.value = true
  }
}

watch(() => route.fullPath, () => void load())
onMounted(() => void load())
</script>

<template>
  <section class="workspace-page" :class="{ 'ops-host-page': isAdminOps }">
    <header v-if="!isDashboard" class="page-heading" :class="{ 'ops-page-heading': isAdminOps }">
      <div>
        <span v-if="isAdminOps" class="ops-page-eyebrow">SYSTEM / OPERATIONS</span>
        <h1>{{ title }}</h1>
        <p>{{ pageDescription }}</p>
      </div>
    </header>
    <p v-if="error" class="inline-error">{{ error }}</p>
    <AdminOpsPage v-if="isAdminOps" />
    <AdminSettingsPage v-else-if="isAdminSettings" />
    <UserDashboardPage
      v-else-if="isDashboard"
      :stats="stats"
      :balance="accountBalance"
      :loading="loading"
      :ready="dashboardReady"
      @refresh="load"
    />
    <AccountSettingsPage v-else-if="isProfile" />
  </section>
</template>
