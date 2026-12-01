import React from 'react';
import { createRoot } from 'react-dom/client';
import { AdminPage } from './pages/AdminPage.jsx';
import { HomePage } from './pages/HomePage.jsx';
import './styles.css';
import './workspace.css';
import './product31.css';

const ClientPage = React.lazy(() => import('./pages/ClientPage.jsx').then(module => ({ default: module.ClientPage })));

function App() {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  const allowPreview = import.meta.env.DEV && ['127.0.0.1', 'localhost', '[::1]'].includes(window.location.hostname);
  if (path === '/admin') return <AdminPage allowPreview={allowPreview} />;
  if (path === '/admin/mission-control') return <AdminPage allowPreview={allowPreview} initialSection="mission-control" />;
  if (allowPreview && path === '/admin/vietqr-preview') return <AdminPage allowPreview initialSection="vietqr-preview" />;
  const match = path.match(/^\/client\/([^/]+)$/);
  if (match) {
    try {
      return <React.Suspense fallback={<p className="identity-note" role="status">Đang mở máy trạm…</p>}>
        <ClientPage machineId={decodeURIComponent(match[1])} />
      </React.Suspense>;
    }
    catch { /* Malformed URL falls through to the workstation picker. */ }
  }
  return <HomePage />;
}

const root = createRoot(document.getElementById('root'));
root.render(<React.StrictMode><App /></React.StrictMode>);
if (import.meta.hot) import.meta.hot.dispose(() => root.unmount());
