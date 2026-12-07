// PDFs simples (atestado, pedido de exame, exportação LGPD) com pdf-lib.
// Não é assinatura digital: o rodapé diz que a validade depende da assinatura
// do profissional (manuscrita ou ICP-Brasil feita fora do VivaS).
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');

const WINE = rgb(0.43, 0.12, 0.18);
const GRAY = rgb(0.35, 0.35, 0.35);

// Helvetica padrão usa WinAnsi: troca o que não cabe nessa codificação.
function safe(text) {
  return String(text ?? '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2265/g, '>=').replace(/\u2264/g, '<=')
    .replace(/\t/g, '  ')
    .replace(/[^\x0A\x20-\x7E\u00A0-\u00FF]/g, '');
}

function wrap(text, font, size, maxWidth) {
  const lines = [];
  for (const para of safe(text).split('\n')) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) { lines.push(''); continue; }
    let line = '';
    for (const w of words) {
      const candidate = line ? `${line} ${w}` : w;
      if (font.widthOfTextAtSize(candidate, size) <= maxWidth) line = candidate;
      else {
        if (line) lines.push(line);
        let chunk = w;
        while (font.widthOfTextAtSize(chunk, size) > maxWidth && chunk.length > 1) {
          let cut = chunk.length - 1;
          while (cut > 1 && font.widthOfTextAtSize(chunk.slice(0, cut), size) > maxWidth) cut--;
          lines.push(chunk.slice(0, cut));
          chunk = chunk.slice(cut);
        }
        line = chunk;
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}

async function createWriter() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const margin = 56;
  let page = doc.addPage([595.28, 841.89]);
  let y = page.getHeight() - margin;
  const width = page.getWidth() - margin * 2;

  const ensure = (h) => {
    if (y - h < margin + 30) { page = doc.addPage([595.28, 841.89]); y = page.getHeight() - margin; }
  };
  const text = (t, { size = 11, isBold = false, color = rgb(0, 0, 0), gap = 4 } = {}) => {
    const f = isBold ? bold : font;
    for (const line of wrap(t, f, size, width)) {
      ensure(size + gap);
      page.drawText(line, { x: margin, y: y - size, size, font: f, color });
      y -= size + gap;
    }
  };
  const space = (h = 10) => { y -= h; };
  const rule = () => {
    ensure(12);
    page.drawLine({ start: { x: margin, y: y - 4 }, end: { x: margin + width, y: y - 4 }, thickness: 0.6, color: GRAY });
    y -= 12;
  };
  return { doc, text, space, rule, get y() { return y; } };
}

// Datas sem hora (DATE do Postgres ou 'YYYY-MM-DD') não podem mudar de dia pelo fuso.
function fmtDateOnly(d) {
  if (!d) return '';
  const iso = d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10);
  const [y, m, day] = iso.split('-');
  return `${day}/${m}/${y}`;
}

function fmtDate(d) {
  const date = d ? new Date(d) : new Date();
  return date.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
}

async function buildClinicalDocumentPdf({ kind, title, patient, professional, content, createdAt }) {
  const w = await createWriter();
  w.text('VivaS Saúde Inteligente', { size: 10, color: WINE, isBold: true });
  w.space(6);
  w.text(title, { size: 18, isBold: true });
  w.rule();
  w.text(`Paciente: ${patient.full_name}`, { isBold: true });
  if (patient.birth_date && !/^(auto|pub|inv)-/.test(String(patient.cpf || ''))) {
    w.text(`Data de nascimento: ${fmtDateOnly(patient.birth_date)}`, { size: 10, color: GRAY });
  }
  w.space(10);

  if (kind === 'atestado') {
    const days = Number(content.days) || 0;
    const base = content.text && String(content.text).trim()
      ? String(content.text).trim()
      : `Atesto, para os devidos fins, que o(a) paciente acima foi atendido(a) nesta data${days > 0 ? ` e necessita de afastamento de suas atividades por ${days} dia(s), a partir de ${content.start_date ? fmtDateOnly(content.start_date) : fmtDate(createdAt)}` : ''}.`;
    w.text(base, { size: 12, gap: 6 });
    if (content.cid) { w.space(6); w.text(`CID-10: ${content.cid} (informado com autorização do paciente)`, { size: 11 }); }
    if (content.purpose) { w.space(6); w.text(`Finalidade: ${content.purpose}`, { size: 11 }); }
  } else if (kind === 'pedido_exame') {
    w.text('Solicito os seguintes exames:', { size: 12, isBold: true });
    w.space(4);
    (content.exams || []).forEach((e, i) => {
      w.text(`${i + 1}. ${e.name}${e.code ? ` (${e.code})` : ''}`, { size: 12 });
    });
    if (content.indication) { w.space(8); w.text(`Indicação clínica: ${content.indication}`, { size: 11 }); }
    if (content.notes) { w.space(4); w.text(`Observações: ${content.notes}`, { size: 11 }); }
  } else {
    w.text(String(content.text || ''), { size: 12 });
  }

  w.space(40);
  w.text(`Local e data: ${content.city ? `${content.city}, ` : ''}${fmtDate(createdAt)}`, { size: 11 });
  w.space(40);
  w.text('_______________________________________________', { size: 11 });
  w.text(professional.name || 'Profissional responsável', { isBold: true });
  const council = [professional.council_type || 'CRM', professional.council_number, professional.council_uf].filter(Boolean);
  if (professional.council_number) w.text(council.join(' '), { size: 10 });
  if (professional.specialty) w.text(professional.specialty, { size: 10, color: GRAY });
  w.space(24);
  w.text('Documento gerado no VivaS. Sem assinatura digital ICP-Brasil: a validade depende da assinatura do profissional responsável.', { size: 8, color: GRAY });
  return Buffer.from(await w.doc.save());
}

async function buildDataExportPdf(data) {
  const w = await createWriter();
  w.text('VivaS Saúde Inteligente', { size: 10, color: WINE, isBold: true });
  w.text('Meus dados (LGPD, art. 18)', { size: 18, isBold: true });
  w.text(`Gerado em ${new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}`, { size: 9, color: GRAY });
  w.rule();
  const p = data.patient || {};
  w.text('Cadastro', { size: 13, isBold: true, color: WINE });
  for (const [k, v] of Object.entries(p)) {
    if (v === null || v === '' || ['id', 'user_id'].includes(k)) continue;
    w.text(`${k}: ${v instanceof Date ? v.toISOString() : v}`, { size: 9 });
  }
  const section = (titleText, rows, fmt) => {
    w.space(8);
    w.text(`${titleText} (${rows.length})`, { size: 13, isBold: true, color: WINE });
    if (!rows.length) w.text('Nenhum registro.', { size: 9, color: GRAY });
    rows.forEach(r => w.text(fmt(r), { size: 9 }));
  };
  const d = (x) => (x ? new Date(x).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '');
  section('Agendamentos', data.appointments || [], a => `${d(a.date_time)} | ${a.type} | ${a.status} | ${a.professional_name || ''}`);
  section('Atendimentos', data.medical_records || [], m => `${d(m.date_time)} | ${m.chief_complaint || ''} | ${m.diagnosis || ''} | ${m.conduct || ''}`);
  section('Evoluções clínicas', data.evolutions || [], e => `${d(e.created_at)} | ${e.specialty} | ${Object.entries(e.fields || {}).map(([k, v]) => `${k}: ${v}`).join('; ')}`);
  section('Exames', data.exams || [], e => `${d(e.created_at)} | ${e.exam_name} | ${e.status} | ${e.result ? String(e.result).slice(0, 300) : ''}`);
  section('Indicadores de saúde', data.health_indicators || [], h => `${d(h.recorded_at)} | ${h.indicator_name}: ${h.value} ${h.unit || ''}`);
  section('Prescrições', data.prescriptions || [], p2 => `${d(p2.date_time || p2.created_at)} | ${(p2.items || []).map(i => `${i.medication_name} ${i.dosage || ''}`).join(', ')}`);
  section('Documentos clínicos', data.documents || [], c => `${d(c.created_at)} | ${c.title} | ${c.professional_name || ''}`);
  section('Escalas (PHQ-9 / GAD-7)', data.mental_scales || [], s => `${d(s.applied_at)} | ${s.scale.toUpperCase()} | pontuação ${s.score} | ${s.severity}`);
  section('Sessões de psicologia (datas)', data.mental_sessions || [], s => `${d(s.session_date)}`);
  section('Pedidos LGPD', data.lgpd_requests || [], r => `${d(r.created_at)} | ${r.request_type} | ${r.status}`);
  w.space(12);
  w.text('As anotações privativas do psicólogo não entram nesta exportação automática. Peça acesso a elas pelo formulário de direitos do titular.', { size: 8, color: GRAY });
  return Buffer.from(await w.doc.save());
}

module.exports = { buildClinicalDocumentPdf, buildDataExportPdf, safe };
