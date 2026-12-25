const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function loadConfig() {
  const rootDir = path.join(__dirname, '..');
  const base = JSON.parse(fs.readFileSync(path.join(rootDir, 'config.json'), 'utf8'));
  const dataDir = process.env.DATA_DIR || path.join(rootDir, 'data');
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error; }
  let sessionSecret = process.env.SESSION_SECRET || '';
  const secretFile = path.join(dataDir, 'session-secret');
  if (!sessionSecret) {
    try { sessionSecret = fs.readFileSync(secretFile, 'utf8').trim(); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (!sessionSecret || sessionSecret.length < 32) {
      sessionSecret = crypto.randomBytes(48).toString('hex');
      fs.writeFileSync(secretFile, sessionSecret, { mode: 0o600, flag: 'w' });
      try { fs.chmodSync(secretFile, 0o600); } catch {}
    }
  }
  let dashboardPassword = process.env.DASHBOARD_PASSWORD ||
    (typeof saved.dashboardPassword === 'string' ? saved.dashboardPassword : '');
  let dashboardPasswordGenerated = false;
  if (!dashboardPassword) {
    // Zero-config hosts (e.g. Wispbyte): generate a strong random password once and keep it on disk.
    const passwordFile = path.join(dataDir, 'dashboard-password');
    try { dashboardPassword = fs.readFileSync(passwordFile, 'utf8').trim(); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (!dashboardPassword || dashboardPassword.length < 12) {
      dashboardPassword = crypto.randomBytes(12).toString('base64url');
      fs.writeFileSync(passwordFile, dashboardPassword, { mode: 0o600, flag: 'w' });
      try { fs.chmodSync(passwordFile, 0o600); } catch {}
      dashboardPasswordGenerated = true;
    }
  }
  const envAdmins = (process.env.ADMIN_IDS || '').split(',').map(x => x.trim()).filter(Boolean);
  const envOwnerIDs = (process.env.OWNER_IDS || process.env.OWNER_ID || '').split(',').map(x => x.trim()).filter(Boolean);
  const savedOwnerIDsExist = Array.isArray(saved.ownerIDs);
  const ownerIDs = [...new Set((savedOwnerIDsExist ? saved.ownerIDs.map(String) : [...envOwnerIDs, ...(saved.ownerID || base.ownerID ? [String(saved.ownerID || base.ownerID)] : [])]).filter(Boolean))].slice(0, 3);
  const savedAdminsExist = Array.isArray(saved.adminIDs);
  const adminIDs = savedAdminsExist ? saved.adminIDs.map(String) : [...(base.adminIDs || []).map(String), ...envAdmins];
  return {
    ...base, ...saved,
    botName: process.env.BOT_NAME || saved.botName || base.botName || 'VORTEX',
    prefix: process.env.PREFIX || saved.prefix || base.prefix || '*',
    adminIDs: [...new Set(adminIDs)].filter(id => !ownerIDs.includes(id)).slice(0, 20),
    ownerIDs,
    ownerID: ownerIDs[0] || '',
    adminDashboardPassword: process.env.ADMIN_DASHBOARD_PASSWORD || '',
    dataDir,
    port: Number(process.env.SERVER_PORT || process.env.PORT) || 3000,
    dashboardPassword,
    dashboardPasswordGenerated,
    sessionSecret,
    appStateJson: process.env.APPSTATE_JSON || '',
    appStateFile: process.env.APPSTATE_FILE || ''
  };
}
function validateConfig(c) {
  if (!c || typeof c.prefix !== 'string' || !c.prefix.trim() || c.prefix.length > 12) throw new Error('Invalid prefix');
  if (!Array.isArray(c.ownerIDs)) c.ownerIDs = c.ownerID ? [String(c.ownerID)] : [];
  if (c.ownerIDs.length > 3 || c.ownerIDs.some(id => typeof id !== 'string' || !/^\d{1,30}$/.test(id))) throw new Error('Invalid owner IDs (maximum 3)');
  c.ownerIDs = [...new Set(c.ownerIDs)];
  c.ownerID = c.ownerIDs[0] || '';
  if (!Array.isArray(c.adminIDs) || c.adminIDs.length > 20 || c.adminIDs.some(id => typeof id !== 'string' || !/^\d{1,30}$/.test(id))) throw new Error('Invalid admin IDs (maximum 20)');
  c.adminIDs = [...new Set(c.adminIDs)].filter(id => !c.ownerIDs.includes(id));
  return true;
}
module.exports = { loadConfig, validateConfig };
