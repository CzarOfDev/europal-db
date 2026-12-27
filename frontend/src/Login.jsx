import ThemeToggle from './ThemeToggle'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
function Login() {
  const navigate = useNavigate()
  const [username,setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [message, setMessage] = useState('')
  const Login = async() => {
    if(username.trim() == '' || password.trim == ''){
      setMessage('Заполните все поля')
      return
    }
    try{
      const res = await fetch('http://localhost:3000/login', {
        method:'POST',
        credentials:'include',
        headers:{
          "Content-Type":"application/json"
        },
        body: JSON.stringify({username:username, password:password})
      })
      const data = await res.json()
      if(res.ok){
        setMessage('Вход выполнен')
        navigate('/home')
      }
      else{
        setMessage(data.message)
        return
      }

    }catch(err){
      console.error(err)
      setMessage('Ошибка')
      return
    }
  }

  return (
    <div className='login-box'>
      <div className='login-theme'>
        <ThemeToggle />
      </div>
      <div className='login-form'>
        <h1 className='login-title'>Вход</h1>
        <input value={username} onChange={(e)=>setUsername(e.target.value)}  placeholder='Логин' />
        <input value={password} onChange={(e)=>setPassword(e.target.value)} placeholder='Пароль' type='password' />
        <button onClick={()=>Login()} >Вход</button>
        <p>{message}</p>
      </div>
    </div>
  )
}
export default Login