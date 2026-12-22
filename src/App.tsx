import { Flag, Gauge, History as HistoryIcon, Timer } from 'lucide-react';
import { useState } from 'react';
import { controller } from './app/controller';
import { Cockpit } from './components/Cockpit';
import { Drag } from './components/Drag';
import { History } from './components/History';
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
  const [tab, setTab] = useState<(typeof TABS)[number]['id']>('cockpit');
  useVersion();
  const { View } = TABS.find((t) => t.id === tab)!;

  return (
    <div className="flex h-dvh flex-col pt-[env(safe-area-inset-top)] short:flex-row-reverse">
      <div className="mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col gap-1 px-3 pt-1">
        <TopBar />
        <main className={`min-h-0 flex-1 pb-2 ${tab === 'history' ? 'overflow-y-auto' : 'overflow-hidden'}`}>
          <View />
        </main>
      </div>
      <nav
        aria-label="Modos"
        className="flex shrink-0 border-t border-line bg-panel pb-[env(safe-area-inset-bottom)] short:w-20 short:flex-col short:border-r short:border-t-0 short:pl-[env(safe-area-inset-left)]"
      >
        {TABS.map(({ id, label, Icon }) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            aria-current={tab === id ? 'page' : undefined}
            className={`flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-xs active:scale-95 ${tab === id ? 'bg-line/40 font-bold text-accent' : 'text-muted'}`}
          >
            <span className="relative">
              <Icon size={22} />
              {id === 'cockpit' && controller.recording && <span className="absolute -right-2 -top-1 size-2.5 rounded-full bg-danger" />}
            </span>
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}
