import { useSearchParams } from "react-router-dom";
import ThemeToggle from "./ThemeToggle";
import { useState } from "react";
import { useEffect } from "react";
import { useRef } from "react";
import { BiSolidFileExport } from 'react-icons/bi'
import ShipmentsTable from "./ShipmentsTable";
import { roleLabel } from './roles'
import EditUntilModal from "./EditUntilModal";
import { FiSettings } from 'react-icons/fi'
export default function Home(){
    const [profile,setProfile] = useState([])
    const [users, setUsers] = useState([])
    const [selected, setSelected] = useState(null)
    const [open, setOpen] = useState(false)

    const handleSelect = (u) => {
    if (profile?.role === 'admin') setSelected(u)
    }
const handleSaved = (id, edit_until) =>
  setUsers((list) => list.map((u) => (u.id === id ? { ...u, edit_until } : u)))
    useEffect(()=>{
        const getData = async()=>{
            try{
                const res = await fetch('http://localhost:3000/users',{
                    method:'GET',
                    credentials:'include'
                })
                const data = await res.json()
    
                if(res.ok){
                    setProfile(data.profile)
                    setUsers(data.users)
                }
            }catch(err){
                console.error(err)
                alert('error')
            }
        }
        getData()
    },[])
    const fileRef = useRef(null)
    const handleFile = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return

    const form = new FormData()
    form.append('file', file)

    try {
        const res = await fetch('http://localhost:3000/import', {
        method: 'POST',
        credentials: 'include',
        body: form,
        })
        const data = await res.json()
        alert(res.ok ? `Импортировано строк: ${data.imported}` : data.message)
    } catch (err) {
        console.error(err)
        alert('Ошибка соединения с сервером')
    } finally {
        e.target.value = ''
    }
    }

    return(
        <>
        <div className="home-box">
            <div className="table-box">
                <div className="toolbar">
                    
                    <button
                    type="button"
                    className="icon-btn"
                    aria-label="Настройки"
                    aria-expanded={open}
                    aria-controls="settings-panel"
                    onClick={() => setOpen((o) => !o)}
                    >
                    <FiSettings size={18} />
                    </button>
                </div>
                <ShipmentsTable />
                </div>
            <div id="settings-panel" className={`settings-panel ${open ? 'open' : ''}`}>
                <ThemeToggle/>
                <div className="profile-box">
                    <div className="avatar" aria-hidden="true">
                        {profile?.username?.[0]?.toUpperCase() ?? '?'}
                    </div>
                    <div className="profile-info">
                        <h2 className="username" title={profile?.username}>{profile?.username}</h2>
                        <span className="role" data-role={profile?.role}>{roleLabel(profile?.role)}</span>
                    </div>
                    </div>
                    {profile?.role == 'admin' && (
                        <>
                    <div className="users">
                    <h3 className="title">Пользователи</h3>
                    <div className="user-list">
                        {users.map((u) => (
                        <button
                            key={u.id}
                            type="button"
                            className="user-btn"
                            onClick={() => handleSelect(u)}
                        >
                            <span className="user-avatar" aria-hidden="true">
                            {u.username?.[0]?.toUpperCase() ?? '?'}
                            </span>
                            <span className="user-info">
                            <span className="user-name">{u.username}</span>
                            <span className="user-role" data-role={u.role}>{roleLabel(u.role)}</span>
                            </span>
                        </button>
                        ))}
                    </div>
                    </div>
                        </>
                    )}
                    {profile?.role == 'admin' && (
                        <>
                        <input
                        type="file"
                        accept=".xlsx"
                        hidden
                        ref={fileRef}
                        onChange={handleFile}
                        />

                        <button type="button" className="import-btn" onClick={() => fileRef.current?.click()}>
                        <BiSolidFileExport size={20} />
                        Импорт из Excel
                        </button>
                        </>
                    )}
            </div>
        </div>
        {selected && (
        <EditUntilModal
            user={selected}
            onClose={() => setSelected(null)}
            onSaved={handleSaved}
        />
        )}
        </>
    )
}