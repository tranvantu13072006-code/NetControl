import { useEffect, useRef, useState } from 'react';

const paths = {
  topology: 'M9 3h6v5H9z M2 16h6v5H2z M16 16h6v5h-6z M12 8v4 M5 16v-4h14v4',
  zap: 'M13 2 4 14h7l-1 8 10-12h-7z',
  layers: 'm12 3 9 5-9 5-9-5 9-5M3 12l9 5 9-5M3 16l9 5 9-5',
  target: 'M12 3v3m0 12v3M3 12h3m12 0h3M12 6a6 6 0 1 0 0 12 6 6 0 0 0 0-12z M12 11v2',
  bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21a2 2 0 0 0 4 0',
  finance: 'M3 6h18v14H3z M3 6l3-3h12v3 M15 11h6v5h-6z',
  overview: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  machines: 'M4 4h16v12H4z M8 21h8 M12 16v5',
  sessions: 'M12 8v4l3 2 M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0',
  messages: 'M21 11a8 8 0 0 1-8 8H7l-4 3V11a9 9 0 0 1 18 0 M7 10h10 M7 14h6',
  announcements: 'M4 10v5h4l10 4V5L8 10z M8 15l2 6 M21 9v6',
  orders: 'M3 3h2l3 13h11l2-9H6 M9 21h.01 M18 21h.01',
  extensions: 'M12 3a9 9 0 1 0 9 9 M12 8v5h4 M19 2v6 M16 5h6',
  history: 'M3 10a9 9 0 1 1 1 7 M3 4v6h6 M12 7v5l3 2',
  arrow: 'M5 12h14 M14 7l5 5-5 5',
  menu: 'M4 6h16 M4 12h16 M4 18h16',
  support: 'M4 13v-1a8 8 0 0 1 16 0v1 M4 12H2v7h5v-7z M20 12h2v7h-5v-7z M17 21h-5',
  gamepad: 'M7 7h10a4 4 0 0 1 4 3l1 5a3 3 0 0 1-5 3l-2-2H9l-2 2a3 3 0 0 1-5-3l1-5a4 4 0 0 1 4-3z M7 10v4m-2-2h4m6 0h.01m3 0h.01',
  transfer: 'M3 7h17m-4-4 4 4-4 4M21 17H4m4-4-4 4 4 4',
  wifi: 'M3 9a14 14 0 0 1 18 0M6 13a9 9 0 0 1 12 0m-9 4a4 4 0 0 1 6 0m-3 3h.01',
  peripheral: 'M3 6h18v12H3z M6 9h.01m3 0h.01m3 0h.01m3 0h.01m3 0h.01M6 12h.01m3 0h.01m3 0h.01m3 0h.01m3 0h.01m-9 3h6',
  question: 'M12 22a10 10 0 1 0 0-20 10 10 0 1 0 0 20zm-3-13a3 3 0 0 1 6 0c0 2-3 2-3 4m0 4h.01',
  send: 'M22 2 8 16m14-14-6 20-4-10L2 8z',
};
export function Icon({ name, size = 20 }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name] || paths.overview} /></svg>;
}
export function Brand({ small = false, role }) {
  return <a className={`brand ${small ? 'brand-small' : ''}`} href="/" aria-label="NetControl — Trang chủ"><span className="brand-mark">N<span /></span><span>NetControl<small>{role === 'admin' ? 'VẬN HÀNH PHÒNG MÁY' : role === 'client' ? 'PHIÊN SỬ DỤNG' : 'CLIENT–SERVER'}</small></span></a>;
}
// Panels mount on first visit and stay mounted: switching sections preserves drafts,
// paging, request IDs and subscriptions, without opening another Socket.IO connection.
export function useWorkspace(initial = 'overview', scrollBlock = 'start') {
  const [active, setActive] = useState(initial);
  const [visited, setVisited] = useState(() => new Set([initial]));
  const heading = useRef(null), previousSection = useRef(initial);
  function navigate(id) { setVisited(previous => new Set([...previous, id])); setActive(id); }
  useEffect(() => {
    if (previousSection.current === active) return;
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: scrollBlock });
    previousSection.current = active;
  }, [active, scrollBlock]);
  return { active, visited, navigate, heading };
}
export function KeepPanel({ id, workspace, focusLabel, children }) {
  if (!workspace.visited.has(id)) return null;
  const active = workspace.active === id;
  return <div id={`panel-${id}`} hidden={!active} ref={active && focusLabel ? workspace.heading : undefined}
    tabIndex={focusLabel ? -1 : undefined} role={focusLabel ? 'region' : undefined} aria-label={focusLabel}>{children}</div>;
}
export function WorkspaceNav({ items, workspace, label = 'Điều hướng', grouped = false, inline = false }) {
  const [open, setOpen] = useState(false);
  const secondary = new Set(['messages', 'finance', 'history']);
  const center = new Set(['overview','mission-control','assistant']);
  const [servicesOpen, setServicesOpen] = useState(() => secondary.has(workspace.active));
  useEffect(() => { if (grouped && secondary.has(workspace.active)) setServicesOpen(true); }, [grouped, workspace.active]);
  const menuToggle=useRef(null);
  const itemButton = item => <button key={item.id} title={item.label} className={`nav-item ${workspace.active === item.id ? 'active' : ''}`} aria-label={item.badge ? `${item.label}, ${item.badge} ${item.badgeLabel || 'cần xử lý'}` : item.label} aria-current={workspace.active === item.id ? 'page' : undefined} onClick={() => { workspace.navigate(item.id); setOpen(false); }}><Icon name={item.icon || item.id} /><span>{item.shortLabel ?? item.label}</span>{item.badge && <small className="order-nav-badge" aria-hidden="true">{item.badge}</small>}</button>;
  return <>
    {!inline && <button ref={menuToggle} className="mobile-menu" aria-expanded={open} aria-controls="workspace-navigation" onClick={() => setOpen(value => !value)}><Icon name="menu" /> Điều hướng</button>}
    <nav onKeyDown={e=>{if(e.key==='Escape'&&!inline){setOpen(false);menuToggle.current?.focus();}}} id="workspace-navigation" className={`workspace-nav ${inline ? 'nav-inline' : ''} ${open ? 'is-open' : ''}`} aria-label={label}>
      {grouped ? <><div className="nav-group"><p className="nav-group-label">Trung tâm điều hành</p>{items.filter(item => center.has(item.id)).map(itemButton)}</div><div className="nav-group"><p className="nav-group-label">Vận hành hằng ngày</p>{items.filter(item => !center.has(item.id)&&!secondary.has(item.id)).map(itemButton)}</div><details className="nav-services" open={servicesOpen} onToggle={event => setServicesOpen(event.currentTarget.open)}><summary>Dịch vụ phụ</summary><div className="nav-group">{items.filter(item => secondary.has(item.id)).map(itemButton)}</div></details></> : items.map(itemButton)}
    </nav>
  </>;
}
