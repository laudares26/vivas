import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CalendarPlus, MessageCircle } from 'lucide-react'
import { api, request, type FilaResponse } from '../services/api'

export default function FilaBuscaAtiva() {
  const [data, setData] = useState<FilaResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const navigate = useNavigate()
  const [waMsg, setWaMsg] = useState<Record<string, string>>({})
  const [waOn, setWaOn] = useState(false)
  useEffect(() => {
    request<{ mode: string; transport: string | null }>('/whatsapp/status').then(s => setWaOn(s.mode !== 'off' && !!s.transport)).catch(() => setWaOn(false))
  }, [])
  const inviteWhatsapp = async (userId: string) => {
    setWaMsg(m => ({ ...m, [userId]: 'Enviando…' }))
    try {
      await request('/whatsapp/retorno', { method: 'POST', body: JSON.stringify({ patient_user_id: userId }) })
      setWaMsg(m => ({ ...m, [userId]: 'Convite enviado por WhatsApp' }))
    } catch (e) { setWaMsg(m => ({ ...m, [userId]: e instanceof Error ? e.message : 'Erro' })) }
  }

  useEffect(() => {
    api.getFila().then(setData).catch(err => setError(err instanceof Error ? err.message : 'Erro ao carregar a fila')).finally(() => setLoading(false))
  }, [])

  return (
    <div className="space-y-5">
      <div>
        <p className="text-xs uppercase tracking-wide text-wine font-semibold">Busca ativa</p>
        <h1 className="text-2xl font-bold text-gray-900 mt-1">Saiba quem precisa voltar antes de piorar.</h1>
        <p className="text-sm text-gray-500 mt-2 max-w-2xl">
          A fila reúne pessoas cuja série de exames mostra tendência sustentada (Mann-Kendall e Theil-Sen). É apoio para a equipe chamar o paciente. Não é previsão de desfecho.
        </p>
      </div>
      {loading && <div className="card text-sm text-gray-500">Calculando a fila...</div>}
      {error && <div className="card border border-red-200 text-red-700 text-sm">{error}</div>}
      {data && (
        <>
          <p className="text-xs text-gray-500">{data.disclaimer} Dados marcados como fictícios são demonstração.</p>
          {data.items.length === 0 ? (
            <div className="card text-sm text-gray-500">Nenhuma tendência fora do verde neste momento.</div>
          ) : (
            <div className="space-y-3">
              {data.items.map(item => (
                <article key={item.user_id} className="card flex flex-col md:flex-row md:items-center gap-4">
                  <div className="flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="font-semibold text-gray-900">{item.full_name}</h2>
                      {item.fictional && <span className="badge bg-amber-100 text-amber-800">Fictício</span>}
                      <span className={`badge ${item.level === 'vermelho' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-800'}`}>{item.level}</span>
                    </div>
                    <p className="text-sm text-gray-500 mt-1">Eixo {item.top_axis || 'não informado'}</p>
                    <ul className="mt-2 text-xs text-gray-600 space-y-1">
                      {item.markers.map(m => (
                        <li key={m.label}>{m.label}: tau {m.tau ?? '-'}{m.projecao_anos != null ? `, projeção ${m.projecao_anos} ano(s)` : ''}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="flex flex-col gap-2 items-stretch">
                    <button onClick={() => navigate(item.schedule_path)} className="btn-primary flex items-center gap-2">
                      <CalendarPlus className="w-4 h-4" /> Agendar retorno
                    </button>
                    {waOn && !item.fictional && (
                      <button onClick={() => inviteWhatsapp(item.user_id)} className="btn-ghost flex items-center gap-2 text-sm">
                        <MessageCircle className="w-4 h-4" /> Convidar por WhatsApp
                      </button>
                    )}
                    {waMsg[item.user_id] && <p className="text-xs text-gray-500 max-w-[220px]">{waMsg[item.user_id]}</p>}
                  </div>
                </article>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}
