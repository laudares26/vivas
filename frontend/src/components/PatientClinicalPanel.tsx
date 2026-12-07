import { useEffect, useMemo, useState } from 'react'
import { ClipboardEdit, FileSignature, Sparkles, History, Loader2, Plus, Pencil, FileDown, AlertTriangle, ShieldCheck } from 'lucide-react'
import { clinicalApi, DISCLAIMER_FIXED, type Evolution, type EvolutionTemplate, type AuditRow, type ClinicalDocument, type CopilotSummary, type ProfessionalDefaults } from '../services/clinicalApi'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from './Toast'
import Modal from './Modal'

type Tab = 'copiloto' | 'evolucoes' | 'documentos'

const fmt = (d: string) => new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
const ACTION_LABEL: Record<string, string> = { view: 'visualizou', create: 'criou', update: 'alterou' }

export default function PatientClinicalPanel({ patientId, onChanged }: { patientId: string; onChanged?: () => void }) {
  const { user } = useAuth()
  const role = user?.role || ''
  const canWrite = ['medico', 'psicologo', 'enfermagem'].includes(role)
  const [tab, setTab] = useState<Tab>('copiloto')

  return (
    <div className="card !p-0 overflow-hidden">
      <div className="flex border-b border-gray-100 overflow-x-auto">
        {([
          ['copiloto', 'Resumo pré-consulta (Vivi)', Sparkles],
          ['evolucoes', 'Evoluções', ClipboardEdit],
          ['documentos', 'Atestados e pedidos', FileSignature],
        ] as [Tab, string, typeof Sparkles][]).map(([key, label, Icon]) => (
          <button key={key} onClick={() => setTab(key)}
            className={`flex items-center gap-2 px-4 py-3 text-sm font-medium whitespace-nowrap border-b-2 transition-colors ${tab === key ? 'border-wine text-wine' : 'border-transparent text-gray-500 hover:text-gray-800'}`}>
            <Icon className="w-4 h-4" /> {label}
          </button>
        ))}
      </div>
      <div className="p-5">
        {tab === 'copiloto' && <CopilotTab patientId={patientId} />}
        {tab === 'evolucoes' && <EvolutionsTab patientId={patientId} canWrite={canWrite} onChanged={onChanged} />}
        {tab === 'documentos' && <DocumentsTab patientId={patientId} role={role} onChanged={onChanged} />}
      </div>
    </div>
  )
}

function CopilotTab({ patientId }: { patientId: string }) {
  const [data, setData] = useState<CopilotSummary | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const load = () => {
    setLoading(true); setError('')
    clinicalApi.preConsulta(patientId).then(setData).catch(e => setError(e.message)).finally(() => setLoading(false))
  }
  useEffect(() => { setData(null) }, [patientId])
  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <p className="text-sm text-gray-600 max-w-xl">A Vivi junta exames recentes e tendências, alertas, alergias, últimas evoluções e retornos pendentes antes da consulta. Ela só sinaliza: não diagnostica nem prescreve.</p>
        <button onClick={load} disabled={loading} className="btn-primary flex items-center gap-2">
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />} {data ? 'Atualizar resumo' : 'Gerar resumo'}
        </button>
      </div>
      <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 text-amber-900 text-xs rounded-lg px-3 py-2">
        <ShieldCheck className="w-4 h-4 flex-shrink-0 mt-0.5" /> <span>{data?.disclaimer || DISCLAIMER_FIXED}</span>
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      {data && (
        <div className="space-y-4">
          {data.alerts.length > 0 && (
            <div className="bg-red-50 border border-red-100 rounded-lg p-3">
              <p className="text-xs font-semibold text-red-700 uppercase mb-1 flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5" /> Pontos de atenção</p>
              <ul className="text-sm text-red-800 list-disc pl-5 space-y-0.5">{data.alerts.map((a, i) => <li key={i}>{a}</li>)}</ul>
            </div>
          )}
          <div className="bg-gray-50 rounded-lg p-4">
            <p className="text-xs text-gray-400 mb-2">{data.source === 'ia' ? `Texto gerado por IA (${data.provider})` : 'Resumo montado localmente a partir dos dados estruturados'}{data.ai_error ? ` · IA indisponível: ${data.ai_error}` : ''} · {fmt(data.generated_at)}</p>
            <pre className="whitespace-pre-wrap font-sans text-sm text-gray-800">{data.summary}</pre>
          </div>
          {data.latest_exams.length > 0 && (
            <div>
              <p className="text-xs font-semibold text-gray-500 uppercase mb-2">Exames recentes</p>
              <div className="flex flex-wrap gap-2">
                {data.latest_exams.map(l => (
                  <span key={l.name} className={`text-xs px-2 py-1 rounded ${l.flag && !['normal', 'N'].includes(l.flag) ? 'bg-red-100 text-red-800' : 'bg-gray-100 text-gray-700'}`}>
                    {l.name.replace(/_/g, ' ')}: <strong>{l.value}</strong> {l.unit} {l.delta_pct !== null ? `(${l.delta_pct > 0 ? '+' : ''}${l.delta_pct}%)` : ''}
                  </span>
                ))}
              </div>
            </div>
          )}
          {data.pending_returns.length > 0 && (
            <div>
              <p className="text-xs font-semibold text-gray-500 uppercase mb-1">Pendências</p>
              <ul className="text-sm text-gray-700 list-disc pl-5">{data.pending_returns.map((p, i) => <li key={i}>{p}</li>)}</ul>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function EvolutionsTab({ patientId, canWrite, onChanged }: { patientId: string; canWrite: boolean; onChanged?: () => void }) {
  const { addToast } = useToast()
  const { user } = useAuth()
  const [templates, setTemplates] = useState<EvolutionTemplate[]>([])
  const [list, setList] = useState<Evolution[]>([])
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState<Evolution | null>(null)
  const [creating, setCreating] = useState(false)
  const [specialty, setSpecialty] = useState(user?.role === 'psicologo' ? 'psicologia' : 'clinica_geral')
  const [fields, setFields] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [audit, setAudit] = useState<{ evo: Evolution; rows: AuditRow[] } | null>(null)

  const load = () => {
    setLoading(true)
    clinicalApi.evolutions(patientId).then(setList).catch(e => addToast('error', e.message)).finally(() => setLoading(false))
  }
  useEffect(() => { clinicalApi.templates().then(setTemplates).catch(() => {}) }, [])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, [patientId])

  const tplOf = (key: string) => templates.find(t => t.key === key)
  const current = useMemo(() => tplOf(editing ? editing.specialty : specialty), [templates, editing, specialty]) // eslint-disable-line react-hooks/exhaustive-deps

  const openNew = () => { setEditing(null); setFields({}); setCreating(true) }
  const openEdit = (e: Evolution) => { setEditing(e); setFields({ ...e.fields }); setCreating(true) }
  const save = async () => {
    setSaving(true)
    try {
      if (editing) {
        const r = await clinicalApi.updateEvolution(editing.id, fields)
        addToast('success', r.unchanged ? 'Nada mudou' : `Evolução alterada (${(r.changed_fields || []).length} campo(s) na trilha)`)
      } else {
        await clinicalApi.createEvolution({ patient_id: patientId, specialty, fields })
        addToast('success', 'Evolução registrada')
      }
      setCreating(false); load(); onChanged?.()
    } catch (e) { addToast('error', e instanceof Error ? e.message : 'Erro ao salvar') }
    finally { setSaving(false) }
  }
  const openAudit = async (evo: Evolution) => {
    try { setAudit({ evo, rows: await clinicalApi.evolutionAudit(evo.id) }) } catch (e) { addToast('error', e instanceof Error ? e.message : 'Erro') }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className="text-sm text-gray-600">Modelos por especialidade. Cada visualização e cada campo alterado ficam registrados na trilha.</p>
        {canWrite && <button onClick={openNew} className="btn-primary flex items-center gap-2"><Plus className="w-4 h-4" /> Nova evolução</button>}
      </div>
      {loading ? <Loader2 className="w-5 h-5 animate-spin text-gray-400" /> : list.length === 0 ? (
        <p className="text-sm text-gray-400">Nenhuma evolução registrada neste modelo ainda.</p>
      ) : (
        <div className="space-y-3">
          {list.map(e => (
            <div key={e.id} className="border border-gray-100 rounded-lg p-4">
              <div className="flex items-center justify-between gap-2 flex-wrap mb-2">
                <div>
                  <p className="font-medium text-gray-900 text-sm">{tplOf(e.specialty)?.label || e.title}</p>
                  <p className="text-xs text-gray-400">{fmt(e.created_at)} · {e.author_name || 'Profissional'}{e.version > 1 ? ` · alterada (v${e.version}) em ${fmt(e.updated_at)}` : ''}</p>
                </div>
                <div className="flex gap-2">
                  {e.can_edit && <button onClick={() => openEdit(e)} className="btn-ghost !py-1 !px-2 text-xs flex items-center gap-1"><Pencil className="w-3.5 h-3.5" /> Alterar</button>}
                  {e.can_audit && <button onClick={() => openAudit(e)} className="btn-ghost !py-1 !px-2 text-xs flex items-center gap-1"><History className="w-3.5 h-3.5" /> Trilha</button>}
                </div>
              </div>
              <dl className="grid sm:grid-cols-2 gap-x-4 gap-y-1">
                {(tplOf(e.specialty)?.fields || Object.keys(e.fields).map(k => ({ key: k, label: k }))).filter(f => e.fields[f.key]).map(f => (
                  <div key={f.key} className="text-sm"><dt className="text-xs text-gray-400">{f.label}</dt><dd className="text-gray-800 whitespace-pre-wrap">{e.fields[f.key]}</dd></div>
                ))}
              </dl>
            </div>
          ))}
        </div>
      )}

      <Modal open={creating} onClose={() => setCreating(false)} title={editing ? 'Alterar evolução' : 'Nova evolução'} size="lg">
        <div className="space-y-3">
          {!editing && (
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Modelo (especialidade)</label>
              <select className="input-field" value={specialty} onChange={e => { setSpecialty(e.target.value); setFields({}) }}>
                {templates.map(t => <option key={t.key} value={t.key}>{t.label}</option>)}
              </select>
            </div>
          )}
          {current?.fields.map(f => (
            <div key={f.key}>
              <label className="block text-sm font-medium text-gray-700 mb-1">{f.label}{f.required ? ' *' : ''}</label>
              {f.type === 'textarea'
                ? <textarea className="input-field" rows={3} value={fields[f.key] || ''} onChange={e => setFields({ ...fields, [f.key]: e.target.value })} />
                : <input className="input-field" placeholder={f.placeholder} value={fields[f.key] || ''} onChange={e => setFields({ ...fields, [f.key]: e.target.value })} />}
            </div>
          ))}
        </div>
        <div className="flex justify-end gap-3 mt-6 pt-4 border-t border-gray-100">
          <button onClick={() => setCreating(false)} className="btn-ghost">Cancelar</button>
          <button onClick={save} disabled={saving} className="btn-primary flex items-center gap-2">{saving && <Loader2 className="w-4 h-4 animate-spin" />} Salvar</button>
        </div>
      </Modal>

      <Modal open={!!audit} onClose={() => setAudit(null)} title="Trilha de auditoria da evolução" size="xl">
        {audit && (
          <div className="max-h-[60vh] overflow-y-auto">
            <table className="w-full text-xs">
              <thead><tr className="text-left text-gray-500 border-b"><th className="py-2 pr-2">Quando</th><th className="pr-2">Quem</th><th className="pr-2">Ação</th><th className="pr-2">Campo</th><th className="pr-2">Antes</th><th>Depois</th></tr></thead>
              <tbody>
                {audit.rows.map(r => (
                  <tr key={r.id} className="border-b border-gray-50 align-top">
                    <td className="py-1.5 pr-2 whitespace-nowrap">{fmt(r.created_at)}</td>
                    <td className="pr-2">{r.user_name} <span className="text-gray-400">({r.user_role})</span></td>
                    <td className="pr-2">{ACTION_LABEL[r.action] || r.action}</td>
                    <td className="pr-2">{r.field ? (tplOf(audit.evo.specialty)?.fields.find(f => f.key === r.field)?.label || r.field) : '—'}</td>
                    <td className="pr-2 text-red-700 whitespace-pre-wrap max-w-[220px]">{r.old_value || ''}</td>
                    <td className="text-green-700 whitespace-pre-wrap max-w-[220px]">{r.new_value || ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Modal>
    </div>
  )
}

function DocumentsTab({ patientId, role, onChanged }: { patientId: string; role: string; onChanged?: () => void }) {
  const { addToast } = useToast()
  const [docs, setDocs] = useState<ClinicalDocument[]>([])
  const [defaults, setDefaults] = useState<ProfessionalDefaults | null>(null)
  const [kind, setKind] = useState<'atestado' | 'pedido_exame' | null>(null)
  const [prof, setProf] = useState<ProfessionalDefaults>({ name: '', council_type: 'CRM', council_number: '', council_uf: '', specialty: '' })
  const [days, setDays] = useState('1')
  const [cid, setCid] = useState('')
  const [cidConsent, setCidConsent] = useState(false)
  const [purpose, setPurpose] = useState('')
  const [text, setText] = useState('')
  const [city, setCity] = useState('')
  const [exams, setExams] = useState('')
  const [indication, setIndication] = useState('')
  const [saving, setSaving] = useState(false)
  const canAtestado = ['medico', 'psicologo'].includes(role)
  const canPedido = role === 'medico'

  const load = () => { clinicalApi.documents(patientId).then(setDocs).catch(() => setDocs([])) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, [patientId])
  useEffect(() => { if (canAtestado) clinicalApi.professionalDefaults().then(d => { setDefaults(d); setProf(d) }).catch(() => {}) }, [canAtestado])

  const open = (k: 'atestado' | 'pedido_exame') => {
    setKind(k); if (defaults) setProf(defaults)
    setDays('1'); setCid(''); setCidConsent(false); setPurpose(''); setText(''); setExams(''); setIndication('')
  }
  const submit = async () => {
    if (!kind) return
    setSaving(true)
    try {
      const content = kind === 'atestado'
        ? { days: Number(days) || 0, cid: cid.trim() || undefined, cid_consent: cidConsent, purpose, text, city }
        : { exams: exams.split('\n').map(l => l.trim()).filter(Boolean).map(name => ({ name })), indication, city }
      const doc = await clinicalApi.createDocument({ kind, patient_id: patientId, professional_name: prof.name, council_type: prof.council_type, council_number: prof.council_number, council_uf: prof.council_uf, specialty: prof.specialty, content })
      addToast('success', `${doc.title} salvo no prontuário`)
      setKind(null); load(); onChanged?.()
      clinicalApi.openDocumentPdf(doc.id, doc.kind).catch(() => {})
    } catch (e) { addToast('error', e instanceof Error ? e.message : 'Erro ao gerar') }
    finally { setSaving(false) }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className="text-sm text-gray-600">Gera o PDF para imprimir e assinar. Fica salvo no prontuário. Não há assinatura digital ICP-Brasil integrada.</p>
        <div className="flex gap-2">
          {canAtestado && <button onClick={() => open('atestado')} className="btn-primary flex items-center gap-2"><Plus className="w-4 h-4" /> Atestado</button>}
          {canPedido && <button onClick={() => open('pedido_exame')} className="btn-primary flex items-center gap-2"><Plus className="w-4 h-4" /> Pedido de exame</button>}
        </div>
      </div>
      {docs.length === 0 ? <p className="text-sm text-gray-400">Nenhum documento emitido.</p> : (
        <div className="divide-y divide-gray-100">
          {docs.map(d => (
            <div key={d.id} className="flex items-center justify-between py-2.5 gap-3">
              <div>
                <p className="text-sm font-medium text-gray-900">{d.title}{d.kind === 'pedido_exame' && Array.isArray((d.content as { exams?: unknown[] }).exams) ? ` · ${((d.content as { exams: unknown[] }).exams).length} exame(s)` : ''}</p>
                <p className="text-xs text-gray-400">{fmt(d.created_at)} · {d.professional_name} · {d.council_type} {d.council_number}{d.council_uf ? `/${d.council_uf}` : ''}</p>
              </div>
              <button onClick={() => clinicalApi.openDocumentPdf(d.id, d.kind).catch(e => addToast('error', e.message))} className="btn-ghost !py-1 !px-2 text-xs flex items-center gap-1"><FileDown className="w-3.5 h-3.5" /> PDF</button>
            </div>
          ))}
        </div>
      )}

      <Modal open={!!kind} onClose={() => setKind(null)} title={kind === 'atestado' ? 'Emitir atestado' : 'Pedido de exame'} size="lg">
        <div className="space-y-3">
          <div className="grid sm:grid-cols-4 gap-3">
            <div className="sm:col-span-2"><label className="block text-xs font-medium text-gray-600 mb-1">Profissional *</label><input className="input-field" value={prof.name} onChange={e => setProf({ ...prof, name: e.target.value })} /></div>
            <div><label className="block text-xs font-medium text-gray-600 mb-1">Conselho / nº *</label>
              <div className="flex gap-1"><select className="input-field !px-1 w-20" value={prof.council_type} onChange={e => setProf({ ...prof, council_type: e.target.value })}>{['CRM', 'CRP', 'COREN', 'CRN', 'CREFITO'].map(c => <option key={c}>{c}</option>)}</select>
                <input className="input-field" value={prof.council_number} onChange={e => setProf({ ...prof, council_number: e.target.value })} /></div></div>
            <div><label className="block text-xs font-medium text-gray-600 mb-1">UF</label><input className="input-field" maxLength={2} value={prof.council_uf} onChange={e => setProf({ ...prof, council_uf: e.target.value.toUpperCase() })} /></div>
          </div>
          {kind === 'atestado' ? (
            <>
              <div className="grid sm:grid-cols-3 gap-3">
                <div><label className="block text-xs font-medium text-gray-600 mb-1">Dias de afastamento</label><input type="number" min={0} max={365} className="input-field" value={days} onChange={e => setDays(e.target.value)} /></div>
                <div><label className="block text-xs font-medium text-gray-600 mb-1">CID-10 (opcional)</label><input className="input-field" value={cid} onChange={e => setCid(e.target.value)} /></div>
                <div><label className="block text-xs font-medium text-gray-600 mb-1">Cidade</label><input className="input-field" value={city} onChange={e => setCity(e.target.value)} /></div>
              </div>
              {cid && <label className="flex items-center gap-2 text-xs text-gray-700"><input type="checkbox" checked={cidConsent} onChange={e => setCidConsent(e.target.checked)} /> O paciente autorizou incluir o CID no atestado</label>}
              <div><label className="block text-xs font-medium text-gray-600 mb-1">Finalidade (opcional)</label><input className="input-field" value={purpose} onChange={e => setPurpose(e.target.value)} placeholder="ex.: apresentação ao empregador" /></div>
              <div><label className="block text-xs font-medium text-gray-600 mb-1">Texto livre (opcional, substitui o texto padrão)</label><textarea className="input-field" rows={3} value={text} onChange={e => setText(e.target.value)} /></div>
            </>
          ) : (
            <>
              <div><label className="block text-xs font-medium text-gray-600 mb-1">Exames (um por linha) *</label><textarea className="input-field" rows={5} value={exams} onChange={e => setExams(e.target.value)} placeholder={'Hemograma completo\nGlicemia de jejum\nHemoglobina glicada'} /></div>
              <div><label className="block text-xs font-medium text-gray-600 mb-1">Indicação clínica</label><input className="input-field" value={indication} onChange={e => setIndication(e.target.value)} /></div>
              <div><label className="block text-xs font-medium text-gray-600 mb-1">Cidade</label><input className="input-field" value={city} onChange={e => setCity(e.target.value)} /></div>
              <p className="text-xs text-gray-500">Os exames também entram em "Exames e Laudos" como solicitados.</p>
            </>
          )}
        </div>
        <div className="flex justify-end gap-3 mt-6 pt-4 border-t border-gray-100">
          <button onClick={() => setKind(null)} className="btn-ghost">Cancelar</button>
          <button onClick={submit} disabled={saving} className="btn-primary flex items-center gap-2">{saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileDown className="w-4 h-4" />} Gerar PDF e salvar</button>
        </div>
      </Modal>
    </div>
  )
}
