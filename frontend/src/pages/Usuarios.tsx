import { useEffect, useState } from 'react'
import { Plus, Search, Edit2, Trash2, Shield, UserCheck, UserX } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../components/Toast'
import Modal from '../components/Modal'

interface UserRecord {
  id: string; email: string; full_name: string; role: string; avatar_color: string; active: boolean; created_at: string
  cpf?: string; birth_date?: string; council_type?: string; council_number?: string; council_uf?: string
}

const ROLES = [
  { value: 'admin', label: 'Administrador', color: 'bg-red-100 text-red-700' },
  { value: 'gestor', label: 'Gestor', color: 'bg-orange-100 text-orange-700' },
  { value: 'medico', label: 'Médico', color: 'bg-blue-100 text-blue-700' },
  { value: 'enfermagem', label: 'Enfermagem', color: 'bg-teal-100 text-teal-700' },
  { value: 'psicologo', label: 'Psicólogo', color: 'bg-pink-100 text-pink-700' },
  { value: 'secretaria', label: 'Secretária', color: 'bg-indigo-100 text-indigo-700' },
  { value: 'paciente', label: 'Paciente', color: 'bg-gray-100 text-gray-700' },
  { value: 'marketing_admin', label: 'Marketing', color: 'bg-amber-100 text-amber-700' },
  { value: 'rh', label: 'RH', color: 'bg-lime-100 text-lime-800' },
]

const API_BASE = import.meta.env.VITE_API_URL || '/api'

export default function Usuarios() {
  const [users, setUsers] = useState<UserRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<Partial<UserRecord>>({})
  const [isEdit, setIsEdit] = useState(false)
  const [newPassword, setNewPassword] = useState('')
  const [audit, setAudit] = useState<Array<{ id: string; action: string; actor_name?: string; created_at: string; entity_id?: string }>>([])
  const [resetLink, setResetLink] = useState('')
  const { token } = useAuth()
  const { addToast } = useToast()

  const load = async () => {
    setLoading(true)
    try {
      const res = await fetch(`${API_BASE}/auth/users`, { headers: { Authorization: `Bearer ${token}` } })
      if (!res.ok) throw new Error()
      setUsers(await res.json())
      const auditRes = await fetch(`${API_BASE}/auth/audit`, { headers: { Authorization: `Bearer ${token}` } })
      if (auditRes.ok) setAudit(await auditRes.json())
    } catch { addToast('error', 'Erro ao carregar usuários') }
    finally { setLoading(false) }
  }

  useEffect(() => { load() }, [])

  const openNew = () => {
    setEditing({ email: '', full_name: '', role: 'paciente', active: true })
    setNewPassword('')
    setIsEdit(false)
    setModalOpen(true)
  }
  const openEdit = (u: UserRecord) => { setEditing({ ...u }); setNewPassword(''); setIsEdit(true); setModalOpen(true) }

  const handleSave = async () => {
    try {
      if (isEdit && editing.id) {
        const res = await fetch(`${API_BASE}/auth/users/${editing.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            full_name: editing.full_name, role: editing.role, active: editing.active, password: newPassword || undefined,
            cpf: editing.cpf, birth_date: editing.birth_date, council_type: editing.council_type || 'CRM',
            council_number: editing.council_number, council_uf: editing.council_uf,
          }),
        })
        if (!res.ok) throw new Error((await res.json()).error)
        addToast('success', 'Usuário atualizado')
      } else {
        const res = await fetch(`${API_BASE}/auth/users`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ email: editing.email, password: newPassword, full_name: editing.full_name, role: editing.role }),
        })
        if (!res.ok) throw new Error((await res.json()).error)
        addToast('success', 'Usuário criado')
      }
      setModalOpen(false); load()
    } catch (err) { addToast('error', err instanceof Error ? err.message : 'Erro') }
  }

  const toggleActive = async (u: UserRecord) => {
    try {
      await fetch(`${API_BASE}/auth/users/${u.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ active: !u.active }),
      })
      addToast('success', u.active ? 'Usuário desativado' : 'Usuário ativado')
      load()
    } catch { addToast('error', 'Erro ao atualizar') }
  }

  const filtered = users.filter(u =>
    !search || u.full_name.toLowerCase().includes(search.toLowerCase()) || u.email.toLowerCase().includes(search.toLowerCase())
  )

  const getRoleBadge = (role: string) => {
    const r = ROLES.find(r => r.value === role)
    return r ? <span className={`badge ${r.color}`}>{r.label}</span> : <span className="badge bg-gray-100 text-gray-700">{role}</span>
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Gestor de usuários</h1>
          <p className="text-gray-500 text-sm mt-1">{users.length} usuários cadastrados</p>
        </div>
        <button onClick={openNew} className="btn-primary flex items-center gap-2">
          <Plus className="w-4 h-4" /> Novo Usuário
        </button>
      </div>

      {/* Role summary */}
      <div className="flex gap-2 flex-wrap">
        {ROLES.map(r => {
          const count = users.filter(u => u.role === r.value).length
          if (count === 0) return null
          return (
            <div key={r.value} className={`badge ${r.color} !px-3 !py-1.5`}>
              <Shield className="w-3 h-3 mr-1" /> {r.label}: {count}
            </div>
          )
        })}
      </div>

      <div className="relative max-w-md">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
        <input placeholder="Buscar por nome ou email..." className="input-field pl-10" value={search} onChange={e => setSearch(e.target.value)} />
      </div>

      {loading ? (
        <div className="flex items-center justify-center h-40"><div className="animate-spin w-8 h-8 border-4 border-vivas-blue border-t-transparent rounded-full" /></div>
      ) : (
        <div className="card !p-0 overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-100">
              <tr className="text-left text-gray-500">
                <th className="px-6 py-3 font-medium">Usuário</th>
                <th className="px-6 py-3 font-medium">Email</th>
                <th className="px-6 py-3 font-medium">Perfil</th>
                <th className="px-6 py-3 font-medium">Status</th>
                <th className="px-6 py-3 font-medium">Cadastro</th>
                <th className="px-6 py-3 font-medium text-right">Ações</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(u => (
                <tr key={u.id} className="border-b border-gray-50 hover:bg-gray-50/50 transition-colors">
                  <td className="px-6 py-3">
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-full flex items-center justify-center text-white text-xs font-bold"
                        style={{ backgroundColor: u.avatar_color || '#7B1E3C' }}>
                        {u.full_name.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase()}
                      </div>
                      <span className="font-medium text-gray-900">{u.full_name}</span>
                    </div>
                  </td>
                  <td className="px-6 py-3 text-gray-600">{u.email}</td>
                  <td className="px-6 py-3">{getRoleBadge(u.role)}</td>
                  <td className="px-6 py-3">
                    <span className={`badge ${u.active ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                      {u.active ? 'Ativo' : 'Inativo'}
                    </span>
                  </td>
                  <td className="px-6 py-3 text-gray-600 text-xs">{new Date(u.created_at).toLocaleDateString('pt-BR')}</td>
                  <td className="px-6 py-3 text-right">
                    <div className="flex gap-1 justify-end">
                      <button onClick={() => openEdit(u)} className="p-2 rounded-lg hover:bg-wine-soft text-gray-400 hover:text-vivas-blue"><Edit2 className="w-4 h-4" /></button>
                      <button onClick={() => toggleActive(u)} className={`p-2 rounded-lg ${u.active ? 'hover:bg-red-50 text-gray-400 hover:text-red-600' : 'hover:bg-green-50 text-gray-400 hover:text-green-600'}`}>
                        {u.active ? <UserX className="w-4 h-4" /> : <UserCheck className="w-4 h-4" />}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={isEdit ? 'Editar Usuário' : 'Novo Usuário'}>
        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Nome Completo</label>
            <input className="input-field" value={editing.full_name || ''} onChange={e => setEditing(p => ({ ...p, full_name: e.target.value }))} />
          </div>
          {!isEdit && (
            <>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Email</label>
                <input type="email" className="input-field" value={editing.email || ''} onChange={e => setEditing(p => ({ ...p, email: e.target.value }))} />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Senha</label>
                <input type="password" className="input-field" value={newPassword} onChange={e => setNewPassword(e.target.value)} placeholder="Mínimo 8 caracteres" />
              </div>
            </>
          )}
          {isEdit && (
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Nova senha (opcional)</label>
              <input type="password" className="input-field" value={newPassword} onChange={e => setNewPassword(e.target.value)} placeholder="Deixe em branco para manter" />
              <button type="button" className="text-sm text-wine mt-2" onClick={async () => {
                if (!editing.id) return
                const res = await fetch(`${API_BASE}/auth/users/${editing.id}/reset-link`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } })
                const body = await res.json()
                if (!res.ok) addToast('error', body.error || 'Falha ao gerar link')
                else setResetLink(body.reset_url)
              }}>Gerar link de redefinição</button>
              {resetLink && <p className="text-xs break-all mt-2 bg-gray-50 p-2 rounded">{resetLink}</p>}
            </div>
          )}
          {(editing.role === 'medico' || editing.role === 'enfermagem') && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">CPF</label>
                <input className="input-field" value={editing.cpf || ''} onChange={e => setEditing(p => ({ ...p, cpf: e.target.value }))} />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Nascimento</label>
                <input type="date" className="input-field" value={(editing.birth_date || '').slice(0, 10)} onChange={e => setEditing(p => ({ ...p, birth_date: e.target.value }))} />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">CRM / conselho</label>
                <input className="input-field" value={editing.council_number || ''} onChange={e => setEditing(p => ({ ...p, council_number: e.target.value }))} />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">UF</label>
                <input className="input-field" maxLength={2} value={editing.council_uf || ''} onChange={e => setEditing(p => ({ ...p, council_uf: e.target.value.toUpperCase() }))} />
              </div>
            </div>
          )}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Perfil</label>
            <select className="input-field" value={editing.role || 'paciente'} onChange={e => setEditing(p => ({ ...p, role: e.target.value }))}>
              {ROLES.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
            </select>
          </div>
          <div className="flex gap-3 pt-2">
            <button onClick={() => setModalOpen(false)} className="btn-ghost flex-1">Cancelar</button>
            <button onClick={handleSave} className="btn-primary flex-1">{isEdit ? 'Salvar' : 'Criar Usuário'}</button>
          </div>
        </div>
      </Modal>

      <section className="card">
        <h2 className="font-semibold text-gray-900 mb-3">Auditoria recente</h2>
        {audit.length === 0 ? <p className="text-sm text-gray-500">Nenhum evento ainda.</p> : (
          <ul className="text-sm space-y-2">
            {audit.slice(0, 12).map(item => (
              <li key={item.id} className="flex justify-between gap-3 border-b border-gray-50 pb-2">
                <span>{item.actor_name || 'Sistema'} · {item.action}</span>
                <span className="text-xs text-gray-400">{new Date(item.created_at).toLocaleString('pt-BR')}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
