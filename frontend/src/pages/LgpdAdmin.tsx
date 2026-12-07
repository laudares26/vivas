import { useEffect, useState } from 'react'
import { Shield, Loader2, FileJson, FileDown } from 'lucide-react'
import { clinicalApi, type LgpdRequest } from '../services/clinicalApi'
import { useToast } from '../components/Toast'

const TYPE: Record<string, string> = { acesso: 'Acesso', correcao: 'Correção', exclusao: 'Exclusão', portabilidade: 'Portabilidade' }
const STATUS: Record<string, string> = { aberto: 'Aberto', em_andamento: 'Em andamento', concluido: 'Concluído', recusado: 'Recusado' }

export default function LgpdAdmin() {
  const { addToast } = useToast()
  const [rows, setRows] = useState<LgpdRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [edit, setEdit] = useState<Record<string, { status: string; response: string }>>({})

  const load = () => { setLoading(true); clinicalApi.lgpdQueue().then(setRows).catch(e => addToast('error', e.message)).finally(() => setLoading(false)) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, [])

  const save = async (r: LgpdRequest) => {
    const e = edit[r.id] || { status: r.status, response: r.response || '' }
    try { await clinicalApi.lgpdUpdate(r.id, e); addToast('success', 'Pedido atualizado'); load() }
    catch (err) { addToast('error', err instanceof Error ? err.message : 'Erro') }
  }
  const age = (d: string) => Math.floor((Date.now() - new Date(d).getTime()) / 86400000)

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2"><Shield className="w-6 h-6 text-wine" /> Pedidos LGPD</h1>
        <p className="text-gray-500 text-sm mt-1">Fila de direitos do titular. Prazo de resposta: 15 dias.</p>
      </div>
      {loading ? <Loader2 className="w-5 h-5 animate-spin text-gray-400" /> : rows.length === 0 ? <div className="card"><p className="text-sm text-gray-400">Nenhum pedido.</p></div> : (
        <div className="space-y-3">
          {rows.map(r => {
            const e = edit[r.id] || { status: r.status, response: r.response || '' }
            const open = ['aberto', 'em_andamento'].includes(r.status)
            return (
              <div key={r.id} className={`card !p-4 space-y-2 ${open && age(r.created_at) > 10 ? 'border border-red-200' : ''}`}>
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <p className="text-sm text-gray-900"><strong>{TYPE[r.request_type] || r.request_type}</strong> · {r.requester_name} ({r.requester_email})</p>
                  <p className="text-xs text-gray-500">{new Date(r.created_at).toLocaleString('pt-BR')} · há {age(r.created_at)} dia(s) · {STATUS[r.status]}</p>
                </div>
                {r.details && <p className="text-sm text-gray-600">{r.details}</p>}
                {r.patient_id && (
                  <div className="flex gap-2">
                    <button onClick={() => clinicalApi.lgpdExportPatient(r.patient_id!, 'json').catch(err => addToast('error', err.message))} className="btn-ghost !py-1 !px-2 text-xs flex items-center gap-1"><FileJson className="w-3.5 h-3.5" /> Exportar JSON</button>
                    <button onClick={() => clinicalApi.lgpdExportPatient(r.patient_id!, 'pdf').catch(err => addToast('error', err.message))} className="btn-ghost !py-1 !px-2 text-xs flex items-center gap-1"><FileDown className="w-3.5 h-3.5" /> Exportar PDF</button>
                  </div>
                )}
                <div className="grid sm:grid-cols-4 gap-2">
                  <select className="input-field" value={e.status} onChange={ev => setEdit({ ...edit, [r.id]: { ...e, status: ev.target.value } })}>
                    {Object.entries(STATUS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  </select>
                  <input className="input-field sm:col-span-2" placeholder="Resposta ao titular" value={e.response} onChange={ev => setEdit({ ...edit, [r.id]: { ...e, response: ev.target.value } })} />
                  <button onClick={() => save(r)} className="btn-primary">Salvar</button>
                </div>
                {r.handled_by_name && <p className="text-xs text-gray-400">Última ação: {r.handled_by_name}{r.handled_at ? ` em ${new Date(r.handled_at).toLocaleString('pt-BR')}` : ''}</p>}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
