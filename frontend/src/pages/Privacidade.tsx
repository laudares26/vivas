export default function Privacidade() {
  return (
    <main className="min-h-screen bg-bg text-ink px-6 py-12">
      <article className="max-w-3xl mx-auto bg-white rounded-2xl shadow-card p-8 space-y-4">
        <p className="text-xs uppercase tracking-wide text-wine font-semibold">LGPD</p>
        <h1 className="text-3xl font-display font-extrabold">Política de privacidade</h1>
        <p>A vivas Saúde Inteligente trata dados de saúde para organizar agenda, prontuário e apoio à leitura de exames. O controlador operacional é a equipe da vivas. O contato é contato@vivas.digital.</p>
        <h2 className="text-xl font-semibold">O que coletamos</h2>
        <p>Identificação, contato, dados de atendimento e arquivos de exame que você ou a clínica enviam. O apoio de inteligência artificial registra quem pediu a análise, quando e qual modelo respondeu. O conteúdo clínico não entra nesse registro técnico.</p>
        <h2 className="text-xl font-semibold">Para que usamos</h2>
        <p>Prestar o serviço pedido: agenda, histórico, alertas de tendência e teleconsulta. Não vendemos dados. Não prometemos resultado clínico.</p>
        <h2 className="text-xl font-semibold">Base e consentimento</h2>
        <p>O cadastro pede consentimento explícito. O atendimento em saúde também pode se apoiar em tutela da saúde e execução do serviço, nos termos da Lei 13.709/2018.</p>
        <h2 className="text-xl font-semibold">Acesso</h2>
        <p>Cada consulta autenticada à API gera registro de acesso: usuário, caminho, horário e resultado. Administradores podem consultar esse registro. Você pode pedir acesso, correção ou exclusão pelo e-mail acima.</p>
        <h2 className="text-xl font-semibold">Apoio, não decisão</h2>
        <p>Textos e filas gerados por modelo são apoio à decisão clínica. Não são diagnóstico nem prescrição. A decisão é sempre do médico, conforme a Resolução CFM nº 2.454/2026.</p>
        <a href="/login" className="inline-block text-wine font-semibold">Voltar ao login</a>
      </article>
    </main>
  )
}
