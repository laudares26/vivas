// Limitador simples em memória (uma máquina no Fly). Chave = IP + rota.
const buckets = new Map();

function rateLimit({ windowMs, max, name }) {
  return (req, res, next) => {
    const ip = String(req.headers['fly-client-ip'] || req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim();
    const key = `${name}:${ip}`;
    const now = Date.now();
    let b = buckets.get(key);
    if (!b || now - b.start > windowMs) { b = { start: now, count: 0 }; buckets.set(key, b); }
    b.count += 1;
    if (buckets.size > 20000) {
      for (const [k, v] of buckets) if (now - v.start > windowMs) buckets.delete(k);
    }
    if (b.count > max) {
      res.setHeader('Retry-After', Math.ceil((b.start + windowMs - now) / 1000));
      return res.status(429).json({ error: 'Muitas tentativas. Aguarde alguns minutos e tente de novo.' });
    }
    next();
  };
}

module.exports = { rateLimit };
