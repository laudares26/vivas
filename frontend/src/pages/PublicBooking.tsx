import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { CalendarDays, Clock, CheckCircle2, Loader2, User } from 'lucide-react'
import { publicBookingApi, type PublicBooking as PB } from '../services/clinicalApi'

const WEEK = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']
const dayLabel = (d: string) => { const [y, m, dd] = d.split('-'); return `${dd}/${m}${y ? '' : ''}` }

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-bg">
      <header className="bg-white border-b border-gray-100">
        <div className="max-w-3xl mx-auto px-5 h-16 flex items-center justify-between">
          <img src="/vivas-vinho.svg" alt="vivas" className="h-8" onError={e => { (e.target as HTMLImageElement).style.display = 'none' }} />
          <span className="text-xs text-gray-500">Agendamento online</span>
        </div>
      </header>
      <main className="max-w-3xl mx-auto px-5 py-8">{children}</main>
    </div>
  )
}

export function ClinicBookingList() {
  const [list, setList] = useState<{ slug: string; full_name: string; specialty: string; category: string }[] | null>(null)
  useEffect(() => { publicBookingApi.list().then(setList).catch(() => setList([])) }, [])
  return (
    <Shell>
      <h1 className="text-2xl font-bold text-gray-900 mb-1">Agende sua consulta</h1>
      <p className="text-sm text-gray-500 mb-6">Escolha o profissional para ver os horários livres.</p>
      {!list ? <Loader2 className="w-5 h-5 animate-spin text-gray-400" /> : list.length === 0 ? <p className="text-sm text-gray-500">Nenhum profissional com agendamento online no momento.</p> : (
        <div className="grid sm:grid-cols-2 gap-3">
          {list.map(p => (
            <Link key={p.slug} to={`/agendar/${p.slug}`} className="card !p-4 hover:border-wine border border-transparent flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-wine-soft text-wine flex items-center justify-center"><User className="w-5 h-5" /></div>
              <div><p className="font-medium text-gray-900">{p.full_name}</p><p className="text-xs text-gray-500">{p.specialty || p.category}</p></div>
            </Link>
          ))}
        </div>
      )}
    </Shell>
  )
}

export default function PublicBooking() {
  const { slug = '' } = useParams()
  const [data, setData] = useState<PB | null>(null)
  const [error, setError] = useState('')
  const [day, setDay] = useState<string>('')
  const [slot, setSlot] = useState<{ start: string; label: string } | null>(null)
  const [type, setType] = useState('')
  const [form, setForm] = useState({ name: '', email: '', phone: '', birth_date: '', website: '' })
  const [consent, setConsent] = useState(false)
  const [sending, setSending] = useState(false)
  const [done, setDone] = useState<{ when: string; professional: string; type: string; email_sent: boolean } | null>(null)

  const load = () => {
    publicBookingApi.get(slug).then(d => { setData(d); setDay(d.days[0]?.date || ''); setType(d.types[0]?.key || ''); setSlot(null) }).catch(e => setError(e.message))
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, [slug])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!slot) return
    setSending(true); setError('')
    try {
      const r = await publicBookingApi.book(slug, { ...form, type, start: slot.start, lgpd_consent: consent })
      setDone(r)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao agendar')
      if ((err as { status?: number }).status === 409) load()
    } finally { setSending(false) }
  }

  if (done) return (
    <Shell>
      <div className="card text-center py-10">
        <CheckCircle2 className="w-14 h-14 text-green-600 mx-auto mb-3" />
        <h1 className="text-xl font-bold text-gray-900">Horário reservado</h1>
        <p className="text-gray-600 mt-2">{done.type} com {done.professional}</p>
        <p className="text-gray-900 font-medium mt-1">{done.when}</p>
        <p className="text-sm text-gray-500 mt-4">{done.email_sent ? 'Enviamos a confirmação para o seu e-mail.' : 'Guarde estes dados. A confirmação por e-mail pode demorar alguns minutos.'}</p>
      </div>
    </Shell>
  )

  const current = data?.days.find(d => d.date === day)
  return (
    <Shell>
      {error && !data && <div className="card"><p className="text-gray-700">{error}</p><Link to="/agendar" className="text-wine text-sm underline">Ver profissionais</Link></div>}
      {!data && !error && <Loader2 className="w-5 h-5 animate-spin text-gray-400" />}
      {data && (
        <div className="space-y-5">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">{data.professional.name}</h1>
            <p className="text-sm text-gray-500">{data.professional.specialty}</p>
            {data.intro && <p className="text-sm text-gray-700 mt-2">{data.intro}</p>}
          </div>
          {data.types.length > 1 && (
            <div className="flex gap-2 flex-wrap">{data.types.map(t => (
              <button key={t.key} onClick={() => setType(t.key)} className={`px-3 py-1.5 rounded-full border text-sm ${type === t.key ? 'bg-wine text-white border-wine' : 'bg-white border-gray-200'}`}>{t.label}</button>
            ))}</div>
          )}
          {data.days.length === 0 ? <div className="card"><p className="text-sm text-gray-600">Sem horários livres nos próximos dias.</p></div> : (
            <div className="card space-y-4">
              <p className="text-sm font-medium text-gray-800 flex items-center gap-2"><CalendarDays className="w-4 h-4" /> Escolha o dia</p>
              <div className="flex gap-2 overflow-x-auto pb-1">{data.days.map(d => (
                <button key={d.date} onClick={() => { setDay(d.date); setSlot(null) }} className={`flex-shrink-0 px-3 py-2 rounded-lg border text-center ${day === d.date ? 'bg-wine text-white border-wine' : 'bg-white border-gray-200'}`}>
                  <div className="text-xs">{WEEK[d.weekday]}</div><div className="text-sm font-semibold">{dayLabel(d.date)}</div>
                </button>
              ))}</div>
              <p className="text-sm font-medium text-gray-800 flex items-center gap-2"><Clock className="w-4 h-4" /> Horário (Brasília) · {data.slot_minutes} min</p>
              <div className="flex gap-2 flex-wrap">{current?.slots.map(sl => (
                <button key={sl.start} onClick={() => setSlot(sl)} className={`px-3 py-1.5 rounded border text-sm ${slot?.start === sl.start ? 'bg-wine text-white border-wine' : 'bg-white border-gray-200 hover:border-gray-400'}`}>{sl.label}</button>
              ))}</div>
            </div>
          )}
          {slot && (
            <form onSubmit={submit} className="card space-y-3">
              <p className="font-medium text-gray-900">Seus dados</p>
              <input className="input-field" placeholder="Nome completo *" required value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
              <div className="grid sm:grid-cols-2 gap-3">
                <input className="input-field" type="email" placeholder="E-mail *" required value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} />
                <input className="input-field" placeholder="Telefone com DDD" value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} />
              </div>
              <div><label className="block text-xs text-gray-500 mb-1">Data de nascimento</label><input className="input-field" type="date" value={form.birth_date} onChange={e => setForm({ ...form, birth_date: e.target.value })} /></div>
              <input className="hidden" tabIndex={-1} autoComplete="off" value={form.website} onChange={e => setForm({ ...form, website: e.target.value })} aria-hidden="true" />
              <label className="flex items-start gap-2 text-xs text-gray-600"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} className="mt-0.5" /> <span>Li e aceito a <a href="/privacidade" target="_blank" className="underline">política de privacidade</a> e autorizo o uso dos meus dados para este agendamento (LGPD).</span></label>
              {error && <p className="text-sm text-red-600">{error}</p>}
              <button type="submit" disabled={sending || !consent} className="btn-primary w-full flex items-center justify-center gap-2">{sending && <Loader2 className="w-4 h-4 animate-spin" />} Confirmar {dayLabel(day)} às {slot.label}</button>
            </form>
          )}
        </div>
      )}
    </Shell>
  )
}
