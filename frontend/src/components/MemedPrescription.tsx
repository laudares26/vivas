import { useEffect, useState } from 'react'
import { api, type Patient } from '../services/api'

declare global {
  interface Window {
    MdSinapsePrescricao?: {
      event: { add: (name: string, cb: (module: { name: string }) => void) => void }
    }
    MdHub?: {
      command: { send: (mod: string, cmd: string, payload?: unknown) => void }
      event: { add: (name: string, cb: (payload: unknown) => void) => void }
      module: { show: (name: string) => void }
    }
  }
}

function loadMemedScript(src: string, token: string) {
  return new Promise<void>((resolve, reject) => {
    const previous = document.getElementById('memed-sinapse')
    if (previous) previous.remove()
    const script = document.createElement('script')
    script.id = 'memed-sinapse'
    script.src = src
    script.dataset.token = token
    script.onload = () => resolve()
    script.onerror = () => reject(new Error('Não foi possível carregar o script da Memed. Confira MEMED_SCRIPT_URL.'))
    document.body.appendChild(script)
  })
}

export default function MemedPrescription({ patient }: { patient: Patient | null }) {
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api.memedStatus().then(s => setEnabled(s.enabled)).catch(() => setEnabled(false))
  }, [])

  const open = async () => {
    if (!patient) { setError('Selecione o paciente antes de abrir a Memed.'); return }
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const session = await api.memedToken()
      await loadMemedScript(session.script_url, session.token)
      const hub = window.MdSinapsePrescricao
      const start = () => {
        const endereco = [patient.address_street, patient.address_number, patient.address_city, patient.address_state].filter(Boolean).join(', ')
        window.MdHub?.command.send('plataforma.prescricao', 'setPaciente', {
          external_id: patient.id,
          nome: patient.full_name,
          cpf: (patient.cpf || '').replace(/\D/g, ''),
          telefone: (patient.phone || '').replace(/\D/g, ''),
          endereco,
        })
        window.MdHub?.event.add('prescricaoImpressa', (prescription) => {
          api.memedEvent({ event: 'prescricaoImpressa', patient_id: patient.id, prescription }).catch(() => setError('A receita foi emitida na Memed, mas não foi gravada no prontuário.'))
        })
        window.MdHub?.event.add('prescricaoExcluida', (prescription) => {
          api.memedEvent({ event: 'prescricaoExcluida', patient_id: patient.id, prescription }).catch(() => {})
        })
        window.MdHub?.module.show('plataforma.prescricao')
        setMessage('Módulo Memed aberto. A assinatura ICP-Brasil, se houver, é a do certificado do médico dentro da Memed.')
      }
      if (!hub) throw new Error('O script da Memed carregou sem o objeto MdSinapsePrescricao.')
      hub.event.add('core:moduleInit', (module) => {
        if (module.name === 'plataforma.prescricao') start()
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao abrir a Memed')
    } finally {
      setBusy(false)
    }
  }

  if (enabled === null) return null
  if (!enabled) {
    return (
      <div className="card border border-amber-200 bg-amber-50 text-sm text-amber-900">
        Receita digital Memed desligada. Defina MEMED_ENABLED, MEMED_API_KEY, MEMED_SECRET_KEY e MEMED_SCRIPT_URL para abrir o módulo. Enquanto isso, use a receita simples assinada no VivaS.
      </div>
    )
  }
  return (
    <div className="card space-y-2">
      <h2 className="font-semibold text-gray-900">Receita digital Memed</h2>
      <p className="text-sm text-gray-600">O módulo é da Memed. O certificado ICP-Brasil (BirdID, VIDaaS, SafeID ou A1/A3) é escolhido pelo médico dentro desse fluxo.</p>
      {error && <p className="text-sm text-red-700">{error}</p>}
      {message && <p className="text-sm text-green-800">{message}</p>}
      <button type="button" className="btn-primary" disabled={busy} onClick={open}>{busy ? 'Abrindo...' : 'Abrir prescrição Memed'}</button>
    </div>
  )
}
