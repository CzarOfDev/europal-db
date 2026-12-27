import ExcelJS from 'exceljs'

const HEADERS = ['Дата', 'Получатель', 'Поставщик', 'Город', 'ФИО, телефон', 'Перебрали', 'Дата оплаты рейса']

// exceljs отдаёт даты как Date в UTC-полночь, поэтому берём ISO-часть, без сдвига часового пояса
const isoDate = (d) => d.toISOString().slice(0, 10)
const ruDate = (d) => isoDate(d).split('-').reverse().join('.')   // 13.03.2025, как показывает Excel

// значение ячейки -> примитив (формулы -> результат, rich text -> строка)
function raw(cell) {
  let v = cell.value
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    if ('result' in v) v = v.result
    else if (v.richText) v = v.richText.map((t) => t.text).join('')
    else if (v.text) v = v.text
    else v = null
  }
  return v ?? null
}

// любое значение -> текст или null (даты в формате Excel DD.MM.YYYY, числа без хвостов float)
function toText(v) {
  if (v == null) return null
  if (v instanceof Date) return ruDate(v)
  if (typeof v === 'number') return String(Number.isInteger(v) ? v : +v.toFixed(6))
  const s = String(v).replace(/\s+/g, ' ').trim()
  return s === '' ? null : s
}

export async function parseShipments(buffer) {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(buffer)
  const ws = wb.worksheets[0]
  if (!ws) throw new Error('В файле нет листов')

  // проверяем шапку, чтобы не залить в базу не тот файл
  const head = HEADERS.map((_, i) => toText(raw(ws.getRow(1).getCell(i + 1))))
  const norm = (s) => (s ?? '').toLowerCase().replace(/\s+/g, ' ')
  const bad = HEADERS.findIndex((h, i) => i !== 1 && norm(head[i]) !== norm(h)) // у «Получателя» в файле опечатка
  if (bad !== -1) throw new Error(`Не тот формат файла: в колонке ${bad + 1} ожидалось «${HEADERS[bad]}», а там «${head[bad] ?? ''}»`)

  const rows = []
  const problems = []

  ws.eachRow({ includeEmpty: false }, (row, n) => {
    if (n === 1) return
    const c = (i) => raw(row.getCell(i))
    const values = Array.from({ length: 12 }, (_, i) => c(i + 1))
    if (values.every((v) => v == null || (typeof v === 'string' && v.trim() === ''))) return // пустая строка

    const date = c(1)
    if (!(date instanceof Date)) {
      problems.push({ row: n, field: 'Дата', value: toText(date), reason: 'не дата' })
      return
    }

    // дата оплаты: настоящая дата -> date; «НЕТ» -> NULL; любой другой текст уходит в note, чтобы не потерять
    let tripPaid = c(7)
    let extraNote = null
    if (tripPaid instanceof Date) tripPaid = isoDate(tripPaid)
    else {
      const t = toText(tripPaid)
      if (t && t.toLowerCase() !== 'нет') extraNote = `Дата оплаты рейса: ${t}`
      tripPaid = null
    }

    const overage = (toText(c(6)) ?? '').toLowerCase() === 'да'
    const note = [toText(c(8)), extraNote].filter(Boolean).join('; ') || null

    rows.push({
      date: isoDate(date),
      recipient: toText(c(2)),
      supplier: toText(c(3)),
      city: toText(c(4)),
      carrier: toText(c(5)),
      overage,
      trip_paid_at: tripPaid,
      note,
      other: toText(c(9)),
      reserve_1: toText(c(10)),
      reserve_2: toText(c(11)),
      reserve_3: toText(c(12)),
      _row: n,
    })
  })

  return { rows, problems }
}