import express from 'express';
import { randomUUID } from 'node:crypto';
import cors from 'cors';
import { createServer } from 'node:http';
import { createServer as createSecureServer } from 'node:https';
import { resolve } from 'node:path';
import { Server } from 'socket.io';
import { readMachines } from './db/pool.js';
import { registerMachineSockets } from './socket/machines.js';
import { logicalSourceGuard } from './sourceRecovery.js';
import { createSessionManager } from './db/sessions.js';
import { registerSessionSockets } from './socket/sessions.js';
import { createAuth, registerAuthentication, AccessError } from './auth.js';
import { registerAccounts } from './accounts.js';
import { registerMessages } from './messages.js';
import { registerCommunications } from './communications.js';
import { registerOrders } from './orders.js';
import { registerExtensions } from './extensions.js';
import { registerFinance } from './finance.js';
import { loadPaymentConfig } from './vietqr.js';
import { isLoopbackBind, isLoopbackRequest } from './loopback.js';
import { registerVietQrPreview } from './vietqrPreview.js';
import { registerPublicRoom } from './publicRoom.js';
import { registerNotifications } from './notifications.js';
import { observeSessionNotifications } from './sessionNotifications.js';
import { readMissionTopology } from './missionTopology.js';
import { registerAgentMonitoring } from './agentMonitoring.js';
import { handoffTableReady, registerHandoffLookup } from './db/handoffOperations.js';
import { createLocalAgentListener } from './localAgentListener.js';
import { withSingleHostProfiles } from './singleHostRoom.js';
import { assertSupportDestination, registerSupport, supportTablesReady } from './support.js';
import { registerAssistant } from './assistant/register.js';
import {registerPublicCatalog} from './publicCatalog.js';
import {registerSessionFacts} from './sessionFacts.js';

function listenOn(server, port, host) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve(server.address());
    });
  });
}

export async function createNetControlServer({ pool, config, paymentConfig, enableVietQrPreview = false,
  topologyFile = process.env.NETCONTROL_TOPOLOGY_FILE, frontendDir }) {
  const localAgent = config.localAgentTls;
  if (localAgent && (config.host !== '127.0.0.1' || config.tls || config.agentLoopback || !config.agentMonitoring ||
      !Number.isInteger(localAgent.port) || localAgent.port < 1024 || localAgent.port > 65535 || localAgent.port === 3000)) {
    throw new Error('LOCAL_AGENT_BIND_INVALID');
  }
  // Startup fails if MariaDB/table is unavailable. No fake catalog fallback.
  const rows = await readMachines(pool);
  const catalog = config.singleHostRoom ? await withSingleHostProfiles(pool, rows) : rows;
  const handoffStorage = await handoffTableReady(pool);
  const handoffAvailable = config.handoffOperations === true && handoffStorage;
  const handoffUnavailable = config.handoffOperations === true && !handoffAvailable;
  const supportEnabled = config.smartSupport === true && await supportTablesReady(pool);
  const sessions = await createSessionManager(pool, catalog, { handoffAvailable, handoffUnavailable,
    assertRental: supportEnabled ? assertSupportDestination : undefined });
  const auth = await createAuth(pool);
  const app = express();
  app.disable('x-powered-by');
  if (localAgent) app.use((request, response, next) => {
    if (isLoopbackRequest(request)) return next();
    response.status(403).json({ code: 'LOCAL_REQUEST_REQUIRED' });
  });
  app.use(cors({ origin: config.origins }));
  app.use(express.json({ limit: '8kb' }));
  app.use('/api', (_request, response, next) => { response.set('Cache-Control', 'no-store'); next(); });
  const httpServer = config.tls ? createSecureServer(config.tls, app) : createServer(app);
  const io = new Server(httpServer, { cors: { origin: config.origins },
    ...(localAgent ? { allowRequest: (request, callback) => callback(null, isLoopbackRequest(request)) } : {}) });
  const serverInstanceId = randomUUID();
  registerAuthentication(app, io, pool, auth);
  const notifications = await registerNotifications(app, io, pool, auth, supportEnabled);
  const supportReady = supportEnabled && notifications.durable;
  const unavailableCode = config.smartSupport === true && !supportEnabled ? 'SUPPORT_MIGRATION_REQUIRED' : 'SUPPORT_UNAVAILABLE';
  registerAccounts(app, pool, auth);
  registerHandoffLookup(app, pool, auth, handoffStorage);
  const machines = registerMachineSockets(io, catalog, serverInstanceId);
  const assertSource = config.singleHostRoom && supportReady ? logicalSourceGuard(machines, auth) : undefined;
  const monitoring = await registerAgentMonitoring(app, { pool, io, auth, catalog, machines, sessions, notifications,
    host: config.host, enabled: config.agentMonitoring, loopback: config.agentLoopback === true && process.env.NODE_ENV !== 'production',
    localManagement: Boolean(localAgent), overrides: config.agentPolicy });
  const checkDatabase = () => pool.execute('SELECT 1');
  const room = registerPublicRoom(app, { machines, sessions, checkDatabase });
  const operational = observeSessionNotifications({ sessions, machines, notifications, pool, serverInstanceId });
  const updateRoom = () => { room.schedule(); operational.schedule(); };
  machines.onChange(updateRoom);
  registerSessionSockets(io, sessions, auth, machines, { serverInstanceId, checkDatabase, onRoomChange: updateRoom,
    notifications, handoffAvailable, handoffUnavailable, assertSource });
  operational.schedule();
  const support = registerSupport(app,{pool,auth,sessions,machines,notifications,catalog,handoffAvailable,enabled:supportReady,unavailableCode,assertSource});
  await support?.refreshMachines();
  if (support) io.on('connection',socket=>{
    if (socket.data.role === 'admin') void support.refreshMachines().catch(()=>{});
  });
  const { limit } = registerMessages(app, io, pool, auth, notifications, support);
  registerCommunications(app, io, pool, auth, machines, limit, notifications);
  const payment = paymentConfig ?? await loadPaymentConfig();
  registerOrders(app, io, pool, auth, limit, payment, notifications);
  registerFinance(app, pool, auth);
  const extensions = await registerExtensions(app, io, pool, auth, limit, sessions, payment, notifications);
  const assistant = await registerAssistant(app, { pool, auth, machines, catalog, supportReady, payment, config });
  registerPublicCatalog(app,{pool});
  registerSessionFacts(app,{pool,auth});
  if (enableVietQrPreview && isLoopbackBind(config.host) && process.env.NODE_ENV !== 'production') {
    registerVietQrPreview(app, { pool, auth, listeningAddress: () => httpServer.address()?.address });
  }

  app.get('/api/health', async (_request, response) => {
    try {
      await pool.execute('SELECT 1');
      response.json({ status: 'ok', service: 'NetControl', database: 'connected',
        ...(config.databaseTarget && { databaseTarget:config.databaseTarget, migrationReady:supportReady }),
        ...(config.releaseFeatures && { features: config.releaseFeatures }),
        ...(config.smartSupport === true && { smartSupport: supportReady ? { enabled:true } : { enabled:false, code:unavailableCode } }) });
    } catch {
      response.status(503).json({ status: 'error', service: 'NetControl', database: 'unavailable',
        ...(config.databaseTarget && { databaseTarget:config.databaseTarget }) });
    }
  });

  app.get('/api/public/machines', (_request, response) => {
    response.json({ machines: machines.publicSnapshot(), observedAt: Date.now() });
  });

  app.get('/api/machines', auth.middleware('admin'), (_request, response) => {
    const state = sessions.snapshot();
    response.json({ ...machines.snapshot(), serverNow: state.serverNow,
      machines: machines.snapshot().machines.map(machine => ({ ...machine, session: state.sessions[machine.machineId] })) });
  });
  app.get('/api/admin/mission-topology', auth.middleware('admin'), async (_request, response) => {
    response.json(await readMissionTopology(topologyFile, catalog));
  });
  if (frontendDir) {
    app.get(['/', '/admin', '/admin/mission-control', '/client/:machineId'], (_request, response) => {
      response.sendFile('index.html', { root: frontendDir });
    });
    for (const directory of ['assets', 'menu', 'menu1']) {
      app.use('/' + directory, express.static(resolve(frontendDir, directory), { index: false, dotfiles: 'deny' }));
    }
  }
  app.use((_request, response) => response.status(404).json({ error: 'NOT_FOUND' }));
  app.use((error, _request, response, _next) => {
    const status = error instanceof AccessError ? error.status : error.type === 'entity.too.large' ? 413 : error.type === 'entity.parse.failed' ? 400 : 503;
    response.status(status).json({ code: error instanceof AccessError ? error.code : 'REQUEST_FAILED',
      message: error instanceof AccessError ? error.message : 'Không xử lý được yêu cầu. Kiểm tra kết nối hoặc dữ liệu nhập.' });
  });

  const agentServer = localAgent ? createLocalAgentListener(localAgent.options, app) : null;
  return {
    httpServer,
    io,
    async listen(port = config.port, host = config.host) {
      if (agentServer && (host !== '127.0.0.1' || port === 3000 || port === localAgent.port)) throw new Error('LOCAL_AGENT_BIND_INVALID');
      if (agentServer) await listenOn(agentServer, localAgent.port, host);
      try { return await listenOn(httpServer, port, host); }
      catch (error) {
        if (agentServer) await new Promise(resolve => agentServer.close(resolve));
        throw error;
      }
    },
    async close() {
      assistant.close();
      room.close();
      await monitoring.close();
      await operational.close();
      await extensions.close();
      await sessions.close();
      await Promise.all([
        new Promise(resolve => io.close(() => resolve())),
        agentServer?.listening ? new Promise(resolve => agentServer.close(() => resolve())) : undefined,
      ]);
    },
  };
}

