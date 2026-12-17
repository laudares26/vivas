const API_BASE = import.meta.env.VITE_API_URL || '/api';

function getAuthHeaders(): Record<string, string> {
  const token = localStorage.getItem('vivas_token');
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${url}`, {
    headers: { 'Content-Type': 'application/json', ...getAuthHeaders(), ...options?.headers },
    ...options,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Erro de rede' }));
    throw new Error(err.error || `HTTP ${res.status}`);
  }
  return res.json();
}

export interface ExamUploadRequestOptions {
  examName?: string;
  examText?: string;
  notes?: string;
  /** 0–1 fraction of the file bytes accepted by the browser. */
  onUploadProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

function asUploadOptions(value?: string | ExamUploadRequestOptions, examText?: string): ExamUploadRequestOptions {
  if (typeof value === 'object' && value !== null) return value;
  return { examName: value, examText };
}

function postForm<T>(path: string, formData: FormData, options?: ExamUploadRequestOptions): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let settled = false;

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      options?.signal?.removeEventListener('abort', onAbort);
      fn();
    };

    const onAbort = () => xhr.abort();

    xhr.open('POST', `${API_BASE}${path}`);
    const auth = getAuthHeaders();
    if (auth.Authorization) xhr.setRequestHeader('Authorization', auth.Authorization);
    xhr.responseType = 'json';

    if (options?.signal?.aborted) {
      reject(new DOMException('Envio cancelado', 'AbortError'));
      return;
    }
    options?.signal?.addEventListener('abort', onAbort);

    xhr.upload.onprogress = (event) => {
      if (!options?.onUploadProgress || !event.lengthComputable || event.total <= 0) return;
      options.onUploadProgress(Math.min(1, event.loaded / event.total));
    };
    xhr.upload.onload = () => {
      options?.onUploadProgress?.(1);
    };

    xhr.onload = () => {
      finish(() => {
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(xhr.response as T);
          return;
        }
        const body = xhr.response as { error?: string } | null;
        reject(new Error(body?.error || `HTTP ${xhr.status}`));
      });
    };
    xhr.onerror = () => finish(() => reject(new Error('Erro de rede')));
    xhr.onabort = () => finish(() => reject(new DOMException('Envio cancelado', 'AbortError')));
    xhr.send(formData);
  });
}

export const api = {
  // Dashboard
  getDashboard: () => request<DashboardData>('/dashboard'),

  // Patients
  getPatients: (params?: string) => request<PatientsResponse>(`/patients${params ? `?${params}` : ''}`),
  getPatient: (id: string) => request<Patient>(`/patients/${id}`),
  createPatient: (data: Partial<Patient>) => request<Patient>('/patients', { method: 'POST', body: JSON.stringify(data) }),
  updatePatient: (id: string, data: Partial<Patient>) => request<Patient>(`/patients/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deletePatient: (id: string) => request<void>(`/patients/${id}`, { method: 'DELETE' }),

  // Professionals
  getProfessionals: (params?: string) => request<Professional[]>(`/professionals${params ? `?${params}` : ''}`),
  createProfessional: (data: Partial<Professional>) => request<Professional>('/professionals', { method: 'POST', body: JSON.stringify(data) }),
  updateProfessional: (id: string, data: Partial<Professional>) => request<Professional>(`/professionals/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteProfessional: (id: string) => request<void>(`/professionals/${id}`, { method: 'DELETE' }),

  // Appointments
  getAppointments: (params?: string) => request<Appointment[]>(`/appointments${params ? `?${params}` : ''}`),
  getAgendaMeta: () => request<AgendaMeta>('/appointments/meta'),
  createAppointment: (data: Partial<Appointment> & Record<string, unknown>) => request<Appointment>('/appointments', { method: 'POST', body: JSON.stringify(data) }),
  updateAppointment: (id: string, data: Partial<Appointment>) => request<Appointment>(`/appointments/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  rescheduleAppointment: (id: string, date_time: string) => request<Appointment>(`/appointments/${id}/reschedule`, { method: 'POST', body: JSON.stringify({ date_time }) }),
  deleteAppointment: (id: string) => request<void>(`/appointments/${id}`, { method: 'DELETE' }),
  getFila: () => request<FilaResponse>('/preventive-health/fila'),
  getCalendarStatus: (professionalId?: string) => request<CalendarStatus>(`/calendar/status${professionalId ? `?professional_id=${professionalId}` : ''}`),
  startGoogleCalendar: (professionalId?: string) => request<{ url: string }>(`/calendar/google/start${professionalId ? `?professional_id=${professionalId}` : ''}`),
  startOutlookCalendar: (professionalId?: string) => request<{ url: string }>(`/calendar/outlook/start${professionalId ? `?professional_id=${professionalId}` : ''}`),
  syncCalendar: (professionalId?: string) => request<Record<string, unknown>>('/calendar/sync', { method: 'POST', body: JSON.stringify({ professional_id: professionalId }) }),
  analyzeDicomStudy: (id: string) => request<DicomAnalysis>(`/dicom/studies/${id}/analyze`, { method: 'POST' }),
  memedStatus: () => request<{ enabled: boolean; script_configured: boolean; can_prescribe: boolean; script_url: string }>('/memed/status'),
  memedToken: () => request<{ token: string; script_url: string }>('/memed/token'),
  memedEvent: (data: { event: string; patient_id: string; prescription: unknown }) => request<{ id: string }>('/memed/events', { method: 'POST', body: JSON.stringify(data) }),
  signatureStatus: () => request<{ cloud: boolean; a1_storage: boolean; test_allowed: boolean; validator_url: string; has_certificate: boolean }>('/signature/status'),
  signDocument: (data: { kind: string; patient_id?: string; title?: string; body?: string; mode?: 'test' | 'a1' }) =>
    request<{ id: string; test_only: boolean; validation_url: string; sha256: string }>('/signature/documents', { method: 'POST', body: JSON.stringify(data) }),

  // Medical Records
  getMedicalRecords: (params?: string) => request<MedicalRecord[]>(`/medical-records${params ? `?${params}` : ''}`),
  getMedicalRecord: (id: string) => request<MedicalRecord>(`/medical-records/${id}`),
  createMedicalRecord: (data: Partial<MedicalRecord>) => request<MedicalRecord>('/medical-records', { method: 'POST', body: JSON.stringify(data) }),

  // Prescriptions
  getPrescriptions: (params?: string) => request<Prescription[]>(`/prescriptions${params ? `?${params}` : ''}`),
  getPrescription: (id: string) => request<Prescription>(`/prescriptions/${id}`),
  createPrescription: (data: CreatePrescriptionData) => request<Prescription>('/prescriptions', { method: 'POST', body: JSON.stringify(data) }),
  deletePrescription: (id: string) => request<void>(`/prescriptions/${id}`, { method: 'DELETE' }),
  searchAnvisaMedications: (q: string) => request<AnvisaMedication[]>(`/medicamentos/anvisa?q=${encodeURIComponent(q)}`),

  // Exams
  getExams: (params?: string) => request<Exam[]>(`/exams${params ? `?${params}` : ''}`),
  createExam: (data: Partial<Exam>) => request<Exam>('/exams', { method: 'POST', body: JSON.stringify(data) }),
  updateExam: (id: string, data: Partial<Exam>) => request<Exam>(`/exams/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  uploadExam: async (file: File, examNameOrOptions?: string | ExamUploadRequestOptions, examText?: string): Promise<ExamUploadResult> => {
    const options = asUploadOptions(examNameOrOptions, examText);
    const formData = new FormData();
    formData.append('file', file);
    if (options.examName) formData.append('exam_name', options.examName);
    if (options.examText) formData.append('exam_text', options.examText);
    return postForm<ExamUploadResult>('/exams/upload', formData, options);
  },
  uploadExamsBatch: async (files: File[], notesOrOptions?: string | ExamUploadRequestOptions): Promise<ExamBatchResult> => {
    const options = typeof notesOrOptions === 'object' && notesOrOptions !== null
      ? notesOrOptions
      : { notes: notesOrOptions };
    const formData = new FormData();
    files.forEach(f => formData.append('files', f));
    if (options.notes) formData.append('notes', options.notes);
    return postForm<ExamBatchResult>('/exams/upload-batch', formData, options);
  },
  getExamComparative: (opts?: { analyze?: boolean; patientId?: string }) => {
    const p = new URLSearchParams()
    if (opts?.analyze) p.set('analyze', '1')
    if (opts?.patientId) p.set('patientId', opts.patientId)
    const qs = p.toString()
    return request<ExamComparative>(`/exams/comparative${qs ? `?${qs}` : ''}`)
  },
  // Fetches the original uploaded exam file (with auth) and returns an object URL.
  fetchExamFileUrl: async (examId: string): Promise<string> => {
    const res = await fetch(`${API_BASE}/exams/${examId}/file`, { headers: { ...getAuthHeaders() } });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'Erro ao abrir arquivo' }));
      throw new Error(err.error || `HTTP ${res.status}`);
    }
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  },

  // EHR
  getEHR: (patientId: string) => request<EHREntry[]>(`/ehr/${patientId}`),
  createEHREntry: (data: Partial<EHREntry>) => request<EHREntry>('/ehr', { method: 'POST', body: JSON.stringify(data) }),

  // Triage
  getTriageQueue: (params?: string) => request<TriageRecord[]>(`/triage${params ? `?${params}` : ''}`),
  createTriage: (data: Partial<TriageRecord>) => request<TriageRecord>('/triage', { method: 'POST', body: JSON.stringify(data) }),
  updateTriage: (id: string, data: Partial<TriageRecord>) => request<TriageRecord>(`/triage/${id}`, { method: 'PUT', body: JSON.stringify(data) }),

  // Risk Predictions
  getRiskPredictions: (patientId: string) => request<RiskPrediction[]>(`/risk/${patientId}`),
  createRiskPrediction: (data: Partial<RiskPrediction>) => request<RiskPrediction>('/risk', { method: 'POST', body: JSON.stringify(data) }),

  // Coupons
  getCoupons: () => request<Coupon[]>('/coupons'),
  createCoupon: (data: Partial<Coupon>) => request<Coupon>('/coupons', { method: 'POST', body: JSON.stringify(data) }),
  updateCoupon: (id: string, data: Partial<Coupon>) => request<Coupon>(`/coupons/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteCoupon: (id: string) => request<void>(`/coupons/${id}`, { method: 'DELETE' }),

  // DICOM (Isis DICOM Viewer)
  getDicomStudies: (search?: string) => request<DicomStudy[]>(`/dicom/studies${search ? `?search=${search}` : ''}`),
  getDicomStudy: (id: string) => request<DicomStudyDetail>(`/dicom/studies/${id}`),
  deleteDicomStudy: (id: string) => request<void>(`/dicom/studies/${id}`, { method: 'DELETE' }),
  getDicomSeriesInstances: (seriesId: string) => request<DicomInstance[]>(`/dicom/series/${seriesId}/instances`),
  uploadDicomFiles: async (files: File[]) => {
    const formData = new FormData();
    files.forEach(f => formData.append('files', f));
    const res = await fetch(`${API_BASE}/dicom/upload`, {
      method: 'POST',
      headers: { ...getAuthHeaders() },
      body: formData,
    });
    if (!res.ok) { const err = await res.json().catch(() => ({ error: 'Erro' })); throw new Error(err.error); }
    return res.json();
  },
  getDicomFileUrl: (instanceId: string) => `${API_BASE}/dicom/file/${instanceId}`,
  // Vivi (LLM assistant)
  viviChat: (message: string, history: Array<{ role: 'user' | 'assistant'; content: string }>) =>
    request<{ reply: string; source: string }>('/vivi/chat', {
      method: 'POST',
      body: JSON.stringify({ message, history }),
    }),

  getPacsSources: () => request<PacsSource[]>('/dicom/pacs/sources'),
  createPacsSource: (data: Partial<PacsSource>) => request<PacsSource>('/dicom/pacs/sources', { method: 'POST', body: JSON.stringify(data) }),
  deletePacsSource: (id: string) => request<void>(`/dicom/pacs/sources/${id}`, { method: 'DELETE' }),
};

// Types
export interface Patient {
  id: string; full_name: string; cpf: string; cns: string; birth_date: string; gender: string;
  phone: string; email: string; address_street: string; address_number: string; address_complement: string;
  address_neighborhood: string; address_city: string; address_state: string; address_zip: string;
  blood_type: string; allergies: string; notes: string; convenio: string; status: string;
  active: boolean; created_at: string; updated_at: string;
}

export interface PatientsResponse { data: Patient[]; total: number; page: number; limit: number; }

export interface Professional {
  id: string; full_name: string; cpf: string; professional_id: string; category: string;
  specialty: string; cnes: string; phone: string; email: string; schedule: string;
  consultations_month: number; rating: number; active: boolean;
  created_at: string; updated_at: string;
  birth_date?: string; crm_number?: string; crm_uf?: string;
}

export interface Appointment {
  id: string; patient_id: string; professional_id: string; date_time: string; duration_minutes: number;
  type: string; status: string; notes: string; patient_name: string; professional_name: string;
  specialty: string; created_at: string; is_first_free?: boolean;
  invite_new_patient?: boolean; patient_email?: string; patient_name_input?: string;
  unit_id?: string; room_id?: string; unit_name?: string; room_name?: string; color?: string;
  recurrence?: string; recurrence_until?: string; series_id?: string;
}

export interface AgendaMeta {
  types: Record<string, { label: string; duration: number; color: string }>;
  statuses: string[];
  units: Array<{ id: string; name: string; rooms: Array<{ id: string; name: string }> }>;
  calendar: { google: { enabled: boolean }; outlook: { enabled: boolean }; whatsapp: { enabled: boolean } };
}

export interface CalendarStatus {
  google: { enabled: boolean };
  outlook: { enabled: boolean };
  whatsapp: { enabled: boolean };
  connected: { google: boolean; outlook: boolean };
  professional_id: string | null;
}

export interface FilaItem {
  user_id: string; patient_id: string | null; full_name: string; email: string;
  level: 'amarelo' | 'vermelho'; top_axis: string | null; fictional: boolean;
  schedule_path: string;
  markers: Array<{ label: string; tau?: number; projecao_anos?: number | null; consumo?: number; fora_faixa?: boolean }>;
}

export interface FilaResponse {
  tagline: string; disclaimer: string; total: number; items: FilaItem[];
}

export interface DicomAnalysis {
  narrative?: string; summary_apoio?: string; imaging_note?: string; disclaimer?: string;
  error?: string | null; provider?: string | null; model?: string | null;
}

export interface MedicalRecord {
  id: string; patient_id: string; professional_id: string; appointment_id: string; date_time: string;
  chief_complaint: string; manchester_priority: string; systolic_bp: number; diastolic_bp: number;
  heart_rate: number; temperature: number; respiratory_rate: number; spo2: number; weight: number;
  height: number; icd10_code: string; icd10_description: string; diagnosis: string; conduct: string;
  notes: string; patient_name: string; professional_name: string; created_at: string;
}

export interface PrescriptionItem {
  id: string; medication_name: string; dosage: string; frequency: string; duration: string;
  route: string; instructions: string;
  active_ingredient?: string; anvisa_registration?: string; therapeutic_class?: string;
}

export interface AnvisaMedication {
  nome_produto: string; principio_ativo: string | null; classe_terapeutica: string | null;
  categoria_regulatoria: string | null; numero_registro: string | null;
  empresa_detentora: string | null; situacao_registro: string | null;
}

export interface Prescription {
  id: string; patient_id: string; professional_id: string; medical_record_id: string;
  date_time: string; status: string; notes: string; items: PrescriptionItem[];
  patient_name: string; professional_name: string; patient_cpf?: string; patient_cns?: string;
  professional_reg?: string; specialty?: string; created_at: string;
}

export interface CreatePrescriptionData {
  patient_id: string; professional_id: string; medical_record_id?: string; notes?: string;
  items: Omit<PrescriptionItem, 'id'>[];
}

export interface Exam {
  id: string; patient_id: string; professional_id: string; medical_record_id: string;
  loinc_code: string; exam_name: string; category: string; status: string; result: string;
  result_date: string; ai_analysis: string; notes: string; patient_name: string;
  professional_name: string; created_at: string; updated_at: string;
  has_file?: boolean; file_name?: string; file_type?: string;
}

export interface ExamUploadResult {
  success: boolean;
  exam: Exam;
  indicators_found: number;
  indicators: Array<{ name: string; value: number }>;
  ai_analysis: string;
  structured?: {
    results?: Array<{ exam: string; value: string | number; unit?: string; reference_range?: string; flag?: string; date?: string | null }>;
    disclaimer?: string;
    error?: string | null;
    provider?: string | null;
    model?: string | null;
    summary_apoio?: string;
    imaging_note?: string;
  } | null;
  error?: string | null;
  disclaimer?: string;
  comparative?: {
    trends: ExamTrend[];
    alerts: Array<{ label: string; value: number; unit: string; status: string; delta: number | null; direction: string; worsening: boolean }>;
    analysis: string | null;
  };
  notifications: { notified: boolean; alerts?: Array<{ label: string; value: number; unit: string; status: string }>; } | null;
}

export interface ExamTrend {
  name: string; label: string; unit: string; count: number;
  first_value: number; first_date: string;
  previous_value: number | null; current_value: number; current_date: string;
  delta: number | null; delta_pct: number | null;
  direction: 'subiu' | 'desceu' | 'estavel';
  worsening: boolean;
  current_status: string; previous_status: string | null;
  trend_metrics?: {
    active: boolean;
    tau: number;
    consumo: number;
    projecao_anos: number | null;
    fora_faixa?: boolean;
    eixo: string;
  };
}

export type TrendLevel = 'verde' | 'amarelo' | 'vermelho';

export interface TrendMarker {
  name: string; label: string; ativo: boolean;
  tau?: number; consumo?: number; projecao_anos?: number | null;
  fora_faixa?: boolean;
}

export interface TrendAxis {
  nivel: TrendLevel;
  concord_count: number;
  proj_min_anos: number | null;
  consumo_max: number;
  eixo_score: number;
  any_out_of_range?: boolean;
  markers: TrendMarker[];
}

export interface TrendDecision {
  level: TrendLevel;
  top_axis: string | null;
  axes: Record<string, TrendAxis>;
  markers: Record<string, TrendMarker & { eixo: string; direcao: string; n: number }>;
}

export interface AnalysisMeta {
  provider: string | null;
  model: string | null;
  generated_at: string | null;
  mode: 'stored' | 'live';
}

export interface ExamComparative {
  trends: ExamTrend[];
  alerts: Array<{ label: string; value: number; unit: string; status: string; delta: number | null; direction: string; worsening: boolean }>;
  history?: Record<string, Array<{ value: number; unit: string; recorded_at: string }>>;
  analysis?: string | null;
  analysis_meta?: AnalysisMeta | null;
  score?: { score: number; label: string; tone: string; priorityCount: number; trendLevel?: TrendLevel };
  trend_decision?: TrendDecision | null;
  teleconsult_suggested?: boolean;
}

export interface ExamBatchResult {
  success: boolean;
  files_processed: number;
  exams: Array<{ file_name: string; indicators_found?: number; ai_analysis?: string; error?: string }>;
  total_indicators: number;
  comparative: {
    trends: ExamTrend[];
    alerts: ExamComparative['alerts'];
    analysis: string | null;
    trend_decision?: TrendDecision | null;
  };
  notifications: {
    notified: boolean;
    reason?: string;
    alerts?: ExamComparative['alerts'];
    emailsSent?: { patient: { success: boolean }; professionals: Array<{ name: string; success: boolean }> };
  } | null;
}

export interface EHREntry {
  id: string; patient_id: string; entry_type: string; title: string; description: string;
  metadata: Record<string, string>; created_at: string;
}

export interface TriageRecord {
  id: string; patient_id: string; manchester_color: string; symptoms: string; ai_assessment: string;
  priority_score: number; wait_time_minutes: number; status: string; patient_name: string;
  birth_date: string; gender: string; created_at: string; updated_at: string;
}

export interface RiskPrediction {
  id: string; patient_id: string; cardiovascular_risk: number; diabetes_risk: number;
  hypertension_risk: number; renal_risk: number; recommendations: string; prediction_date: string;
}

export interface HealthAlert {
  id: string; patient_user_id: string; indicator_name: string; value: number;
  threshold: number; severity: string; created_at: string; read_by_patient: boolean;
  read_by_professional: boolean; patient_name?: string;
}

export interface DashboardData {
  kpis: { totalPatients: number; totalProfessionals: number; appointmentsToday: number; triageQueue: number; satisfaction: number; };
  upcomingAppointments: Appointment[];
  specialtyStats: { specialty: string; count: number; }[];
  manchesterStats: { manchester_color: string; count: number; }[];
  weeklyStats: { day: string; count: number; }[];
  healthAlerts: { total: number; unread: number; recent: HealthAlert[]; };
  personalStats: { totalConsultations: number; lastConsultation: string | null; };
  dependentes?: Array<{ name: string; cpf?: string; }>;
}

export interface Coupon {
  id: string; code: string; campaign: string; discount: string; redemptions: number;
  max_redemptions: number; valid_until: string; status: string; created_at: string; updated_at: string;
}

export interface DicomStudy {
  id: string; study_instance_uid: string; patient_name: string; patient_id: string;
  patient_birth_date: string; patient_sex: string; study_date: string; study_time: string;
  study_description: string; accession_number: string; modality: string;
  num_series: number; num_instances: number; created_at: string;
}

export interface DicomSeries {
  id: string; study_id: string; series_instance_uid: string; series_number: string;
  series_description: string; modality: string; num_instances: number; created_at: string;
}

export interface DicomInstance {
  id: string; series_id: string; sop_instance_uid: string; instance_number: string;
  file_path: string; rows: number; columns: number; bits_allocated: number; bits_stored: number;
  pixel_spacing: string; slice_thickness: string; window_center: string; window_width: string;
  rescale_intercept: string; rescale_slope: string; photometric_interpretation: string;
  transfer_syntax_uid: string; created_at: string;
}

export interface DicomStudyDetail extends DicomStudy {
  series: DicomSeries[];
  instances: DicomInstance[];
}

export interface PacsSource {
  id: string; name: string; ae_title: string; host: string; port: number;
  protocol: string; description: string; active: boolean; created_at: string;
}
