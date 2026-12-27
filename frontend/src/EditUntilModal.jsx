import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { roleLabel } from './roles'
import { toRu, maskDate, ruToIso } from './dates'


export default function EditUntilModal({ user, onClose, onSaved }) {
  const [value, setValue] = useState(toRu(user.edit_until))
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  // закрытие по Esc
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const save = async (iso) => {
    setSaving(true)
    setError('')
    try {
      const res = await fetch(`http://localhost:3000/users/${user.id}/edit-until`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ edit_until: iso }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.message)
      onSaved(user.id, data.edit_until)
      onClose()
    } catch (err) {
      setError(err.message || 'Ошибка соединения с сервером')
    } finally {
      setSaving(false)
    }
  }

  const submit = (e) => {
    e.preventDefault()
    const iso = ruToIso(value)
    if (!iso) return setError('Введите существующую дату в формате ДД.ММ.ГГГГ')
    save(iso)
  }

  return createPortal(
    <div
      className="modal-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <form
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title"
        onSubmit={submit}
      >
        <div>
          <h3 className="modal-title" id="modal-title">{user.username}</h3>
          <p className="modal-sub">
            {roleLabel(user.role)} 
          </p>
        </div>

        <label htmlFor="edit-until">Редактирование данных до</label>
        <input
          id="edit-until"
          className={error ? 'invalid' : ''}
          value={value}
          onChange={(e) => { setValue(maskDate(e.target.value)); setError('') }}
          placeholder="ДД.ММ.ГГГГ"
          inputMode="numeric"
          maxLength={10}
          autoComplete="off"
          autoFocus
        />
        {error && <p className="modal-error">{error}</p>}

        <div className="modal-actions">
          {user.edit_until && (
            <button type="button" className="modal-btn danger" disabled={saving} onClick={() => save(null)}>
              Сбросить
            </button>
          )}
          <button type="button" className="modal-btn" disabled={saving} onClick={onClose}>
            Отмена
          </button>
          <button type="submit" className="modal-btn primary" disabled={saving}>
            Сохранить
          </button>
        </div>
      </form>
    </div>,
    document.body
  )
}