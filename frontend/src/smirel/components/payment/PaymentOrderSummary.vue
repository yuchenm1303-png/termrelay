<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatBalance, formatCurrency, paymentFee } from '../../core/money'

const props = defineProps<{
  /** Amount before the fee, in the payment currency. */
  amount: number
  feeRate: number
  currency?: string
  /** Balance the account receives (USD). Omit for subscriptions. */
  credit?: number
  productName?: string
}>()

const { t } = useI18n()

const currency = computed(() => props.currency || 'CNY')
const fee = computed(() => paymentFee(props.amount, props.feeRate, currency.value))
const feeLabel = computed(() => fee.value > 0
  ? `${props.feeRate}% · ${formatCurrency(fee.value, currency.value)}`
  : t('payment.feeValue'))
</script>

<template>
  <section class="payment-order-summary">
    <header>
      <span class="eyebrow">{{ t('payment.summary') }}</span>
      <strong v-if="productName">{{ productName }}</strong>
    </header>
    <ul>
      <li>
        <span>{{ t(credit === undefined ? 'payment.planPriceLabel' : 'payment.amountLabel') }}</span>
        <strong>{{ formatCurrency(amount, currency) }}</strong>
      </li>
      <li>
        <span>{{ t('payment.feeLabel') }}</span>
        <strong>{{ feeLabel }}</strong>
      </li>
      <li v-if="credit !== undefined">
        <span>{{ t('payment.receiveLabel') }}</span>
        <strong>{{ formatBalance(credit) }}</strong>
      </li>
      <li class="receive">
        <span>{{ t('payment.payLabel') }}</span>
        <strong>{{ formatCurrency(amount + fee, currency) }}</strong>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.payment-order-summary {
  padding: 18px;
  border: 1px solid var(--billing-border, rgba(255,255,255,.08));
  border-radius: 14px;
  background: var(--billing-surface, rgba(15,18,24,.9));
  box-shadow: 0 10px 30px rgba(26, 42, 58, .035);
}

.payment-order-summary header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 14px;
  margin-bottom: 12px;
}

.payment-order-summary .eyebrow {
  color: var(--billing-text, rgba(255,255,255,.9));
  font-size: .76rem;
  font-weight: 700;
}

.payment-order-summary header strong {
  color: var(--billing-text-soft, rgba(255,255,255,.85));
  font-size: .78rem;
  font-weight: 650;
}

.payment-order-summary ul {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.payment-order-summary li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  color: var(--billing-muted, rgba(255,255,255,.65));
  font-size: .75rem;
}

.payment-order-summary li strong {
  color: var(--billing-text-soft, rgba(255,255,255,.92));
  font-weight: 650;
  font-variant-numeric: tabular-nums;
}

.payment-order-summary li.receive {
  margin-top: 2px;
  padding-top: 12px;
  border-top: 1px solid var(--billing-border, rgba(255,255,255,.06));
}

.payment-order-summary li.receive span {
  color: var(--billing-text-soft, rgba(255,255,255,.72));
  font-weight: 620;
}

.payment-order-summary li.receive strong {
  color: var(--billing-accent-strong, #79c4f5);
  font-size: 1rem;
  font-weight: 760;
}
</style>
