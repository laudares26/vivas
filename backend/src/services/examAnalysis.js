// Structured lab and imaging analysis.
// Output is clinical decision support ("apoio"), never a diagnosis or a prescription.
// Numeric rows feed the longitudinal series. A local extractor always runs so a
// missing API key does not drop values that are already in the text.

const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ai = require('./aiProvider');
const extraction = require('./examExtraction');
const { THRESHOLDS, classifyIndicator } = require('./notifications');

const DISCLAIMER = 'Apoio à decisão clínica. Esta saída não é diagnóstico nem prescrição. A decisão é sempre do médico (CFM nº 2.454/2026).';

const SYNONYMS = [
  ['hemoglobina_glicada', /hba1c|hemoglobina glicada|glicohemoglobina/i],
  ['glicemia_jejum', /glicemia|glicose/i],
  ['colesterol_ldl', /\bldl\b|colesterol ldl/i],
  ['triglicerideos', /triglicer/i],
  ['creatinina', /creatinina/i],
  ['leucocitos', /leuc[oó]citos?/i],
  ['linfocitos', /linf[oó]citos?/i],
  ['neutrofilos', /neutr[oó]filos?/i],
  ['plaquetas', /plaquetas?/i],
  ['hemoglobina', /hemoglobina/i],
  ['vhs', /\bvhs\b|hemossedimenta/i],
  ['calcio', /c[aá]lcio/i],
  ['acido_urico', /[aá]cido [uú]rico/i],
  ['proteinas_totais', /prote[ií]nas?\s+totais/i],
  ['albumina', /albumina/i],
  ['globulina', /globulinas?/i],
  ['fosfatase_alcalina', /fosfatase alcalina/i],
  ['pressao_sistolica', /press[aã]o sist[oó]lica|sist[oó]lica/i],
  ['pressao_diastolica', /diast[oó]lica/i],
  ['imc', /\bimc\b/i],
  ['proteinuria', /protein[uú]ria/i],
];

const COUNT_INDICATORS = new Set(['leucocitos', 'linfocitos', 'neutrofilos', 'plaquetas']);

function mapIndicatorName(label) {
  const text = String(label || '');
  for (const [name, re] of SYNONYMS) {
    if (re.test(text)) return name;
  }
  return null;
}

function referenceFor(name) {
  const t = THRESHOLDS[name];
  if (!t) return '';
  const hi = t.normal[1] === Infinity ? '' : String(t.normal[1]);
  return hi ? `${t.normal[0]} a ${hi} ${t.unit}`.trim() : `a partir de ${t.normal[0]} ${t.unit}`.trim();
}

function flagFor(name, value) {
  const status = classifyIndicator(name, value);
  const t = THRESHOLDS[name];
  if (!t || status === 'desconhecido') return 'indeterminado';
  if (status === 'normal') return 'normal';
  const below = Number(value) < t.normal[0];
  if (status === 'alerta') return 'critico';
  return below ? 'baixo' : 'alto';
}

function numericValue(raw, indicatorName) {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const text = String(raw == null ? '' : raw).trim();
  if (!text) return null;
  return extraction.parseIndicatorValue(text.replace(/[^\d.,]/g, ''), COUNT_INDICATORS.has(indicatorName));
}

function parseModelJson(text) {
  if (!text) throw new Error('A IA não devolveu JSON.');
  let raw = String(text).trim();
  raw = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try { return JSON.parse(raw); } catch { /* continue */ }
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start >= 0 && end > start) return JSON.parse(raw.slice(start, end + 1));
  throw new Error('A resposta da IA não está em JSON estruturado.');
}

function localRowsFromText(text) {
  const collected = extraction.extractCollectionDate(text);
  const date = collected ? collected.toISOString().slice(0, 10) : null;
  return extraction.extractIndicatorsFromText(text).map((ind) => {
    const t = THRESHOLDS[ind.name];
    return {
      exam: t ? t.label : ind.name,
      value: ind.value,
      unit: t ? t.unit : '',
      reference_range: referenceFor(ind.name),
      flag: flagFor(ind.name, ind.value),
      date,
      indicator_name: ind.name,
    };
  });
}

function normalizeRows(rows, fallbackDate) {
  if (!Array.isArray(rows)) return [];
  const out = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const exam = String(row.exam || row.name || row.indicador || '').trim();
    if (!exam) continue;
    const indicator = row.indicator_name || mapIndicatorName(exam);
    const value = numericValue(row.value, indicator);
    const flagRaw = String(row.flag || '').toLowerCase();
    const allowed = ['normal', 'baixo', 'alto', 'critico', 'indeterminado'];
    const flag = allowed.includes(flagRaw) ? flagRaw : (indicator && value != null ? flagFor(indicator, value) : 'indeterminado');
    out.push({
      exam,
      value: value == null ? String(row.value ?? '') : value,
      unit: String(row.unit || (indicator && THRESHOLDS[indicator] ? THRESHOLDS[indicator].unit : '') || ''),
      reference_range: String(row.reference_range || row.reference || (indicator ? referenceFor(indicator) : '') || ''),
      flag,
      date: row.date || fallbackDate || null,
      indicator_name: indicator,
    });
  }
  return out;
}

const JSON_INSTRUCTIONS = `Responda APENAS com um objeto JSON, sem markdown, neste formato:
{
  "kind": "laboratorio" ou "imagem",
  "exam_name": "nome do exame",
  "collected_at": "AAAA-MM-DD ou null",
  "results": [
    {"exam":"nome do analito","value":123.4,"unit":"mg/dL","reference_range":"70 a 99 mg/dL","flag":"normal|baixo|alto|critico|indeterminado","date":"AAAA-MM-DD ou null"}
  ],
  "imaging_note": "descricao factual curta do que e visivel no exame de imagem, ou vazio",
  "summary_apoio": "ate 120 palavras de apoio a leitura, sem diagnostico e sem prescricao"
}
Regras: nao diagnostique, nao prescreva, nao invente valores que nao estejam no documento. Se for imagem ou laudo sem numeros, deixe results vazio e descreva so o que o documento mostra, como apoio. Datas no formato AAAA-MM-DD.`;

function buildMessages(text, images) {
  const content = [{ type: 'text', text: `${JSON_INSTRUCTIONS}\n\nDocumento:\n${(text || '').slice(0, 12000) || '(sem texto extraivel; use as imagens)'}` }];
  for (const img of images || []) {
    const mime = img.mime || 'image/png';
    const b64 = Buffer.isBuffer(img.data) ? img.data.toString('base64') : img.data;
    content.push({ type: 'image_url', image_url: { url: `data:${mime};base64,${b64}` } });
  }
  return [
    { role: 'system', content: 'Voce extrai dados de laudos para apoio clinico na plataforma vivas. A decisao e sempre do medico. Nunca diagnostique nem prescreva.' },
    { role: 'user', content: images && images.length ? content : content[0].text },
  ];
}

function renderPdfPages(buffer, maxPages) {
  return new Promise((resolve) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vivas-pdf-'));
    const pdfPath = path.join(dir, 'in.pdf');
    fs.writeFileSync(pdfPath, buffer);
    execFile('pdftoppm', ['-png', '-r', '110', '-f', '1', '-l', String(maxPages), pdfPath, path.join(dir, 'p')], { timeout: 20000 }, (err) => {
      if (err) {
        resolve([]);
        return;
      }
      const files = fs.readdirSync(dir).filter((f) => f.endsWith('.png')).sort();
      resolve(files.slice(0, maxPages).map((f) => ({ mime: 'image/png', data: fs.readFileSync(path.join(dir, f)) })));
    });
  });
}

function extractJpegs(buffer, limit = 2) {
  const images = [];
  const buf = Buffer.from(buffer);
  let i = 0;
  while (i < buf.length - 1 && images.length < limit) {
    if (buf[i] === 0xff && buf[i + 1] === 0xd8) {
      let j = i + 2;
      while (j < buf.length - 1 && !(buf[j] === 0xff && buf[j + 1] === 0xd9)) j += 1;
      if (j < buf.length - 1) {
        const slice = buf.slice(i, j + 2);
        if (slice.length > 1000 && slice.length < 8 * 1024 * 1024) images.push({ mime: 'image/jpeg', data: slice });
        i = j + 2;
        continue;
      }
    }
    i += 1;
  }
  return images;
}

function dicomContext(buffer) {
  try {
    const dicomParser = require('dicom-parser');
    const dataSet = dicomParser.parseDicom(Buffer.from(buffer));
    const read = (tag) => { try { return dataSet.string(tag) || ''; } catch { return ''; } };
    return [
      `Modalidade: ${read('x00080060')}`,
      `Estudo: ${read('x00081030')}`,
      `Serie: ${read('x0008103e')}`,
      `Data: ${read('x00080020')}`,
      `Descricao: ${read('x00081030')}`,
    ].filter((line) => !line.endsWith(': ')).join('\n');
  } catch {
    return '';
  }
}

async function loadDocument(buffer, mimeType, filename) {
  const mime = mimeType || '';
  const maxPages = Number(process.env.AI_PDF_MAX_PAGES || 3);
  if (mime.startsWith('image/')) {
    return { text: filename || '', images: [{ mime: mime === 'image/jpg' ? 'image/jpeg' : mime, data: buffer }], kindHint: 'imagem' };
  }
  if (mime === 'application/dicom' || /\.dcm$/i.test(filename || '')) {
    return { text: dicomContext(buffer), images: extractJpegs(buffer), kindHint: 'imagem' };
  }
  if (mime === 'application/pdf' || /\.pdf$/i.test(filename || '')) {
    const text = await extraction.extractTextFromFile(buffer, 'application/pdf', filename);
    const images = text.trim().length < 40 ? await renderPdfPages(buffer, maxPages) : [];
    return { text, images, kindHint: 'laboratorio', scan: text.trim().length < 40 };
  }
  const text = buffer.toString('utf8');
  return { text, images: [], kindHint: 'laboratorio' };
}

function narrative(rows, summary, imagingNote) {
  const lines = ['Apoio à leitura do exame. Não é diagnóstico nem prescrição.'];
  if (imagingNote) lines.push(imagingNote);
  for (const row of rows) {
    lines.push(`- ${row.exam}: ${row.value} ${row.unit || ''} | referência ${row.reference_range || 'não informada'} | sinal ${row.flag}${row.date ? ` | ${row.date}` : ''}`);
  }
  if (summary) lines.push(summary);
  lines.push(DISCLAIMER);
  return lines.join('\n');
}

async function analyzeDocument({ buffer, mimeType, filename, userId, text }) {
  const loaded = buffer
    ? await loadDocument(buffer, mimeType, filename)
    : { text: text || '', images: [], kindHint: 'laboratorio', scan: false };
  const localRows = localRowsFromText(loaded.text || '');
  const localDate = extraction.extractCollectionDate(loaded.text || '');
  const wantsVision = (loaded.images || []).length > 0;
  const canCall = ai.isConfigured({ vision: wantsVision && localRows.length === 0 });

  let modelJson = null;
  let provider = null;
  let model = null;
  let error = null;
  let source = 'local';

  if (!loaded.text.trim() && !(loaded.images || []).length) {
    error = 'Não foi possível ler este arquivo. Envie um PDF com texto selecionável ou uma imagem JPG/PNG nítida do laudo.';
  } else if (loaded.scan && !(loaded.images || []).length) {
    error = 'Este PDF parece escaneado e o servidor não conseguiu gerar imagens das páginas (pdftoppm/poppler ausente). Envie uma foto JPG/PNG do laudo ou um PDF com texto.';
  }

  const shouldAskModel = canCall && (localRows.length > 0 || (loaded.images || []).length > 0 || (loaded.text || '').trim().length > 40);
  if (shouldAskModel) {
    try {
      const out = await ai.complete(buildMessages(loaded.text, loaded.images), {
        vision: wantsVision,
        json: true,
        temperature: 0.1,
        maxTokens: 1800,
        purpose: wantsVision ? 'exam_vision' : 'exam_text',
        userId,
      });
      provider = out.provider;
      model = out.model;
      modelJson = parseModelJson(out.text);
      source = 'llm';
    } catch (err) {
      error = err.message || 'Falha ao consultar a IA.';
      source = localRows.length ? 'local' : 'error';
    }
  } else if (!error && localRows.length) {
    error = null;
    source = 'local';
  } else if (!canCall && wantsVision && localRows.length === 0 && !error) {
    error = 'Análise de imagem indisponível: nenhum provedor com visão configurado (XAI_API_KEY ou OPENAI_API_KEY).';
  }

  const llmRows = modelJson ? normalizeRows(modelJson.results, modelJson.collected_at || null) : [];
  const results = llmRows.length ? llmRows : localRows;
  const collected = (modelJson && modelJson.collected_at) || (localDate ? localDate.toISOString().slice(0, 10) : null);
  const kind = (modelJson && modelJson.kind) || ((loaded.images || []).length && results.length === 0 ? 'imagem' : loaded.kindHint);
  const summary = modelJson && modelJson.summary_apoio ? String(modelJson.summary_apoio).slice(0, 1200) : '';
  const imagingNote = modelJson && modelJson.imaging_note ? String(modelJson.imaging_note).slice(0, 1200) : '';

  return {
    ok: results.length > 0 || !!summary || !!imagingNote,
    kind: kind === 'imagem' ? 'imagem' : 'laboratorio',
    exam_name: (modelJson && modelJson.exam_name) || filename || 'Exame',
    collected_at: collected,
    results,
    imaging_note: imagingNote,
    summary_apoio: summary,
    disclaimer: DISCLAIMER,
    provider: provider || (source === 'local' ? 'local' : null),
    model: model || (source === 'local' ? 'extracao-local' : null),
    source,
    error,
    narrative: narrative(results, summary, imagingNote),
  };
}

module.exports = {
  DISCLAIMER,
  mapIndicatorName,
  parseModelJson,
  localRowsFromText,
  normalizeRows,
  flagFor,
  analyzeDocument,
};
