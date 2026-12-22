import { describe, expect, it } from 'vitest'
import { creditedBalance, formatBalance, formatCurrency, paymentFee, subscriptionBaseAmount } from '../core/money'

describe('money', () => {
  it('shows balances in dollars and payments in their own currency', () => {
    expect(formatBalance(100)).toBe('$100.00')
    expect(formatBalance(undefined)).toBe('$0.00')
    expect(formatCurrency(50, 'CNY')).toBe('¥50.00')
  })

  it('adds the fee on top, rounded up like the server', () => {
    expect(paymentFee(50, 0)).toBe(0)
    expect(paymentFee(100, 2.5)).toBe(2.5)
    expect(paymentFee(10.01, 3)).toBe(0.31)
    expect(paymentFee(100, 1.5, 'JPY')).toBe(2)
  })

  it('credits the base amount times the multiplier, independent of the fee', () => {
    expect(creditedBalance(50, 1)).toBe(50)
    expect(creditedBalance(50, 0.14)).toBe(7)
    expect(creditedBalance(50, 0)).toBe(50)
  })

  it('converts plan prices only for CNY gateways with a configured rate', () => {
    expect(subscriptionBaseAmount(10, 7.2, 'CNY')).toBe(72)
    expect(subscriptionBaseAmount(10, 7.2, 'USD')).toBe(10)
    expect(subscriptionBaseAmount(10, 0, 'CNY')).toBe(10)
  })
})
