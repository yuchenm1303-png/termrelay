# Implementation evidence: complete-payment-frontend-integration

Reconciled against the code on 2026-12-14. Each ticked task in `tasks.md` was
checked against the files below; the checklist itself had not been updated
while the work landed.

## Phase 0: API service layer

| Task | Evidence |
| --- | --- |
| 0.1–0.4 | Struck out in `tasks.md`; the console uses the existing `POST /payment/orders` (`paymentApi.createOrder`). |
| 0.5 | `frontend/src/smirel/api/payment.ts` (`paymentApi.*`, `paymentAdminApi.*`) |
| 0.6 | `frontend/src/smirel/api/paymentProviderSchemas.ts` |
| 0.7 | `frontend/src/smirel/composables/usePaymentCheckout.ts`, `usePaymentOrderPolling.ts` |
| 0.8 | `payment.*` keys (zh-CN and en-US) in `frontend/src/smirel/core/i18n.ts` |
| 0.9 | Typecheck, lint and Go unit tests run in CI (`backend-ci.yml`) |

## Phase 1: user checkout

| Task | Evidence |
| --- | --- |
| 1.1 | `components/UserBillingPage.vue` uses `usePaymentCheckout` and `PaymentMethodsPicker` |
| 1.2–1.4 | `components/payment/PaymentMethodsPicker.vue`, `PaymentOrderSummary.vue`, `PaymentQrCodeCard.vue` |
| 1.5 | Routes `/payment/{result,qrcode,stripe,stripe-popup,airwallex}` in `src/router/index.ts`, rendered via `PublicPage` → `components/payment/PaymentPublicShell.vue` |
| 1.6 | `components/payment/PaymentStripeForm.vue`, `PaymentStripePopupForm.vue` |
| 1.7 | `components/payment/PaymentAirwallexForm.vue` |
| 1.8 | `components/UserOrdersPage.vue` (`listMyOrders`, cancel, refund request) |

## Phase 2: admin CRUD

| Task | Evidence |
| --- | --- |
| 2.1–2.3 | `pages/AdminPaymentProvidersPage.vue`, `AdminPaymentPlansPage.vue`, `AdminPaymentConfigPage.vue` |
| 2.4 | `/admin/payment/providers`, `/admin/payment/config` mapping in `src/router/index.ts` |
| 2.5 | `admin-payment-providers` / `admin-payment-config` entries in `core/navigation.ts` |

## Phase 3: dashboard and orders on real data

| Task | Evidence |
| --- | --- |
| 3.1 | `pages/AdminPaymentDashboardPage.vue` loads `getDashboard(30)` and `listOrders`; no mock arrays remain |
| 3.2–3.3 | `pages/AdminOrdersPage.vue` uses `listOrders` and `getOrderDetail` (`order` + `auditLogs`) |

## Phase 4: cleanup

| Task | Evidence |
| --- | --- |
| 4.1–4.3 | CI on branch `claude/practical-bell-rxroed`: golangci-lint, `go test -tags=unit`, `go test -tags=integration`, frontend lint, typecheck and full vitest all pass |
| 4.6 | N/A: neither README contains a "coming soon" marker for payments |

## Still open

- **1.9, 2.6, 3.4**: manual end-to-end runs against provider sandboxes (ZPay demo,
  Stripe test card, Airwallex test mode). These need real sandbox credentials and
  a running deployment; no record of them exists in the repository.
- **4.4** `docs/PAYMENT_FRONTEND_TESTING.md` and **4.5** the console section in
  `docs/PAYMENT.md`. Write these together with the sandbox runs so the steps are
  verified rather than guessed.
