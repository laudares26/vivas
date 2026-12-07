import { useEffect, useState } from 'react'
import { Link2, Copy, Loader2, ExternalLink } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { api, type Professional } from '../services/api'
import { clinicalApi, type BookingSettings } from '../services/clinicalApi'
import { useToast } from '../components/Toast'

const DAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']
const TYPES: [string, string][] = [['consulta', 'Consulta'], ['primeira_vez', 'Primeira vez'], ['telemedicina', 'Teleconsulta']]

export default function AgendamentoOnline() {
  const { user } = useAuth()
  const { addToast } = useToast()
  const isManager = ['admin', 'gestor', 'secretaria'].includes(user?.role || '')
  const [professionals, setProfessionals] = useState<Professional[]>([])
  const [profId, setProfId] = useState<string>('')
  const [s, setS] = useState<BookingSettings | null>(null)
  const [form, setForm] = useState<Record<string, unknown>>({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (isManager) api.getProfessionals().then(setProfessionals).catch(() => {})
    else load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const load = (id?: string) => {
    setError('')
    clinicalApi.bookingSettings(id).then(r => { setS(r); setForm({ ...r, weekdays: r.weekdays.split(',').map(Number), allow_types: r.allow_types.split(',') }) }).catch(e => setError(e.message))
  }
  const save = async () => {
    setSaving(true)
    try {
      const r = await clinicalApi.saveBookingSettings(form, isManager ? profId : undefined)
      setS(r); setForm({ ...r, weekdays: r.weekdays.split(',').map(Number), allow_types: r.allow_types.split(',') })
      addToast('success', r.enabled ? 'Link de agendamento ativo' : 'Configuração salva (link desativado)')
    } catch (e) { addToast('error', e instanceof Error ? e.message : 'Erro ao salvar') }
    finally { setSaving(false) }
  }
  const toggleIn = (key: 'weekdays' | 'allow_types', v: number | string) => {
    const cur = (form[key] as (number | string)[]) || []
    setForm({ ...form, [key]: cur.includes(v) ? cur.filter(x => x !== v) : [...cur, v] })
  }
  const copy = (t: string) => navigator.clipboard.writeText(t).then(() => addToast('success', 'Link copiado')).catch(() => {})

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Agendamento online</h1>
        <p className="text-gray-500 text-sm mt-1">Link público para o paciente marcar sozinho nos horários livres da agenda</p>
      </div>
      {isManager && (
        <div className="card">
          <label className="block text-sm font-medium text-gray-700 mb-1">Profissional</label>
          <select className="input-field" value={profId} onChange={e => { setProfId(e.target.value); if (e.target.value) load(e.target.value); else setS(null) }}>
            <option value="">Selecione…</option>
            {professionals.map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}
          </select>
        </div>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
      {s && (
        <div className="card space-y-5">
          <label className="flex items-center gap-3">
            <input type="checkbox" className="w-5 h-5" checked={!!form.enabled} onChange={e => setForm({ ...form, enabled: e.target.checked })} />
            <span className="font-medium text-gray-900">Link de autoagendamento ativo</span>
          </label>
          <div className="bg-gray-50 rounded-lg p-3 space-y-2">
            <p className="text-xs text-gray-500">Link do profissional</p>
            <div className="flex items-center gap-2 flex-wrap">
              <Link2 className="w-4 h-4 text-gray-400" /><code className="text-sm break-all">{s.public_url}</code>
              <button onClick={() => copy(s.public_url)} className="btn-ghost !py-1 !px-2 text-xs flex items-center gap-1"><Copy className="w-3.5 h-3.5" /> Copiar</button>
              {s.enabled && <a href={s.public_url} target="_blank" rel="noopener noreferrer" className="btn-ghost !py-1 !px-2 text-xs flex items-center gap-1"><ExternalLink className="w-3.5 h-3.5" /> Abrir</a>}
            </div>
            <p className="text-xs text-gray-500">Página da clínica com todos os profissionais ativos: <code>{s.clinic_url}</code></p>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Endereço do link</label>
            <input className="input-field" value={String(form.slug || '')} onChange={e => setForm({ ...form, slug: e.target.value })} />
          </div>
          <div>
            <p className="text-xs font-medium text-gray-600 mb-2">Dias de atendimento</p>
            <div className="flex gap-2 flex-wrap">{DAYS.map((d, i) => (
              <button key={i} onClick={() => toggleIn('weekdays', i)} className={`px-3 py-1.5 rounded border text-sm ${((form.weekdays as number[]) || []).includes(i) ? 'bg-wine text-white border-wine' : 'bg-white border-gray-200'}`}>{d}</button>
            ))}</div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[['start_time', 'Início'], ['end_time', 'Fim'], ['lunch_start', 'Pausa de'], ['lunch_end', 'Pausa até']].map(([k, l]) => (
              <div key={k}><label className="block text-xs font-medium text-gray-600 mb-1">{l}</label><input type="time" className="input-field" value={String(form[k] || '')} onChange={e => setForm({ ...form, [k]: e.target.value })} /></div>
            ))}
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div><label className="block text-xs font-medium text-gray-600 mb-1">Duração (min)</label><input type="number" className="input-field" value={String(form.slot_minutes || 30)} onChange={e => setForm({ ...form, slot_minutes: e.target.value })} /></div>
            <div><label className="block text-xs font-medium text-gray-600 mb-1">Dias à frente</label><input type="number" className="input-field" value={String(form.days_ahead || 21)} onChange={e => setForm({ ...form, days_ahead: e.target.value })} /></div>
            <div><label className="block text-xs font-medium text-gray-600 mb-1">Antecedência mínima (h)</label><input type="number" className="input-field" value={String(form.min_notice_hours ?? 2)} onChange={e => setForm({ ...form, min_notice_hours: e.target.value })} /></div>
          </div>
          <div>
            <p className="text-xs font-medium text-gray-600 mb-2">Tipos oferecidos</p>
            <div className="flex gap-2 flex-wrap">{TYPES.map(([k, l]) => (
              <button key={k} onClick={() => toggleIn('allow_types', k)} className={`px-3 py-1.5 rounded border text-sm ${((form.allow_types as string[]) || []).includes(k) ? 'bg-wine text-white border-wine' : 'bg-white border-gray-200'}`}>{l}</button>
            ))}</div>
          </div>
          <div><label className="block text-xs font-medium text-gray-600 mb-1">Mensagem na página (opcional)</label><textarea className="input-field" rows={2} value={String(form.intro || '')} onChange={e => setForm({ ...form, intro: e.target.value })} /></div>
          <p className="text-xs text-gray-500">Os horários livres saem da agenda: compromissos, bloqueios e encaixes já marcados ficam de fora. O paciente recebe a confirmação por e-mail.</p>
          <div className="flex justify-end"><button onClick={save} disabled={saving} className="btn-primary flex items-center gap-2">{saving && <Loader2 className="w-4 h-4 animate-spin" />} Salvar</button></div>
        </div>
      )}
    </div>
  )
}
