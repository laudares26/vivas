import { useEffect, useState } from 'react'
import { useSearchParams, Link } from 'react-router-dom'
import { Video, CalendarDays, Clock, ExternalLink, Copy, Loader2, Info, User } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { clinicalApi, type TeleAppointment, type TeleRoom } from '../services/clinicalApi'

const fmtDay = (d: string) => new Date(d).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' })
const fmtTime = (d: string) => new Date(d).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })

export default function Teleconsulta() {
  const { user } = useAuth()
  const isPaciente = user?.role === 'paciente'
  const [params] = useSearchParams()
  const [list, setList] = useState<TeleAppointment[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [active, setActive] = useState<TeleAppointment | null>(null)
  const [room, setRoom] = useState<TeleRoom | null>(null)
  const [opening, setOpening] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    clinicalApi.teleConfig().then(c => setNote(c.note)).catch(() => {})
    clinicalApi.teleAppointments()
      .then(rows => {
        setList(rows)
        const wanted = params.get('consulta')
        const match = wanted ? rows.find(r => r.id === wanted) : null
        if (match) enter(match)
      })
      .catch(e => setError(e.message))
      .finally(() => setLoading(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const enter = async (a: TeleAppointment) => {
    setActive(a); setRoom(null); setOpening(true); setError('')
    try { setRoom(await clinicalApi.teleRoom(a.id)) } catch (e) { setError(e instanceof Error ? e.message : 'Erro ao abrir a sala') }
    finally { setOpening(false) }
  }

  const copyPatientLink = async () => {
    if (!room) return
    try { await navigator.clipboard.writeText(room.patient_portal_url); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { /* ignore */ }
  }

  const minutesTo = (d: string) => Math.round((new Date(d).getTime() - Date.now()) / 60000)

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h1 className="text-xl md:text-2xl font-bold text-gray-900">Teleconsulta</h1>
          <p className="text-gray-500 text-sm mt-1">Videochamada com sala única por agendamento</p>
        </div>
        <Link to="/agendamentos" className="btn-ghost text-sm flex items-center gap-2"><CalendarDays className="w-4 h-4" /> {isPaciente ? 'Meus agendamentos' : 'Agendar na agenda (tipo Telemedicina)'}</Link>
      </div>

      {note && (
        <div className="flex items-start gap-2 bg-blue-50 border border-blue-100 text-blue-900 text-xs rounded-lg px-3 py-2">
          <Info className="w-4 h-4 flex-shrink-0 mt-0.5" /> <span>{note}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="card space-y-3">
          <h3 className="font-semibold text-gray-900">Próximas teleconsultas</h3>
          {loading ? <Loader2 className="w-5 h-5 animate-spin text-gray-400" /> : list.length === 0 ? (
            <p className="text-sm text-gray-400">Nenhuma teleconsulta agendada.{!isPaciente && ' Crie um agendamento do tipo Telemedicina na Agenda.'}</p>
          ) : list.map(a => {
            const mins = minutesTo(a.date_time)
            return (
              <button key={a.id} onClick={() => enter(a)}
                className={`w-full text-left p-3 rounded-lg border transition-all ${active?.id === a.id ? 'border-wine bg-wine-soft' : 'border-gray-100 hover:border-gray-300'}`}>
                <p className="text-sm font-medium text-gray-900 flex items-center gap-2"><User className="w-3.5 h-3.5 text-gray-400" /> {isPaciente ? a.professional_name : a.patient_name}</p>
                <p className="text-xs text-gray-500 flex items-center gap-2 mt-1"><Clock className="w-3.5 h-3.5" /> {fmtDay(a.date_time)} às {fmtTime(a.date_time)} · {a.duration_minutes} min</p>
                {mins <= 15 && mins >= -60 && <span className="inline-block mt-1 text-[11px] font-semibold text-green-700 bg-green-100 px-2 py-0.5 rounded">Sala liberada</span>}
              </button>
            )
          })}
        </div>

        <div className="lg:col-span-2 card">
          {!active ? (
            <div className="text-center py-16">
              <Video className="w-14 h-14 text-gray-200 mx-auto mb-3" />
              <p className="text-gray-400 text-sm">Escolha uma teleconsulta para entrar na sala</p>
            </div>
          ) : opening ? (
            <div className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="w-4 h-4 animate-spin" /> Preparando a sala…</div>
          ) : error ? (
            <p className="text-sm text-red-600">{error}</p>
          ) : room && (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div>
                  <h3 className="font-semibold text-gray-900">{isPaciente ? active.professional_name : active.patient_name}</h3>
                  <p className="text-xs text-gray-500">{fmtDay(active.date_time)} às {fmtTime(active.date_time)} · sala {room.room}</p>
                </div>
                <div className="flex gap-2 flex-wrap">
                  <a href={room.url} target="_blank" rel="noopener noreferrer" className="btn-primary flex items-center gap-2"><ExternalLink className="w-4 h-4" /> Entrar na sala</a>
                  {!isPaciente && <button onClick={copyPatientLink} className="btn-ghost flex items-center gap-2"><Copy className="w-4 h-4" /> {copied ? 'Copiado' : 'Copiar link do paciente'}</button>}
                </div>
              </div>
              {room.embed ? (
                <iframe title="Teleconsulta" src={room.url} allow="camera; microphone; fullscreen; display-capture; autoplay" className="w-full rounded-lg border border-gray-200" style={{ height: '65vh' }} />
              ) : (
                <div className="bg-gray-50 rounded-lg p-4 text-sm text-gray-600 space-y-2">
                  <p>A chamada abre em uma nova aba, no {room.domain}. Permita câmera e microfone quando o navegador pedir.</p>
                  {!isPaciente
                    ? <p>O paciente entra pelo portal VivaS, em Teleconsulta, com o link copiado acima. A sala é exclusiva deste agendamento.</p>
                    : <p>Se o profissional ainda não entrou, aguarde na sala: a consulta começa quando ele abrir a chamada.</p>}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
