const express = require('express');
const session = require('express-session');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('node:path');
const fs = require('node:fs/promises');
const { validateAppState } = require('../utils/appState');
const { atomicWrite } = require('../utils/atomicFile');
const { validateConfig } = require('../utils/config');
const roleLists = require('../utils/roleLists');
const { FileSessionStore } = require('../utils/sessionStore');

async function startDashboard({ config, logger, runtime }) {
  if (!config.sessionSecret || config.sessionSecret.length < 32) {
    throw new Error('Session secret is not configured correctly.');
  }
  validateConfig(config);
  await fs.mkdir(config.dataDir, { recursive: true, mode: 0o700 });
  if (config.dashboardPasswordGenerated) {
    // Deliberately outside the structured logger so the operator can read it in the host console.
    console.log('=== VORTEX DASHBOARD PASSWORD (auto-generated once): ' + config.dashboardPassword +
      ' === saved in data/dashboard-password - set DASHBOARD_PASSWORD to override ===');
  }
  const app = express();
  app.disable('x-powered-by');
  // 'auto' keeps the dashboard reachable over plain HTTP (Wispbyte IP:port) while still
  // marking the cookie Secure when the request truly arrives over TLS - no env var needed.
  const cookieSetting = process.env.COOKIE_SECURE;
  const secureCookies = cookieSetting === 'true' ? true : cookieSetting === 'false' ? false : 'auto';
  app.set('trust proxy', 1);
  app.use(helmet({ contentSecurityPolicy: { directives: {
    defaultSrc: ["'self'"], scriptSrc: ["'self'"],
    styleSrc: ["'self'", 'https://fonts.googleapis.com'],
    fontSrc: ["'self'", 'https://fonts.gstatic.com'], imgSrc: ["'self'", 'data:'],
    // Plain-HTTP hosts (e.g. a Wispbyte IP:port address) have no TLS, so
    // 'upgrade-insecure-requests' would rewrite /css and /js to https:// and
    // the browser would block every asset - the dashboard renders unstyled.
    upgradeInsecureRequests: null
  } }, hsts: false }));
  // Send HSTS only when the request actually arrived over TLS.
  app.use((req, res, next) => {
    if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  });
  app.use(express.json({ limit: '8mb' }));
  const dashboardSessionStore = new FileSessionStore({ directory: path.join(config.dataDir, 'dashboard-sessions'), logger });
  app.use(session({
    store: dashboardSessionStore,
    name: 'vortex.sid', secret: config.sessionSecret, resave: false, saveUninitialized: false, proxy: true,
    cookie: { httpOnly: true, sameSite: 'strict', secure: secureCookies, maxAge: 1000 * 60 * 60 * 8 }
  }));

  const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 8, standardHeaders: true, legacyHeaders: false });
  const requireAuth = (req, res, next) => {
    if (!req.session?.authenticated) return res.status(401).json({ error: 'Authentication required' });
    if (!['owner', 'admin'].includes(req.session.role)) req.session.role = 'admin';
    next();
  };
  const csrf = (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const origin = req.get('origin');
    if (origin) {
      let originUrl;
      try { originUrl = new URL(origin); }
      catch { return res.status(403).json({ error: 'Origin rejected' }); }
      const requestHost = String(req.get('host') || '').toLowerCase();
      // Vercel rewrites requests to the Render origin. In that setup the browser
      // Origin is the public Vercel hostname while Host is the private upstream
      // Render hostname. Trust only explicit public origins (or the direct host).
      const configuredOrigins = String(process.env.DASHBOARD_ALLOWED_ORIGINS || 'https://vortex-v2-seven.vercel.app,https://vortex-v2-magnus-1c6d.vercel.app,https://vortex-v2-git-main-magnus-1c6d.vercel.app')
        .split(',').map(value => value.trim()).filter(Boolean);
      const allowedHosts = new Set([requestHost]);
      for (const value of configuredOrigins) {
        try {
          const allowed = new URL(value);
          if (['http:', 'https:'].includes(allowed.protocol) && !allowed.username && !allowed.password &&
              allowed.pathname === '/' && !allowed.search && !allowed.hash) {
            allowedHosts.add(allowed.host.toLowerCase());
          }
        } catch {}
      }
      if (!['http:', 'https:'].includes(originUrl.protocol) ||
          !allowedHosts.has(originUrl.host.toLowerCase()) ||
          originUrl.username || originUrl.password || originUrl.pathname !== '/' ||
          originUrl.search || originUrl.hash) {
        return res.status(403).json({ error: 'Origin rejected' });
      }
    }
    if (!req.session.csrfToken || req.get('x-csrf-token') !== req.session.csrfToken) return res.status(403).json({ error: 'CSRF validation failed' });
    next();
  };

  app.get('/health', (req, res) => {
    const primary = runtime.getState();
    res.json({
      status: 'ok',
      bot: 'VORTEX',
      botConnected: !!primary.connected,
      accounts: { primary: { configured: !!primary.appStateConfigured, connected: !!primary.connected, sessionHealth: primary.sessionHealth } }
    });
  });
  app.get('/login', (req, res) => res.sendFile(path.join(__dirname, 'public', 'login.html')));
  app.post('/api/login', loginLimiter, (req, res) => {
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const role = password && password === config.dashboardPassword ? 'owner' :
      (config.adminDashboardPassword && password === config.adminDashboardPassword ? 'admin' : '');
    if (!role) {
      logger.warn('DASHBOARD_LOGIN_FAILED');
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    req.session.regenerate(err => {
      if (err) return res.status(500).json({ error: 'Login failed' });
      req.session.authenticated = true;
      req.session.role = role;
      req.session.csrfToken = require('node:crypto').randomBytes(24).toString('hex');
      // Persist the authenticated session before reporting login success.
      req.session.save(saveErr => {
        if (saveErr) {
          logger.error('DASHBOARD_SESSION_SAVE_FAILED', { error: String(saveErr.message || saveErr).slice(0, 160) });
          return res.status(500).json({ error: 'Could not save login session' });
        }
        res.json({ ok: true, role, csrfToken: req.session.csrfToken });
      });
    });
  });
  app.post('/api/logout', requireAuth, csrf, (req, res) => req.session.destroy(() => res.json({ ok: true })));
  app.get('/api/session', requireAuth, (req, res) => res.json({ authenticated: true, role: req.session.role, ownerID: config.ownerID || '', csrfToken: req.session.csrfToken }));

  app.use('/api', requireAuth, csrf);
  app.use('/api', (req, res, next) => {
    if (req.session.role === 'owner') return next();
    const pathOnly = req.originalUrl.split('?')[0];
    if (pathOnly === '/api/logout') return next();
    const readOnly = req.method === 'GET' && (
      ['/api/status', '/api/commands'].includes(pathOnly) || pathOnly.startsWith('/api/messenger/') ||
      pathOnly === '/api/events' || pathOnly === '/api/logs'
    );
    if (readOnly) return next();
    return res.status(403).json({ error: 'Owner access required' });
  });
  function messengerRuntime(req, res) {
    const state = runtime.getState();
    if (!state.appStateConfigured) { res.status(403).json({ error: 'Link the primary account AppState/cookies first to unlock Messenger.' }); return null; }
    if (!state.connected) { res.status(409).json({ error: 'The primary account is offline. Connect it before opening Messenger.' }); return null; }
    return runtime;
  }
  app.get('/api/messenger/status', (req, res) => {
    const state = runtime.getState();
    res.json({ configured: !!state.appStateConfigured, connected: !!state.connected, account: '1' });
  });
  app.get('/api/messenger/threads', async (req, res) => {
    const selected = messengerRuntime(req, res); if (!selected) return;
    try {
      const folder = String(req.query.folder || 'inbox');
      const threads = await selected.listMessengerThreads(folder);
      res.json({ folder, threads: threads.map(t => ({
        threadID: String(t.threadID || t.threadId || t.id || ''),
        name: String(t.name || t.threadName || t.snippet || 'Messenger conversation').slice(0, 180),
        snippet: String(t.snippet || t.lastMessage || '').slice(0, 300),
        timestamp: Number(t.timestamp || t.lastMessageTimestamp || 0) || null,
        unreadCount: Number(t.unreadCount || t.unread_count || 0) || 0,
        isGroup: !!(t.isGroup || t.is_group)
      })).filter(t => /^\d{1,40}$/.test(t.threadID)) });
    } catch (e) { res.status(503).json({ error: String(e.message || e).slice(0, 220) }); }
  });
  app.get('/api/messenger/threads/:id/messages', async (req, res) => {
    const selected = messengerRuntime(req, res); if (!selected) return;
    try {
      const messages = await selected.getMessengerHistory(req.params.id, 40);
      res.json({ messages: messages.map(m => ({
        messageID: String(m.messageID || m.messageId || m.id || ''),
        senderID: String(m.senderID || m.senderId || ''),
        body: String(m.body || m.message || '').slice(0, 3000),
        timestamp: Number(m.timestamp || m.timestampMs || 0) || null,
        isUnsent: !!m.isUnsent,
        attachments: (Array.isArray(m.attachments) ? m.attachments : []).slice(0, 8).map(a => {
          const candidate = a.url || a.previewUrl || a.largePreviewUrl || a.thumbnailUrl || a.imageUrl || '';
          let imageUrl = '';
          try { const parsed = new URL(String(candidate)); if (parsed.protocol === 'https:') imageUrl = parsed.href; } catch {}
          const kind = String(a.type || a.mimeType || a.mime_type || '').toLowerCase();
          return { imageUrl: imageUrl && (!kind || /photo|image|image\//.test(kind)) ? imageUrl : '' };
        }).filter(a => a.imageUrl)
      })) });
    } catch (e) { res.status(503).json({ error: String(e.message || e).slice(0, 220) }); }
  });
  app.get('/api/messenger/threads/:id/info', async (req, res) => {
    const selected=messengerRuntime(req,res);if(!selected)return;
    try{res.json(await selected.getMessengerGroupInfo(req.params.id));}catch(e){res.status(503).json({error:String(e.message||e).slice(0,220)});}
  });
  app.post('/api/messenger/threads/:id/messages', async (req,res)=>{
    const selected=messengerRuntime(req,res);if(!selected)return;
    try{res.json(await selected.sendMessengerReply(req.params.id,req.body?.message,{silent:req.body?.silent===true,imageData:typeof req.body?.imageData==='string'?req.body.imageData:''}));}
    catch(e){res.status(503).json({error:String(e.message||e).slice(0,220)});}
  });
  app.post('/api/messenger/threads/:id/members',async(req,res)=>{
    const selected=messengerRuntime(req,res);if(!selected)return;
    try{res.json(await selected.addMessengerMember(req.params.id,req.body?.userID));}catch(e){res.status(403).json({error:String(e.message||e).slice(0,220)});}
  });
  app.delete('/api/messenger/threads/:id/members/:userID',async(req,res)=>{
    const selected=messengerRuntime(req,res);if(!selected)return;
    try{res.json(await selected.removeMessengerMember(req.params.id,req.params.userID));}catch(e){res.status(403).json({error:String(e.message||e).slice(0,220)});}
  });
  app.post('/api/messenger/requests/:id', async (req, res) => {
    const selected = messengerRuntime(req, res); if (!selected) return;
    try {
      const action = req.body?.action;
      if (!['accept', 'decline'].includes(action)) return res.status(400).json({ error: 'Action must be accept or decline.' });
      res.json(await selected.handleMessengerRequest(req.params.id, action === 'accept'));
    } catch (e) { res.status(503).json({ error: String(e.message || e).slice(0, 220) }); }
  });

  app.get('/api/status', (req, res) => res.json(runtime.getState()));
  app.get('/api/commands', (req, res) => res.json({ commands: runtime.getCommands() }));
  app.get('/api/commands/:name/source', (req, res) => {
    try { res.json({ source: runtime.getCommandSource(req.params.name) }); }
    catch { res.status(404).json({ error: 'Command not found' }); }
  });
  app.post('/api/commands/refresh', (req, res) => res.json(runtime.refreshCommands()));
  app.post('/api/commands/:file/save', async (req, res) => {
    try {
      if (typeof req.body?.source !== 'string' || req.body.source.length > 50000) return res.status(400).json({ error: 'Invalid source' });
      res.json(await runtime.editCommand(req.params.file, req.body.source));
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  app.delete('/api/commands/:file', async (req, res) => {
    try { res.json(await runtime.deleteCommand(req.params.file)); }
    catch (e) { res.status(400).json({ error: e.message }); }
  });

  app.post('/api/appstate/validate', (req, res) => {
    try { validateAppState(req.body?.appState); res.json({ valid: true }); }
    catch (e) { res.status(400).json({ valid: false, error: e.message }); }
  });
  app.post('/api/appstate/save', async (req, res) => {
    try {
      validateAppState(req.body?.appState);
      res.json(await runtime.saveAppState(req.body.appState, false));
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  app.post('/api/appstate/connect', async (req, res) => {
    try {
      validateAppState(req.body?.appState);
      await runtime.saveAppState(req.body.appState, false);
      res.json(await runtime.connect());
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  app.post('/api/appstate/refresh', async (req, res) => {
    try {
      const result = await runtime.refreshAppStateNow();
      res.json({ success: true, state: result.state });
    } catch (e) {
      res.status(503).json({ success: false, error: String(e.message || e).slice(0, 240), state: runtime.getState().appStateRefresh });
    }
  });

  app.delete('/api/appstate/session', async (req, res) => {
    try {
      const result = await runtime.clearAppStateSession();
      res.json({ success: true, ...result });
    } catch (e) {
      logger.error('APPSTATE_SESSION_REMOVE_FAILED', { error: String(e.message || e).slice(0, 180) });
      res.status(500).json({ success: false, error: 'Could not remove the saved session completely. Check the server logs.' });
    }
  });

  app.post('/api/connection/connect', async (req, res) => {
    try { res.json(await runtime.connect()); }
    catch (e) { res.status(503).json({ error: e.message }); }
  });
  app.post('/api/connection/reconnect', async (req, res) => {
    try { await runtime.disconnect(); res.json(await runtime.connect()); }
    catch (e) { res.status(503).json({ error: e.message }); }
  });
  app.post('/api/connection/disconnect', async (req, res) => res.json(await runtime.disconnect()));

  app.get('/api/admins', (req, res) => res.json({ ownerID: config.ownerID || '', owners: config.ownerIDs || (config.ownerID ? [config.ownerID] : []), admins: config.adminIDs }));
  app.post('/api/owners', async (req, res) => {
    const oldOwners = [...(config.ownerIDs || (config.ownerID ? [config.ownerID] : []))];
    const oldOwnerID = config.ownerID;
    const oldAdmins = [...config.adminIDs];
    try {
      config.ownerIDs = roleLists.addOwner(oldOwners, req.body?.id);
      config.ownerID = config.ownerIDs[0] || '';
      config.adminIDs = config.adminIDs.filter(id => !config.ownerIDs.includes(id));
      await persistConfig(config);
      res.json({ owners: config.ownerIDs, ownerID: config.ownerID, admins: config.adminIDs });
    } catch (e) {
      config.ownerIDs = oldOwners; config.ownerID = oldOwnerID; config.adminIDs = oldAdmins;
      res.status(e.message === 'Save failed' ? 500 : 400).json({ error: e.message === 'Save failed' ? 'Save failed' : e.message });
    }
  });
  app.delete('/api/owners/:id', async (req, res) => {
    const oldOwners = [...(config.ownerIDs || (config.ownerID ? [config.ownerID] : []))];
    const oldOwnerID = config.ownerID;
    try {
      config.ownerIDs = roleLists.removeOwner(oldOwners, req.params.id);
      config.ownerID = config.ownerIDs[0] || '';
      await persistConfig(config);
      res.json({ owners: config.ownerIDs, ownerID: config.ownerID });
    } catch (e) {
      config.ownerIDs = oldOwners; config.ownerID = oldOwnerID;
      res.status(e.message === 'Save failed' ? 500 : e.message === 'Owner ID not found' ? 404 : 400).json({ error: e.message });
    }
  });
  app.post('/api/admins', async (req, res) => {
    const oldAdmins = [...config.adminIDs];
    const owners = config.ownerIDs || (config.ownerID ? [config.ownerID] : []);
    try {
      config.adminIDs = roleLists.addAdmin(oldAdmins, owners, req.body?.id);
      await persistConfig(config);
      res.json({ ownerID: config.ownerID || '', owners, admins: config.adminIDs });
    } catch (e) {
      config.adminIDs = oldAdmins;
      res.status(e.message === 'Save failed' ? 500 : 400).json({ error: e.message });
    }
  });
  app.delete('/api/admins/:id', async (req, res) => {
    const oldAdmins = [...config.adminIDs];
    const owners = config.ownerIDs || (config.ownerID ? [config.ownerID] : []);
    try {
      config.adminIDs = roleLists.removeAdmin(oldAdmins, owners, req.params.id);
      await persistConfig(config);
      res.json({ admins: config.adminIDs });
    } catch (e) {
      config.adminIDs = oldAdmins;
      res.status(e.message === 'Save failed' ? 500 : 400).json({ error: e.message });
    }
  });
  app.get('/api/settings', (req, res) => res.json({ botName: config.botName, prefix: config.prefix, language: config.language, dashboard: config.dashboard }));
  app.put('/api/settings', async (req, res) => {
    const { botName, prefix, language } = req.body || {};
    if (typeof botName !== 'string' || !botName.trim() || botName.length > 40 ||
        typeof prefix !== 'string' || !prefix.trim() || prefix.length > 12 || !['ar', 'en'].includes(language)) {
      return res.status(400).json({ error: 'Invalid settings' });
    }
    const old = { botName: config.botName, prefix: config.prefix, language: config.language };
    Object.assign(config, { botName: botName.trim(), prefix, language });
    try {
      await persistConfig(config);
      res.json({ botName: config.botName, prefix: config.prefix, language: config.language });
    } catch {
      Object.assign(config, old);
      res.status(500).json({ error: 'Settings save failed' });
    }
  });

  const logBuffer = [];
  const original = { info: logger.info, warn: logger.warn, error: logger.error, command: logger.command, mqtt: logger.mqtt };
  for (const [kind, fn] of Object.entries(original)) logger[kind] = (...args) => {
    logBuffer.push({ time: new Date().toISOString(), type: kind.toUpperCase(), message: String(args[0]), details: args[1] || {} });
    if (logBuffer.length > 500) logBuffer.shift();
    fn(...args);
  };
  app.get('/api/logs', (req, res) => {
    const q = String(req.query.q || '').toLowerCase();
    const type = String(req.query.type || '').toUpperCase();
    res.json({ logs: logBuffer.filter(l => (!q || l.message.toLowerCase().includes(q)) && (!type || l.type === type)).slice(-200) });
  });
  app.delete('/api/logs', (req, res) => { logBuffer.length = 0; res.json({ ok: true }); });
  app.get('/api/events', (req, res) => {
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    const send = () => res.write(`data: ${JSON.stringify(runtime.getState())}\n\n`);
    send();
    const timer = setInterval(send, 5000);
    req.on('close', () => clearInterval(timer));
  });
  app.use(express.static(path.join(__dirname, 'public'), { index: false, fallthrough: true }));
  const serveDashboard = (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html'));
  app.get('/', serveDashboard);
  app.get('/dashboard', serveDashboard);
  app.get('/{*splat}', serveDashboard);
  app.use((err, req, res, next) => {
    logger.error('DASHBOARD_ERROR', { error: err.message });
    if (res.headersSent) return next(err);
    res.status(500).json({ error: 'Internal server error' });
  });
  const server = await new Promise((resolve, reject) => {
    const s = app.listen(config.port, '0.0.0.0', () => resolve(s));
    s.once('error', reject);
  });
  logger.info('DASHBOARD_LISTENING', { port: config.port });
  return server;

  async function persistConfig(c) {
    const settings = { botName: c.botName, prefix: c.prefix, language: c.language, ownerIDs: c.ownerIDs || (c.ownerID ? [c.ownerID] : []), adminIDs: c.adminIDs };
    const file = path.join(c.dataDir, 'settings.json');
    await atomicWrite(file, JSON.stringify(settings, null, 2), 0o600);
  }
}
module.exports = { startDashboard };
