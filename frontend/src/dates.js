// 2025-11-02 -> 02.11.2025 (slice на случай, если из базы придёт полный ISO со временем)
export const toRu = (v) => (v ? v.slice(0, 10).split('-').reverse().join('.') : '')

// ввод: оставляем цифры и расставляем точки, 02112025 -> 02.11.2025
export const maskDate = (s) => {
  const d = s.replace(/\D/g, '').slice(0, 8)
  return [d.slice(0, 2), d.slice(2, 4), d.slice(4)].filter(Boolean).join('.')
}

// 02.11.2025 -> 2025-11-02, или null, если даты не существует (31.02.2025, 13.13.2025)
export const ruToIso = (s) => {
  const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(s)
  if (!m) return null
  const [, dd, mm, yyyy] = m
  const d = new Date(Date.UTC(+yyyy, +mm - 1, +dd))
  const ok = d.getUTCFullYear() === +yyyy && d.getUTCMonth() === +mm - 1 && d.getUTCDate() === +dd
  return ok ? `${yyyy}-${mm}-${dd}` : null
}