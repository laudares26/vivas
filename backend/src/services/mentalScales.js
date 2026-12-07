// PHQ-9 e GAD-7: pontuação e faixas de gravidade publicadas (Kroenke et al. 2001; Spitzer et al. 2006).
// Ferramenta de rastreio. A interpretação clínica é do profissional.
const SCALES = {
  phq9: {
    label: 'PHQ-9 (sintomas depressivos)',
    items: [
      'Pouco interesse ou pouco prazer em fazer as coisas',
      'Se sentir para baixo, deprimido(a) ou sem perspectiva',
      'Dificuldade para pegar no sono ou permanecer dormindo, ou dormir mais do que de costume',
      'Se sentir cansado(a) ou com pouca energia',
      'Falta de apetite ou comendo demais',
      'Se sentir mal consigo mesmo(a), ou achar que é um fracasso ou que decepcionou sua família ou você mesmo(a)',
      'Dificuldade para se concentrar nas coisas, como ler o jornal ou ver televisão',
      'Lentidão para se movimentar ou falar, a ponto de outras pessoas perceberem; ou o oposto, estar tão agitado(a) que fica andando de um lado para o outro mais do que de costume',
      'Pensar em se ferir de alguma maneira ou que seria melhor estar morto(a)',
    ],
    bands: [[0, 4, 'mínimo'], [5, 9, 'leve'], [10, 14, 'moderado'], [15, 19, 'moderadamente grave'], [20, 27, 'grave']],
    max: 27,
  },
  gad7: {
    label: 'GAD-7 (sintomas de ansiedade)',
    items: [
      'Sentir-se nervoso(a), ansioso(a) ou muito tenso(a)',
      'Não ser capaz de impedir ou de controlar as preocupações',
      'Preocupar-se muito com diversas coisas',
      'Dificuldade para relaxar',
      'Ficar tão agitado(a) que se torna difícil permanecer sentado(a)',
      'Ficar facilmente aborrecido(a) ou irritado(a)',
      'Sentir medo como se algo horrível fosse acontecer',
    ],
    bands: [[0, 4, 'mínimo'], [5, 9, 'leve'], [10, 14, 'moderado'], [15, 21, 'grave']],
    max: 21,
  },
};
const OPTIONS = ['Nenhuma vez', 'Vários dias', 'Mais da metade dos dias', 'Quase todos os dias'];

function score(scaleKey, answers) {
  const s = SCALES[scaleKey];
  if (!s) throw new Error('Escala inválida');
  if (!Array.isArray(answers) || answers.length !== s.items.length) throw new Error(`A escala tem ${s.items.length} itens`);
  const vals = answers.map(a => Number(a));
  if (vals.some(v => !Number.isInteger(v) || v < 0 || v > 3)) throw new Error('Respostas devem ser de 0 a 3');
  const total = vals.reduce((a, b) => a + b, 0);
  const band = s.bands.find(([lo, hi]) => total >= lo && total <= hi);
  return { score: total, severity: band ? band[2] : '', item9_flag: scaleKey === 'phq9' && vals[8] > 0, answers: vals };
}

module.exports = { SCALES, OPTIONS, score };
