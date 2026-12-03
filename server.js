/**
 * Thendral Wind Service Report - Secure Node Backend with Firebase Admin SDK
 * - Serves the static application cleanly
 * - Loads Firebase Admin SDK exclusively from trusted server-side credentials
 *   (GOOGLE_APPLICATION_CREDENTIALS, FIREBASE_SERVICE_ACCOUNT_PATH, or FIREBASE_SERVICE_ACCOUNT_JSON)
 * - Enforces Firebase ID token verification + Firestore users/{uid}.role === 'admin' check on /api/admin/*
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

const EXPECTED_PROJECT_ID = 'tnfl2-439c583f';
const PORT = Number(process.env.PORT || 8080);
const ROOT_DIR = __dirname;

let admin = null;
let adminDb = null;
let adminAuth = null;
let adminInitError = null;

function resolveServiceAccount() {
  const inlineJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  const credPath = process.env.GOOGLE_APPLICATION_CREDENTIALS || process.env.FIREBASE_SERVICE_ACCOUNT_PATH;

  if (inlineJson) {
    const parsed = JSON.parse(inlineJson);
    if (parsed.private_key && typeof parsed.private_key === 'string') {
      parsed.private_key = parsed.private_key.replace(/\\n/g, '\n');
    }
    if (parsed.project_id !== EXPECTED_PROJECT_ID) {
      throw new Error(`Service account project mismatch: expected ${EXPECTED_PROJECT_ID}`);
    }
    return parsed;
  }

  if (credPath) {
    const resolved = path.resolve(credPath);
    // Reject credentials stored inside repository root
    if (resolved === ROOT_DIR || resolved.startsWith(ROOT_DIR + path.sep)) {
      throw new Error('Service account credential must reside outside the repository directory');
    }
    if (!fs.existsSync(resolved)) {
      throw new Error('Configured service account credential path does not exist');
    }
    const parsed = JSON.parse(fs.readFileSync(resolved, 'utf8'));
    if (parsed.project_id !== EXPECTED_PROJECT_ID) {
      throw new Error(`Service account project mismatch: expected ${EXPECTED_PROJECT_ID}`);
    }
    return parsed;
  }

  return null;
}

function initAdminSDK() {
  try {
    admin = require('firebase-admin');
    if (admin.apps && admin.apps.length > 0) {
      adminDb = admin.firestore();
      adminAuth = admin.auth();
      return;
    }
    const serviceAccount = resolveServiceAccount();
    if (!serviceAccount) {
      adminInitError = 'No server-side service account env variable configured (set GOOGLE_APPLICATION_CREDENTIALS or FIREBASE_SERVICE_ACCOUNT_JSON).';
      return;
    }
    admin.initializeApp({
      credential: admin.credential.cert(serviceAccount),
      projectId: EXPECTED_PROJECT_ID
    });
    adminDb = admin.firestore();
    adminAuth = admin.auth();
    console.log(`✓ Firebase Admin SDK initialized securely for project: ${EXPECTED_PROJECT_ID}`);
  } catch (err) {
    adminInitError = err.message || 'Firebase Admin SDK initialization failed';
    console.warn('[ADMIN_SDK_INIT_WARNING]', adminInitError);
  }
}

initAdminSDK();

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
  // Support Vercel / serverless runtimes that pre-parse req.body
  if (req && req.body !== undefined) {
    if (typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
      return Promise.resolve(req.body || {});
    }
    try {
      const str = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : String(req.body);
      const trimmed = str.trim();
      return Promise.resolve(trimmed ? JSON.parse(trimmed) : {});
    } catch (err) {
      return Promise.reject(new Error('Invalid JSON request body'));
    }
  }

  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Request payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8').trim();
        resolve(text ? JSON.parse(text) : {});
      } catch (err) {
        reject(new Error('Invalid JSON request body'));
      }
    });
    req.on('error', reject);
  });
}

async function authenticateAdmin(req, res) {
  if (!adminAuth || !adminDb) {
    sendJson(res, 503, { error: 'Firebase Admin SDK is not configured on the server' });
    return null;
  }

  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match || !match[1]) {
    sendJson(res, 401, { error: 'Missing Authorization Bearer Firebase ID token' });
    return null;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(match[1], true);
    const userSnap = await adminDb.collection('users').doc(decoded.uid).get();
    if (!userSnap.exists) {
      sendJson(res, 403, { error: 'User profile not found; Admin authorization denied' });
      return null;
    }
    const profile = userSnap.data() || {};
    const role = String(profile.role || '').toLowerCase();
    const status = String(profile.status || 'active').toLowerCase();
    if (role !== 'admin') {
      sendJson(res, 403, { error: 'Forbidden: Admin role required for this operation' });
      return null;
    }
    if (['disabled', 'inactive', 'suspended'].includes(status)) {
      sendJson(res, 403, { error: 'Forbidden: Admin account is disabled' });
      return null;
    }
    return {
      uid: decoded.uid,
      email: decoded.email || profile.email || '',
      displayName: profile.displayName || profile.fullName || decoded.name || decoded.email || 'Admin'
    };
  } catch (err) {
    const code = err?.code || '';
    if (code.includes('id-token') || code.includes('argument-error')) {
      sendJson(res, 401, { error: 'Invalid or expired Firebase ID token' });
      return null;
    }
    sendJson(res, 500, { error: 'Failed to verify Admin authorization' });
    return null;
  }
}

function sanitizePhotosMetadata(photos) {
  if (!Array.isArray(photos)) return [];
  return photos.filter(Boolean).map((p, idx) => {
    const clean = { ...p };
    clean.orderIndex = typeof clean.orderIndex === 'number' ? clean.orderIndex : idx;
    clean.storageMode = 'local-temp';
    clean.url = '';
    delete clean.cloudUrl;
    delete clean.storagePath;
    delete clean.uploadStatus;
    delete clean.uploadProgress;
    delete clean.uploadError;
    return clean;
  });
}

function isValidReportId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{3,128}$/.test(id);
}

async function handleApiRequest(req, res, pathname) {
  if (pathname === '/api/health' && req.method === 'GET') {
    return sendJson(res, 200, {
      ok: true,
      projectId: EXPECTED_PROJECT_ID,
      adminSdkReady: !!(adminAuth && adminDb)
    });
  }

  if (pathname === '/api/admin/health' && req.method === 'GET') {
    const adminUser = await authenticateAdmin(req, res);
    if (!adminUser) return;
    return sendJson(res, 200, {
      ok: true,
      projectId: EXPECTED_PROJECT_ID,
      adminUid: adminUser.uid
    });
  }

  if (pathname === '/api/admin/users' && req.method === 'GET') {
    const adminUser = await authenticateAdmin(req, res);
    if (!adminUser) return;
    try {
      const snap = await adminDb.collection('users').get();
      const users = [];
      snap.forEach((doc) => {
        const d = doc.data() || {};
        users.push({ id: doc.id, uid: d.uid || doc.id, ...d });
      });
      users.sort((a, b) => {
        const tA = (a.createdAt?.toDate ? a.createdAt.toDate() : new Date(a.createdAt || 0)).getTime();
        const tB = (b.createdAt?.toDate ? b.createdAt.toDate() : new Date(b.createdAt || 0)).getTime();
        return tB - tA;
      });
      return sendJson(res, 200, { users });
    } catch (err) {
      return sendJson(res, 500, { error: err.message || 'Failed to list users' });
    }
  }

  if (pathname === '/api/admin/reports' && req.method === 'GET') {
    const adminUser = await authenticateAdmin(req, res);
    if (!adminUser) return;
    try {
      const snap = await adminDb.collection('reports').get();
      const reports = [];
      snap.forEach((doc) => {
        const d = doc.data();
        if (d && d.isDeleted !== true) {
          reports.push({ id: doc.id, ...d });
        }
      });
      reports.sort((a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0));
      return sendJson(res, 200, { reports });
    } catch (err) {
      return sendJson(res, 500, { error: err.message || 'Failed to list reports' });
    }
  }

  const reportMatch = pathname.match(/^\/api\/admin\/reports\/([^/]+)$/);
  if (reportMatch) {
    const reportId = decodeURIComponent(reportMatch[1]);
    if (!isValidReportId(reportId)) {
      return sendJson(res, 400, { error: 'Invalid report ID format' });
    }

    const adminUser = await authenticateAdmin(req, res);
    if (!adminUser) return;

    const docRef = adminDb.collection('reports').doc(reportId);

    if (req.method === 'PUT') {
      try {
        const body = await readJsonBody(req);
        const existingSnap = await docRef.get();
        if (!existingSnap.exists) {
          return sendJson(res, 404, { error: `Report ${reportId} not found` });
        }
        const existing = existingSnap.data() || {};
        const now = new Date().toISOString();

        // Preserve immutable creator/document metadata while updating modified audit fields
        const createdByUid = existing.createdByUid || existing.auditMetadata?.createdByUid || adminUser.uid;
        const createdByName = existing.createdByName || existing.auditMetadata?.createdByName || 'Engineer';
        const createdAt = existing.createdAt || existing.auditMetadata?.createdAt || now;
        const documentNumber = existing.documentNumber || body.documentNumber || 'TWT-10826';
        const reportName = typeof body.reportName === 'string'
          ? body.reportName.trim()
          : (typeof existing.reportName === 'string' ? existing.reportName : '');

        const rawReportData = body.reportData && typeof body.reportData === 'object'
          ? JSON.parse(JSON.stringify(body.reportData))
          : (existing.reportData || {});
        const cleanPhotos = sanitizePhotosMetadata(body.photos || rawReportData.photos || existing.photos || []);
        rawReportData.photos = cleanPhotos;
        rawReportData.createdByUid = createdByUid;
        rawReportData.createdByName = createdByName;
        if (!rawReportData.meta) rawReportData.meta = {};
        rawReportData.meta.reportDocNo = documentNumber;
        if (reportName) rawReportData.meta.reportName = reportName;

        const updatePayload = {
          ...body,
          reportId,
          documentNumber,
          reportName,
          photos: cleanPhotos,
          reportData: rawReportData,
          createdByUid,
          createdByName,
          createdAt,
          updatedByUid: adminUser.uid,
          updatedByName: adminUser.displayName,
          updatedAt: now,
          expiresAt: null,
          isDeleted: false,
          auditMetadata: {
            ...(existing.auditMetadata || {}),
            createdByUid,
            createdByName,
            createdAt,
            updatedByUid: adminUser.uid,
            updatedByName: adminUser.displayName,
            updatedAt: now,
            lastAdminAction: 'admin_edit',
            lastAdminActionAt: now
          }
        };

        await docRef.set(updatePayload, { merge: true });
        return sendJson(res, 200, { ok: true, reportId, updatedAt: now });
      } catch (err) {
        return sendJson(res, 400, { error: err.message || 'Failed to update report' });
      }
    }

    if (req.method === 'DELETE') {
      try {
        const existingSnap = await docRef.get();
        if (!existingSnap.exists) {
          return sendJson(res, 404, { error: `Report ${reportId} not found` });
        }
        await docRef.delete();
        return sendJson(res, 200, { ok: true, deleted: true, reportId });
      } catch (err) {
        return sendJson(res, 500, { error: err.message || 'Failed to delete report' });
      }
    }
  }

  return sendJson(res, 404, { error: 'Unknown API endpoint' });
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

const BLOCKED_STATIC_PATTERNS = [
  /^\/server\.js$/,
  /^\/package(-lock)?\.json$/,
  /^\/vercel\.json$/,
  /^\/firestore\.rules$/,
  /^\/storage\.rules$/,
  /^\/build_standalone\.py$/,
  /^\/\.git/,
  /^\/\.env/,
  /^\/scratch/,
  /^\/node_modules/,
  /adminsdk.*\.json$/i,
  /service-account.*\.json$/i
];

function serveStatic(req, res, pathname) {
  let cleanPath = pathname === '/' ? '/index.html' : pathname;
  try { cleanPath = decodeURIComponent(cleanPath); } catch (e) {}

  if (BLOCKED_STATIC_PATTERNS.some((re) => re.test(cleanPath))) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  const absPath = path.resolve(ROOT_DIR, '.' + cleanPath);
  if (!absPath.startsWith(ROOT_DIR + path.sep) && absPath !== ROOT_DIR) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  fs.stat(absPath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    const ext = path.extname(absPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });
    fs.createReadStream(absPath).pipe(res);
  });
}

const server = http.createServer((req, res) => {
  const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (urlObj.pathname.startsWith('/api/')) {
    handleApiRequest(req, res, urlObj.pathname);
  } else {
    serveStatic(req, res, urlObj.pathname);
  }
});

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`✓ Thendral Wind Report Server listening on http://localhost:${PORT}`);
  });
}

module.exports = { server, handleApiRequest, authenticateAdmin, isValidReportId };
