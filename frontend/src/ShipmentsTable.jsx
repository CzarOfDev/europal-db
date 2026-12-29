import {
  createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState,
} from 'react'
import { createPortal } from 'react-dom'
import { DynamicDataSheetGrid as DataSheetGrid, keyColumn, textColumn, checkboxColumn, createTextColumn } from 'react-datasheet-grid'
import 'react-datasheet-grid/dist/style.css'
import './ShipmentsTable.css'

const API = 'http://localhost:3000'

const AUTO_FIELDS = ['recipient', 'supplier', 'city', 'carrier']
const DATE_FIELDS = ['date', 'trip_paid_at']
const RESERVE_FIELDS = ['reserve_1', 'reserve_2', 'reserve_3']
const FIELD_KEYS = ['date', 'recipient', 'supplier', 'city', 'carrier', 'overage',
  'trip_paid_at', 'note', 'other', 'reserve_1', 'reserve_2', 'reserve_3']
const JSON_HEADERS = { 'Content-Type': 'application/json' }
const DEFAULT_WIDTHS = {
  date: 100,
  recipient: 110,
  supplier: 160,
  city: 130,
  carrier: 320,
  overage: 130,
  trip_paid_at: 140,
  note: 220,
  other: 140,
  reserve_1: 140,
  reserve_2: 140,
  reserve_3: 140,
}
/* ---------- утилиты ---------- */

async function api(path, options) {
  const res = await fetch(`${API}${path}`, { credentials: 'include', ...options })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.message || `Ошибка ${res.status}`)
  return data
}

const toRu = (date) => {
  if (!date) return ''
  const d = new Date(date)
  if (isNaN(d.getTime())) return date
  return d.toLocaleDateString('ru-RU', {
    day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC',
  })
}

// "25.12.2026" -> "2026-12-25", пустое -> null, мусор оставляем как есть
const fromRu = (str) => {
  const s = (str ?? '').trim()
  if (!s) return null
  const m = s.match(/^(\d{2})\.(\d{2})\.(\d{4})$/)
  return m ? `${m[3]}-${m[2]}-${m[1]}` : s
}

// "25.12.2026" -> "2026-12-25", если дата настоящая, иначе undefined
const parseFullDate = (text) => {
  const m = text.trim().match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/)
  if (!m) return undefined
  const [, d, mo, y] = m
  const iso = `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`
  const check = new Date(`${iso}T00:00:00Z`)
  return !isNaN(check) && check.toISOString().slice(0, 10) === iso ? iso : undefined
}

const isIso = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)

/* ---------- строки ---------- */

let seq = 0
const blankRow = () => ({
  id: null, _k: `n${++seq}`,
  date: null, recipient: null, supplier: null, city: null, carrier: null, overage: false,
  trip_paid_at: null, note: null, other: null, reserve_1: null, reserve_2: null, reserve_3: null,
})
const EMPTY = blankRow()

const emptyVal = (k, v) => (k === 'overage' ? !v : !String(v ?? '').trim())
const isEmpty = (row) => FIELD_KEYS.every((k) => emptyVal(k, row[k]))
const toRow = (r) => ({ ...r, _k: `s${r.id}` })

// всегда держим n пустых черновиков в конце
const withPadding = (list, n = 5) => {
  let blanks = 0
  for (let i = list.length - 1; i >= 0 && !list[i].id && isEmpty(list[i]); i--) blanks++
  return blanks >= n ? list : [...list, ...Array.from({ length: n - blanks }, blankRow)]
}

/* ---------- фильтры: общая логика ---------- */

// 'YYYY-MM-DD' -> 'дд/мм/гггг'
const isoToDisplay = (iso) => {
  if (!iso) return ''
  const [y, m, d] = String(iso).slice(0, 10).split('-')
  return `${d}/${m}/${y}`
}

// маска: оставляет цифры и расставляет слэши -> 'дд/мм/гггг'
const maskDate = (raw) => {
  const d = String(raw).replace(/\D/g, '').slice(0, 8)
  if (d.length <= 2) return d
  if (d.length <= 4) return `${d.slice(0, 2)}/${d.slice(2)}`
  return `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}`
}

// 'дд/мм/гггг' -> 'YYYY-MM-DD' (или null, если неполная или несуществующая дата)
const displayToIso = (text) => {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text)
  if (!m) return null
  const [, dd, mm, yyyy] = m
  const dt = new Date(Number(yyyy), Number(mm) - 1, Number(dd))
  if (
    dt.getFullYear() !== Number(yyyy) ||
    dt.getMonth() !== Number(mm) - 1 ||
    dt.getDate() !== Number(dd)
  ) return null
  return `${yyyy}-${mm}-${dd}`
}

const monthLabel = (m) => {
  if (m === '') return '(Пусто)'
  const [y, mo] = m.split('-')
  return new Date(Number(y), Number(mo) - 1).toLocaleDateString('ru-RU', {
    month: 'long', year: 'numeric',
  })
}

const cellValue = (row, key) =>
  key === 'overage' ? String(!!row[key]) : String(row[key] ?? '').trim()

const isFilterActive = (f) => !!f && (f.selected != null || !!f.from || !!f.to)

const matchesFilter = (row, key, f) => {
  if (!isFilterActive(f)) return true

  if (DATE_FIELDS.includes(key)) {
    const v = row[key] ? String(row[key]).slice(0, 10) : ''
    if (f.selected != null && !f.selected.includes(v.slice(0, 7))) return false
    if (f.from && (!v || v < f.from)) return false
    if (f.to && (!v || v > f.to)) return false
    return true
  }

  return f.selected == null || f.selected.includes(cellValue(row, key))
}

const FilterCtx = createContext(null)

const S = {
  header: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4, width: '100%' },
  button: (active) => ({
    border: '1px solid transparent',
    borderRadius: 3,
    padding: '0 4px',
    fontSize: 10,
    lineHeight: '16px',
    cursor: 'pointer',
    background: active ? '#d2e3fc' : 'transparent',
    color: active ? '#1a73e8' : 'inherit',
  }),
  panel: {
    width: 250,
    maxHeight: 440,
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
    padding: 10,
    background: '#fff',
    color: '#000',
    border: '1px solid #aaa',
    boxShadow: '0 4px 12px rgba(0,0,0,.2)',
    fontSize: 13,
  },
  actions: { display: 'flex', flexWrap: 'wrap', gap: 4 },
  values: { overflowY: 'auto', maxHeight: 220, border: '1px solid #ddd', padding: 4 },
  option: { display: 'flex', alignItems: 'center', gap: 6, padding: '2px 0', cursor: 'pointer' },
  empty: { padding: 4, color: '#777' },
  range: { display: 'flex', flexDirection: 'column', gap: 4 },
}

// текстовое поле даты для фильтров: наружу отдаёт ISO ('' если пусто)
function DateTextField({ value, onChange }) {
  const [text, setText] = useState(isoToDisplay(value))

  useEffect(() => {
    if ((displayToIso(text) ?? '') !== (value ?? '')) setText(isoToDisplay(value))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])

  return (
    <input
      type="text"
      inputMode="numeric"
      placeholder="дд/мм/гггг"
      maxLength={10}
      value={text}
      onChange={(e) => {
        const masked = maskDate(e.target.value)
        setText(masked)
        if (masked === '') { onChange(''); return }
        const iso = displayToIso(masked)
        if (iso) onChange(iso)
      }}
    />
  )
}

// kind: 'list' (текст), 'date' (месяцы + диапазон), 'bool' (Да/Нет)
function FilterHeader({ field, title, kind }) {
  const ctx = useContext(FilterCtx)
  const [search, setSearch] = useState('')
  const [position, setPosition] = useState({})
  const headerRef = useRef(null)

  const isOpen = ctx.openFilter === field
  const filter = ctx.filters[field]
  const selected = filter?.selected ?? null
  const from = filter?.from ?? ''
  const to = filter?.to ?? ''
  const isFiltered = isFilterActive(filter)
const drag = useRef(null)

const startResize = (e) => {
  if (e.button !== 0) return
  e.preventDefault()
  e.stopPropagation()
  e.currentTarget.setPointerCapture(e.pointerId) // все события идут в ручку
  drag.current = { x: e.clientX, width: ctx.widths[field] }
}

const onResize = (e) => {
  if (!drag.current) return
  ctx.resizeColumn(field, drag.current.width + e.clientX - drag.current.x)
}

const stopResize = () => { drag.current = null }
  const values = !isOpen ? []
    : kind === 'date' ? ctx.getMonths(field)
    : kind === 'bool' ? ['true', 'false']
    : ctx.getValues(field)

  const format = kind === 'date' ? monthLabel
    : kind === 'bool' ? (v) => (v === 'true' ? 'Да' : 'Нет')
    : (v) => (v === '' ? '(Пусто)' : v)

  const q = search.trim().toLowerCase()

  // 0: строка начинается с запроса (фамилия), 1: с него начинается другое слово, 2: просто содержит
  const rank = (v) => {
    if (!q) return 0
    const s = format(v).toLowerCase()
    if (s.startsWith(q)) return 0
    if (s.split(/[\s,]+/).some((w) => w.startsWith(q))) return 1
    return 2
  }

  const visibleValues = kind === 'date'
    ? values
    : values
        .filter((v) => format(v).toLowerCase().includes(q))
        .sort((a, b) => rank(a) - rank(b)) // сортировка стабильная, внутри групп остаётся алфавит

  const updatePosition = () => {
    if (!headerRef.current) return
    const rect = headerRef.current.getBoundingClientRect()
    setPosition({
      position: 'fixed',
      top: rect.bottom + 5,
      left: Math.max(4, Math.min(rect.left, window.innerWidth - 270)),
      zIndex: 1000,
    })
  }

  useEffect(() => {
    if (isOpen) updatePosition()
  }, [isOpen])

  const setSelected = (next) => ctx.setColumnFilter(field, { selected: next })

  const toggleValue = (value) => {
    const current = selected ?? values
    const next = current.includes(value)
      ? current.filter((v) => v !== value)
      : [...current, value]
    setSelected(next.length === values.length ? null : next)
  }

  // чтобы таблица не перехватывала клавиши и вставку из панели
  const isolate = (e) => e.stopPropagation()

  return (
    <>
    <div
      ref={headerRef}
      style={{ ...S.header, cursor: 'pointer' }}
      title="Фильтр"
      onClick={() => { updatePosition(); ctx.toggleFilter(field) }}
    >
      <span>{title}</span>
      <span style={S.button(isFiltered)}>▼</span>
      <div
        className="col-resizer"
        title="Изменить ширину колонки"
        onPointerDown={startResize}
        onPointerMove={onResize}
        onPointerUp={stopResize}
        onLostPointerCapture={stopResize}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      />
    </div>

      {isOpen && createPortal(
        <div
          style={{ ...S.panel, ...position }}
          onKeyDown={isolate}
          onKeyUp={isolate}
          onPaste={isolate}
          onCopy={isolate}
          onCut={isolate}
        >
          {kind === 'date' ? (
            <>
              <div style={S.range}>
                <label>
                  С
                  <DateTextField value={from} onChange={(v) => ctx.setColumnFilter(field, { from: v })} />
                </label>
                <label>
                  По
                  <DateTextField value={to} onChange={(v) => ctx.setColumnFilter(field, { to: v })} />
                </label>
              </div>

              <div style={S.actions}>
                <button type="button" onClick={() => setSelected(null)}>Все месяцы</button>
                <button type="button" onClick={() => setSelected([])}>Снять все</button>
                <button
                  type="button"
                  onClick={() => ctx.setColumnFilter(field, { selected: null, from: '', to: '' })}
                >
                  Сбросить
                </button>
              </div>
            </>
          ) : (
            <>
              <input
                placeholder="Поиск..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <div style={S.actions}>
                <button type="button" onClick={() => setSelected(null)}>Выбрать все</button>
                <button type="button" onClick={() => setSelected([])}>Снять все</button>
              </div>
            </>
          )}

          <div style={S.values}>
            {visibleValues.map((value) => (
              <label key={value} style={S.option}>
                <input
                  type="checkbox"
                  checked={selected === null || selected.includes(value)}
                  onChange={() => toggleValue(value)}
                />
                <span>{format(value)}</span>
              </label>
            ))}
            {visibleValues.length === 0 && <div style={S.empty}>Ничего не найдено</div>}
          </div>

          <button type="button" onClick={() => ctx.toggleFilter(field)}>Закрыть</button>
        </div>,
        
        document.body
      )}
    </>
  )
}

/* ---------- колонка с подсказками ---------- */
// 0: начинается с запроса (фамилия), 1: с него начинается другое слово, 2: просто содержит
const rankMatch = (value, q) => {
  const s = value.toLowerCase()
  if (s.startsWith(q)) return 0
  if (s.split(/[\s,]+/).some((w) => w.startsWith(q))) return 1
  return 2
}

const AutoInput = ({ rowData, setRowData, focus, columnData }) => {
  const ref = useRef(null)
  const activeItemRef = useRef(null)
  const [active, setActive] = useState(-1)
  const [rect, setRect] = useState(null)

  const text = rowData ?? ''
  const q = text.trim().toLowerCase()

  // при пустой ячейке показываем все значения колонки, при вводе фильтруем
const options = !focus
  ? []
  : (columnData.optionsRef.current[columnData.field] ?? [])
      .filter((o) => o !== text && (!q || o.toLowerCase().includes(q)))
      .sort((a, b) => (q ? rankMatch(a, q) - rankMatch(b, q) : 0))
      .slice(0, 50)
  useLayoutEffect(() => {
    if (focus) ref.current?.focus()
    else ref.current?.blur()
  }, [focus])

  useLayoutEffect(() => {
    if (focus && options.length) setRect(ref.current.getBoundingClientRect())
  }, [focus, options.length, text])

  useEffect(() => setActive(-1), [text])

  // выбранный стрелками пункт не должен уходить за край списка
  useEffect(() => {
    activeItemRef.current?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const pick = (value) => {
    setRowData(value)
    setActive(-1)
  }

  const onKeyDown = (e) => {
    if (!options.length) return

    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      e.stopPropagation()
      const step = e.key === 'ArrowDown' ? 1 : -1
      setActive((i) => (i + step + options.length) % options.length)
    } else if ((e.key === 'Enter' || e.key === 'Tab') && active >= 0) {
      e.preventDefault()
      e.stopPropagation()
      pick(options[active])
    }
  }

  return (
    <>
      <input
        ref={ref}
        className="dsg-input"
        tabIndex={-1}
        style={{ pointerEvents: focus ? 'auto' : 'none' }}
        value={text}
        onChange={(e) => setRowData(e.target.value)}
        onKeyDown={onKeyDown}
      />
      {focus && options.length > 0 && rect &&
        createPortal(
          <ul
            style={{
              position: 'fixed',
              top: rect.bottom,
              left: rect.left,
              minWidth: rect.width,
              maxWidth: 420,
              maxHeight: 240,
              overflowY: 'auto',
              margin: 0,
              padding: 0,
              listStyle: 'none',
              background: '#fff',
              color: '#000',
              border: '1px solid #aaa',
              boxShadow: '0 4px 12px rgba(0,0,0,.2)',
              zIndex: 1000,
              fontSize: 13,
            }}
          >
            {options.map((o, i) => (
              <li
                key={o}
                ref={i === active ? activeItemRef : null}
                onMouseDown={(e) => { e.preventDefault(); pick(o) }}
                onMouseEnter={() => setActive(i)}
                style={{
                  padding: '3px 8px',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  background: i === active ? '#cfe3ff' : 'transparent',
                }}
              >
                {o}
              </li>
            ))}
          </ul>,
          document.body
        )}
    </>
  )
}

const autoColumn = (field, optionsRef) => ({
  ...textColumn,
  component: AutoInput,
  columnData: { field, optionsRef },
})

/* ---------- колонка с датой ---------- */

const DateInput = ({ rowData, setRowData, focus }) => {
  const ref = useRef(null)
  const [draft, setDraft] = useState(null)
  const draftRef = useRef(null)
  const cancelled = useRef(false)

  const update = (v) => { draftRef.current = v; setDraft(v) }

  useLayoutEffect(() => {
    if (focus) {
      ref.current?.focus()
      ref.current?.select()
    } else {
      ref.current?.blur()
    }
  }, [focus])

  // редактирование закончилось: решаем, что записать в таблицу
  useEffect(() => {
    if (focus) return
    const text = draftRef.current
    if (text !== null && !cancelled.current) {
      if (!text.trim()) {
        if (rowData != null) setRowData(null)
      } else {
        const iso = parseFullDate(text)
        if (iso && iso !== rowData) setRowData(iso)
        // неполная или несуществующая дата: старое значение остаётся
      }
    }
    cancelled.current = false
    update(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus])

  const shown = focus ? (draft ?? toRu(rowData)) : toRu(rowData)

  return (
    <input
      ref={ref}
      className="dsg-input"
      tabIndex={-1}
      style={{ pointerEvents: focus ? 'auto' : 'none' }}
      value={shown}
      placeholder={focus ? 'дд.мм.гггг' : ''}
      onChange={(e) => update(e.target.value)}
      onKeyDown={(e) => { if (e.key === 'Escape') cancelled.current = true }}
    />
  )
}

const dateColumn = {
  ...createTextColumn({
    formatForCopy: toRu,
    parsePastedValue: fromRu,
    deletedValue: null,
  }),
  component: DateInput,
}

const col = (key, base, title, basis, grow, disabled = true) => ({
  ...keyColumn(key, base),
  title: (
    <FilterHeader
      field={key}
      title={title}
      kind={DATE_FIELDS.includes(key) ? 'date' : key === 'overage' ? 'bool' : 'list'}
    />
  ),
  basis,
  minWidth: 70,
  maxWidth: 2000,
  grow: 0,
  shrink: 0,
  disabled,
})

/* ---------- компонент ---------- */

export default function ShipmentsTable() {
  const [rows, setRows] = useState([])
  const [me, setMe] = useState(null)
  const [error, setError] = useState(null)
  const [saveError, setSaveError] = useState(null)
  const [height, setHeight] = useState(600)
  const [filters, setFilters] = useState({})
  const [openFilter, setOpenFilter] = useState(null)
  const boxRef = useRef(null)
  const ignoreScrollUntil = useRef(0)
  const scrolledDown = useRef(false)
  const firstFilterRun = useRef(true)

  const pending = useRef(new Map()) // _k -> Promise с id создаваемой строки
  const timers = useRef(new Map())  // id -> таймер PATCH
  const buffer = useRef(new Map())  // id -> накопленные изменения

  /* --- фильтры --- */
  const [widths, setWidths] = useState(() => {
  try {
    return { ...DEFAULT_WIDTHS, ...JSON.parse(localStorage.getItem('shipments-widths')) }
  } catch {
    return DEFAULT_WIDTHS
  }
})

useEffect(() => {
  localStorage.setItem('shipments-widths', JSON.stringify(widths))
}, [widths])

  const resizeColumn = useCallback((key, width) => {
    setWidths((prev) => ({
      ...prev,
      [key]: Math.max(70, width),
    }))
  }, [])

  const setColumnFilter = useCallback((key, patch) => {
    setFilters((prev) => ({
      ...prev,
      [key]: { selected: null, from: '', to: '', ...prev[key], ...patch },
    }))
  }, [])

  const toggleFilter = useCallback((key) => {
    setOpenFilter((prev) => (prev === key ? null : key))
  }, [])

  const hasActiveFilter = Object.values(filters).some(isFilterActive)
  const hasFilterRef = useRef(false)
  hasFilterRef.current = hasActiveFilter

  // пока включён фильтр, пустые черновики скрыты
  const visible = useMemo(() => {
    if (!hasActiveFilter) return rows
    return rows.filter((r) => {
      if (!r.id && isEmpty(r)) return false
      return Object.entries(filters).every(([key, f]) => matchesFilter(r, key, f))
    })
  }, [rows, filters, hasActiveFilter])

  const filterCtx = useMemo(() => ({
    filters,
    openFilter,
    setColumnFilter,
    widths,
    resizeColumn,
    toggleFilter,
    getValues: (key) => [...new Set(
      rows.filter((r) => r.id).map((r) => cellValue(r, key)).filter((v) => v !== '')
    )].sort((a, b) => a.localeCompare(b, 'ru')),
    // месяцы 'YYYY-MM', новые сверху; '' = без даты
    getMonths: (key) => [...new Set(
      rows.filter((r) => r.id).map((r) => (r[key] ? String(r[key]).slice(0, 7) : ''))
    )].sort().reverse(),
  }), [filters, openFilter, rows, setColumnFilter, toggleFilter, widths, resizeColumn])

  /* --- подсказки --- */

  const suggestions = useMemo(() => {
    const result = {}
    for (const f of AUTO_FIELDS) {
      const set = new Set()
      for (const r of rows) {
        const v = String(r[f] ?? '').trim()
        if (v) set.add(v)
      }
      result[f] = [...set].sort((a, b) => a.localeCompare(b, 'ru'))
    }
    return result
  }, [rows])
  const optionsRef = useRef(suggestions)
  optionsRef.current = suggestions

  /* --- загрузка --- */

  const loadRows = async () => {
    const data = await api('/shipments')
    setRows(withPadding(data.map(toRow)))
  }

  useEffect(() => {
    let ignore = false
    ;(async () => {
      try {
        // сначала чистим пустые строки, ошибка здесь не должна ломать загрузку
        await api('/deleteEmptyStrings', { method: 'POST' }).catch(() => {})

        const [data, user] = await Promise.all([api('/shipments'), api('/me')])
        if (ignore) return
        setRows(withPadding(data.map(toRow)))
        setMe(user)
      } catch (err) {
        if (!ignore) setError(err.message)
      }
    })()
    return () => { ignore = true }
  }, [])

  /* --- права --- */

  // admin: всё; temp-admin: строки с датой позже edit_until, кроме «Перебрали»;
  // «Доп. 1–3» в существующих строках правят все
  const canEdit = (field, row) => {
    if (!me) return false
    if (RESERVE_FIELDS.includes(field) && row?.id) return true
    if (me.role === 'admin') return true
    if (me.role === 'temp-admin') {
      if (field === 'overage' || !me.edit_until) return false
      if (!row?.id) return true // черновик: сервер сам проверит дату
      return !!row.date && row.date > me.edit_until
    }
    return false
  }

  const columns = useMemo(() => {
    const d = (field) => ({ rowData }) => !canEdit(field, rowData)
    return [
      col('date', dateColumn, 'Дата', widths.date, 0, d('date')),
      col('recipient', autoColumn('recipient', optionsRef), 'Получатель', widths.recipient, 0, d('recipient')),
      col('supplier', autoColumn('supplier', optionsRef), 'Поставщик', widths.supplier, 0, d('supplier')),
      col('city', autoColumn('city', optionsRef), 'Город', widths.city, 0, d('city')),
      col('carrier', autoColumn('carrier', optionsRef), 'ФИО, телефон', widths.carrier, 0, d('carrier')),
      col('overage', checkboxColumn, 'Перебрали', widths.overage, 0, d('overage')),
      col('trip_paid_at', dateColumn, 'Дата оплаты рейса', widths.trip_paid_at, 0, d('trip_paid_at')),
      col('note', textColumn, 'Примечание', widths.note, 0, d('note')),
      col('other', textColumn, 'Прочее', widths.other, 0, d('other')),
      col('reserve_1', textColumn, 'Доп. 1', widths.reserve_1, 0, d('reserve_1')),
      col('reserve_2', textColumn, 'Доп. 2', widths.reserve_2, 0, d('reserve_2')),
      col('reserve_3', textColumn, 'Доп. 3', widths.reserve_3, 1, d('reserve_3')),
    ]
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me,widths])

  /* --- сохранение --- */

  const fail = (err) => {
    setSaveError(err.message)
    loadRows().catch(() => {}) // показываем то, что реально лежит в БД
  }

  const cancelQueued = (id) => {
    clearTimeout(timers.current.get(id))
    timers.current.delete(id)
    buffer.current.delete(id)
  }

  const deleteRow = (id) => {
    cancelQueued(id)
    api(`/shipments/${id}`, { method: 'DELETE' }).catch(fail)
  }

  // копим правки строки и шлём одним PATCH через 0,5 с после последней
  const queuePatch = (id, patch) => {
    buffer.current.set(id, { ...(buffer.current.get(id) ?? {}), ...patch })
    clearTimeout(timers.current.get(id))
    timers.current.set(id, setTimeout(() => {
      const body = buffer.current.get(id)
      cancelQueued(id)
      api(`/shipments/${id}`, { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify(body) }).catch(fail)
    }, 500))
  }

  // сетка работает с отфильтрованным списком, поэтому результат сливаем обратно в полный
  const handleChange = (newVisible) => {
    const prevByKey = new Map(rows.map((r) => [r._k, r]))
    const newKeys = new Set(newVisible.map((r) => r._k))
    const dropLocal = new Set()
    setSaveError(null)

    // строки, удалённые через контекстное меню (из видимых)
    for (const r of visible) {
      if (r.id && !newKeys.has(r._k)) deleteRow(r.id)
    }

    for (const after of newVisible) {
      const before = prevByKey.get(after._k) ?? EMPTY
      const patch = {}
      for (const key of FIELD_KEYS) {
        if (after[key] === before[key] || !canEdit(key, before)) continue
        // мусор в поле даты на сервер не отправляем
        if (DATE_FIELDS.includes(key) && after[key] != null && !isIso(after[key])) {
          setSaveError('Дата должна быть в формате дд.мм.гггг')
          continue
        }
        patch[key] = after[key]
      }
      if (!Object.keys(patch).length) continue

      if (after.id) {
        if (isEmpty(after)) { // стёрли всё, значит удаляем строку
          dropLocal.add(after._k)
          deleteRow(after.id)
        } else {
          queuePatch(after.id, patch)
        }
        continue
      }

      // черновик уходит на сервер, когда указана дата
      if (isEmpty(after) || !isIso(after.date)) continue

      if (me.role === 'temp-admin' && after.date <= me.edit_until) {
        setSaveError(`Дата должна быть позже ${toRu(me.edit_until)}`)
        continue
      }

      if (pending.current.has(after._k)) { // создание ещё идёт, дописываем после него
        pending.current.get(after._k).then((id) => queuePatch(id, patch)).catch(() => {})
        continue
      }

      const body = {}
      for (const k of FIELD_KEYS) {
        if (emptyVal(k, after[k])) continue
        if (DATE_FIELDS.includes(k) && !isIso(after[k])) continue
        body[k] = after[k]
      }

      const p = api('/shipments', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) })
        .then((created) => {
          setRows((cur) => cur.map((r) => (r._k === after._k ? { ...r, id: created.id } : r)))
          return created.id
        })
        .finally(() => pending.current.delete(after._k))
      pending.current.set(after._k, p)
      p.catch((err) => setSaveError(err.message)) // черновик остаётся, следующая правка попробует снова
    }

    let next
    if (!hasActiveFilter) {
      next = newVisible.filter((r) => !dropLocal.has(r._k))
    } else {
      const removed = new Set(visible.filter((r) => !newKeys.has(r._k)).map((r) => r._k))
      const newByKey = new Map(newVisible.map((r) => [r._k, r]))
      const merged = rows
        .filter((r) => !removed.has(r._k) && !dropLocal.has(r._k))
        .map((r) => newByKey.get(r._k) ?? r)
      const extra = newVisible.filter((r) => !prevByKey.has(r._k) && !dropLocal.has(r._k))
      next = [...merged, ...extra]
    }
    setRows(withPadding(next))
  }

  /* --- прокрутка и размеры --- */

  const scrollBox = () => {
    const box = boxRef.current
    if (!box) return
    ignoreScrollUntil.current = Date.now() + 800
    box.querySelectorAll('*').forEach((el) => {
      if (el.scrollHeight > el.clientHeight + 10) el.scrollTop = el.scrollHeight
    })
  }

  // сетке нужна высота числом
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setHeight(e.contentRect.height))
    ro.observe(boxRef.current)
    return () => ro.disconnect()
  }, [])

  // при прокрутке к низу добавляем пустые строки
  useEffect(() => {
    const box = boxRef.current
    let lastAdd = 0

    const addBlanks = () => {
      const now = Date.now()
      if (now - lastAdd < 150) return
      lastAdd = now
      setRows((cur) => (cur.length >= 5000 ? cur : [...cur, ...Array.from({ length: 5 }, blankRow)]))
    }

    const nearBottom = (el) =>
      el.scrollHeight > el.clientHeight &&
      el.scrollHeight - el.scrollTop - el.clientHeight < 120

    // обычная прокрутка (ползунок, тачпад, клавиши)
    const onScroll = (e) => {
      if (hasFilterRef.current) return
      if (Date.now() < ignoreScrollUntil.current) return
      const el = e.target
      if (el instanceof HTMLElement && nearBottom(el)) addBlanks()
    }

    // колесо вниз, когда таблица уже внизу: scroll-события в этом случае нет
    const onWheel = (e) => {
      if (hasFilterRef.current || e.deltaY <= 0) return
      let el = e.target
      while (el && el !== box) {
        if (el instanceof HTMLElement && el.scrollHeight > el.clientHeight + 10) break
        el = el.parentElement
      }
      if (el instanceof HTMLElement && el !== box && nearBottom(el)) addBlanks()
    }

    box.addEventListener('scroll', onScroll, true)
    box.addEventListener('wheel', onWheel, { passive: true })
    return () => {
      box.removeEventListener('scroll', onScroll, true)
      box.removeEventListener('wheel', onWheel)
    }
  }, [])

  // при первой загрузке прокручиваем таблицу в самый низ
  useEffect(() => {
    if (!me || scrolledDown.current || !rows.some((r) => r.id)) return
    const timer = setTimeout(() => {
      scrollBox()
      scrolledDown.current = true
    }, 300)
    return () => clearTimeout(timer)
  }, [me, rows])

  // после смены фильтра тоже уходим вниз
  useEffect(() => {
    if (firstFilterRun.current) { firstFilterRun.current = false; return }
    const timer = setTimeout(scrollBox, 150)
    return () => clearTimeout(timer)
  }, [filters])

  return (
    <div className="shipments" ref={boxRef}>
      {error ? (
        <p className="shipments-error">{error}</p>
      ) : !me ? null : (
        <FilterCtx.Provider value={filterCtx}>
          {saveError && <p className="shipments-error">Не сохранилось: {saveError}</p>}
          <DataSheetGrid
            key={`${me.role}-${me.edit_until}`}
            value={visible}
            onChange={handleChange}
            columns={columns}
            height={height}
            rowHeight={34}
            headerRowHeight={26}
            createRow={blankRow}
            addRowsComponent={false}
            duplicateRow={({ rowData }) => ({ ...rowData, id: null, _k: blankRow()._k })}
          />
          {hasActiveFilter && (
            <button
              type="button"
              className="reset-filters"
              onClick={() => { setFilters({}); setOpenFilter(null) }}
            >
              <span>✕ Сбросить все фильтры</span>
              <span className="reset-filters-count">
                {Object.values(filters).filter(isFilterActive).length}
              </span>
            </button>
          )}
        </FilterCtx.Provider>
      )}
    </div>
  )
}
