import {Pool, types} from 'pg'
import express from 'express'
import pg from 'pg'
import bcrypt from 'bcrypt'
import session from 'express-session'
import dotenv from 'dotenv'
import cors from 'cors'
import multer from 'multer'
import { parseShipments } from './parseShipments.js'
dotenv.config()
types.setTypeParser(1082, (v) => v)
const app = express()
app.use(express.json())
app.use(cors({
    credentials:true,
    origin:'http://localhost:5173'
}))
app.use(session({
    secret: process.env.JWT_SECRET,
    resave: false,
    saveUninitialized:false,
    cookie:{secure:false}
}))
const pool = new Pool({
    host: process.env.DB_HOST,
    port:process.env.DB_PORT,
    password:process.env.DB_PASSWORD,
    user:process.env.DB_USER,
    database:process.env.DB_NAME
})

//create user 
//login

app.post('/create-user', async(req, res)=>{
    const {username, password, role} = req.body
    try{
        const check = await pool.query(`SELECT * FROM users WHERE username = $1`, [username])
        if(check.rows.length > 0){
            return res.status(400).json({message:'username уже используется'})
        }
        const hashedPassword = await bcrypt.hash(password,10)
        const result = await pool.query('INSERT INTO users (username, password, role) VALUES($1,$2,$3)', [username, hashedPassword, role])
        return res.status(200).json({message:"Пользователь создан!"})


    }catch(err){
        console.error(err)
        return res.status(500).json({message:'Ошибка сервера'})
    }
})
app.post('/login', async(req,res)=>{
    const {username,password} = req.body
    try{
        const findUser = await pool.query("SELECT * FROM users WHERE username = $1", [username])
        if(findUser.rows.length == 0){
            return res.status(404).json({message:"Неверный логин или пароль"})
        }
        const checkPassword = await bcrypt.compare(password, findUser.rows[0].password)
        if(!checkPassword){
            return res.status(400).json({message:'Неверный логин или пароль'})
        }
        if(checkPassword){
            req.session.user = {
                username: findUser.rows[0].username,
                role: findUser.rows[0].role,
                id: findUser.rows[0].id,
                edit_until: findUser.rows[0].edit_until
            }
            console.log(req.session.user)
            return res.status(200).json({message:'Вход выполнен'})
        }
    }catch(err){
        console.error(err)
        return res.status(500).json({message:"Ошибка сервера"})
    }
})

//get profile
//get users

app.get('/users', async(req,res)=>{
    try{
        const users = await pool.query('SELECT username, id, role, edit_until FROM users WHERE id!=$1',[req.session.user.id])
        console.log(users.rows)
        return res.status(200).json({profile: req.session.user, users: users.rows})

    }catch(err){
        console.error(err)
        return res.status(500).json({message:'Ошибка сервера'})
    }
})

//excel
//import

const upload = multer({ storage: multer.memoryStorage() })

app.post('/import', upload.single('file'), async (req, res) => {
  if (req.session?.user?.role !== 'admin') {
    return res.status(403).json({ message: 'Нет доступа' })
  }
  if (!req.file) return res.status(400).json({ message: 'Нужен файл' })

  try {
    const { rows, problems } = await parseShipments(req.file.buffer)
    if (problems.length) return res.status(422).json({ message: 'В файле есть ошибки', problems })

    const col = (k) => rows.map((r) => r[k])
    await pool.query(
      `INSERT INTO shipments (date, recipient, supplier, city, carrier, overage, trip_paid_at,
                              note, other, reserve_1, reserve_2, reserve_3, created_by)
       SELECT t.*, $13::int
       FROM UNNEST($1::date[], $2::text[], $3::text[], $4::text[], $5::text[], $6::boolean[],
                   $7::date[], $8::text[], $9::text[], $10::text[], $11::text[], $12::text[]) AS t`,
      [col('date'), col('recipient'), col('supplier'), col('city'), col('carrier'), col('overage'),
       col('trip_paid_at'), col('note'), col('other'), col('reserve_1'), col('reserve_2'), col('reserve_3'),
       req.session.user.id]
    )
    res.json({ imported: rows.length })
  } catch (err) {
    console.error(err)
    res.status(400).json({ message: err.message || 'Ошибка импорта' })
  }
})
//shipments
//get
app.get('/shipments', async (req, res) => {
  if (!req.session?.user) return res.status(401).json({ message: 'Не авторизован' })
  try {
    const { rows } = await pool.query(
      `SELECT id, date, recipient, supplier, city, carrier, overage, trip_paid_at,
              note, other, reserve_1, reserve_2, reserve_3
       FROM shipments ORDER BY date, id`
    )
    res.json(rows)
  } catch (err) {
    console.error(err)
    res.status(500).json({ message: 'Ошибка сервера' })
  }
})

//edit until

const isRealDate = (s) => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const d = new Date(`${s}T00:00:00Z`)
  return !isNaN(d) && d.toISOString().slice(0, 10) === s
}

app.patch('/users/:id/edit-until', async (req, res) => {
  if (req.session?.user?.role !== 'admin') {
    return res.status(403).json({ message: 'Нет доступа' })
  }

  const id = Number(req.params.id)
  const { edit_until } = req.body ?? {}
  if (!Number.isInteger(id)) return res.status(400).json({ message: 'Неверный id' })
  if (edit_until !== null && !isRealDate(edit_until)) {
    return res.status(400).json({ message: 'Неверная дата' })
  }

  try {
        const { rows } = await pool.query(
        `UPDATE users
        SET edit_until = $1::date,
            role = CASE WHEN $1::date IS NULL THEN 'user' ELSE 'temp-admin' END
        WHERE id = $2 AND role <> 'admin'
        RETURNING edit_until, role`,
        [edit_until, id]
        )
    if (!rows.length) return res.status(404).json({ message: 'Пользователь не найден' })
    res.json({ edit_until: rows[0].edit_until })
  } catch (err) {
    console.error(err)
    res.status(500).json({ message: 'Ошибка сервера' })
  }
})

// ---------- права и редактирование ----------
const FIELDS = {
  date: 'date', recipient: 'text', supplier: 'text', city: 'text',
  carrier: 'text', overage: 'bool', trip_paid_at: 'date',
  note: 'text', other: 'text',
  reserve_1: 'text', reserve_2: 'text', reserve_3: 'text',
}
const MAX_TEXT = 2000
const FIELD_KEYS = Object.keys(FIELDS)
const RETURNING = 'RETURNING id, ' + FIELD_KEYS.join(', ')
const RESERVE = ['reserve_1', 'reserve_2', 'reserve_3']
const CANCEL_MARK = 'ОТМЕНЕНА'
const isEmptyVal = (k, v) => FIELDS[k] === 'bool' ? !v : v == null || String(v).trim() === ''

function shipmentDateValid(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false
  const d = new Date(value + 'T00:00:00Z')
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value
}

function validate(key, value) {
  const type = FIELDS[key]
  if (type === 'bool') return typeof value === 'boolean' ? null : `Поле «${key}» должно быть true/false`
  if (value === null) return null
  if (type === 'date') return shipmentDateValid(value) ? null : `Поле «${key}» содержит неверную дату`
  if (typeof value !== 'string') return `Поле «${key}» должно быть строкой`
  if (value.length > MAX_TEXT) return `Поле «${key}» слишком длинное`
  return null
}

function shipmentError(status, message) {
  throw Object.assign(new Error(message), { status })
}

function shipmentHandler(action) {
  return async (req, res, next) => {
    try {
      await action(req, res, next)
    } catch (err) {
      if ([400, 401, 403, 404, 409].includes(err.status))
        return res.status(err.status).json({ message: err.message })
      if (err.code === '23502') return res.status(400).json({ message: 'Заполните обязательные поля' })
      console.error('Ошибка API рейсов', err.code || err.name)
      res.status(500).json({ message: 'Ошибка сервера' })
    }
  }
}

// Получаем права заново. Для сравнения дат используем строки ГГГГ-ММ-ДД.
const requireUser = shipmentHandler(async (req, res, next) => {
  const id = req.session?.user?.id
  if (!id) shipmentError(401, 'Не авторизован')
  const { rows } = await pool.query(
    `SELECT id, username, role, to_char(edit_until, 'YYYY-MM-DD') AS edit_until,
            (edit_until IS NOT NULL AND edit_until >= CURRENT_DATE) AS edit_active
     FROM users WHERE id = $1`, [id])
  if (!rows[0]) shipmentError(401, 'Не авторизован')
  req.user = rows[0]
  next()
})

app.get('/me', requireUser, (req, res) => {
  const { username, role, edit_until, edit_active } = req.user
  res.json({ username, role, edit_until, edit_active })
})

function shipmentId(raw) {
  const id = Number(raw)
  if (!Number.isInteger(id) || id < 1 || id > 2147483647) shipmentError(400, 'Некорректный id')
  return id
}

function shipmentKeys(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body))
    shipmentError(400, 'Тело запроса должно быть объектом')
  const keys = Object.keys(body)
  const unknown = keys.filter(k => !Object.hasOwn(FIELDS, k))
  if (unknown.length) shipmentError(400, 'Нельзя менять: ' + unknown.join(', '))
  for (const k of keys) {
    const error = validate(k, body[k])
    if (error) shipmentError(400, error)
  }
  return keys
}

async function createShipment(db, body, user) {
  const { role, edit_until, id } = user
  if (!['admin', 'temp-admin', 'ai'].includes(role)) shipmentError(403, 'Нет прав на создание')
  const keys = shipmentKeys(body)
  const filled = keys.filter(k => !isEmptyVal(k, body[k]))
  if (!filled.length) shipmentError(400, 'Пустая строка')

  if (role === 'temp-admin') {
    if (!edit_until) shipmentError(403, 'Нет прав на редактирование')
    if (body.overage === true) shipmentError(403, 'Менять «Перебрали» нельзя')
    if (!body.date || body.date <= edit_until) shipmentError(403, 'Укажите дату позже ' + edit_until)
  }
  if (role === 'ai') {
    if (!filled.includes('date')) shipmentError(400, 'Укажите дату рейса')
    if (body.overage === true || body.trip_paid_at != null)
      shipmentError(403, 'AI не может ставить отметки об оплате и переборе')
    if (RESERVE.some(k => body[k]?.trim().toUpperCase() === CANCEL_MARK))
      shipmentError(400, 'Для отмены используйте отдельную операцию')
  }

  const data = { overage: false, ...Object.fromEntries(filled.map(k => [k, body[k]])) }
  const cols = Object.keys(data)
  const values = [...Object.values(data), id]
  // Проверка в самом INSERT по времени Самары, в том числе при замене.
  const condition = role === 'ai'
    ? `WHERE $${cols.indexOf('date') + 1}::date >= (clock_timestamp() AT TIME ZONE 'Europe/Samara')::date`
    : ''
  const { rows } = await db.query(
    `INSERT INTO shipments (${cols.map(k => '"' + k + '"').join(', ')}, created_by)
     SELECT ${values.map((_, i) => '$' + (i + 1)).join(', ')}
     ${condition} ${RETURNING}`, values)
  if (!rows[0]) shipmentError(403, 'Создавать рейсы можно только на сегодня и позже')
  return rows[0]
}

app.post('/shipments', requireUser, shipmentHandler(async (req, res) => {
  const row = await createShipment(pool, req.body, req.user)
  res.status(201).json(row)
}))

async function shipmentMissing(id) {
  const result = await pool.query('SELECT 1 FROM shipments WHERE id = $1', [id])
  if (result.rowCount) shipmentError(403, 'Эта запись закрыта для редактирования')
  shipmentError(404, 'Запись не найдена')
}

app.delete('/shipments/:id', requireUser, shipmentHandler(async (req, res) => {
  const id = shipmentId(req.params.id)
  const { role, edit_until } = req.user
  const params = [id]
  let sql = 'DELETE FROM shipments WHERE id = $1'
  if (role === 'temp-admin' && edit_until) {
    sql += ' AND date > $2::date'
    params.push(edit_until)
  } else if (role !== 'admin') shipmentError(403, 'Нет прав на удаление')
  const result = await pool.query(sql, params)
  if (!result.rowCount) return shipmentMissing(id)
  res.json({ deleted: true })
}))

app.patch('/shipments/:id', requireUser, shipmentHandler(async (req, res) => {
  const { role, edit_until } = req.user
  // Для AI запрет действует и на Доп.
  if (role === 'ai') shipmentError(403, 'AI не может редактировать рейсы')
  const id = shipmentId(req.params.id)
  const body = req.body
  const keys = shipmentKeys(body)
  if (!keys.length) shipmentError(400, 'Нечего сохранять')
  const onlyReserve = keys.every(k => RESERVE.includes(k))
  const isTemp = role === 'temp-admin' && !onlyReserve
  if (isTemp) {
    if (!edit_until) shipmentError(403, 'Нет прав на редактирование')
    if (keys.includes('overage')) shipmentError(403, 'Менять «Перебрали» нельзя')
    if (keys.includes('date') && (!body.date || body.date <= edit_until))
      shipmentError(403, 'Дата должна быть позже ' + edit_until)
  } else if (!onlyReserve && role !== 'admin') shipmentError(403, 'Нет прав на редактирование')

  const sets = keys.map((k, i) => `"${k}" = $${i + 1}`)
  const values = [...keys.map(k => body[k]), id]
  let where = `id = $${values.length}`
  if (isTemp) {
    values.push(edit_until)
    where += ` AND date > $${values.length}::date`
  }
  const { rows } = await pool.query(
    `UPDATE shipments SET ${sets.join(', ')} WHERE ${where} ${RETURNING}`, values)
  if (!rows[0]) return shipmentMissing(id)
  res.json(rows[0])
}))

// {} — только отмена. { "replacement": { ... } } — отмена и новый рейс.
// Исходный рейс может быть любой даты и любого автора.
app.post('/shipments/:id/cancel', requireUser, shipmentHandler(async (req, res) => {
  if (req.user.role !== "ai") shipmentError(403, "Только для роли ai")
  const id = shipmentId(req.params.id)
  const body = req.body === undefined ? {} : req.body
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some(k => k !== 'replacement')) shipmentError(400, 'Допустимо только поле replacement')
  const db = await pool.connect()
  let broken = false
  try {
    await db.query('BEGIN')
    const { rows: [old] } = await db.query(
      'SELECT reserve_1, reserve_2, reserve_3 FROM shipments WHERE id = $1 FOR UPDATE', [id])
    if (!old) shipmentError(404, 'Рейс не найден')
    if (RESERVE.some(k => old[k]?.trim().toUpperCase() === CANCEL_MARK))
      shipmentError(409, 'Рейс уже отменён')
    const key = RESERVE.find(k => isEmptyVal(k, old[k]))
    if (!key) shipmentError(409, 'Нет свободной колонки Доп.')
    const { rows: [cancelled] } = await db.query(
      `UPDATE shipments SET ${key} = $1 WHERE id = $2 ${RETURNING}`, [CANCEL_MARK, id])
    const replacement = Object.hasOwn(body, "replacement") ? await createShipment(db, body.replacement, req.user) : null
    await db.query('COMMIT')
    res.json({ cancelled, replacement })
  } catch (e) {
    try { await db.query('ROLLBACK') } catch { broken = true }
    throw e
  } finally {
    db.release(broken)
  }
}))
app.post('/deleteEmptyStrings', requireUser, async (req, res) => {
  try {
    const r = await pool.query(`
      DELETE FROM shipments
      WHERE date IS NULL AND trip_paid_at IS NULL AND COALESCE(overage, false) = false
        AND COALESCE(trim(recipient), '') = ''  AND COALESCE(trim(supplier), '') = ''
        AND COALESCE(trim(city), '') = ''       AND COALESCE(trim(carrier), '') = ''
        AND COALESCE(trim(note), '') = ''       AND COALESCE(trim(other), '') = ''
        AND COALESCE(trim(reserve_1), '') = ''  AND COALESCE(trim(reserve_2), '') = ''
        AND COALESCE(trim(reserve_3), '') = ''
    `)
    res.json({ deleted: r.rowCount })
  } catch (err) {
    console.error(err)
    res.status(500).json({ message: 'Ошибка сервера' })
  }
})
pool.query('SELECT NOW()')
.then(()=>console.log('🟢 DB CONNECTED'))
.catch((err)=>{
    console.error("🔴 DB ERROR",err.message)
    process.exit(1)
})
app.listen(process.env.PORT, '127.0.0.1', () => {
    console.log("🟢 SERVER STARTED")
})
