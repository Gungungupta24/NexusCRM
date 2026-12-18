// Amounts travel as text ("45000.50"). They are added up in paise as BigInt: whole numbers of
// any size, so no float rounding (0.1 + 0.2 is 0.30000000000000004 with normal numbers).
const toPaise = (amount) => {
  const [rupees, paise = ''] = amount.split('.')
  return BigInt(rupees + paise.padEnd(2, '0'))
}

// For amounts that are never negative.
const fromPaise = (paise) => {
  const digits = String(paise).padStart(3, '0')
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`
}

export const sumMoney = (amounts) => fromPaise(amounts.reduce((sum, amount) => sum + toPaise(amount), 0n))
export const subtractMoney = (amount, less) => fromPaise(toPaise(amount) - toPaise(less))

const moneyFormat = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', trailingZeroDisplay: 'stripIfInteger' })
export const formatPaise = (paise) => moneyFormat.format(fromPaise(BigInt(paise)))
export const formatMoney = (amount) => moneyFormat.format(amount) // format() accepts text without losing digits
