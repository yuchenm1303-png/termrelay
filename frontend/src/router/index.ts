import { watch, type Component } from 'vue'
import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router'
import HomePage from '../smirel/pages/HomePage.vue'
import { syncRouteSEO } from '../smirel/core/seo'
import { documentTitle } from '../smirel/core/page-title'
import i18n from '../smirel/core/i18n'
import AuthPage from '../smirel/pages/AuthPage.vue'
import OAuthCallbackPage from '../smirel/pages/OAuthCallbackPage.vue'
import WorkspacePage from '../smirel/pages/WorkspacePage.vue'
import ApiKeysPage from '../smirel/pages/ApiKeysPage.vue'
import CreativeCanvasPage from '../smirel/pages/CreativeCanvasPage.vue'
import UserUsagePage from '../smirel/pages/UserUsagePage.vue'
import UserBillingRoutePage from '../smirel/pages/UserBillingRoutePage.vue'
import UserOrdersPage from '../smirel/components/UserOrdersPage.vue'
import AdminOverviewPage from '../smirel/pages/AdminOverviewPage.vue'
import AdminUsersPage from '../smirel/components/AdminUsersPage.vue'
import AdminAccountsPage from '../smirel/pages/AdminAccountsPage.vue'
import AdminGroupsPage from '../smirel/pages/AdminGroupsPage.vue'
import AdminChannelsPage from '../smirel/pages/AdminChannelsPage.vue'
import AdminPaymentDashboardPage from '../smirel/pages/AdminPaymentDashboardPage.vue'
import AdminPaymentProvidersPage from '../smirel/pages/AdminPaymentProvidersPage.vue'
import AdminPaymentPlansPage from '../smirel/pages/AdminPaymentPlansPage.vue'
import AdminPaymentConfigPage from '../smirel/pages/AdminPaymentConfigPage.vue'
import AdminRevenueSplitPage from '../smirel/pages/AdminRevenueSplitPage.vue'
import AdminOrdersPage from '../smirel/pages/AdminOrdersPage.vue'
import AdminCompliancePage from '../smirel/pages/AdminCompliancePage.vue'
import AdminRedeemCodesPage from '../smirel/pages/AdminRedeemCodesPage.vue'
import AdminPromoCodesPage from '../smirel/pages/AdminPromoCodesPage.vue'
import AdminUsagePage from '../smirel/pages/AdminUsagePage.vue'
import AdminAuditLogsPage from '../smirel/pages/AdminAuditLogsPage.vue'
import AdminAnnouncementsPage from '../smirel/pages/AdminAnnouncementsPage.vue'
import AdminSubscriptionsPage from '../smirel/pages/AdminSubscriptionsPage.vue'
import AdminAffiliateRecordsPage from '../smirel/pages/AdminAffiliateRecordsPage.vue'
import UserAffiliatePage from '../smirel/pages/UserAffiliatePage.vue'
import UserRedeemPage from '../smirel/pages/UserRedeemPage.vue'
import UserAnnouncementsPage from '../smirel/pages/UserAnnouncementsPage.vue'
import UserSupportPage from '../smirel/pages/UserSupportPage.vue'
import UserServiceStatusPage from '../smirel/pages/UserServiceStatusPage.vue'
import AdminChannelMonitorPage from '../smirel/pages/AdminChannelMonitorPage.vue'
import AdminBackupPage from '../smirel/pages/AdminBackupPage.vue'
import AdminOpsRealtimePage from '../smirel/pages/AdminOpsRealtimePage.vue'
import AdminOpsErrorsPage from '../smirel/pages/AdminOpsErrorsPage.vue'
import AdminOpsAlertsPage from '../smirel/pages/AdminOpsAlertsPage.vue'
import AdminOpsLogsPage from '../smirel/pages/AdminOpsLogsPage.vue'
import AdminProxiesPage from '../smirel/pages/AdminProxiesPage.vue'
import AdminRiskControlPage from '../smirel/pages/AdminRiskControlPage.vue'
import AdminPromptAuditPage from '../smirel/pages/AdminPromptAuditPage.vue'
import ModelCatalogPage from '../smirel/pages/ModelCatalogPage.vue'
import PublicPage from '../smirel/pages/PublicPage.vue'
import NotFoundPage from '../smirel/pages/NotFoundPage.vue'
import { isAuthenticated, isAdmin } from '../smirel/core/session'
import { captureReferral } from '../smirel/core/referral'
import { adminNavigation, userNavigation, type NavItem } from '../smirel/core/navigation'

// Dedicated page per workspace path. WorkspacePage only renders the views
// listed in workspacePageFeatures; any other navigation entry without a page
// here is a module that has not been built yet and redirects to the
// workspace dashboard instead of showing an empty "module pending" panel.
const userPages: Record<string, Component> = {
  '/create': CreativeCanvasPage,
  '/keys': ApiKeysPage,
  '/usage': UserUsagePage,
  '/subscriptions': UserBillingRoutePage,
  '/orders': UserOrdersPage,
  '/redeem': UserRedeemPage,
  '/announcements': UserAnnouncementsPage,
  '/affiliate': UserAffiliatePage,
  '/support': UserSupportPage,
  '/monitor': UserServiceStatusPage,
}

const adminPages: Record<string, Component> = {
  '/admin/dashboard': AdminOverviewPage,
  '/admin/users': AdminUsersPage,
  '/admin/accounts': AdminAccountsPage,
  '/admin/groups': AdminGroupsPage,
  '/admin/channels/pricing': AdminChannelsPage,
  '/admin/channels/monitor': AdminChannelMonitorPage,
  '/admin/orders/dashboard': AdminPaymentDashboardPage,
  '/admin/orders': AdminOrdersPage,
  '/admin/orders/plans': AdminPaymentPlansPage,
  '/admin/payment/providers': AdminPaymentProvidersPage,
  '/admin/payment/config': AdminPaymentConfigPage,
  '/admin/payment/revenue-split': AdminRevenueSplitPage,
  '/admin/audit-logs': AdminAuditLogsPage,
  '/admin/usage': AdminUsagePage,
  '/admin/redeem': AdminRedeemCodesPage,
  '/admin/promo-codes': AdminPromoCodesPage,
  '/admin/announcements': AdminAnnouncementsPage,
  '/admin/backup': AdminBackupPage,
  '/admin/proxies': AdminProxiesPage,
  '/admin/risk-control': AdminRiskControlPage,
  '/admin/prompt-audit': AdminPromptAuditPage,
  '/admin/subscriptions': AdminSubscriptionsPage,
  '/admin/affiliates/invites': AdminAffiliateRecordsPage,
  '/admin/affiliates/rebates': AdminAffiliateRecordsPage,
  '/admin/affiliates/transfers': AdminAffiliateRecordsPage,
}

const workspacePageFeatures = new Set(['dashboard', 'profile', 'admin-ops', 'admin-settings'])

// Retired user modules: their pages were folded into existing ones, so old
// links and bookmarks land on the closest real page instead of a 404.
const retiredRedirects: RouteRecordRaw[] = [
  { path: '/usage-records', redirect: '/usage' },
  { path: '/wallet', redirect: '/subscriptions' },
  { path: '/purchase', redirect: '/subscriptions' },
  { path: '/available-channels', redirect: '/model-plaza' },
  { path: '/experience', redirect: '/model-plaza' },
  { path: '/batch-image', redirect: '/create' },
  { path: '/tickets', redirect: '/support' },
]

function workspaceRoute(item: NavItem, pages: Record<string, Component>, admin: boolean): RouteRecordRaw {
  const component = pages[item.path] || (workspacePageFeatures.has(item.feature) ? WorkspacePage : undefined)
  if (!component) {
    return { path: item.path, redirect: admin ? '/admin/dashboard' : '/dashboard' }
  }
  return {
    path: item.path,
    name: item.name,
    component,
    meta: { shell: 'workspace', requiresAuth: true, requiresAdmin: admin || undefined, title: item.label, feature: item.feature },
  }
}

// Detail pages under the operations overview; the sidebar keeps 运行监控 active.
const opsDetailPages: Array<[string, string, Component]> = [
  ['realtime', 'AdminOpsRealtime', AdminOpsRealtimePage],
  ['errors', 'AdminOpsErrors', AdminOpsErrorsPage],
  ['alerts', 'AdminOpsAlerts', AdminOpsAlertsPage],
  ['logs', 'AdminOpsLogs', AdminOpsLogsPage],
]

const workspaceRoutes: RouteRecordRaw[] = [
  ...userNavigation.map((item) => workspaceRoute(item, userPages, false)),
  ...adminNavigation.map((item) => workspaceRoute(item, adminPages, true)),
  ...opsDetailPages.map(([segment, name, component]): RouteRecordRaw => ({
    path: `/admin/ops/${segment}`,
    name,
    component,
    meta: { shell: 'workspace', requiresAuth: true, requiresAdmin: true, title: '运行监控', feature: 'admin-ops' },
  })),
]

const routes: RouteRecordRaw[] = [
  { path: '/', redirect: '/home' },
  { path: '/home', name: 'Home', component: HomePage, meta: { title: '首页', titleKey: 'routeTitles.home' } },
  { path: '/login', name: 'Login', component: AuthPage, meta: { title: '登录', titleKey: 'routeTitles.login', authKind: 'login' } },
  { path: '/register', name: 'Register', component: AuthPage, meta: { title: '注册', titleKey: 'routeTitles.register', authKind: 'register' } },
  { path: '/forgot-password', name: 'ForgotPassword', component: AuthPage, meta: { title: '找回密码', titleKey: 'routeTitles.forgotPassword', authKind: 'forgot' } },
  { path: '/reset-password', name: 'ResetPassword', component: AuthPage, meta: { title: '重置密码', titleKey: 'routeTitles.resetPassword', authKind: 'reset' } },
  { path: '/email-verify', name: 'EmailVerify', component: PublicPage, meta: { title: '邮箱验证', titleKey: 'routeTitles.emailVerify', publicKind: 'callback' } },
  { path: '/model-plaza', name: 'ModelPlaza', component: ModelCatalogPage, meta: { shell: 'workspace', requiresAuth: true, title: '模型广场', titleKey: 'routeTitles.modelPlaza', feature: 'model-catalog' } },
  { path: '/key-usage', name: 'KeyUsage', component: PublicPage, meta: { title: '用量查询', titleKey: 'routeTitles.keyUsage', publicKind: 'key-usage' } },
  { path: '/legal/:documentId', name: 'LegalDocument', component: PublicPage, meta: { title: '法律文档', titleKey: 'routeTitles.legal', publicKind: 'legal' } },
  { path: '/setup', name: 'Setup', component: PublicPage, meta: { title: '初始化', titleKey: 'routeTitles.setup', publicKind: 'setup' } },
  { path: '/payment/result', name: 'PaymentResult', component: PublicPage, meta: { title: '支付结果', titleKey: 'routeTitles.paymentResult', publicKind: 'payment' } },
  { path: '/payment/redirect', name: 'PaymentRedirect', component: PublicPage, meta: { title: '支付跳转', titleKey: 'routeTitles.paymentRedirect', publicKind: 'payment' } },
  { path: '/payment/wechat-oauth', name: 'PaymentWechatOAuth', component: PublicPage, meta: { title: '微信授权', titleKey: 'routeTitles.wechatOAuth', publicKind: 'payment' } },
  { path: '/payment/qrcode', name: 'PaymentQRCode', component: PublicPage, meta: { title: '支付', titleKey: 'routeTitles.payment', publicKind: 'payment', requiresAuth: true } },
  { path: '/payment/stripe', name: 'StripePayment', component: PublicPage, meta: { title: '支付', titleKey: 'routeTitles.payment', publicKind: 'payment' } },
  { path: '/payment/stripe-popup', name: 'StripePayment', component: PublicPage, meta: { title: '支付', titleKey: 'routeTitles.payment', publicKind: 'payment' } },
  { path: '/payment/airwallex', name: 'AirwallexPayment', component: PublicPage, meta: { title: '支付', titleKey: 'routeTitles.payment', publicKind: 'payment' } },
  { path: '/admin/compliance', name: 'AdminCompliance', component: AdminCompliancePage, meta: { requiresAuth: true, requiresAdmin: true, title: '管理员合规确认', titleKey: 'routeTitles.compliance' } },
  { path: '/auth/wechat/payment/callback', name: 'WeChatPaymentCallback', component: PublicPage, meta: { title: '支付回调', titleKey: 'routeTitles.paymentCallback', publicKind: 'callback' } },
  { path: '/auth/oauth/callback', name: 'SmirelOAuthCallback', component: OAuthCallbackPage, meta: { title: '登录回调', titleKey: 'routeTitles.oauthCallback' } },
  { path: '/auth/:provider/callback', name: 'OAuthProviderCallback', component: PublicPage, meta: { title: '登录回调', titleKey: 'routeTitles.oauthCallback', publicKind: 'callback' } },
  { path: '/auth/callback', redirect: '/auth/oauth/callback' },
  { path: '/auth/dingtalk/email-completion', name: 'DingTalkEmailCompletion', component: PublicPage, meta: { title: '完成登录', titleKey: 'routeTitles.completeLogin', publicKind: 'callback' } },
  { path: '/docs/batch-image', redirect: '/create' },
  { path: '/custom/:id', redirect: '/dashboard' },
  ...workspaceRoutes,
  ...retiredRedirects,
  { path: '/admin', redirect: '/admin/dashboard' },
  { path: '/admin/channels', redirect: '/admin/channels/pricing' },
  { path: '/admin/affiliates', redirect: '/admin/affiliates/invites' },
  { path: '/:pathMatch(.*)*', name: 'NotFound', component: NotFoundPage, meta: { title: '页面不存在', titleKey: 'routeTitles.notFound' } },
]

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes,
  // Workspace → workspace navigations reset scroll from the route transition
  // (App.vue) once the old page has left, instead of jumping it mid-fade.
  scrollBehavior: (to, from) => (
    to.meta.shell === 'workspace' && from.meta.shell === 'workspace' ? false : { top: 0 }
  ),
})

router.beforeEach((to) => {
  captureReferral(to.query)
  document.title = documentTitle(to)

  if (to.meta.requiresAuth && !isAuthenticated.value) {
    return { path: '/login', query: { redirect: to.fullPath } }
  }
  if (to.meta.requiresAdmin && !isAdmin.value) {
    return '/dashboard'
  }
  if ((to.path === '/login' || to.path === '/register') && isAuthenticated.value) {
    return isAdmin.value ? '/admin/dashboard' : '/dashboard'
  }
  return true
})

// Apply the same allowlist after every client navigation, including redirects.
router.afterEach((to) => syncRouteSEO(to.path))

// Retitle the tab when the interface language changes. The landing page keeps
// the fixed title that syncRouteSEO gives it for crawlers.
watch(i18n.global.locale, () => {
  const route = router.currentRoute.value
  if (route.path !== '/' && route.path !== '/home') document.title = documentTitle(route)
})

export default router
