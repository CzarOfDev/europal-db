    const ROLE_LABELS = {
    admin: 'Администратор',
    claude: 'Claude',
    user: 'Пользователь',
    "temp-admin":'Временный администратор'
    }
export const roleLabel = (role) => ROLE_LABELS[role] ?? role ?? ''