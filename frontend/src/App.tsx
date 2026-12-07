import { Routes, Route, Navigate } from 'react-router-dom'
import { useAuth } from './contexts/AuthContext'
import Layout from './components/Layout'
import InstallBanner from './components/InstallBanner'
import Login from './pages/Login'
import Register from './pages/Register'
import Dashboard from './pages/Dashboard'
import PatientDashboard from './pages/PatientDashboard'
import Pacientes from './pages/Pacientes'
import Profissionais from './pages/Profissionais'
import Agendamentos from './pages/Agendamentos'
import Atendimento from './pages/Atendimento'
import Prontuario from './pages/Prontuario'
import Exames from './pages/Exames'
import Prescricoes from './pages/Prescricoes'
import Teleconsulta from './pages/Teleconsulta'
import Triagem from './pages/Triagem'
import Assistente from './pages/Assistente'
import Predicao from './pages/Predicao'
import Cupons from './pages/Cupons'
import Usuarios from './pages/Usuarios'
import Configuracoes from './pages/Configuracoes'
import DicomViewer from './pages/DicomViewer'
import SaudePreventiva from './pages/SaudePreventiva'
import FilaBuscaAtiva from './pages/FilaBuscaAtiva'
import Privacidade from './pages/Privacidade'
import RedefinirSenha from './pages/RedefinirSenha'
import FamilyMembers from './pages/FamilyMembers'
import EmpresaDashboard from './pages/EmpresaDashboard'
import MentalDashboard from './pages/MentalDashboard'
import ViviChat from './pages/ViviChat'
import SessoesPsicologia from './pages/SessoesPsicologia'
import AgendamentoOnline from './pages/AgendamentoOnline'
import PublicBooking, { ClinicBookingList } from './pages/PublicBooking'
import MeusDados from './pages/MeusDados'
import LgpdAdmin from './pages/LgpdAdmin'

function PatientRoutes() {
  return (
    <Routes>
      <Route path="/" element={<PatientDashboard />} />
      <Route path="/agendamentos" element={<Layout><Agendamentos /></Layout>} />
      <Route path="/teleconsulta" element={<Layout><Teleconsulta /></Layout>} />
      <Route path="/meus-dados" element={<Layout><MeusDados /></Layout>} />
      <Route path="/saude-preventiva" element={<Layout><SaudePreventiva /></Layout>} />
      <Route path="/familia" element={<Layout><FamilyMembers /></Layout>} />
      <Route path="/mental" element={<MentalDashboard />} />
      <Route path="/vivi" element={<ViviChat />} />
      <Route path="/configuracoes" element={<Layout><Configuracoes /></Layout>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}

function RHRoutes() {
  return (
    <Layout>
      <Routes>
        <Route path="/" element={<EmpresaDashboard />} />
        <Route path="/empresas" element={<EmpresaDashboard />} />
        <Route path="/configuracoes" element={<Configuracoes />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  )
}

function ProfessionalRoutes() {
  return (
    <Layout>
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/pacientes" element={<Pacientes />} />
        <Route path="/profissionais" element={<Profissionais />} />
        <Route path="/agendamentos" element={<Agendamentos />} />
        <Route path="/atendimento" element={<Atendimento />} />
        <Route path="/prontuario" element={<Prontuario />} />
        <Route path="/exames" element={<Exames />} />
        <Route path="/prescricoes" element={<Prescricoes />} />
        <Route path="/teleconsulta" element={<Teleconsulta />} />
        <Route path="/triagem" element={<Triagem />} />
        <Route path="/assistente" element={<Assistente />} />
        <Route path="/predicao" element={<Predicao />} />
        <Route path="/cupons" element={<Cupons />} />
        <Route path="/usuarios" element={<Usuarios />} />
        <Route path="/configuracoes" element={<Configuracoes />} />
        <Route path="/dicom" element={<DicomViewer />} />
        <Route path="/saude-preventiva" element={<SaudePreventiva />} />
        <Route path="/fila" element={<FilaBuscaAtiva />} />
        <Route path="/familia" element={<FamilyMembers />} />
        <Route path="/empresas" element={<EmpresaDashboard />} />
        <Route path="/mental" element={<MentalDashboard />} />
        <Route path="/sessoes" element={<SessoesPsicologia />} />
        <Route path="/agendamento-online" element={<AgendamentoOnline />} />
        <Route path="/lgpd" element={<LgpdAdmin />} />
      </Routes>
    </Layout>
  )
}

function ProtectedRoutes() {
  const { user, loading } = useAuth()

  if (loading) {
    return (
      <div className="flex items-center justify-center h-screen bg-bg">
        <div className="text-center">
          <div className="animate-spin w-10 h-10 border-4 border-wine border-t-transparent rounded-full mx-auto mb-4" />
          <p className="text-muted text-sm">Carregando vivas...</p>
        </div>
      </div>
    )
  }

  if (!user) return <Navigate to="/login" replace />

  if (user.role === 'paciente') {
    return <PatientRoutes />
  }

  if (user.role === 'rh') {
    return <RHRoutes />
  }

  return <ProfessionalRoutes />
}

export default function App() {
  const { user, loading } = useAuth()

  return (
    <>
      <InstallBanner />
      <Routes>
        <Route path="/login" element={loading ? null : user ? <Navigate to="/" replace /> : <Login />} />
        <Route path="/register" element={loading ? null : user ? <Navigate to="/" replace /> : <Register />} />
        <Route path="/privacidade" element={<Privacidade />} />
        <Route path="/redefinir-senha" element={<RedefinirSenha />} />
        <Route path="/agendar" element={<ClinicBookingList />} />
        <Route path="/agendar/:slug" element={<PublicBooking />} />
        <Route path="/*" element={<ProtectedRoutes />} />
      </Routes>
    </>
  )
}
