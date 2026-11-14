import {
  LayoutDashboard,
  Users,
  FolderKanban,
  Layers,
  Receipt,
  Wrench,
  Settings,
  LogOut,
  X,
} from 'lucide-react';

export type NavSection =
  | 'overview'
  | 'clients'
  | 'projects'
  | 'templates'
  | 'revenue'
  | 'maintenance'
  | 'settings';

interface SidebarProps {
  activeSection: NavSection;
  onSelect: (section: NavSection) => void;
  agencyName: string;
  accentColor: string;
  userEmail: string;
  userName: string;
  onSignOut: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const NAV_ITEMS: { id: NavSection; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'clients', label: 'Clients', icon: Users },
  { id: 'projects', label: 'Projects', icon: FolderKanban },
  { id: 'templates', label: 'Templates', icon: Layers },
  { id: 'revenue', label: 'Revenue', icon: Receipt },
  { id: 'maintenance', label: 'Maintenance', icon: Wrench },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function Sidebar({
  activeSection,
  onSelect,
  agencyName,
  accentColor,
  userEmail,
  userName,
  onSignOut,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const initials = agencyName
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('');

  const content = (
    <aside className="w-64 h-full bg-[#0C0C0F] border-r border-white/[0.08] flex flex-col justify-between select-none">
      <div>
        <div className="h-16 px-5 flex items-center justify-between border-b border-white/[0.08]">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="w-8 h-8 rounded-lg flex items-center justify-center text-xs font-bold text-black shrink-0"
              style={{ backgroundColor: accentColor }}
            >
              {initials || 'TS'}
            </div>
            <span className="text-sm font-semibold text-white tracking-tight truncate whitespace-nowrap">
              {agencyName}
            </span>
          </div>
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation"
            className="lg:hidden p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="px-3 py-4 space-y-1" aria-label="Main navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelect(item.id);
                  onCloseMobile();
                }}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#D4AF37]/12 text-[#F5E6B3] border border-[#D4AF37]/25'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-white/[0.04] border border-transparent'
                }`}
              >
                <Icon
                  className="w-4 h-4 shrink-0"
                  style={active ? { color: accentColor } : undefined}
                />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      <div className="p-4 border-t border-white/[0.08]">
        <div className="mb-3 px-1">
          <div className="text-xs font-medium text-slate-200 truncate">{userName}</div>
          <div className="text-xs text-slate-500 font-mono truncate">{userEmail}</div>
        </div>
        <button
          type="button"
          onClick={onSignOut}
          className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-slate-300 hover:text-white hover:bg-white/[0.06] border border-white/[0.06] transition-colors cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5 shrink-0" />
          <span>Sign Out</span>
        </button>
      </div>
    </aside>
  );

  return (
    <>
      <div className="hidden lg:block shrink-0 h-screen sticky top-0">{content}</div>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div className="fixed inset-0 bg-black/70" onClick={onCloseMobile} />
          <div className="relative z-10 h-full">{content}</div>
        </div>
      )}
    </>
  );
}
