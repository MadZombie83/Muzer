import {
  Activity,
  Bug,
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
import MediaIcon from './MediaIcon';
import type { InfoPage, MediaKind, ScanResult, ViewName } from '../types';
import { CAPTURE_KIND_ORDER, MEDIA_KINDS, pluralize } from '../lib/metadata';

interface SidebarProps {
  scan: ScanResult;
  view: ViewName;
  onNavigate: (view: ViewName) => void;
  includedCount: number;
  needsAttentionCount: number;
  excludedCount: number;
  captureCounts: Record<MediaKind, { total: number; open: number }>;
  onChangeFolder: () => void;
  onOpenInfo: (page: InfoPage) => void;
  onReportBug: () => void;
}

const NAV_ITEMS: Array<{ view: ViewName; label: string; icon: typeof LayoutDashboard }> = [
  { view: 'overview', label: 'Overview', icon: LayoutDashboard },
  { view: 'library', label: 'Library', icon: ListMusic },
  { view: 'duplicates', label: 'Duplicates', icon: Layers3 },
  { view: 'waveforms', label: 'Waveforms', icon: Activity },
  { view: 'convert', label: 'Convert', icon: RefreshCw },
  { view: 'history', label: 'History', icon: History },
  { view: 'export', label: 'Export', icon: PackageCheck },
];

const CAPTURE_NAV_ITEMS: Array<{ view: ViewName; label: string; kind: MediaKind }> = CAPTURE_KIND_ORDER.map((kind) => ({
  view: MEDIA_KINDS[kind].view,
  label: MEDIA_KINDS[kind].navLabel,
  kind,
}));

export default function Sidebar({
  scan,
  view,
  onNavigate,
  includedCount,
  needsAttentionCount,
  excludedCount,
  captureCounts,
  onChangeFolder,
  onOpenInfo,
  onReportBug,
}: SidebarProps) {
  const items: Array<{ view: ViewName; label: string; icon?: typeof LayoutDashboard; kind?: MediaKind }> = [
    NAV_ITEMS[0],
    NAV_ITEMS[1],
    ...CAPTURE_NAV_ITEMS.filter((item) => captureCounts[item.kind].total > 0),
    ...NAV_ITEMS.slice(2),
  ];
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
            const kindInfo = item.kind ? MEDIA_KINDS[item.kind] : null;
            const captureSummary = item.kind ? captureCounts[item.kind] : null;
            return (
              <button
                key={item.view}
                type="button"
                className={`nav-item ${active ? 'is-active' : ''}`}
                onClick={() => onNavigate(item.view)}
                aria-current={active ? 'page' : undefined}
              >
                {item.kind ? (
                  <MediaIcon kind={item.kind} size={19} strokeWidth={1.9} aria-hidden />
                ) : Icon ? (
                  <Icon size={19} strokeWidth={1.9} aria-hidden="true" />
                ) : null}
                <span className="nav-item__label">{item.label}</span>
                {item.view === 'library' && needsAttentionCount > 0 && (
                  <span className="nav-badge nav-badge--amber" title={pluralize(needsAttentionCount, 'song needs', 'songs need') + ' attention'}>
                    {needsAttentionCount}
                  </span>
                )}
                {kindInfo && captureSummary && captureSummary.open > 0 && (
                  <span
                    className="nav-badge nav-badge--amber"
                    title={captureSummary.open === 1
                      ? `This ${kindInfo.singular} still needs to be split or named`
                      : `These ${kindInfo.plural} still need to be split or named`}
                  >
                    {captureSummary.open}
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
          <button type="button" className="sidebar__utility-button" onClick={onReportBug}>
            <Bug size={13} aria-hidden="true" /> Report a bug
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
