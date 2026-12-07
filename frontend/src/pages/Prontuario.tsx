import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { FileText, Search, Stethoscope, TestTubeDiagonal, Pill, Syringe, AlertTriangle, User, TrendingUp, TrendingDown, Minus, Loader2, Clock, Video } from 'lucide-react'
import { api, type Patient, type EHREntry, type ExamComparative } from '../services/api'
import { useToast } from '../components/Toast'
import AnalysisBadge from '../components/AnalysisBadge'
import TrendDecisionBanner from '../components/TrendDecisionBanner'
import Modal from '../components/Modal'
import PatientClinicalPanel from '../components/PatientClinicalPanel'

// Default the teleconsult to tomorrow at 08:00 (local), formatted for datetime-local.
function defaultTeleconsultSlot(): string {
  const d = new Date()
  d.setDate(d.getDate() + 1)
  d.setHours(8, 0, 0, 0)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const TYPE_CONFIG: Record<string, { icon: typeof FileText; color: string; bg: string }> = {
  consulta: { icon: Stethoscope, color: 'text-wine', bg: 'bg-wine-soft' },
  exame: { icon: TestTubeDiagonal, color: 'text-purple-600', bg: 'bg-purple-100' },
  medicamento: { icon: Pill, color: 'text-green-600', bg: 'bg-green-100' },
  vacina: { icon: Syringe, color: 'text-cyan-600', bg: 'bg-cyan-100' },
  alergia: { icon: AlertTriangle, color: 'text-red-600', bg: 'bg-red-100' },
  evolucao: { icon: Stethoscope, color: 'text-indigo-600', bg: 'bg-indigo-100' },
  documento: { icon: FileText, color: 'text-amber-700', bg: 'bg-amber-100' },
}

export default function Prontuario() {
  const [patients, setPatients] = useState<Patient[]>([])
  const [selectedPatient, setSelectedPatient] = useState<Patient | null>(null)
  const [entries, setEntries] = useState<EHREntry[]>([])
  const [searchTerm, setSearchTerm] = useState('')
  const [loading, setLoading] = useState(false)
  const [comparative, setComparative] = useState<ExamComparative | null>(null)
  const [loadingComparative, setLoadingComparative] = useState(false)
  const [teleModalOpen, setTeleModalOpen] = useState(false)
  const [teleDateTime, setTeleDateTime] = useState('')
  const [teleNotes, setTeleNotes] = useState('')
  const [scheduling, setScheduling] = useState(false)
  const { addToast } = useToast()
  const [searchParams] = useSearchParams()

  const trendFires = !!comparative?.trend_decision && comparative.trend_decision.level !== 'verde'

  const openTeleModal = () => {
    setTeleDateTime(defaultTeleconsultSlot())
    setTeleNotes('Teleconsulta preventiva sugerida pela análise de tendência dos exames.')
    setTeleModalOpen(true)
  }

  const handleScheduleTeleconsult = async () => {
    if (!selectedPatient || !teleDateTime) return
    setScheduling(true)
    try {
      // professional_id is forced to the logged-in professional by the backend.
      await api.createAppointment({
        patient_id: selectedPatient.id,
        date_time: teleDateTime,
        type: 'Teleconsulta',
        notes: teleNotes,
      })
      addToast('success', 'Teleconsulta agendada')
      setTeleModalOpen(false)
    } catch (err) {
      addToast('error', err instanceof Error ? err.message : 'Erro ao agendar')
    } finally {
      setScheduling(false)
    }
  }

  useEffect(() => {
    const nome = searchParams.get('nome') || ''
    const pid = searchParams.get('pid') || ''
    api.getPatients('limit=100').then(async r => {
      setPatients(r.data)
      if (nome) setSearchTerm(nome)
      // Prefer selecting by patient id (robust to duplicate names); fall back to name match.
      let match = pid ? r.data.find(p => p.id === pid) : undefined
      if (!match && nome) {
        match = r.data.find(p => p.full_name.toLowerCase() === nome.toLowerCase())
          || r.data.find(p => p.full_name.toLowerCase().includes(nome.toLowerCase()))
      }
      if (match) { setSelectedPatient(match); loadEntries(match.id); return }
      // Patient not in the list yet: fetch directly by id so the prontuário still opens.
      if (pid) {
        try {
          const p = await api.getPatient(pid)
          setPatients(prev => (prev.some(x => x.id === p.id) ? prev : [p, ...prev]))
          setSelectedPatient(p)
          loadEntries(p.id)
        } catch { /* no access */ }
      }
    }).catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const loadEntries = async (patientId: string) => {
    setLoading(true)
    loadComparative(patientId)
    try {
      const res = await api.getEHR(patientId)
      setEntries(res)
    } catch { addToast('error', 'Erro ao carregar prontuário') }
    finally { setLoading(false) }
  }

  const loadComparative = (patientId: string) => {
    setLoadingComparative(true)
    setComparative(null)
    api.getExamComparative({ analyze: true, patientId })
      .then(setComparative)
      .catch(() => setComparative(null))
      .finally(() => setLoadingComparative(false))
  }

  const selectPatient = (p: Patient) => {
    setSelectedPatient(p)
    loadEntries(p.id)
  }

  const parseResultRows = (result?: string): { name: string; value: string; unit?: string }[] | null => {
    if (!result) return null
    try {
      const parsed = JSON.parse(result)
      if (Array.isArray(parsed) && parsed.length && parsed[0] && 'name' in parsed[0]) return parsed
      return null
    } catch { return null }
  }

  const filteredPatients = patients.filter(p =>
    p.full_name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    p.cpf.includes(searchTerm) || (p.cns && p.cns.includes(searchTerm))
  )

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Prontuário Eletrônico</h1>
        <p className="text-gray-500 text-sm mt-1">Histórico completo do paciente</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Patient selector */}
        <div className="card space-y-4">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <input placeholder="Buscar paciente..." className="input-field pl-10" value={searchTerm} onChange={e => setSearchTerm(e.target.value)} />
          </div>
          <div className="space-y-1 max-h-[400px] overflow-y-auto">
            {filteredPatients.map(p => (
              <button key={p.id} onClick={() => selectPatient(p)}
                className={`w-full text-left px-3 py-2.5 rounded-lg transition-all text-sm ${selectedPatient?.id === p.id ? 'bg-vivas-blue-light text-vivas-blue' : 'hover:bg-gray-50 text-gray-700'}`}>
                <p className="font-medium">{p.full_name}</p>
                <p className="text-xs text-gray-400">{p.cpf}</p>
              </button>
            ))}
          </div>
        </div>

        {/* Patient details + timeline */}
        <div className="lg:col-span-2 space-y-4">
          {!selectedPatient ? (
            <div className="card text-center py-16">
              <User className="w-16 h-16 text-gray-200 mx-auto mb-4" />
              <p className="text-gray-400">Selecione um paciente para ver o prontuário</p>
            </div>
          ) : (
            <>
              {/* Patient info card */}
              <div className="card !p-5 bg-gradient-to-r from-vivas-blue to-vivas-blue-dark text-white">
                <div className="flex items-center gap-4 flex-wrap">
                  <div className="w-14 h-14 rounded-full bg-white/20 flex items-center justify-center text-xl font-bold">
                    {selectedPatient.full_name.charAt(0)}
                  </div>
                  <div className="flex-1">
                    <h2 className="text-lg font-bold">{selectedPatient.full_name}</h2>
                    <div className="flex gap-3 mt-1 flex-wrap text-sm text-white/70">
                      <span>CPF: {selectedPatient.cpf}</span>
                      {selectedPatient.cns && <span className="bg-white/20 px-2 py-0.5 rounded text-xs">CNS: {selectedPatient.cns}</span>}
                      <span>{selectedPatient.gender}</span>
                      <span>{selectedPatient.blood_type}</span>
                    </div>
                  </div>
                </div>
                {selectedPatient.allergies && (
                  <div className="mt-3 p-2 bg-red-500/20 rounded-lg flex items-center gap-2 text-sm">
                    <AlertTriangle className="w-4 h-4" />
                    <span><strong>Alergias:</strong> {selectedPatient.allergies}</span>
                  </div>
                )}
              </div>

              <PatientClinicalPanel patientId={selectedPatient.id} onChanged={() => loadEntries(selectedPatient.id)} />

              {/* Historical AI analysis: considers ALL of the patient's exams */}
              <div className="card">
                <div className="flex items-center gap-2 mb-1">
                  <TrendingUp className="w-5 h-5 text-wine" />
                  <h3 className="font-semibold text-gray-900">Análise histórica inteligente</h3>
                </div>
                <p className="text-sm text-gray-500 mb-4">
                  Evolução considerando <strong>todos os exames do paciente</strong>, não apenas o último.
                </p>
                {loadingComparative ? (
                  <div className="flex items-center gap-3 p-4 bg-wine-soft rounded-lg">
                    <Loader2 className="w-5 h-5 text-wine animate-spin" />
                    <span className="text-sm font-medium text-wine">Analisando todo o histórico de exames...</span>
                  </div>
                ) : comparative && comparative.trends.length > 0 ? (
                  <div className="space-y-4">
                    <TrendDecisionBanner decision={comparative.trend_decision} variant="professional" />
                    {trendFires && (
                      <div className="p-4 rounded-lg border border-wine-line bg-wine-soft flex items-start gap-3">
                        <Video className="w-5 h-5 text-wine shrink-0 mt-0.5" />
                        <div className="flex-1 min-w-0">
                          <p className="font-semibold text-sm text-gray-900">Sugerimos agendar uma teleconsulta</p>
                          <p className="text-xs text-gray-600 mt-0.5">
                            A análise de tendência deste paciente indica acompanhamento preventivo. Marque uma teleconsulta o quanto antes.
                          </p>
                        </div>
                        <button onClick={openTeleModal} className="btn-primary !py-2 flex items-center gap-2 shrink-0">
                          <Video className="w-4 h-4" /> Agendar teleconsulta
                        </button>
                      </div>
                    )}
                    <div className="space-y-2">
                      {comparative.trends.map(t => {
                        const Icon = t.direction === 'estavel' ? Minus : (t.direction === 'subiu' ? TrendingUp : TrendingDown)
                        const color = t.worsening ? 'text-red-600' : (t.direction === 'estavel' ? 'text-gray-400' : 'text-green-600')
                        const tm = t.trend_metrics
                        return (
                          <div key={t.name} className="flex items-center justify-between text-xs sm:text-sm border-b border-gray-100 pb-2">
                            <span className="font-medium text-gray-700 flex items-center gap-1.5">
                              {t.label}
                              {tm?.active && (
                                <span className="px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-700 text-[10px] font-semibold">
                                  τ={tm.tau}{tm.fora_faixa ? ' · já fora' : (tm.projecao_anos != null && tm.projecao_anos > 0 ? ` · ~${tm.projecao_anos}a` : '')}
                                </span>
                              )}
                            </span>
                            <div className="flex items-center gap-2">
                              {t.first_value != null && <span className="text-gray-400">{t.first_value}→</span>}
                              <span className="font-semibold text-gray-900">{t.current_value} {t.unit}</span>
                              {t.count > 1 && <span className="text-gray-400">({t.count} exames)</span>}
                              <span className={`flex items-center gap-0.5 ${color}`}>
                                <Icon className="w-3.5 h-3.5" />
                                {t.delta_pct != null && t.direction !== 'estavel' ? `${t.delta_pct > 0 ? '+' : ''}${t.delta_pct}%` : ''}
                              </span>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                    {comparative.analysis ? (
                      <div className="p-4 bg-wine-soft border border-wine-line rounded-lg">
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                          <p className="font-semibold text-sm text-gray-900">Interpretação preventiva (todo o histórico):</p>
                          <AnalysisBadge meta={comparative.analysis_meta} />
                        </div>
                        <p className="text-xs text-gray-700 whitespace-pre-line leading-relaxed">{comparative.analysis}</p>
                      </div>
                    ) : (
                      <div className="p-4 bg-amber-50 border border-amber-200 rounded-lg flex items-center gap-2">
                        <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                        <p className="text-xs text-amber-700">Análise inteligente em processamento, disponível em instantes.</p>
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-gray-400 text-sm text-center py-6">Sem exames com indicadores para este paciente.</p>
                )}
              </div>

              {/* Timeline */}
              <div className="card">
                <h3 className="font-semibold text-gray-900 mb-4">Linha do Tempo</h3>
                {loading ? (
                  <div className="flex items-center justify-center h-32"><div className="animate-spin w-8 h-8 border-4 border-vivas-blue border-t-transparent rounded-full" /></div>
                ) : entries.length === 0 ? (
                  <p className="text-gray-400 text-sm text-center py-8">Nenhum registro encontrado</p>
                ) : (
                  <div className="relative">
                    <div className="absolute left-5 top-0 bottom-0 w-0.5 bg-gray-200" />
                    <div className="space-y-6">
                      {entries.map(entry => {
                        const config = TYPE_CONFIG[entry.entry_type] || TYPE_CONFIG.consulta
                        const Icon = config.icon
                        const rows = entry.entry_type === 'exame' ? parseResultRows(entry.metadata?.result) : null
                        return (
                          <div key={entry.id} className="relative flex gap-4 pl-2">
                            <div className={`w-8 h-8 rounded-full ${config.bg} flex items-center justify-center z-10 flex-shrink-0`}>
                              <Icon className={`w-4 h-4 ${config.color}`} />
                            </div>
                            <div className="flex-1 pb-2 min-w-0">
                              <div className="flex items-center gap-2 mb-1 flex-wrap">
                                <h4 className="font-medium text-gray-900 text-sm">{entry.title}</h4>
                                <span className={`badge ${config.bg} ${config.color}`}>{entry.entry_type}</span>
                              </div>
                              {rows ? (
                                <div className="flex flex-wrap gap-1.5 mt-1">
                                  {rows.map((r, i) => (
                                    <span key={i} className="text-xs bg-gray-100 text-gray-700 px-2 py-0.5 rounded capitalize">
                                      {r.name.replace(/_/g, ' ')}: <strong>{r.value}</strong>{r.unit ? ` ${r.unit}` : ''}
                                    </span>
                                  ))}
                                </div>
                              ) : (
                                <p className="text-sm text-gray-600 break-words">{entry.description}</p>
                              )}
                              <p className="text-xs text-gray-400 mt-1">{new Date(entry.created_at).toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' })}</p>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      <Modal open={teleModalOpen} onClose={() => setTeleModalOpen(false)} title="Agendar teleconsulta">
        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Paciente</label>
            <input className="input-field bg-gray-50" value={selectedPatient?.full_name || ''} readOnly />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Tipo</label>
            <input className="input-field bg-gray-50" value="Teleconsulta" readOnly />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Data e Hora *</label>
            <input type="datetime-local" className="input-field" value={teleDateTime} onChange={e => setTeleDateTime(e.target.value)} />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Observações</label>
            <textarea className="input-field" rows={2} value={teleNotes} onChange={e => setTeleNotes(e.target.value)} />
          </div>
        </div>
        <div className="flex justify-end gap-3 mt-6 pt-4 border-t border-gray-100">
          <button onClick={() => setTeleModalOpen(false)} className="btn-ghost">Cancelar</button>
          <button onClick={handleScheduleTeleconsult} disabled={scheduling || !teleDateTime} className="btn-primary flex items-center gap-2">
            {scheduling ? <Loader2 className="w-4 h-4 animate-spin" /> : <Video className="w-4 h-4" />} Agendar teleconsulta
          </button>
        </div>
      </Modal>
    </div>
  )
}
