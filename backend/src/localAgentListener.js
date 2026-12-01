import { createServer } from 'node:https';
import { isLoopbackRequest } from './loopback.js';

const agentEndpoints = /^\/api\/agent\/v1\/(enroll|challenge|connect|report|leave)$/;
const adminLogin = new Set(['/api/auth/login', '/api/auth/logout']);
const management = '/api/admin/agent-devices/PC-01';

export function allowedLocalAgentRequest(method, url) {
  const path = url?.split('?', 1)[0];
  if (method === 'GET') return path === management;
  return method === 'POST' && (agentEndpoints.test(path) || adminLogin.has(path) ||
    path === management + '/pairing' || path === management + '/revoke');
}

export function createLocalAgentListener(options, app) {
  return createServer({ ...options, minVersion: 'TLSv1.2' }, (request, response) => {
    if (!isLoopbackRequest(request) || request.headers.origin !== undefined ||
        !allowedLocalAgentRequest(request.method, request.url)) {
      response.writeHead(404, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return response.end('{"code":"NOT_FOUND"}');
    }
    app(request, response);
  });
}
