import { useEffect, useState } from 'react'
import { api, type Patient } from '../services/api'

const KINDS = [
  { id: 'atestado', label: 'Atestado' },
  { id: 'pedido_exame', label: 'Pedido de exame' },
  { id: 'relatorio', label: 'Relatório' },
  { id: 'receita_simples', label: 'Receita simples' },
]

export default function DocumentSigner({ patients }: { patients: Patient[] }) {
  const [status, setStatus] = useState<{ cloud: boolean; a1_storage: boolean; test_allowed: boolean; validator_url: string } | null>(null)
  const [kind, setKind] = useState('atestado')
  const [patientId, setPatientId] = useState('')
  const [body, setBody] = useState('Documento fictício para demonstração. Não é conduta clínica.')
  const [result, setResult] = useState<{ id: string; test_only: boolean; validation_url: string } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => { api.signatureStatus().then(setStatus).catch(() => setStatus(null)) }, [])

  const signTest = async () => {
    setBusy(true)
    setError('')
    try {
      const saved = await api.signDocument({ kind, patient_id: patientId || undefined, body, mode: 'test' })
      setResult(saved)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao assinar')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="card space-y-3">
      <h2 className="font-semibold text-gray-900">Documento assinado no VivaS</h2>
      <p className="text-sm text-gray-600">
        Atestado, pedido de exame, relatório e receita simples quando a Memed está desligada.
        O certificado em nuvem e o A1 ficam desligados sem credencial.
        O botão abaixo gera uma assinatura de teste, com certificado autoassinado. Não é ICP-Brasil.
      </p>
      {status && (
        <p className="text-xs text-gray-500">
          Nuvem: {status.cloud ? 'configurada' : 'desligada'}. A1: {status.a1_storage ? 'cofre ligado' : 'cofre desligado'}. Validação: {status.validator_url}
        </p>
      )}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <select className="input-field" value={kind} onChange={e => setKind(e.target.value)}>
          {KINDS.map(k => <option key={k.id} value={k.id}>{k.label}</option>)}
        </select>
        <select className="input-field" value={patientId} onChange={e => setPatientId(e.target.value)}>
          <option value="">Paciente fictício (opcional)</option>
          {patients.map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}
        </select>
      </div>
      <textarea className="input-field" rows={3} value={body} onChange={e => setBody(e.target.value)} />
      {error && <p className="text-sm text-red-700">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-primary" disabled={busy || !status?.test_allowed} onClick={signTest}>
          {busy ? 'Assinando...' : 'Assinar documento de teste'}
        </button>
        {result && (
          <button type="button" className="btn-ghost" onClick={async () => {
            const token = localStorage.getItem('vivas_token')
            const res = await fetch(`/api/signature/documents/${result.id}/file`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
            if (!res.ok) { setError('Não foi possível abrir o PDF.'); return }
            const url = URL.createObjectURL(await res.blob())
            window.open(url, '_blank')
          }}>
            Abrir PDF {result.test_only ? 'de teste' : ''}
          </button>
        )}
      </div>
      {result?.test_only && <p className="text-xs text-amber-800">Este PDF leva um certificado autoassinado. O QR aponta para validar.iti.gov.br, mas o ITI não reconhecerá este certificado de teste.</p>}
    </div>
  )
}
