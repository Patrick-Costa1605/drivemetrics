import { Flag, Gauge, History as HistoryIcon, Timer } from 'lucide-react';
import { controller } from './app/controller';
import { Cockpit } from './components/Cockpit';
import { ConfirmHost } from './components/confirm';
import { Drag } from './components/Drag';
import { History } from './components/History';
import { goTo, useTab } from './components/nav';
import { Stage } from './components/Stage';
import { useVersion } from './components/store';
import { TopBar } from './components/TopBar';

const TABS = [
  { id: 'cockpit', label: 'Cockpit', Icon: Gauge, View: Cockpit },
  { id: 'drag', label: 'Drag', Icon: Timer, View: Drag },
  { id: 'stage', label: 'Troço', Icon: Flag, View: Stage },
  { id: 'history', label: 'Histórico', Icon: HistoryIcon, View: History },
] as const;

export default function App() {
  const tab = useTab();
  useVersion();
  const { View } = TABS.find((t) => t.id === tab)!;
  const scrolls = tab === 'history';

  return (
    <div className="flex h-dvh flex-col pt-[env(safe-area-inset-top)] short:flex-row-reverse desk:flex-row-reverse">
      <div
        className={`mx-auto flex min-h-0 w-full min-w-0 flex-1 flex-col px-3 short:pr-[max(0.75rem,env(safe-area-inset-right))] desk:px-6 ${scrolls ? 'max-w-[90rem]' : 'max-w-5xl'}`}
      >
        <TopBar />
        <main id="main" className={`min-h-0 flex-1 pb-2 pt-1 ${scrolls ? 'overflow-y-auto' : 'overflow-hidden desk:flex desk:flex-col desk:justify-center'}`}>
          {scrolls ? (
            <View />
          ) : (
            // no desktop, uma área de trabalho centrada em vez de conteúdo espalhado pela janela
            <div className="h-full w-full desk:mx-auto desk:max-h-[40rem] desk:max-w-[68rem]">
              <View />
            </div>
          )}
        </main>
      </div>
      <nav
        aria-label="Modos"
        className="flex shrink-0 border-t border-line pb-[env(safe-area-inset-bottom)] short:w-20 short:flex-col short:border-r short:border-t-0 short:pl-[env(safe-area-inset-left)] desk:w-50 desk:flex-col desk:border-r desk:border-t-0 desk:pt-3"
      >
        <span aria-hidden className="hidden px-5 pb-4 text-lg font-bold desk:block">
          DriveMetrics
        </span>
        {TABS.map(({ id, label, Icon }) => (
          <button
            key={id}
            onClick={() => goTo(id)}
            aria-current={tab === id ? 'page' : undefined}
            className={`relative flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-sm font-bold active:scale-[.98] desk:flex-none desk:flex-row desk:justify-start desk:gap-3 desk:px-5 ${tab === id ? 'bg-panel text-ink' : 'text-muted'}`}
          >
            {/* a marca (forma) indica o separador ativo, além da cor */}
            {tab === id && (
              <span
                aria-hidden
                className="absolute inset-x-[22%] top-0 h-[3px] bg-accent short:inset-x-auto short:inset-y-[22%] short:left-0 short:h-auto short:w-[3px] desk:inset-x-auto desk:inset-y-2 desk:left-0 desk:h-auto desk:w-[3px]"
              />
            )}
            <span className="relative">
              <Icon size={22} />
              {id === 'cockpit' && controller.recording && <span className="absolute -right-2 -top-1 size-2.5 rounded-full bg-danger" />}
            </span>
            {label}
            {id === 'cockpit' && controller.recording && <span className="sr-only">(a gravar)</span>}
          </button>
        ))}
      </nav>
      <ConfirmHost />
    </div>
  );
}
