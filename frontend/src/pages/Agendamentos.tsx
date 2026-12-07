import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Plus, ChevronLeft, ChevronRight, Calendar } from 'lucide-react'
import { api, type Appointment, type AgendaMeta, type Patient, type Professional, type CalendarStatus } from '../services/api'
import { useToast } from '../components/Toast'
import { useAuth } from '../contexts/AuthContext'
import Modal from '../components/Modal'

const STATUS_LABEL: Record<string, string> = {
  agendado: 'Agendado', confirmado: 'Confirmado', chegou: 'Chegou', atendido: 'Atendido', faltou: 'Faltou', cancelado: 'Cancelado',
  em_atendimento: 'Chegou', concluido: 'Atendido',
}

function startOfDay(date: Date) {
  const d = new Date(date)
  d.setHours(0, 0, 0, 0)
  return d
}

function addDays(date: Date, days: number) {
  const d = new Date(date)
  d.setDate(d.getDate() + days)
  return d
}

function mondayOf(date: Date) {
  const d = startOfDay(date)
  const delta = (d.getDay() + 6) % 7
  return addDays(d, -delta)
}

function isoLocal(date: Date) {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

const EMPTY_FORM = {
  patient_id: '', professional_id: '', date_time: '', type: 'consulta', duration_minutes: 30,
  notes: '', unit_id: '', room_id: '', recurrence: 'none', recurrence_until: '', status: 'agendado',
  invite_new_patient: false, patient_name: '', patient_email: '',
}

export default function Agendamentos() {
  const [appointments, setAppointments] = useState<Appointment[]>([])
  const [patients, setPatients] = useState<Patient[]>([])
  const [professionals, setProfessionals] = useState<Professional[]>([])
  const [meta, setMeta] = useState<AgendaMeta | null>(null)
  const [calendar, setCalendar] = useState<CalendarStatus | null>(null)
  const [cursor, setCursor] = useState(new Date())
  const [view, setView] = useState<'day' | 'week' | 'month'>('week')
  const [professionalFilter, setProfessionalFilter] = useState('')
  const [unitFilter, setUnitFilter] = useState('')
  const [loading, setLoading] = useState(true)
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<Appointment | null>(null)
  const [form, setForm] = useState(EMPTY_FORM)
  const { addToast } = useToast()
  const { user } = useAuth()
  const [params] = useSearchParams()
  const isPatient = user?.role === 'paciente'
  const isProfessional = user?.role === 'medico' || user?.role === 'psicologo'

  const range = useMemo(() => {
    if (view === 'day') return { from: startOfDay(cursor), to: addDays(startOfDay(cursor), 1) }
    if (view === 'month') {
      const from = new Date(cursor.getFullYear(), cursor.getMonth(), 1)
      return { from, to: new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1) }
    }
    const from = mondayOf(cursor)
    return { from, to: addDays(from, 7) }
  }, [cursor, view])

  const load = async () => {
    setLoading(true)
    try {
      const q = new URLSearchParams({ from: range.from.toISOString(), to: range.to.toISOString() })
      if (professionalFilter) q.set('professional_id', professionalFilter)
      if (unitFilter) q.set('unit_id', unitFilter)
      setAppointments(await api.getAppointments(q.toString()))
    } catch { addToast('error', 'Erro ao carregar a agenda') }
    finally { setLoading(false) }
  }

  useEffect(() => { load() }, [range.from.getTime(), range.to.getTime(), professionalFilter, unitFilter])

  useEffect(() => {
    api.getAgendaMeta().then(setMeta).catch(() => {})
    api.getCalendarStatus(professionalFilter || undefined).then(setCalendar).catch(() => {})
    if (!isProfessional) api.getProfessionals().then(setProfessionals).catch(() => {})
    if (!isPatient) api.getPatients('limit=100').then(r => setPatients(r.data)).catch(() => {})
  }, [isPatient, isProfessional, professionalFilter])

  useEffect(() => {
    const tipo = params.get('tipo')
    const patientId = params.get('patient_id')
    if (!tipo && !patientId) return
    const type = tipo || 'retorno'
    const duration = meta?.types[type]?.duration || 20
    setForm({ ...EMPTY_FORM, type, patient_id: patientId || '', duration_minutes: duration, date_time: isoLocal(new Date()) })
    setEditing(null)
    setModalOpen(true)
  }, [params, meta])

  const openNew = (when?: Date) => {
    const type = 'consulta'
    setEditing(null)
    setForm({
      ...EMPTY_FORM,
      type,
      duration_minutes: meta?.types[type]?.duration || 30,
      date_time: isoLocal(when || new Date()),
      professional_id: professionalFilter,
      unit_id: unitFilter,
    })
    setModalOpen(true)
  }

  const openEdit = (apt: Appointment) => {
    setEditing(apt)
    setForm({
      ...EMPTY_FORM,
      patient_id: apt.patient_id || '',
      professional_id: apt.professional_id || '',
      date_time: isoLocal(new Date(apt.date_time)),
      type: apt.type || 'consulta',
      duration_minutes: apt.duration_minutes || 30,
      notes: apt.notes || '',
      unit_id: apt.unit_id || '',
      room_id: apt.room_id || '',
      status: apt.status || 'agendado',
    })
    setModalOpen(true)
  }

  const save = async () => {
    try {
      if (editing) {
        const moved = form.date_time !== isoLocal(new Date(editing.date_time))
        if (moved) await api.rescheduleAppointment(editing.id, new Date(form.date_time).toISOString())
        await api.updateAppointment(editing.id, {
          patient_id: form.patient_id,
          professional_id: form.professional_id,
          duration_minutes: Number(form.duration_minutes),
          type: form.type,
          status: form.status,
          notes: form.notes,
          unit_id: form.unit_id,
          room_id: form.room_id,
        })
        addToast('success', moved ? 'Consulta remarcada' : 'Agenda atualizada')
      } else {
        await api.createAppointment({
          ...form,
          date_time: new Date(form.date_time).toISOString(),
          duration_minutes: Number(form.duration_minutes),
          recurrence_until: form.recurrence_until || undefined,
        })
        addToast('success', 'Horário reservado')
      }
      setModalOpen(false)
      load()
    } catch (err) { addToast('error', err instanceof Error ? err.message : 'Erro ao salvar') }
  }

  const changeStatus = async (apt: Appointment, status: string) => {
    try {
      await api.updateAppointment(apt.id, { ...apt, status })
      load()
    } catch { addToast('error', 'Erro ao atualizar status') }
  }

  const connect = async (provider: 'google' | 'outlook') => {
    try {
      const res = provider === 'google' ? await api.startGoogleCalendar(professionalFilter || undefined) : await api.startOutlookCalendar(professionalFilter || undefined)
      window.location.href = res.url
    } catch (err) { addToast('error', err instanceof Error ? err.message : 'Agenda externa desligada') }
  }

  const days = view === 'week'
    ? Array.from({ length: 7 }, (_, i) => addDays(range.from, i))
    : [startOfDay(cursor)]
  const hours = Array.from({ length: 13 }, (_, i) => i + 7)
  const typeLabel = (key: string) => meta?.types[key]?.label || key
  const rooms = meta?.units.find(u => u.id === form.unit_id)?.rooms || []

  const monthCells = () => {
    const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1)
    const start = addDays(first, -((first.getDay() + 6) % 7))
    return Array.from({ length: 42 }, (_, i) => addDays(start, i))
  }

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{isPatient ? 'Minha agenda' : 'Agenda'}</h1>
          <p className="text-gray-500 text-sm mt-1">Por profissional e por unidade. Saiba quem precisa voltar antes de piorar.</p>
        </div>
        <button onClick={() => openNew()} className="btn-primary flex items-center gap-2"><Plus className="w-4 h-4" /> Novo horário</button>
      </div>

      <div className="card !p-4 flex flex-wrap items-center gap-3">
        <div className="flex bg-gray-100 rounded-lg p-1">
          {(['day', 'week', 'month'] as const).map(v => (
            <button key={v} onClick={() => setView(v)} className={`px-3 py-1.5 text-sm rounded-md ${view === v ? 'bg-white shadow text-wine font-semibold' : 'text-gray-500'}`}>
              {v === 'day' ? 'Dia' : v === 'week' ? 'Semana' : 'Mês'}
            </button>
          ))}
        </div>
        <button onClick={() => setCursor(addDays(cursor, view === 'month' ? -30 : view === 'week' ? -7 : -1))} className="p-2 hover:bg-gray-100 rounded"><ChevronLeft className="w-4 h-4" /></button>
        <button onClick={() => setCursor(new Date())} className="text-sm font-medium text-wine">Hoje</button>
        <button onClick={() => setCursor(addDays(cursor, view === 'month' ? 30 : view === 'week' ? 7 : 1))} className="p-2 hover:bg-gray-100 rounded"><ChevronRight className="w-4 h-4" /></button>
        <span className="text-sm font-semibold capitalize">{cursor.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}</span>
        {!isProfessional && (
          <select className="input-field !w-auto" value={professionalFilter} onChange={e => setProfessionalFilter(e.target.value)}>
            <option value="">Todos os profissionais</option>
            {professionals.map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}
          </select>
        )}
        <select className="input-field !w-auto" value={unitFilter} onChange={e => setUnitFilter(e.target.value)}>
          <option value="">Todas as unidades</option>
          {meta?.units.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
        {!isPatient && calendar && (
          <div className="flex gap-2 ml-auto flex-wrap">
            <button className="btn-ghost text-xs" disabled={!calendar.google.enabled} onClick={() => connect('google')}>
              {calendar.google.enabled ? (calendar.connected.google ? 'Google conectado' : 'Conectar Google') : 'Google Calendar desligado'}
            </button>
            <button className="btn-ghost text-xs" disabled={!calendar.outlook.enabled} onClick={() => connect('outlook')}>
              {calendar.outlook.enabled ? (calendar.connected.outlook ? 'Outlook conectado' : 'Conectar Outlook') : 'Outlook desligado'}
            </button>
            {calendar.google.enabled && <button className="btn-ghost text-xs" onClick={() => api.syncCalendar(professionalFilter || undefined).then(() => { addToast('success', 'Sincronização pedida'); load() }).catch(() => addToast('error', 'Falha ao sincronizar'))}>Sincronizar</button>}
          </div>
        )}
      </div>

      <p className="text-xs text-gray-500">Confirmação por WhatsApp: {calendar?.whatsapp.enabled ? 'ligada' : 'desligada'}.</p>

      {loading ? (
        <div className="flex items-center justify-center h-40"><div className="animate-spin w-8 h-8 border-4 border-wine border-t-transparent rounded-full" /></div>
      ) : view === 'month' ? (
        <div className="card grid grid-cols-7 gap-1">
          {['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'].map(d => <div key={d} className="text-xs text-gray-400 text-center py-1">{d}</div>)}
          {monthCells().map(day => {
            const key = day.toDateString()
            const count = appointments.filter(a => new Date(a.date_time).toDateString() === key && a.status !== 'cancelado').length
            const inMonth = day.getMonth() === cursor.getMonth()
            return (
              <button key={key + day.getDate()} onClick={() => { setCursor(day); setView('day') }} className={`min-h-16 rounded-lg p-2 text-left ${inMonth ? 'bg-white hover:bg-wine-soft' : 'bg-gray-50 text-gray-300'}`}>
                <span className="text-sm font-medium">{day.getDate()}</span>
                {count > 0 && <span className="block text-[11px] text-wine">{count} horário{count > 1 ? 's' : ''}</span>}
              </button>
            )
          })}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <div className="min-w-[760px] grid gap-2" style={{ gridTemplateColumns: `56px repeat(${days.length}, minmax(120px, 1fr))` }}>
            <div />
            {days.map(day => (
              <div key={day.toISOString()} className="text-center text-sm font-semibold text-gray-700">
                {day.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit' })}
              </div>
            ))}
            <div className="relative" style={{ height: hours.length * 48 }}>
              {hours.map((h, i) => <div key={h} className="absolute left-0 text-[11px] text-gray-400" style={{ top: i * 48 }}>{String(h).padStart(2, '0')}:00</div>)}
            </div>
            {days.map(day => (
              <div key={day.toISOString()} className="relative bg-white rounded-xl border border-gray-100" style={{ height: hours.length * 48 }}>
                {hours.map((h, i) => <button key={h} className="absolute left-0 right-0 border-t border-gray-50" style={{ top: i * 48, height: 48 }} onClick={() => { const when = new Date(day); when.setHours(h, 0, 0, 0); openNew(when) }} />)}
                {appointments.filter(a => new Date(a.date_time).toDateString() === day.toDateString()).map(apt => {
                  const when = new Date(apt.date_time)
                  const top = ((when.getHours() - 7) + when.getMinutes() / 60) * 48
                  const height = Math.max(28, ((apt.duration_minutes || 30) / 60) * 48)
                  return (
                    <button key={apt.id} onClick={() => openEdit(apt)} className="absolute left-1 right-1 rounded-md px-1.5 py-1 text-left text-white overflow-hidden shadow-sm" style={{ top, height, background: apt.color || '#7B1E3C' }}>
                      <p className="text-[11px] font-semibold leading-tight truncate">{when.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} {typeLabel(apt.type)}</p>
                      <p className="text-[10px] opacity-90 truncate">{apt.type === 'bloqueio' ? 'Bloqueio' : (isPatient ? apt.professional_name : apt.patient_name)}</p>
                      {!isPatient && apt.unit_name && <p className="text-[10px] opacity-80 truncate">{apt.unit_name}</p>}
                    </button>
                  )
                })}
              </div>
            ))}
          </div>
        </div>
      )}

      {view !== 'month' && appointments.length === 0 && !loading && (
        <div className="card text-center py-8 text-gray-400"><Calendar className="w-8 h-8 mx-auto mb-2" />Nenhum horário neste período</div>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editing ? 'Editar horário' : 'Novo horário'}>
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium mb-1">Tipo</label>
              <select className="input-field" value={form.type} onChange={e => {
                const type = e.target.value
                setForm(f => ({ ...f, type, duration_minutes: meta?.types[type]?.duration || f.duration_minutes }))
              }}>
                {Object.entries(meta?.types || { consulta: { label: 'Consulta', duration: 30, color: '#7B1E3C' } }).map(([key, value]) => (
                  <option key={key} value={key}>{value.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Duração (min)</label>
              <input type="number" min={5} className="input-field" value={form.duration_minutes} onChange={e => setForm(f => ({ ...f, duration_minutes: Number(e.target.value) }))} />
            </div>
          </div>
          {form.type !== 'bloqueio' && !isPatient && (
            <div>
              <label className="block text-sm font-medium mb-1">Paciente</label>
              <select className="input-field" value={form.patient_id} onChange={e => setForm(f => ({ ...f, patient_id: e.target.value }))}>
                <option value="">Selecione</option>
                {patients.map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}
              </select>
            </div>
          )}
          {!isProfessional && (
            <div>
              <label className="block text-sm font-medium mb-1">Profissional</label>
              <select className="input-field" value={form.professional_id} onChange={e => setForm(f => ({ ...f, professional_id: e.target.value }))}>
                <option value="">Selecione</option>
                {professionals.map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}
              </select>
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium mb-1">Unidade</label>
              <select className="input-field" value={form.unit_id} onChange={e => setForm(f => ({ ...f, unit_id: e.target.value, room_id: '' }))}>
                <option value="">Sem unidade</option>
                {meta?.units.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Sala</label>
              <select className="input-field" value={form.room_id} onChange={e => setForm(f => ({ ...f, room_id: e.target.value }))}>
                <option value="">Sem sala</option>
                {rooms.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Data e hora</label>
            <input type="datetime-local" className="input-field" value={form.date_time} onChange={e => setForm(f => ({ ...f, date_time: e.target.value }))} />
          </div>
          {!editing && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-medium mb-1">Recorrência</label>
                <select className="input-field" value={form.recurrence} onChange={e => setForm(f => ({ ...f, recurrence: e.target.value }))}>
                  <option value="none">Não repete</option>
                  <option value="daily">Diária</option>
                  <option value="weekly">Semanal</option>
                  <option value="monthly">Mensal</option>
                </select>
              </div>
              {form.recurrence !== 'none' && (
                <div>
                  <label className="block text-sm font-medium mb-1">Até</label>
                  <input type="date" className="input-field" value={form.recurrence_until} onChange={e => setForm(f => ({ ...f, recurrence_until: e.target.value }))} />
                </div>
              )}
            </div>
          )}
          {editing && !isPatient && (
            <div>
              <label className="block text-sm font-medium mb-1">Status</label>
              <select className="input-field" value={form.status} onChange={e => { setForm(f => ({ ...f, status: e.target.value })); if (editing) changeStatus(editing, e.target.value) }}>
                {(meta?.statuses || ['agendado', 'confirmado', 'chegou', 'atendido', 'faltou', 'cancelado']).map(s => <option key={s} value={s}>{STATUS_LABEL[s] || s}</option>)}
              </select>
            </div>
          )}
          <div>
            <label className="block text-sm font-medium mb-1">Observações</label>
            <textarea className="input-field" rows={2} value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} />
          </div>
          {form.type !== 'bloqueio' && <p className="text-xs text-gray-500">Cor do tipo: <span className="inline-block w-3 h-3 rounded-full align-middle" style={{ background: meta?.types[form.type]?.color || '#7B1E3C' }} /></p>}
        </div>
        <div className="flex justify-end gap-3 mt-6 pt-4 border-t">
          <button onClick={() => setModalOpen(false)} className="btn-ghost">Cancelar</button>
          <button onClick={save} className="btn-primary">{editing ? 'Salvar' : 'Agendar'}</button>
        </div>
      </Modal>
    </div>
  )
}
