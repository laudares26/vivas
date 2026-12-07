import { request } from './api'

const API_BASE = import.meta.env.VITE_API_URL || '/api'

function authHeaders(): Record<string, string> {
  const token = localStorage.getItem('vivas_token')
  return token ? { Authorization: `Bearer ${token}` } : {}
}

// Baixa um arquivo autenticado e abre/salva no navegador.
export async function downloadFile(path: string, filename: string, open = false) {
  const res = await fetch(`${API_BASE}${path}`, { headers: authHeaders() })
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }))
    throw new Error(err.error || `HTTP ${res.status}`)
  }
  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  if (open) {
    const w = window.open(url, '_blank')
    if (!w) { const a = document.createElement('a'); a.href = url; a.download = filename; a.click() }
  } else {
    const a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove()
  }
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}

export interface TemplateField { key: string; label: string; type: 'text' | 'textarea'; required?: boolean; placeholder?: string }
export interface EvolutionTemplate { key: string; label: string; fields: TemplateField[] }
export interface Evolution {
  id: string; patient_id: string; specialty: string; title: string; fields: Record<string, string>; version: number
  created_at: string; updated_at: string; author_name?: string; author_user_id: string; can_edit: boolean; can_audit: boolean
}
export interface AuditRow { id: string; user_name: string; user_role: string; action: string; field: string | null; old_value: string | null; new_value: string | null; ip: string | null; created_at: string }
export interface ClinicalDocument { id: string; kind: string; title: string; content: Record<string, unknown>; professional_name: string; council_type: string; council_number: string; council_uf: string; created_at: string }
export interface ProfessionalDefaults { name: string; council_type: string; council_number: string; council_uf: string; specialty: string }
export interface CopilotSummary {
  generated_at: string; source: 'ia' | 'local'; provider: string | null; ai_error: string | null; summary: string; disclaimer: string
  alerts: string[]; allergies: string | null; latest_exams: { name: string; value: number; unit: string; date: string; flag: string | null; delta_pct: number | null; points: number }[]
  pending_returns: string[]; upcoming: { date_time: string; type: string; status: string; professional: string }[]
  evolutions: { date: string; specialty: string; author: string; fields: Record<string, string> }[]
}
export interface TeleAppointment { id: string; date_time: string; duration_minutes: number; status: string; type: string; notes: string | null; patient_name: string; professional_name: string; specialty: string; has_room: boolean }
export interface TeleRoom { provider: string; domain: string; embed: boolean; room: string; url: string; patient_portal_url: string; date_time: string }
export interface ScaleDef { key: string; label: string; items: string[]; max: number; bands: [number, number, string][] }
export interface ScaleResult { id: string; scale: string; answers: number[]; score: number; severity: string; item9_flag: boolean; applied_at: string; author_name?: string }
export interface SessionNote { id: string; appointment_id: string | null; session_date: string; mood: string | null; themes: string | null; content: string; plan: string | null; created_at: string; updated_at: string }
export interface SessionAppointment { id: string; date_time: string; duration_minutes: number; type: string; status: string }
export interface BookingSettings {
  professional_id: string; slug: string; enabled: boolean; weekdays: string; start_time: string; end_time: string; lunch_start: string | null; lunch_end: string | null
  slot_minutes: number; days_ahead: number; min_notice_hours: number; allow_types: string; intro: string | null; professional_name: string; public_url: string; clinic_url: string
}
export interface PublicBooking { professional: { name: string; specialty: string }; intro: string | null; types: { key: string; label: string }[]; days: { date: string; weekday: number; slots: { start: string; label: string }[] }[]; slot_minutes: number }
export interface LgpdRequest { id: string; request_type: string; details: string | null; status: string; response: string | null; created_at: string; handled_at: string | null; requester_name?: string; requester_email?: string; handled_by_name?: string; patient_id?: string | null }

export const clinicalApi = {
  templates: () => request<EvolutionTemplate[]>('/evolutions/templates'),
  evolutions: (patientId: string) => request<Evolution[]>(`/evolutions/patient/${patientId}`),
  createEvolution: (data: { patient_id: string; specialty: string; fields: Record<string, string>; appointment_id?: string }) => request<Evolution>('/evolutions', { method: 'POST', body: JSON.stringify(data) }),
  updateEvolution: (id: string, fields: Record<string, string>) => request<Evolution & { changed_fields?: string[]; unchanged?: boolean }>(`/evolutions/${id}`, { method: 'PUT', body: JSON.stringify({ fields }) }),
  evolutionAudit: (id: string) => request<AuditRow[]>(`/evolutions/${id}/audit`),

  professionalDefaults: () => request<ProfessionalDefaults>('/clinical-documents/professional-defaults'),
  documents: (patientId: string) => request<ClinicalDocument[]>(`/clinical-documents/patient/${patientId}`),
  createDocument: (data: Record<string, unknown>) => request<ClinicalDocument>('/clinical-documents', { method: 'POST', body: JSON.stringify(data) }),
  openDocumentPdf: (id: string, kind: string) => downloadFile(`/clinical-documents/${id}/pdf`, `${kind}-${id.slice(0, 8)}.pdf`, true),

  preConsulta: (patientId: string) => request<CopilotSummary>(`/copilot/pre-consulta/${patientId}`),

  teleConfig: () => request<{ provider: string; domain: string; embed: boolean; note: string | null }>('/telemed/config'),
  teleAppointments: () => request<TeleAppointment[]>('/telemed/appointments'),
  teleRoom: (id: string) => request<TeleRoom>(`/telemed/appointments/${id}/room`),

  scaleDefs: () => request<{ options: string[]; scales: ScaleDef[] }>('/mental/scales/definitions'),
  sessions: (patientId: string) => request<{ appointments: SessionAppointment[]; notes: SessionNote[] }>(`/mental/patient/${patientId}/sessions`),
  createNote: (data: Record<string, unknown>) => request<SessionNote>('/mental/notes', { method: 'POST', body: JSON.stringify(data) }),
  updateNote: (id: string, data: Record<string, unknown>) => request<SessionNote>(`/mental/notes/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  scales: (patientId: string) => request<ScaleResult[]>(`/mental/patient/${patientId}/scales`),
  createScale: (data: { patient_id: string; scale: string; answers: number[]; appointment_id?: string }) => request<ScaleResult>('/mental/scales', { method: 'POST', body: JSON.stringify(data) }),

  bookingSettings: (professionalId?: string) => request<BookingSettings>(`/booking-settings${professionalId ? `?professional_id=${professionalId}` : ''}`),
  saveBookingSettings: (data: Record<string, unknown>, professionalId?: string) => request<BookingSettings>(`/booking-settings${professionalId ? `?professional_id=${professionalId}` : ''}`, { method: 'PUT', body: JSON.stringify(data) }),

  lgpdCreate: (data: { request_type: string; details: string }) => request<LgpdRequest>('/lgpd/requests', { method: 'POST', body: JSON.stringify(data) }),
  lgpdMine: () => request<LgpdRequest[]>('/lgpd/requests/mine'),
  lgpdQueue: () => request<LgpdRequest[]>('/lgpd/requests'),
  lgpdUpdate: (id: string, data: { status: string; response: string }) => request<LgpdRequest>(`/lgpd/requests/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  lgpdExport: (format: 'json' | 'pdf') => downloadFile(`/lgpd/export?format=${format}`, `meus-dados-vivas.${format}`),
  lgpdExportPatient: (patientId: string, format: 'json' | 'pdf') => downloadFile(`/lgpd/export/patient/${patientId}?format=${format}`, `dados-paciente-${patientId.slice(0, 8)}.${format}`),
}

// Público (sem login)
export const publicBookingApi = {
  list: async () => { const r = await fetch(`${API_BASE}/public/booking`); if (!r.ok) throw new Error('Erro ao carregar'); return r.json() as Promise<{ slug: string; full_name: string; specialty: string; category: string }[]> },
  get: async (slug: string) => {
    const r = await fetch(`${API_BASE}/public/booking/${encodeURIComponent(slug)}`)
    const data = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error(data.error || 'Erro ao carregar horários')
    return data as PublicBooking
  },
  book: async (slug: string, body: Record<string, unknown>) => {
    const r = await fetch(`${API_BASE}/public/booking/${encodeURIComponent(slug)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const data = await r.json().catch(() => ({}))
    if (!r.ok) throw Object.assign(new Error(data.error || 'Erro ao agendar'), { status: r.status })
    return data as { ok: true; appointment_id: string; when: string; professional: string; type: string; email_sent: boolean }
  },
}

export const DISCLAIMER_FIXED = 'Apoio à decisão clínica. Esta saída não é diagnóstico nem prescrição. A decisão é sempre do médico (CFM nº 2.454/2026).'
