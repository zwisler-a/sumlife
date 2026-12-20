import { NavLink } from 'react-router';
import type { ReactNode } from 'react';
import { t, type MessageKey } from '../i18n';
import { cn } from '../components/ui';
import { useAddSheet } from './AddSheetContext';

type NavItem = { to: string; label: MessageKey; icon: ReactNode };

const iconProps = {
  width: 24,
  height: 24,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
};

const left: NavItem[] = [
  {
    to: '/',
    label: 'nav.today',
    icon: (
      <svg {...iconProps}>
        <circle cx="12" cy="12" r="8" />
        <circle cx="12" cy="12" r="3" />
      </svg>
    ),
  },
  {
    // recipes from Mealie (ADR-0089): a cooking pot
    to: '/rezepte',
    label: 'nav.recipes',
    icon: (
      <svg {...iconProps}>
        <path d="M4 10h16v6a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4Z" />
        <path d="M2 10h2M20 10h2M9 6c0-1 1-1 1-2M14 6c0-1 1-1 1-2" />
      </svg>
    ),
  },
];
const right: NavItem[] = [
  {
    to: '/fortschritt',
    label: 'nav.progress',
    icon: (
      <svg {...iconProps}>
        <path d="M4 20h16" />
        <path d="M6 16l4-5 3 3 5-7" />
      </svg>
    ),
  },
  {
    to: '/einstellungen',
    label: 'nav.settings',
    icon: (
      <svg {...iconProps}>
        <circle cx="12" cy="12" r="3" />
        <path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1" />
      </svg>
    ),
  },
];

function Item({ item }: { item: NavItem }) {
  return (
    <li className="min-w-0 flex-auto">
      <NavLink
        to={item.to}
        end={item.to === '/'}
        className={({ isActive }) =>
          cn(
            'flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-xl text-center text-xs leading-tight font-medium',
            isActive ? 'text-primary' : 'text-muted hover:text-fg',
          )
        }
      >
        {item.icon}
        <span className="max-w-full hyphens-auto [overflow-wrap:anywhere]">{t(item.label)}</span>
      </NavLink>
    </li>
  );
}

export function BottomNav() {
  const addSheet = useAddSheet();
  return (
    <nav
      aria-label={t('nav.label')}
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur"
    >
      {/* Two equal halves around the centred add button; inside a half the items size to their
          labels, so "Einstellungen" fits at 100 % and labels only wrap when text is enlarged. */}
      <div className="mx-auto flex max-w-content items-center px-1">
        <ul className="flex min-w-0 flex-1">
          {left.map((item) => (
            <Item key={item.to} item={item} />
          ))}
        </ul>
        <div className="flex shrink-0 justify-center px-0.5">
          <button
            type="button"
            onClick={() => addSheet.open()}
            aria-label={t('nav.add')}
            aria-haspopup="dialog"
            className="-mt-6 inline-flex size-16 max-h-[64px] max-w-[64px] items-center justify-center rounded-full bg-primary text-primary-fg shadow-lg ring-4 ring-bg transition hover:opacity-90"
          >
            <svg {...iconProps} width={32} height={32} strokeWidth={2.5}>
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
        </div>
        <ul className="flex min-w-0 flex-1">
          {right.map((item) => (
            <Item key={item.to} item={item} />
          ))}
        </ul>
      </div>
    </nav>
  );
}
