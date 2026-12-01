import { Icon } from '../components/Workspace.jsx';

const paths = {
  cube: 'm12 2 9 5v10l-9 5-9-5V7l9-5z M3 7l9 5 9-5 M12 12v10',
  server: 'M3 3h18v7H3z M3 14h18v7H3z M7 6.5h.01 M7 17.5h.01 M11 6.5h6 M11 17.5h6',
  device: 'M3 7h18v10H3z M7 12h.01 M12 12h.01 M17 12h.01',
  unknown: 'M12 18h.01 M9 9a3 3 0 1 1 4 2.8c-.7.3-1 1-1 2.2 M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0z',
  search: 'M18 18l4 4 M14.9 5.1a7 7 0 1 1-9.8 9.8 7 7 0 0 1 9.8-9.8z',
  alert: 'M12 8v5 M12 17h.01 M10.3 3.8 2.2 18a1.5 1.5 0 0 0 1.3 2.2h17a1.5 1.5 0 0 0 1.3-2.2L13.7 3.8a2 2 0 0 0-3.4 0z',
  unlink: 'm3 3 18 18 M10 14l4-4 M8.7 17.2l-1.1 1.1a3.2 3.2 0 0 1-4.5-4.5l2.6-2.6 M15.3 6.8l1.1-1.1a3.2 3.2 0 0 1 4.5 4.5l-2.6 2.6',
  fit: 'M8 3H3v5 M16 3h5v5 M21 16v5h-5 M3 16v5h5 M8 8h8v8H8z',
  target: 'M12 2v4 M12 18v4 M2 12h4 M18 12h4 M18 12a6 6 0 1 1-12 0 6 6 0 0 1 12 0z',
  plus: 'M12 5v14 M5 12h14',
  minus: 'M5 12h14',
  rotateLeft: 'M10 7H4V1 M4 7a9 9 0 1 1-1 9',
  rotateRight: 'M14 7h6V1 M20 7a9 9 0 1 0 1 9',
  caret: 'm6 9 6 6 6-6',
  close: 'm6 6 12 12 M18 6 6 18',
  live: 'M2 12h4l3-6 4 12 3-6h6',
};

export function MissionIcon({ name, size = 18 }) {
  if (!Object.hasOwn(paths, name)) return <Icon name={name} size={size} />;
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}
