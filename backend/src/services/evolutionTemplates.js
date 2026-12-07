// Modelos de evolução clínica por especialidade. Cada campo vira uma chave em
// clinical_evolutions.fields e é auditado individualmente.
const T = (key, label, type = 'textarea', extra = {}) => ({ key, label, type, ...extra });

const COMMON_VITALS = [
  T('pa', 'Pressão arterial (mmHg)', 'text', { placeholder: '120/80' }),
  T('fc', 'Frequência cardíaca (bpm)', 'text'),
  T('peso', 'Peso (kg)', 'text'),
];

const TEMPLATES = {
  clinica_geral: {
    label: 'Clínica geral',
    fields: [
      T('queixa', 'Queixa principal', 'textarea', { required: true }),
      T('hda', 'História da doença atual'),
      ...COMMON_VITALS,
      T('exame_fisico', 'Exame físico'),
      T('hipotese', 'Hipótese diagnóstica / CID-10', 'text'),
      T('conduta', 'Conduta', 'textarea', { required: true }),
      T('retorno', 'Retorno', 'text', { placeholder: 'ex.: 30 dias' }),
    ],
  },
  cardiologia: {
    label: 'Cardiologia',
    fields: [
      T('queixa', 'Queixa principal', 'textarea', { required: true }),
      T('sintomas_cv', 'Dor torácica, dispneia, palpitações, síncope'),
      ...COMMON_VITALS,
      T('ausculta', 'Ausculta cardíaca e pulmonar'),
      T('fatores_risco', 'Fatores de risco (HAS, DM, dislipidemia, tabagismo, história familiar)'),
      T('exames_cv', 'ECG / ecocardiograma / MAPA / teste ergométrico'),
      T('hipotese', 'Hipótese diagnóstica / CID-10', 'text'),
      T('conduta', 'Conduta', 'textarea', { required: true }),
      T('retorno', 'Retorno', 'text'),
    ],
  },
  endocrinologia: {
    label: 'Endocrinologia',
    fields: [
      T('queixa', 'Queixa principal', 'textarea', { required: true }),
      ...COMMON_VITALS,
      T('altura', 'Altura (m)', 'text'),
      T('circ_abdominal', 'Circunferência abdominal (cm)', 'text'),
      T('controle_glicemico', 'Controle glicêmico (glicemias, HbA1c)'),
      T('tireoide', 'Tireoide (exame, TSH/T4L)'),
      T('medicacoes', 'Medicações em uso e adesão'),
      T('hipotese', 'Hipótese diagnóstica / CID-10', 'text'),
      T('conduta', 'Conduta', 'textarea', { required: true }),
      T('retorno', 'Retorno', 'text'),
    ],
  },
  pediatria: {
    label: 'Pediatria',
    fields: [
      T('acompanhante', 'Acompanhante / informante', 'text'),
      T('queixa', 'Queixa principal', 'textarea', { required: true }),
      T('peso', 'Peso (kg)', 'text'),
      T('estatura', 'Estatura (cm)', 'text'),
      T('perimetro_cefalico', 'Perímetro cefálico (cm)', 'text'),
      T('desenvolvimento', 'Desenvolvimento neuropsicomotor'),
      T('alimentacao', 'Alimentação'),
      T('vacinas', 'Situação vacinal'),
      T('exame_fisico', 'Exame físico'),
      T('hipotese', 'Hipótese diagnóstica / CID-10', 'text'),
      T('conduta', 'Conduta e orientações', 'textarea', { required: true }),
      T('retorno', 'Retorno', 'text'),
    ],
  },
  ginecologia: {
    label: 'Ginecologia e obstetrícia',
    fields: [
      T('queixa', 'Queixa principal', 'textarea', { required: true }),
      T('dum', 'Data da última menstruação (DUM)', 'text'),
      T('ciclo', 'Ciclo menstrual'),
      T('gpa', 'Gestações / partos / abortos (G P A)', 'text'),
      T('contracepcao', 'Método contraceptivo', 'text'),
      T('preventivo', 'Último preventivo / mamografia'),
      ...COMMON_VITALS,
      T('exame_gineco', 'Exame ginecológico / mamas'),
      T('hipotese', 'Hipótese diagnóstica / CID-10', 'text'),
      T('conduta', 'Conduta', 'textarea', { required: true }),
      T('retorno', 'Retorno', 'text'),
    ],
  },
  psicologia: {
    label: 'Psicologia',
    fields: [
      T('demanda', 'Demanda / motivo do atendimento', 'textarea', { required: true }),
      T('estado_mental', 'Observações do estado emocional'),
      T('intervencoes', 'Intervenções realizadas'),
      T('evolucao', 'Evolução no processo terapêutico', 'textarea', { required: true }),
      T('encaminhamentos', 'Encaminhamentos'),
      T('proxima_sessao', 'Próxima sessão', 'text'),
    ],
  },
  psiquiatria: {
    label: 'Psiquiatria',
    fields: [
      T('queixa', 'Queixa principal', 'textarea', { required: true }),
      T('exame_psiquico', 'Exame do estado mental'),
      T('risco', 'Avaliação de risco (auto/heteroagressividade)'),
      T('sono_apetite', 'Sono e apetite'),
      T('medicacoes', 'Psicofármacos em uso, adesão e efeitos adversos'),
      T('hipotese', 'Hipótese diagnóstica / CID-10', 'text'),
      T('conduta', 'Conduta', 'textarea', { required: true }),
      T('retorno', 'Retorno', 'text'),
    ],
  },
};

function getTemplate(key) {
  return TEMPLATES[key] || null;
}

function listTemplates() {
  return Object.entries(TEMPLATES).map(([key, t]) => ({ key, label: t.label, fields: t.fields }));
}

// Keep only the template's keys, as trimmed strings (max 8000 chars each).
function sanitizeFields(templateKey, input) {
  const tpl = getTemplate(templateKey);
  if (!tpl) return null;
  const out = {};
  for (const f of tpl.fields) {
    const raw = input && input[f.key];
    if (raw === undefined || raw === null) continue;
    const v = String(raw).trim().slice(0, 8000);
    if (v) out[f.key] = v;
  }
  return out;
}

function missingRequired(templateKey, fields) {
  const tpl = getTemplate(templateKey);
  if (!tpl) return [];
  return tpl.fields.filter(f => f.required && !fields[f.key]).map(f => f.label);
}

module.exports = { TEMPLATES, getTemplate, listTemplates, sanitizeFields, missingRequired };
