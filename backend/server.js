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
  date: 'date',
  recipient: 'text',
  supplier: 'text',
  city: 'text',
  carrier: 'text',
  overage: 'bool',
  trip_paid_at: 'date',
  note: 'text',
  other: 'text',
  reserve_1: 'text',
  reserve_2: 'text',
  reserve_3: 'text',
}
const MAX_TEXT = 2000

// свежие права из БД, а не из сессии
async function requireUser(req, res, next) {
  const id = req.session?.user?.id
  if (!id) return res.status(401).json({ message: 'Не авторизован' })
  try {
    const { rows } = await pool.query(
      `SELECT id, username, role, edit_until,
              (edit_until IS NOT NULL AND edit_until >= CURRENT_DATE) AS edit_active
       FROM users WHERE id = $1`,
      [id]
    )
    if (!rows[0]) return res.status(401).json({ message: 'Не авторизован' })
    req.user = rows[0]
    next()
  } catch (err) {
    console.error(err)
    res.status(500).json({ message: 'Ошибка сервера' })
  }
}

app.get('/me', requireUser, (req, res) => {
  const { username, role, edit_until, edit_active } = req.user
  res.json({ username, role, edit_until, edit_active })
})

// возвращает строку с ошибкой или null
function validate(key, value) {
  const type = FIELDS[key]

  if (type === 'bool') {
    return typeof value === 'boolean' ? null : `Поле «${key}» должно быть true/false`
  }
  if (value === null) return null // очистка ячейки

  if (type === 'date') {
    return isRealDate(value) ? null : `Поле «${key}»: неверная дата`
  }
  if (typeof value !== 'string') return `Поле «${key}» должно быть строкой`
  if (value.length > MAX_TEXT) return `Поле «${key}» слишком длинное`
  return null
}
app.delete('/shipments/:id', requireUser, async (req, res) => {
  const id = Number(req.params.id)
  if (!Number.isInteger(id)) return res.status(400).json({ message: 'Некорректный id' })

  const { role, edit_until } = req.user
  let sql = 'DELETE FROM shipments WHERE id = $1'
  const params = [id]
  if (role === 'temp-admin') {
    if (!edit_until) return res.status(403).json({ message: 'Нет прав на удаление' })
    sql += ' AND date > $2::date'
    params.push(edit_until)
  } else if (role !== 'admin') {
    return res.status(403).json({ message: 'Нет прав на удаление' })
  }

  try {
    const r = await pool.query(sql, params)
    if (!r.rowCount) {
      const exists = await pool.query('SELECT 1 FROM shipments WHERE id = $1', [id])
      return exists.rows.length
        ? res.status(403).json({ message: 'Эта запись закрыта для редактирования' })
        : res.status(404).json({ message: 'Запись не найдена' })
    }
    res.json({ deleted: true })
  } catch (err) {
    console.error(err)
    res.status(500).json({ message: 'Ошибка сервера' })
  }
})
const FIELD_KEYS = Object.keys(FIELDS)
const isEmptyVal = (k, v) => (FIELDS[k] === 'bool' ? !v : v == null || String(v).trim() === '')
const RETURNING = `RETURNING id, date, recipient, supplier, city, carrier, overage, trip_paid_at,
                   note, other, reserve_1, reserve_2, reserve_3`
app.post('/shipments', requireUser, async (req, res) => {
  const { role, edit_until, id: userId } = req.user
  if (role !== 'admin' && role !== 'temp-admin') {
    return res.status(403).json({ message: 'Нет прав на редактирование' })
  }

  const body = req.body
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return res.status(400).json({ message: 'Тело запроса должно быть объектом' })
  }
  const keys = Object.keys(body)
  const unknown = keys.filter((k) => !Object.hasOwn(FIELDS, k))
  if (unknown.length) return res.status(400).json({ message: `Нельзя менять: ${unknown.join(', ')}` })

  for (const k of keys) {
    const err = validate(k, body[k])
    if (err) return res.status(400).json({ message: err })
  }

  const filled = keys.filter((k) => !isEmptyVal(k, body[k]))
  if (!filled.length) return res.status(400).json({ message: 'Пустая строка' })

  if (role === 'temp-admin') {
    if (!edit_until) return res.status(403).json({ message: 'Нет прав на редактирование' })
    if (body.overage === true) return res.status(403).json({ message: 'Менять «Перебрали» нельзя' })
    if (!body.date || body.date <= edit_until) {
      return res.status(403).json({ message: 'Укажите дату позже ' + edit_until })
    }
  }

  const data = { overage: false, ...Object.fromEntries(filled.map((k) => [k, body[k]])) }
  const cols = Object.keys(data)
  try {
    const { rows } = await pool.query(
      `INSERT INTO shipments (${cols.map((c) => `"${c}"`).join(', ')}, created_by)
       VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}, $${cols.length + 1})
       ${RETURNING}`,
      [...cols.map((c) => data[c]), userId]
    )
    res.status(201).json(rows[0])
  } catch (err) {
    if (err.code === '23502') return res.status(400).json({ message: 'Заполните обязательное поле (например, дату)' })
    console.error(err)
    res.status(500).json({ message: 'Ошибка сервера' })
  }
})

app.patch('/shipments/:id', requireUser, async (req, res) => {
  const id = Number(req.params.id)
  if (!Number.isInteger(id)) return res.status(400).json({ message: 'Некорректный id' })

  const body = req.body
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return res.status(400).json({ message: 'Тело запроса должно быть объектом' })
  }
  const keys = Object.keys(body)
  if (!keys.length) return res.status(400).json({ message: 'Нечего сохранять' })

  // 1) только поля из белого списка (id, created_by и т.п. сюда не попадут)
  const unknown = keys.filter((k) => !Object.hasOwn(FIELDS, k))
  if (unknown.length) return res.status(400).json({ message: `Нельзя менять: ${unknown.join(', ')}` })

  // 2) права по роли
  const RESERVE = ['reserve_1', 'reserve_2', 'reserve_3']
  const onlyReserve = keys.every((k) => RESERVE.includes(k)) // «Доп.» может менять любой авторизованный
  const { role, edit_until } = req.user
  const isTemp = role === 'temp-admin' && !onlyReserve

  if (!onlyReserve) {
    if (role === 'temp-admin') {
      if (!edit_until) return res.status(403).json({ message: 'Нет прав на редактирование' })
      if (keys.includes('overage')) return res.status(403).json({ message: 'Менять «Перебрали» нельзя' })
    } else if (role !== 'admin') {
      return res.status(403).json({ message: 'Нет прав на редактирование' })
    }
  }

  // 3) валидация значений
  for (const k of keys) {
    const err = validate(k, body[k])
    if (err) return res.status(400).json({ message: err })
  }

  if (isTemp && 'date' in body && (body.date === null || body.date <= edit_until)) {
    return res.status(403).json({ message: 'Дата должна быть позже ' + edit_until })
  }

  const sets = keys.map((k, i) => `"${k}" = $${i + 1}`)
  const values = keys.map((k) => body[k])
  values.push(id)
  let where = `id = $${values.length}`
  if (isTemp) {
    values.push(edit_until)
    where += ` AND date > $${values.length}::date`
  }
  try {
    const { rows } = await pool.query(
      `UPDATE shipments SET ${sets.join(', ')} WHERE ${where}
       RETURNING id, date, recipient, supplier, city, carrier, overage, trip_paid_at,
                 note, other, reserve_1, reserve_2, reserve_3`,
      values
    )
    if (!rows[0]) {
      const exists = await pool.query('SELECT 1 FROM shipments WHERE id = $1', [id])
      return exists.rows.length
        ? res.status(403).json({ message: 'Эта запись закрыта для редактирования' })
        : res.status(404).json({ message: 'Запись не найдена' })
    }
    res.json(rows[0])
  } catch (err) {
    if (err.code === '23502') return res.status(400).json({ message: 'Это поле нельзя оставить пустым' })
    console.error(err)
    res.status(500).json({ message: 'Ошибка сервера' })
  }
})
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
app.listen(process.env.PORT,()=>{
    console.log("🟢 SERVER STARTED")
})
