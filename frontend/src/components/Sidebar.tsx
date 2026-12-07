import { NavLink } from 'react-router-dom'
import {
  LayoutDashboard, Users, UserCog, CalendarDays, Stethoscope, FileText,
  TestTubeDiagonal, ClipboardList, Video, Brain, Bot, Activity,
  ChevronLeft, ChevronRight, Heart, Tag, Settings, UsersRound, LogOut, Layers, Building2, Shield, Link2, NotebookPen
} from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'

interface NavItem {
  to: string
  icon: typeof LayoutDashboard
  label: string
  roles?: string[]
  badge?: number
}

const STAFF = ['admin', 'gestor', 'medico', 'psicologo', 'enfermagem', 'secretaria']
const CLINICAL = ['admin', 'gestor', 'medico', 'psicologo', 'enfermagem']

const clinicalLinks: NavItem[] = [
  { to: '/', icon: LayoutDashboard, label: 'Dashboard' },
  { to: '/pacientes', icon: Users, label: 'Pacientes', roles: STAFF },
  { to: '/profissionais', icon: UserCog, label: 'Profissionais', roles: ['admin', 'gestor'] },
  { to: '/agendamentos', icon: CalendarDays, label: 'Agenda' },
  { to: '/atendimento', icon: Stethoscope, label: 'Atendimento', roles: CLINICAL },
  { to: '/prontuario', icon: FileText, label: 'Prontuario', roles: CLINICAL },
  { to: '/exames', icon: TestTubeDiagonal, label: 'Exames e Laudos', roles: CLINICAL },
  { to: '/dicom', icon: Layers, label: 'vivas DICOM', roles: ['admin', 'medico', 'psicologo'] },
  { to: '/prescricoes', icon: ClipboardList, label: 'Receitas e Prescricoes', roles: ['admin', 'medico'] },
  { to: '/teleconsulta', icon: Video, label: 'Teleconsulta' },
  { to: '/vivi', icon: Bot, label: 'Vivi', roles: ['paciente'] },
  { to: '/mental', icon: Heart, label: 'Saude Mental', roles: ['paciente'] },
  { to: '/sessoes', icon: NotebookPen, label: 'Sessões (Psicologia)', roles: ['psicologo'] },
  { to: '/agendamento-online', icon: Link2, label: 'Agendamento online', roles: ['admin', 'gestor', 'secretaria', 'medico', 'psicologo'] },
  { to: '/meus-dados', icon: Shield, label: 'Meus dados (LGPD)', roles: ['paciente'] },
]

const aiLinks: NavItem[] = [
  { to: '/fila', icon: Activity, label: 'Busca ativa', roles: STAFF },
  { to: '/triagem', icon: Brain, label: 'Triagem Inteligente', roles: CLINICAL },
  { to: '/assistente', icon: Bot, label: 'Assistente (Apoio)', roles: ['admin', 'medico'] },
  { to: '/predicao', icon: Activity, label: 'Suporte Preventivo', roles: ['admin', 'medico'] },
  { to: '/saude-preventiva', icon: Heart, label: 'Saude Preventiva' },
]

const rhLinks: NavItem[] = [
  { to: '/', icon: LayoutDashboard, label: 'Dashboard' },
  { to: '/empresas', icon: Building2, label: 'Minha Empresa' },
  { to: '/configuracoes', icon: Settings, label: 'Configurações' },
]

const adminLinks: NavItem[] = [
  { to: '/cupons', icon: Tag, label: 'Cupons e Promoções', roles: ['admin', 'marketing_admin'] },
  { to: '/usuarios', icon: UsersRound, label: 'Gestor de usuários', roles: ['admin', 'gestor'] },
  { to: '/lgpd', icon: Shield, label: 'Pedidos LGPD', roles: ['admin', 'gestor'] },
  { to: '/configuracoes', icon: Settings, label: 'Configurações', roles: ['admin'] },
  { to: '/empresas', icon: Building2, label: 'Empresas', roles: ['admin'] },
]

interface SidebarProps {
  collapsed: boolean
  onToggle: () => void
  mobileHidden?: boolean
}

export default function Sidebar({ collapsed, onToggle, mobileHidden }: SidebarProps) {
  const { user, logout } = useAuth()
  const role = user?.role || 'paciente'

  const filterLinks = (links: NavItem[]) =>
    links.filter(l => !l.roles || l.roles.includes(role))

  const filteredClinical = filterLinks(clinicalLinks)
  const filteredAI = filterLinks(aiLinks)
  const filteredAdmin = filterLinks(adminLinks)

  const renderLink = (link: NavItem) => (
    <NavLink
      key={link.to}
      to={link.to}
      end={link.to === '/'}
      className={({ isActive }) =>
        `flex items-center gap-3 px-3 py-2.5 rounded-lg mb-0.5 transition-all duration-200 group ${
          isActive
            ? 'bg-white/20 text-white shadow-lg shadow-black/10'
            : 'text-white/70 hover:bg-white/10 hover:text-white'
        }`
      }
    >
      <link.icon className="w-5 h-5 flex-shrink-0" />
      {!collapsed && <span className="text-sm font-medium truncate">{link.label}</span>}
    </NavLink>
  )

  // RH gets a special sidebar
  if (role === 'rh') {
    return (
      <aside
        className={`fixed left-0 top-0 h-full z-40 flex flex-col transition-all duration-300 ${
          collapsed ? 'w-[72px]' : 'w-[260px]'
        } ${mobileHidden ? '-translate-x-full' : 'translate-x-0'}`}
        style={{
          background: 'linear-gradient(180deg, #5E1730 0%, #3D0F20 50%, #2A0A16 100%)',
        }}
      >
        <div className="flex items-center gap-3 px-4 h-16 border-b border-white/10">
          <div className={`flex items-center justify-center flex-shrink-0 ${collapsed ? 'p-1' : 'px-1 py-1'}`}>
            <img src={collapsed ? "/vivas-icon-branco.svg" : "/vivas-branco.svg"} alt="vivas" className={`object-contain ${collapsed ? 'h-8 w-8' : 'h-9'}`} />
          </div>
          {!collapsed && (
            <div className="overflow-hidden">
              <p className="text-pink-200 text-[10px] leading-tight">Empresas</p>
            </div>
          )}
        </div>
        <nav className="flex-1 overflow-y-auto py-4 px-2">
          {!collapsed && <p className="text-pink-300 text-[10px] font-semibold uppercase tracking-wider px-3 mb-2">Gestão</p>}
          {rhLinks.map(renderLink)}
        </nav>
        <div className="border-t border-white/10">
          <button onClick={logout} className="flex items-center gap-3 px-5 py-3 text-pink-200 hover:text-white hover:bg-white/10 transition-colors w-full">
            <LogOut className="w-5 h-5 flex-shrink-0" />
            {!collapsed && <span className="text-sm font-medium">Sair</span>}
          </button>
          <button onClick={onToggle} className="flex items-center justify-center h-10 border-t border-white/10 text-pink-200 hover:text-white hover:bg-white/10 transition-colors w-full">
            {collapsed ? <ChevronRight className="w-5 h-5" /> : <ChevronLeft className="w-5 h-5" />}
          </button>
        </div>
      </aside>
    )
  }

  const isPatient = role === 'paciente'
  const bgGradient = 'linear-gradient(180deg, #5E1730 0%, #3D0F20 50%, #2A0A16 100%)'
  const textMuted = 'text-pink-200'
  const textSection = 'text-pink-300'

  return (
    <aside
      className={`fixed left-0 top-0 h-full z-40 flex flex-col transition-all duration-300 ${
        collapsed ? 'w-[72px]' : 'w-[260px]'
      } ${mobileHidden ? '-translate-x-full' : 'translate-x-0'}`}
      style={{ background: bgGradient }}
    >
      <div className="flex items-center gap-3 px-4 h-16 border-b border-white/10">
        <div className={`flex items-center justify-center flex-shrink-0 ${collapsed ? 'p-1' : 'px-1 py-1'}`}>
          <img src={collapsed ? "/vivas-icon-branco.svg" : "/vivas-branco.svg"} alt="vivas" className={`object-contain ${collapsed ? 'h-8 w-8' : 'h-9'}`} />
        </div>
        {!collapsed && (
          <div className="overflow-hidden">
            <p className={`${textMuted} text-[10px] leading-tight`}>Saude Inteligente</p>
          </div>
        )}
      </div>

      <nav className="flex-1 overflow-y-auto py-4 px-2">
        {!collapsed && <p className={`${textSection} text-[10px] font-semibold uppercase tracking-wider px-3 mb-2`}>Principal</p>}
        {renderLink(filteredClinical[0])}

        {filteredClinical.length > 1 && (
          <>
            <div className="my-2" />
            {!collapsed && <p className={`${textSection} text-[10px] font-semibold uppercase tracking-wider px-3 mb-2`}>{isPatient ? 'Menu' : 'Clinico'}</p>}
            {filteredClinical.slice(1).map(renderLink)}
          </>
        )}

        {filteredAI.length > 0 && (
          <>
            <div className="my-3 mx-3 border-t border-white/10" />
            {!collapsed && <p className={`${textSection} text-[10px] font-semibold uppercase tracking-wider px-3 mb-2`}>Saúde Inteligente</p>}
            {filteredAI.map(renderLink)}
          </>
        )}

        {filteredAdmin.length > 0 && (
          <>
            <div className="my-3 mx-3 border-t border-white/10" />
            {!collapsed && <p className={`${textSection} text-[10px] font-semibold uppercase tracking-wider px-3 mb-2`}>Administrativo</p>}
            {filteredAdmin.map(renderLink)}
          </>
        )}
      </nav>

      <div className="border-t border-white/10">
        <button
          onClick={logout}
          className={`flex items-center gap-3 px-5 py-3 ${textMuted} hover:text-white hover:bg-white/10 transition-colors w-full`}
        >
          <LogOut className="w-5 h-5 flex-shrink-0" />
          {!collapsed && <span className="text-sm font-medium">Sair</span>}
        </button>
        <button
          onClick={onToggle}
          className={`flex items-center justify-center h-10 border-t border-white/10 ${textMuted} hover:text-white hover:bg-white/10 transition-colors w-full`}
        >
          {collapsed ? <ChevronRight className="w-5 h-5" /> : <ChevronLeft className="w-5 h-5" />}
        </button>
      </div>
    </aside>
  )
}
