<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { pageTitle } from '../core/page-title'
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { useSession } from '../core/session'
import PaymentPublicShell from '../components/payment/PaymentPublicShell.vue'

const { t } = useI18n()

const route = useRoute()
const { isAuthenticated, isAdmin } = useSession()
const kind = computed(() => String(route.meta.publicKind || 'public'))
const logoUrl = `${import.meta.env.BASE_URL}muxway-mark.svg?v=20260920-ribbon`
const consolePath = computed(() => isAdmin.value ? '/admin/dashboard' : '/dashboard')

const copy = computed(() => {
  if (kind.value === 'key-usage') return { eyebrow: 'USAGE LOOKUP', title: t('publicPage.keyUsage.title'), text: t('publicPage.keyUsage.text') }
  if (kind.value === 'legal') return { eyebrow: 'LEGAL', title: t('publicPage.legal.title'), text: t('publicPage.legal.text') }
  if (kind.value === 'callback') return { eyebrow: 'AUTH CALLBACK', title: t('publicPage.callback.title'), text: t('publicPage.callback.text') }
  return { eyebrow: 'MUXWAY', title: pageTitle(route), text: t('publicPage.fallback.text') }
})
</script>

<template>
  <div class="public-page">
    <div class="site-environment" aria-hidden="true"></div>

    <header class="public-topbar glass">
      <RouterLink to="/home" class="brand-link">
        <img :src="logoUrl" alt="Muxway" />
        <span><strong>Muxway</strong><small>{{ t('publicPage.brand') }}</small></span>
      </RouterLink>
      <div>
        <RouterLink to="/home">{{ t('publicPage.nav.home') }}</RouterLink>
        <RouterLink v-if="isAuthenticated" :to="consolePath">{{ t('publicPage.nav.console') }}</RouterLink>
        <RouterLink v-else to="/login">{{ t('publicPage.nav.login') }}</RouterLink>
      </div>
    </header>

    <main v-if="kind === 'payment'" class="payment-public-main">
      <PaymentPublicShell />
    </main>

    <main v-else class="public-surface glass">
      <span class="eyebrow">{{ copy.eyebrow }}</span>
      <h1>{{ copy.title }}</h1>
      <p>{{ copy.text }}</p>
      <div class="public-actions">
        <RouterLink :to="isAuthenticated ? consolePath : '/register'" class="primary-button">
          {{ isAuthenticated ? t('publicPage.actions.console') : t('publicPage.actions.register') }}
        </RouterLink>
        <RouterLink to="/home" class="secondary-button">{{ t('publicPage.actions.home') }}</RouterLink>
      </div>
    </main>
  </div>
</template>

