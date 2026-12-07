import { useEffect, useMemo, useState } from 'react'
import { Search, User, Lock, Plus, Loader2, ClipboardList, Activity, AlertTriangle, CalendarDays, Pencil } from 'lucide-react'
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, Legend, CartesianGrid } from 'recharts'
import { api, type Patient } from '../services/api'
import { clinicalApi, type ScaleDef, type ScaleResult, type SessionNote, type SessionAppointment } from '../services/clinicalApi'
import { useToast } from '../components/Toast'
import Modal from '../components/Modal'

const fmt = (d: string) => new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
const STATUS_LABEL: Record<string, string> = { agendado: 'Agendada', confirmado: 'Confirmada', chegou: 'Chegou', atendido: 'Realizada', faltou: 'Faltou', cancelado: 'Cancelada' }

export default function SessoesPsicologia() {
  const { addToast } = useToast()
  const [patients, setPatients] = useState<Patient[]>([])
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<Patient | null>(null)
  const [appts, setAppts] = useState<SessionAppointment[]>([])
  const [notes, setNotes] = useState<SessionNote[]>([])
  const [scales, setScales] = useState<ScaleResult[]>([])
  const [defs, setDefs] = useState<{ options: string[]; scales: ScaleDef[] } | null>(null)
  const [loading, setLoading] = useState(false)
  const [noteModal, setNoteModal] = useState<{ note?: SessionNote; appointmentId?: string } | null>(null)
  const [noteForm, setNoteForm] = useState({ mood: '', themes: '', content: '', plan: '' })
  const [scaleModal, setScaleModal] = useState<ScaleDef | null>(null)
  const [answers, setAnswers] = useState<number[]>([])
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    api.getPatients('limit=200').then(r => setPatients(r.data)).catch(() => {})
    clinicalApi.scaleDefs().then(setDefs).catch(() => {})
  }, [])

  const load = async (p: Patient) => {
    setLoading(true)
    try {
      const [s, sc] = await Promise.all([clinicalApi.sessions(p.id), clinicalApi.scales(p.id)])
      setAppts(s.appointments); setNotes(s.notes); setScales(sc)
    } catch (e) { addToast('error', e instanceof Error ? e.message : 'Erro ao carregar') }
    finally { setLoading(false) }
  }
  const select = (p: Patient) => { setSelected(p); load(p) }

  const noteByAppt = useMemo(() => {
    const m = new Map<string, SessionNote>()
    notes.forEach(n => { if (n.appointment_id) m.set(n.appointment_id, n) })
    return m
  }, [notes])
  const looseNotes = notes.filter(n => !n.appointment_id)

  const chartData = useMemo(() => {
    const rows: Record<string, { date: string; phq9?: number; gad7?: number }> = {}
    scales.forEach(s => {
      const key = new Date(s.applied_at).toLocaleDateString('pt-BR')
      rows[key] = { ...(rows[key] || { date: key }), [s.scale]: s.score }
    })
    return Object.values(rows)
  }, [scales])

  const openNote = (note?: SessionNote, appointmentId?: string) => {
    setNoteForm({ mood: note?.mood || '', themes: note?.themes || '', content: note?.content || '', plan: note?.plan || '' })
    setNoteModal({ note, appointmentId })
  }
  const saveNote = async () => {
    if (!selected || !noteModal) return
    setSaving(true)
    try {
      if (noteModal.note) await clinicalApi.updateNote(noteModal.note.id, noteForm)
      else await clinicalApi.createNote({ ...noteForm, patient_id: selected.id, appointment_id: noteModal.appointmentId })
      addToast('success', 'Anotação salva'); setNoteModal(null); load(selected)
    } catch (e) { addToast('error', e instanceof Error ? e.message : 'Erro ao salvar') }
    finally { setSaving(false) }
  }
  const openScale = (d: ScaleDef) => { setAnswers(d.items.map(() => -1)); setScaleModal(d) }
  const saveScale = async () => {
    if (!selected || !scaleModal) return
    if (answers.some(a => a < 0)) { addToast('error', 'Responda todos os itens'); return }
    setSaving(true)
    try {
      const r = await clinicalApi.createScale({ patient_id: selected.id, scale: scaleModal.key, answers })
      addToast('success', `${scaleModal.key.toUpperCase()}: ${r.score} pontos (${r.severity})`)
      setScaleModal(null); load(selected)
    } catch (e) { addToast('error', e instanceof Error ? e.message : 'Erro ao salvar') }
    finally { setSaving(false) }
  }

  const filtered = patients.filter(p => p.full_name.toLowerCase().includes(search.toLowerCase()))
  const latest = (k: string) => [...scales].reverse().find(s => s.scale === k)
  const partial = answers.filter(a => a >= 0).reduce((a, b) => a + b, 0)

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Sessões de psicologia</h1>
        <p className="text-gray-500 text-sm mt-1">Anotações privativas, escalas PHQ-9 e GAD-7 e sessões da agenda</p>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="card space-y-3">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <input placeholder="Buscar paciente..." className="input-field pl-10" value={search} onChange={e => setSearch(e.target.value)} />
          </div>
          <div className="space-y-1 max-h-[480px] overflow-y-auto">
            {filtered.length === 0 && <p className="text-sm text-gray-400 px-2">Nenhum paciente vinculado.</p>}
            {filtered.map(p => (
              <button key={p.id} onClick={() => select(p)} className={`w-full text-left px-3 py-2.5 rounded-lg text-sm ${selected?.id === p.id ? 'bg-wine-soft text-wine' : 'hover:bg-gray-50 text-gray-700'}`}>
                <p className="font-medium">{p.full_name}</p>
              </button>
            ))}
          </div>
        </div>

        <div className="lg:col-span-2 space-y-4">
          {!selected ? (
            <div className="card text-center py-16"><User className="w-14 h-14 text-gray-200 mx-auto mb-3" /><p className="text-gray-400 text-sm">Selecione um paciente</p></div>
          ) : loading ? <div className="card"><Loader2 className="w-5 h-5 animate-spin text-gray-400" /></div> : (
            <>
              <div className="card space-y-4">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <h3 className="font-semibold text-gray-900 flex items-center gap-2"><Activity className="w-5 h-5 text-wine" /> Escalas</h3>
                  <div className="flex gap-2">{defs?.scales.map(d => <button key={d.key} onClick={() => openScale(d)} className="btn-primary !py-1.5 text-sm flex items-center gap-1"><Plus className="w-4 h-4" /> {d.key.toUpperCase()}</button>)}</div>
                </div>
                <div className="grid sm:grid-cols-2 gap-3">
                  {['phq9', 'gad7'].map(k => {
                    const l = latest(k)
                    return (
                      <div key={k} className="bg-gray-50 rounded-lg p-3">
                        <p className="text-xs text-gray-500">{k === 'phq9' ? 'PHQ-9 (0 a 27)' : 'GAD-7 (0 a 21)'}</p>
                        {l ? <p className="text-lg font-semibold text-gray-900">{l.score} <span className="text-sm font-normal text-gray-600">· {l.severity}</span></p> : <p className="text-sm text-gray-400">Sem aplicação</p>}
                        {l && <p className="text-xs text-gray-400">{fmt(l.applied_at)}</p>}
                        {l?.item9_flag && <p className="text-xs text-red-700 mt-1 flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5" /> Item 9 positivo: avaliar risco</p>}
                      </div>
                    )
                  })}
                </div>
                {chartData.length > 0 && (
                  <div style={{ height: 220 }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={chartData}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#eee" />
                        <XAxis dataKey="date" fontSize={11} />
                        <YAxis domain={[0, 27]} fontSize={11} />
                        <Tooltip />
                        <Legend />
                        <Line type="monotone" dataKey="phq9" name="PHQ-9" stroke="#7B1E3C" strokeWidth={2} connectNulls />
                        <Line type="monotone" dataKey="gad7" name="GAD-7" stroke="#1D4ED8" strokeWidth={2} connectNulls />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                )}
                <p className="text-[11px] text-gray-400">Escalas de rastreio. A interpretação e a conduta são do profissional.</p>
              </div>

              <div className="card space-y-3">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <h3 className="font-semibold text-gray-900 flex items-center gap-2"><ClipboardList className="w-5 h-5 text-wine" /> Sessões</h3>
                  <button onClick={() => openNote()} className="btn-ghost text-sm flex items-center gap-1"><Plus className="w-4 h-4" /> Anotação avulsa</button>
                </div>
                <p className="text-xs text-gray-500 flex items-center gap-1"><Lock className="w-3.5 h-3.5" /> As anotações são privativas: só você, como autor, consegue ler.</p>
                {appts.length === 0 && looseNotes.length === 0 && <p className="text-sm text-gray-400">Nenhuma sessão na agenda com este paciente.</p>}
                <div className="divide-y divide-gray-100">
                  {appts.map(a => {
                    const n = noteByAppt.get(a.id)
                    return (
                      <div key={a.id} className="py-3 flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-gray-900 flex items-center gap-2"><CalendarDays className="w-4 h-4 text-gray-400" /> {fmt(a.date_time)} <span className="text-xs text-gray-500">{STATUS_LABEL[a.status] || a.status}</span></p>
                          {n ? <p className="text-sm text-gray-600 mt-1 line-clamp-2 whitespace-pre-wrap">{n.content}</p> : <p className="text-xs text-gray-400 mt-1">Sem anotação</p>}
                        </div>
                        <button onClick={() => openNote(n, a.id)} className="btn-ghost !py-1 !px-2 text-xs flex items-center gap-1 flex-shrink-0">{n ? <><Pencil className="w-3.5 h-3.5" /> Abrir</> : <><Plus className="w-3.5 h-3.5" /> Anotar</>}</button>
                      </div>
                    )
                  })}
                  {looseNotes.map(n => (
                    <div key={n.id} className="py-3 flex items-start justify-between gap-3">
                      <div className="min-w-0"><p className="text-sm font-medium text-gray-900">{fmt(n.session_date)} <span className="text-xs text-gray-500">avulsa</span></p><p className="text-sm text-gray-600 mt-1 line-clamp-2 whitespace-pre-wrap">{n.content}</p></div>
                      <button onClick={() => openNote(n)} className="btn-ghost !py-1 !px-2 text-xs flex items-center gap-1"><Pencil className="w-3.5 h-3.5" /> Abrir</button>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      <Modal open={!!noteModal} onClose={() => setNoteModal(null)} title="Anotação de sessão (privativa)" size="lg">
        <div className="space-y-3">
          <div className="grid sm:grid-cols-2 gap-3">
            <div><label className="block text-xs font-medium text-gray-600 mb-1">Humor observado</label><input className="input-field" value={noteForm.mood} onChange={e => setNoteForm({ ...noteForm, mood: e.target.value })} /></div>
            <div><label className="block text-xs font-medium text-gray-600 mb-1">Temas</label><input className="input-field" value={noteForm.themes} onChange={e => setNoteForm({ ...noteForm, themes: e.target.value })} /></div>
          </div>
          <div><label className="block text-xs font-medium text-gray-600 mb-1">Anotação *</label><textarea className="input-field" rows={8} value={noteForm.content} onChange={e => setNoteForm({ ...noteForm, content: e.target.value })} /></div>
          <div><label className="block text-xs font-medium text-gray-600 mb-1">Plano para a próxima sessão</label><textarea className="input-field" rows={2} value={noteForm.plan} onChange={e => setNoteForm({ ...noteForm, plan: e.target.value })} /></div>
        </div>
        <div className="flex justify-end gap-3 mt-6 pt-4 border-t border-gray-100">
          <button onClick={() => setNoteModal(null)} className="btn-ghost">Cancelar</button>
          <button onClick={saveNote} disabled={saving} className="btn-primary flex items-center gap-2">{saving && <Loader2 className="w-4 h-4 animate-spin" />} Salvar</button>
        </div>
      </Modal>

      <Modal open={!!scaleModal} onClose={() => setScaleModal(null)} title={scaleModal?.label || ''} size="xl">
        {scaleModal && defs && (
          <div className="space-y-3 max-h-[62vh] overflow-y-auto">
            <p className="text-sm text-gray-600">Nas últimas 2 semanas, com que frequência o(a) paciente foi incomodado(a) por:</p>
            {scaleModal.items.map((item, i) => (
              <div key={i} className={`p-3 rounded-lg ${scaleModal.key === 'phq9' && i === 8 ? 'bg-red-50' : 'bg-gray-50'}`}>
                <p className="text-sm text-gray-800 mb-2">{i + 1}. {item}</p>
                <div className="flex flex-wrap gap-2">
                  {defs.options.map((o, v) => (
                    <button key={v} onClick={() => setAnswers(answers.map((a, j) => (j === i ? v : a)))}
                      className={`text-xs px-2.5 py-1.5 rounded border ${answers[i] === v ? 'bg-wine text-white border-wine' : 'bg-white border-gray-200 text-gray-700 hover:border-gray-400'}`}>{v} · {o}</button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
        <div className="flex items-center justify-between gap-3 mt-6 pt-4 border-t border-gray-100">
          <span className="text-sm text-gray-600">Parcial: <strong>{partial}</strong></span>
          <div className="flex gap-3">
            <button onClick={() => setScaleModal(null)} className="btn-ghost">Cancelar</button>
            <button onClick={saveScale} disabled={saving} className="btn-primary flex items-center gap-2">{saving && <Loader2 className="w-4 h-4 animate-spin" />} Salvar escala</button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
