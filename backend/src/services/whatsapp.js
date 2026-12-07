// WhatsApp da clínica (WhatsApp Business da CrossGeo, +55 31 93618-7882).
// Só mensagens disparadas por ação real da clínica, sempre com template aprovado
// pela Meta (categoria UTILITY, pt_BR).
//
// WHATSAPP_ENABLED:
//   'auto'  -> envia somente se o template estiver APPROVED na Meta (status consultado
//              na Graph API e guardado por 30 min). Liga sozinho quando a Meta aprovar.
//   'true'  -> envia sem consultar o status.
//   outro   -> desligado.
// Transporte (o primeiro configurado vence):
//   1) Cloud API direta: WHATSAPP_ACCESS_TOKEN + WHATSAPP_PHONE_NUMBER_ID (+ WHATSAPP_WABA_ID p/ status)
//   2) wa-bridge: WA_BRIDGE_URL (ou WHATSAPP_BRIDGE_URL) + BRIDGE_API_KEY
//      POST {url}/send, header x-api-key, JSON {to, template, language, params, pause_bot_hours: 72}
//      (pausa o atendente da CrossGeo para o contato, para o paciente não cair no bot de vendas).
//      Sem token da Graph, o status vem da própria Meta: template não aprovado é recusado
//      (erro 132001 etc.), nada é entregue, e o template fica marcado como não aprovado por 1 h.
//      WHATSAPP_APPROVED_TEMPLATES (lista separada por vírgula) força a lista de aprovados.
//   3) webhook legado: WHATSAPP_WEBHOOK_URL (+ WHATSAPP_WEBHOOK_TOKEN), recebe o evento bruto.
// Nunca registra token nem telefone completo em log.
const pool = require('../config/database');

const GRAPH = process.env.WHATSAPP_GRAPH_URL || 'https://graph.facebook.com/v21.0';
const LANG = 'pt_BR';
const TEMPLATES = {
  confirmacao: 'vivas_confirmacao_consulta',
  lembrete: 'vivas_lembrete_consulta',
  retorno: 'vivas_convite_retorno',
  autoagendamento: 'vivas_autoagendamento_confirmado',
  teleconsulta: 'vivas_link_teleconsulta',
};
const statusCache = new Map();

function mode() {
  const v = String(process.env.WHATSAPP_ENABLED || '').toLowerCase();
  return v === 'true' || v === 'auto' ? v : 'off';
}
function bridgeUrl() {
  const u = (process.env.WA_BRIDGE_URL || process.env.WHATSAPP_BRIDGE_URL || '').trim().replace(/\/+$/, '');
  if (!u) return '';
  return /\/send$/.test(u) ? u : `${u}/send`;
}
function transport() {
  if (process.env.WHATSAPP_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID) return 'cloud';
  if (bridgeUrl() && process.env.BRIDGE_API_KEY) return 'bridge';
  if (process.env.WHATSAPP_WEBHOOK_URL) return 'webhook';
  return null;
}
function baseUrl() { return (process.env.FRONTEND_URL || process.env.APP_BASE_URL || 'https://vivas.digital').replace(/\/+$/, ''); }

// Telefone brasileiro -> E.164 sem '+'. Retorna null se não parecer válido.
function normalizePhone(raw) {
  let d = String(raw || '').replace(/\D/g, '');
  if (!d) return null;
  if (d.startsWith('0')) d = d.replace(/^0+/, '');
  if (d.length === 10 || d.length === 11) d = `55${d}`;
  if (!/^55\d{10,11}$/.test(d)) return null;
  return d;
}
const mask = (p) => (p ? `${p.slice(0, 4)}****${p.slice(-2)}` : '');

async function timedFetch(url, opts, ms = Number(process.env.WHATSAPP_TIMEOUT_MS || 8000)) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try { return await fetch(url, { ...opts, signal: controller.signal }); } finally { clearTimeout(timer); }
}

const NOT_APPROVED_TTL = 60 * 60 * 1000;
function approvedList() {
  return String(process.env.WHATSAPP_APPROVED_TEMPLATES || '').split(',').map(x => x.trim()).filter(Boolean);
}
async function templateStatus(name) {
  const list = approvedList();
  if (list.includes(name) || list.includes('all')) return 'APPROVED';
  const cached = statusCache.get(name);
  if (cached && Date.now() - cached.at < (cached.ttl || 30 * 60 * 1000)) return cached.status;
  if (!process.env.WHATSAPP_ACCESS_TOKEN || !process.env.WHATSAPP_WABA_ID) return 'UNKNOWN';
  try {
    const url = `${GRAPH}/${process.env.WHATSAPP_WABA_ID}/message_templates?name=${encodeURIComponent(name)}&fields=name,status,language`;
    const res = await timedFetch(url, { headers: { Authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN}` } });
    const data = await res.json().catch(() => ({}));
    const t = (data.data || []).find(x => x.name === name && x.language === LANG);
    const status = t ? t.status : 'NOT_FOUND';
    statusCache.set(name, { status, at: Date.now() });
    return status;
  } catch {
    return 'UNKNOWN';
  }
}

async function sendTemplate(key, phone, params) {
  const m = mode();
  if (m === 'off') return { enabled: false, sent: false };
  const name = TEMPLATES[key];
  const to = normalizePhone(phone);
  if (!name) return { enabled: true, sent: false, reason: 'template desconhecido' };
  if (!to) return { enabled: true, sent: false, reason: 'telefone ausente ou inválido' };
  const t = transport();
  if (!t) return { enabled: true, sent: false, reason: 'transporte não configurado' };
  if (m === 'auto') {
    const st = await templateStatus(name);
    // Cloud: só envia com APPROVED confirmado na Graph API.
    // Bridge: UNKNOWN segue para a Meta, que recusa template não aprovado sem entregar nada.
    if (st !== 'APPROVED' && !(t === 'bridge' && st === 'UNKNOWN')) return { enabled: true, sent: false, reason: `template ${name} ${st}` };
  }
  const textParams = params.map(p => String(p ?? '').replace(/[\n\t]+/g, ' ').replace(/ {4,}/g, '   ').slice(0, 300) || '-');
  try {
    let res;
    if (t === 'cloud') {
      res = await timedFetch(`${GRAPH}/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN}` },
        body: JSON.stringify({
          messaging_product: 'whatsapp', to, type: 'template',
          template: { name, language: { code: LANG }, components: [{ type: 'body', parameters: textParams.map(text => ({ type: 'text', text })) }] },
        }),
      });
    } else if (t === 'bridge') {
      res = await timedFetch(bridgeUrl(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': process.env.BRIDGE_API_KEY },
        body: JSON.stringify({ to, template: name, language: LANG, params: textParams, pause_bot_hours: Number(process.env.WHATSAPP_PAUSE_BOT_HOURS || 72) }),
      }, Number(process.env.WHATSAPP_TIMEOUT_MS || 15000));
    } else {
      const headers = { 'Content-Type': 'application/json' };
      if (process.env.WHATSAPP_WEBHOOK_TOKEN) headers.Authorization = `Bearer ${process.env.WHATSAPP_WEBHOOK_TOKEN}`;
      res = await timedFetch(process.env.WHATSAPP_WEBHOOK_URL, { method: 'POST', headers, body: JSON.stringify({ event: key, template: name, to, params: textParams, source: 'vivas' }) });
    }
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      // Template inexistente/não aprovado/pausado na Meta: não tenta de novo por 1 h.
      if (/13200[0-9]|132015|132016|template name does not exist|not approved|paused|disabled/i.test(body)) {
        statusCache.set(name, { status: 'NOT_APPROVED', at: Date.now(), ttl: NOT_APPROVED_TTL });
      }
      console.warn(`[whatsapp] ${name} para ${mask(to)} falhou: HTTP ${res.status} ${body.replace(/\d{10,13}/g, '[tel]').slice(0, 160)}`);
      return { enabled: true, sent: false, status: res.status };
    }
    let messageId = null;
    try { messageId = (await res.json())?.messages?.[0]?.id || null; } catch { /* resposta sem JSON */ }
    statusCache.set(name, { status: 'APPROVED', at: Date.now(), ttl: 6 * 60 * 60 * 1000 });
    console.log(`[whatsapp] ${name} enviado para ${mask(to)}`);
    return { enabled: true, sent: true, template: name, message_id: messageId };
  } catch (err) {
    return { enabled: true, sent: false, reason: err.message };
  }
}

const fmtWhen = (d) => new Date(d).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(',', ' às');
const firstName = (n) => String(n || '').trim().split(/\s+/)[0] || 'paciente';

async function appointmentContext(appointmentId) {
  const r = await pool.query(
    `SELECT to_char(a.date_time, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS when_iso, a.type, a.status, a.patient_id,
            p.full_name AS patient_name, p.phone, pr.full_name AS professional_name
     FROM appointments a LEFT JOIN patients p ON p.id = a.patient_id LEFT JOIN professionals pr ON pr.id = a.professional_id
     WHERE a.id = $1`,
    [appointmentId]
  );
  return r.rows[0] || null;
}

// Gancho usado pelas rotas de agenda. Mantém a assinatura antiga.
async function notifyAppointment(event, payload = {}) {
  if (mode() === 'off') return { enabled: false, sent: false };
  try {
    const ctx = payload.appointment_id ? await appointmentContext(payload.appointment_id) : null;
    if (!ctx || !ctx.patient_id || ctx.status === 'cancelado') return { enabled: true, sent: false, reason: 'sem paciente' };
    const phone = payload.phone || ctx.phone;
    const when = fmtWhen(ctx.when_iso);
    const prof = ctx.professional_name || 'seu profissional';
    const name = firstName(payload.patient_name || ctx.patient_name);
    if (event === 'appointment.booked_online') {
      const typeLabel = { consulta: 'Consulta', primeira_vez: 'Primeira consulta', telemedicina: 'Teleconsulta' }[ctx.type] || 'Consulta';
      return sendTemplate('autoagendamento', phone, [name, typeLabel, prof, when]);
    }
    if (ctx.type === 'telemedicina') {
      return sendTemplate('teleconsulta', phone, [name, prof, when, `${baseUrl()}/teleconsulta?consulta=${payload.appointment_id}`]);
    }
    if (ctx.type === 'bloqueio') return { enabled: true, sent: false };
    return sendTemplate('confirmacao', phone, [name, prof, when, `${baseUrl()}/agendamentos`]);
  } catch (err) {
    return { enabled: true, sent: false, reason: err.message };
  }
}

// Lembrete 24h antes: varre a agenda e marca reminder_sent_at para não repetir.
async function runReminderSweep() {
  if (mode() === 'off' || !transport()) return { skipped: true };
  await pool.query('ALTER TABLE appointments ADD COLUMN IF NOT EXISTS whatsapp_reminder_at TIMESTAMP');
  const due = await pool.query(
    `SELECT id FROM appointments
     WHERE status IN ('agendado', 'confirmado') AND type <> 'bloqueio' AND patient_id IS NOT NULL
       AND whatsapp_reminder_at IS NULL
       AND date_time BETWEEN (NOW() AT TIME ZONE 'UTC') + INTERVAL '23 hours' AND (NOW() AT TIME ZONE 'UTC') + INTERVAL '25 hours'
     LIMIT 50`
  );
  let sent = 0;
  for (const row of due.rows) {
    const ctx = await appointmentContext(row.id);
    if (!ctx) continue;
    const link = ctx.type === 'telemedicina' ? `${baseUrl()}/teleconsulta?consulta=${row.id}` : `${baseUrl()}/agendamentos`;
    const out = await sendTemplate('lembrete', ctx.phone, [firstName(ctx.patient_name), ctx.professional_name || 'seu profissional', fmtWhen(ctx.when_iso), link]);
    if (out.sent || out.reason === 'telefone ausente ou inválido') {
      await pool.query('UPDATE appointments SET whatsapp_reminder_at = NOW() WHERE id = $1', [row.id]);
      if (out.sent) sent++;
    } else if (out.reason && out.reason.startsWith('template')) {
      break; // template ainda não aprovado: tenta de novo na próxima varredura
    }
  }
  return { checked: due.rowCount, sent };
}

async function status() {
  const out = { mode: mode(), transport: transport(), templates: {} };
  for (const [k, name] of Object.entries(TEMPLATES)) out.templates[k] = { name, status: await templateStatus(name) };
  return out;
}

module.exports = { notifyAppointment, sendTemplate, runReminderSweep, status, normalizePhone, TEMPLATES, fmtWhen, firstName };
