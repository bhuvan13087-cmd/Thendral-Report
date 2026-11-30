/**
 * Minimal Vercel Node.js Serverless Function adapter for /api/*
 * Delegates directly to handleApiRequest in ../server.js without duplicating business logic
 * and without starting a persistent HTTP listener.
 */

const { handleApiRequest } = require('../server');

module.exports = async function handler(req, res) {
  const urlObj = new URL(req.url || '/api/health', `http://${req.headers?.host || 'localhost'}`);
  let pathname = urlObj.pathname;

  if (urlObj.searchParams.has('__api_route')) {
    const routed = urlObj.searchParams.get('__api_route') || '';
    if (routed === '__forbidden') {
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Forbidden' }));
      return;
    }
    pathname = `/api/${routed.replace(/^\/+/, '')}`;
  }

  return handleApiRequest(req, res, pathname);
};
