// Memed Sinapse Prescrição.
// Paths below are the ones published in doc.memed.com.br and in the public
// help article "Cadastrar um usuário médico" (POST .../sinapse-prescricao/usuarios).
// The official script sample uses the placeholder {MEMED_SCRIPT_URL}; the real
// URL stays in MEMED_SCRIPT_URL and is not guessed here.
// The prescriber token is not static: it is read again on each request.

const PRESCRIBER_ROLES = ['medico'];

function enabled() {
  return String(process.env.MEMED_ENABLED || '').toLowerCase() === 'true'
    && !!process.env.MEMED_API_KEY
    && !!process.env.MEMED_SECRET_KEY;
}

function baseUrl() {
  if (process.env.MEMED_API_BASE_URL) return process.env.MEMED_API_BASE_URL.replace(/\/$/, '');
  return (process.env.MEMED_ENV || 'sandbox').toLowerCase() === 'production'
    ? 'https://api.memed.com.br'
    : 'https://integrations.api.memed.com.br';
}

function scriptUrl() {
  return process.env.MEMED_SCRIPT_URL || '';
}

function status() {
  return {
    enabled: enabled(),
    env: (process.env.MEMED_ENV || 'sandbox').toLowerCase(),
    script_configured: !!scriptUrl(),
    // ICP-Brasil inside Memed is the doctor's own certificate flow (cloud or A1/A3)
    // opened by the Memed module. VivaS does not replace that screen.
    icp_inside_memed: true,
  };
}

function digits(value) {
  return String(value || '').replace(/\D/g, '');
}

function formatBirth(value) {
  if (!value) return '';
  const raw = String(value).slice(0, 10);
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(raw)) return raw;
  return '';
}

function splitName(fullName) {
  const parts = String(fullName || '').trim().split(/\s+/).filter(Boolean);
  return { nome: parts[0] || 'Medico', sobrenome: parts.slice(1).join(' ') || parts[0] || 'VivaS' };
}

// Body shape from the public "cadastrar um usuário médico" example.
function buildCreateBody(profile) {
  const { nome, sobrenome } = splitName(profile.full_name);
  return {
    data: {
      type: 'usuarios',
      attributes: {
        external_id: String(profile.external_id),
        nome,
        sobrenome,
        data_nascimento: formatBirth(profile.birth_date),
        cpf: digits(profile.cpf),
        email: profile.email || '',
        uf: String(profile.crm_uf || '').toUpperCase(),
        crm: digits(profile.crm_number || profile.crm),
      },
    },
  };
}

function credentialQuery() {
  const params = new URLSearchParams({
    'api-key': process.env.MEMED_API_KEY,
    'secret-key': process.env.MEMED_SECRET_KEY,
  });
  return params.toString();
}

async function memedFetch(path, options = {}) {
  const url = `${baseUrl()}${path}${path.includes('?') ? '&' : '?'}${credentialQuery()}`;
  const res = await fetch(url, {
    ...options,
    headers: {
      Accept: 'application/vnd.api+json',
      'Content-Type': 'application/json',
      'Cache-Control': 'no-cache',
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  return { status: res.status, json, text: text.slice(0, 300) };
}

function tokenFrom(json) {
  return json?.data?.attributes?.token || json?.data?.token || null;
}

async function fetchPrescriber(externalId) {
  return memedFetch(`/v1/sinapse-prescricao/usuarios/${encodeURIComponent(externalId)}`);
}

async function createPrescriber(profile) {
  return memedFetch('/v1/sinapse-prescricao/usuarios', {
    method: 'POST',
    body: JSON.stringify(buildCreateBody(profile)),
  });
}

async function syncPrescriber(profile) {
  if (!enabled()) {
    const err = new Error('Memed desligada. Defina MEMED_ENABLED, MEMED_API_KEY e MEMED_SECRET_KEY.');
    err.status = 400;
    throw err;
  }
  const missing = [];
  if (!profile.full_name) missing.push('nome');
  if (!digits(profile.cpf)) missing.push('CPF');
  if (!digits(profile.crm_number || profile.crm)) missing.push('CRM');
  if (!profile.crm_uf) missing.push('UF do CRM');
  if (!formatBirth(profile.birth_date)) missing.push('data de nascimento');
  if (missing.length) {
    const err = new Error(`Perfil do prescritor incompleto: ${missing.join(', ')}.`);
    err.status = 400;
    throw err;
  }
  const found = await fetchPrescriber(profile.external_id);
  if (found.status >= 200 && found.status < 300 && tokenFrom(found.json)) {
    return { created: false, token: tokenFrom(found.json), memed_id: found.json?.data?.id || null };
  }
  const created = await createPrescriber(profile);
  if (created.status < 200 || created.status >= 300 || !tokenFrom(created.json)) {
    const err = new Error('A Memed não cadastrou o prescritor.');
    err.status = 502;
    throw err;
  }
  return { created: true, token: tokenFrom(created.json), memed_id: created.json?.data?.id || null };
}

async function prescriptionFiles(memedId, token) {
  const pdf = await memedFetch(`/v1/prescricoes/${encodeURIComponent(memedId)}/url-document/full?token=${encodeURIComponent(token)}`.replace('?token', '?token'));
  // credentialQuery is appended by memedFetch with & or ?. The path already has ?token.
  // memedFetch adds &credential because path includes ?. Good.
  const link = await memedFetch(`/v1/prescricoes/${encodeURIComponent(memedId)}/get-digital-prescription-link?token=${encodeURIComponent(token)}`);
  return {
    pdf_url: pdf.json?.data?.attributes?.url || pdf.json?.url || pdf.json?.link || null,
    link: link.json?.data?.attributes?.link || link.json?.link || null,
    unlock_code: link.json?.data?.attributes?.codigo_desbloqueio || link.json?.codigo_desbloqueio || null,
  };
}

module.exports = {
  PRESCRIBER_ROLES,
  enabled,
  baseUrl,
  scriptUrl,
  status,
  buildCreateBody,
  digits,
  formatBirth,
  syncPrescriber,
  prescriptionFiles,
  tokenFrom,
};
