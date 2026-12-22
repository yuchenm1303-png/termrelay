/** Account balances (and everything credited to or debited from them) are USD. */
export const BALANCE_CURRENCY = 'USD'

/** `$12.30` / `¥12.30`. The two everyday currencies use their bare symbol in
 *  every UI language; others keep Intl's unambiguous form (`CA$`, `HK$`). */
export function formatCurrency(value: number | null | undefined, currency = 'CNY'): string {
  const amount = typeof value === 'number' && Number.isFinite(value) ? value : 0
  const code = currency.toUpperCase()
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: code,
      currencyDisplay: code === 'USD' || code === 'CNY' ? 'narrowSymbol' : 'symbol',
      maximumFractionDigits: 2,
    }).format(amount)
  } catch {
    return `${code} ${amount.toFixed(2)}`
  }
}

export const formatBalance = (value: number | null | undefined) => formatCurrency(value, BALANCE_CURRENCY)

function fractionDigits(currency: string): number {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2
  } catch {
    return 2
  }
}

/** Mirrors the server's CalculatePayAmountForCurrency: the fee is charged on
 *  top of the base amount and rounded up to the currency's smallest unit. */
export function paymentFee(amount: number, feeRate: number, currency = 'CNY'): number {
  if (!(amount > 0) || !(feeRate > 0)) return 0
  const unit = 10 ** fractionDigits(currency)
  return Math.ceil(Number((amount * feeRate / 100 * unit).toFixed(6))) / unit
}

/** Mirrors calculateCreditedBalance: paid base amount × recharge multiplier, in USD. */
export function creditedBalance(amount: number, multiplier: number | undefined): number {
  const rate = typeof multiplier === 'number' && Number.isFinite(multiplier) && multiplier > 0 ? multiplier : 1
  return Math.round(Number((amount * rate * 100).toFixed(6))) / 100
}

/** Mirrors calculateSubscriptionGatewayBaseAmount: plans are converted only
 *  when an exchange rate is configured and the gateway charges CNY. */
export function subscriptionBaseAmount(price: number, usdToCnyRate: number | undefined, currency: string): number {
  if (!usdToCnyRate || !(usdToCnyRate > 0) || currency.toUpperCase() !== 'CNY') return price
  return Math.round(Number((price * usdToCnyRate * 100).toFixed(6))) / 100
}
