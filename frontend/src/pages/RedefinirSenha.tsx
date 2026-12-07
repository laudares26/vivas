import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'

const API_BASE = import.meta.env.VITE_API_URL || '/api'

export default function RedefinirSenha() {
  const [params] = useSearchParams()
  const token = params.get('token') || ''
  const [password, setPassword] = useState('')
  const [email, setEmail] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  const submitReset = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    const res = await fetch(`${API_BASE}/auth/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, password }),
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) setError(body.error || 'Não foi possível redefinir')
    else setMessage('Senha atualizada. Você já pode entrar.')
  }

  const submitForgot = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    const res = await fetch(`${API_BASE}/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) setError(body.error || 'Falha ao pedir o link')
    else setMessage(body.message || 'Se o e-mail existir, o link foi enviado.')
  }

  return (
    <main className="min-h-screen bg-bg flex items-center justify-center p-6">
      <form onSubmit={token ? submitReset : submitForgot} className="bg-white rounded-2xl shadow-card p-8 w-full max-w-md space-y-4">
        <h1 className="text-2xl font-display font-extrabold">{token ? 'Definir nova senha' : 'Pedir link de senha'}</h1>
        {error && <p className="text-sm text-red-700 bg-red-50 rounded-lg p-3">{error}</p>}
        {message && <p className="text-sm text-green-800 bg-green-50 rounded-lg p-3">{message}</p>}
        {token ? (
          <input type="password" required minLength={8} value={password} onChange={e => setPassword(e.target.value)} placeholder="Nova senha (mínimo 8)" className="input-field" />
        ) : (
          <input type="email" required value={email} onChange={e => setEmail(e.target.value)} placeholder="seu@email.com" className="input-field" />
        )}
        <button className="btn-primary w-full" type="submit">{token ? 'Salvar senha' : 'Enviar link'}</button>
        <a href="/login" className="block text-center text-sm text-wine">Voltar ao login</a>
      </form>
    </main>
  )
}
