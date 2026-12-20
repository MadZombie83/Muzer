import {
  Activity,
  CassetteTape,
  CircleHelp,
  FolderOpen,
  History,
  Info as InfoIcon,
  LayoutDashboard,
  ListMusic,
  Layers3,
  PackageCheck,
  RefreshCw,
  Scale,
  ShieldCheck,
} from 'lucide-react';
import Logo from './Logo';
import type { InfoPage, ScanResult, ViewName } from '../types';
import { pluralize } from '../lib/metadata';

interface SidebarProps {
  scan: ScanResult;
  view: ViewName;
  onNavigate: (view: ViewName) => void;
  includedCount: number;
  needsAttentionCount: number;
  excludedCount: number;
  tapeCount: number;
  tapesOpenCount: number;
  onChangeFolder: () => void;
  onOpenInfo: (page: InfoPage) => void;
}

const NAV_ITEMS: Array<{ view: ViewName; label: string; icon: typeof LayoutDashboard }> = [
  { view: 'overview', label: 'Overview', icon: LayoutDashboard },
  { view: 'library', label: 'Library', icon: ListMusic },
  { view: 'tapes', label: 'Tapes', icon: CassetteTape },
  { view: 'duplicates', label: 'Duplicates', icon: Layers3 },
  { view: 'waveforms', label: 'Waveforms', icon: Activity },
  { view: 'convert', label: 'Convert', icon: RefreshCw },
  { view: 'history', label: 'History', icon: History },
  { view: 'export', label: 'Export', icon: PackageCheck },
];

export default function Sidebar({
  scan,
  view,
  onNavigate,
  includedCount,
  needsAttentionCount,
  excludedCount,
  tapeCount,
  tapesOpenCount,
  onChangeFolder,
  onOpenInfo,
}: SidebarProps) {
  const items = NAV_ITEMS.filter((item) => item.view !== 'tapes' || tapeCount > 0);
  const roots = scan.roots && scan.roots.length ? scan.roots : [{ path: scan.rootPath, name: scan.rootName }];
  const multiRoot = roots.length > 1 || (scan.stats.rootsCount || 0) > 1;
  const folderLabel = multiRoot ? `${roots.length} music folders` : 'Music folder';
  const folderPaths = multiRoot
    ? `${roots.slice(0, 2).map((root) => root.path).join(' · ')}${roots.length > 2 ? ` · +${roots.length - 2} more` : ''}`
    : scan.rootPath;

  return (
    <aside className="sidebar">
      <div className="sidebar__top">
        <div className="sidebar__brand">
          <Logo />
        </div>

        <div className="sidebar__folder">
          <span className="sidebar__eyebrow">{scan.demo ? 'Demo library' : folderLabel}</span>
          <strong className="sidebar__folder-name">{scan.rootName}</strong>
          <span
            className="sidebar__folder-path"
            title={roots.map((root) => root.path).join('\n')}
          >
            {folderPaths}
          </span>
          <button type="button" className="sidebar__change" onClick={onChangeFolder}>
            <FolderOpen size={14} aria-hidden="true" />
            Change folder
          </button>
        </div>

        <nav className="sidebar__nav" aria-label="Workspace sections">
          {items.map((item) => {
            const Icon = item.icon;
            const active = view === item.view;
            return (
              <button
                key={item.view}
                type="button"
                className={`nav-item ${active ? 'is-active' : ''}`}
                onClick={() => onNavigate(item.view)}
                aria-current={active ? 'page' : undefined}
              >
                <Icon size={19} strokeWidth={1.9} aria-hidden="true" />
                <span className="nav-item__label">{item.label}</span>
                {item.view === 'library' && needsAttentionCount > 0 && (
                  <span className="nav-badge nav-badge--amber" title={pluralize(needsAttentionCount, 'song needs', 'songs need') + ' attention'}>
                    {needsAttentionCount}
                  </span>
                )}
                {item.view === 'tapes' && tapesOpenCount > 0 && (
                  <span
                    className="nav-badge nav-badge--amber"
                    title={tapesOpenCount === 1 ? 'This tape still needs to be split or named' : 'These tapes still need to be split or named'}
                  >
                    {tapesOpenCount}
                  </span>
                )}
                {item.view === 'duplicates' && excludedCount > 0 && (
                  <span className="nav-badge" title={`${pluralize(excludedCount, 'copy', 'copies')} left out of the clean copy`}>
                    {excludedCount}
                  </span>
                )}
                {item.view === 'export' && includedCount > 0 && (
                  <span className="nav-badge nav-badge--muted" title={`${pluralize(includedCount, 'song')} in the clean copy`}>
                    {includedCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="sidebar__bottom">
        <nav className="sidebar__utility" aria-label="Help and legal">
          <button type="button" className="sidebar__utility-button" onClick={() => onOpenInfo('help')}>
            <CircleHelp size={13} aria-hidden="true" /> Help
          </button>
          <button type="button" className="sidebar__utility-button" onClick={() => onOpenInfo('about')}>
            <InfoIcon size={13} aria-hidden="true" /> About
          </button>
          <button type="button" className="sidebar__utility-button" onClick={() => onOpenInfo('legal')}>
            <Scale size={13} aria-hidden="true" /> Legal
          </button>
        </nav>
        <div className="sidebar__note">
          <ShieldCheck size={20} aria-hidden="true" />
          <div>
            <strong>Originals stay untouched.</strong>
            <span>Clean copies and conversions go only to new folders.</span>
          </div>
        </div>
      </div>
    </aside>
  );
}
