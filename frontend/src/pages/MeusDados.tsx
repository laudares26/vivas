import { useEffect, useState } from 'react'
import { Shield, FileJson, FileDown, Loader2, Send } from 'lucide-react'
import { clinicalApi, type LgpdRequest } from '../services/clinicalApi'

const TYPES: [string, string, string][] = [
  ['acesso', 'Acesso', 'Quero saber quais dados meus vocês têm e como são usados.'],
  ['correcao', 'Correção', 'Algum dado meu está errado ou desatualizado.'],
  ['exclusao', 'Exclusão', 'Quero excluir meus dados. Prontuários têm guarda legal mínima de 20 anos (Lei 13.787/2018); o que não puder ser excluído será explicado na resposta.'],
  ['portabilidade', 'Portabilidade', 'Quero meus dados em formato para levar a outro serviço.'],
]
const STATUS: Record<string, string> = { aberto: 'Aberto', em_andamento: 'Em andamento', concluido: 'Concluído', recusado: 'Recusado' }

export default function MeusDados() {
  const [type, setType] = useState('acesso')
  const [details, setDetails] = useState('')
  const [mine, setMine] = useState<LgpdRequest[]>([])
  const [sending, setSending] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [exporting, setExporting] = useState<string | null>(null)

  const load = () => { clinicalApi.lgpdMine().then(setMine).catch(() => {}) }
  useEffect(load, [])

  const submit = async () => {
    setSending(true); setMsg(null)
    try { await clinicalApi.lgpdCreate({ request_type: type, details }); setDetails(''); setMsg({ ok: true, text: 'Pedido registrado. A resposta aparece aqui e o prazo legal é de até 15 dias.' }); load() }
    catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : 'Erro' }) }
    finally { setSending(false) }
  }
  const exp = async (f: 'json' | 'pdf') => {
    setExporting(f)
    try { await clinicalApi.lgpdExport(f) } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : 'Erro' }) }
    finally { setExporting(null) }
  }

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2"><Shield className="w-6 h-6 text-wine" /> Meus dados (LGPD)</h1>
        <p className="text-gray-500 text-sm mt-1">Seus direitos como titular dos dados (Lei 13.709/2018, art. 18)</p>
      </div>
      <div className="card space-y-3">
        <h3 className="font-semibold text-gray-900">Baixar meus dados</h3>
        <p className="text-sm text-gray-600">Cadastro, agendamentos, atendimentos, evoluções, exames, indicadores, prescrições, documentos e escalas.</p>
        <div className="flex gap-2 flex-wrap">
          <button onClick={() => exp('json')} disabled={!!exporting} className="btn-primary flex items-center gap-2">{exporting === 'json' ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileJson className="w-4 h-4" />} JSON (portabilidade)</button>
          <button onClick={() => exp('pdf')} disabled={!!exporting} className="btn-ghost flex items-center gap-2">{exporting === 'pdf' ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileDown className="w-4 h-4" />} PDF</button>
        </div>
      </div>
      <div className="card space-y-3">
        <h3 className="font-semibold text-gray-900">Fazer um pedido</h3>
        <div className="grid sm:grid-cols-2 gap-2">
          {TYPES.map(([k, l, d]) => (
            <button key={k} onClick={() => setType(k)} className={`text-left p-3 rounded-lg border ${type === k ? 'border-wine bg-wine-soft' : 'border-gray-200'}`}>
              <p className="text-sm font-medium text-gray-900">{l}</p><p className="text-xs text-gray-500 mt-0.5">{d}</p>
            </button>
          ))}
        </div>
        <textarea className="input-field" rows={3} placeholder={type === 'correcao' ? 'O que precisa ser corrigido?' : 'Detalhes (opcional)'} value={details} onChange={e => setDetails(e.target.value)} />
        {msg && <p className={`text-sm ${msg.ok ? 'text-green-700' : 'text-red-600'}`}>{msg.text}</p>}
        <div className="flex justify-end"><button onClick={submit} disabled={sending} className="btn-primary flex items-center gap-2">{sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} Enviar pedido</button></div>
      </div>
      <div className="card space-y-2">
        <h3 className="font-semibold text-gray-900">Meus pedidos</h3>
        {mine.length === 0 ? <p className="text-sm text-gray-400">Nenhum pedido.</p> : mine.map(r => (
          <div key={r.id} className="border-b border-gray-100 py-2">
            <p className="text-sm text-gray-900"><strong>{TYPES.find(t => t[0] === r.request_type)?.[1]}</strong> · {STATUS[r.status] || r.status} · {new Date(r.created_at).toLocaleDateString('pt-BR')}</p>
            {r.response && <p className="text-sm text-gray-600 mt-1">Resposta: {r.response}</p>}
          </div>
        ))}
      </div>
    </div>
  )
}
