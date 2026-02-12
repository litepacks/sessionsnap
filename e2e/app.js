/**
 * Demo web app for E2E testing.
 *
 * Zero external dependencies — uses only Node.js built-in modules.
 *
 * Routes:
 *   GET  /login     → Login page (HTML form)
 *   POST /login     → Process login, set session cookie, redirect to /dashboard
 *   GET  /dashboard → Protected page (sets localStorage via JS), redirects to /login if not authenticated
 *   GET  /api/me    → Returns user JSON if authenticated, 401 otherwise
 *   GET  /logout    → Clears session, redirects to /login
 *
 * Credentials: admin / password123
 */

import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';

const PORT = parseInt(process.env.PORT || '3456', 10);
const USERS = { admin: 'password123' };

// In-memory session store
const sessions = new Map();

function createSession(username) {
  const id = randomBytes(24).toString('hex');
  sessions.set(id, { username, createdAt: Date.now() });
  return id;
}

function getSession(cookieHeader) {
  if (!cookieHeader) return null;
  const match = cookieHeader.match(/session=([a-f0-9]+)/);
  if (!match) return null;
  return sessions.get(match[1]) || null;
}

function parseBody(req) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => resolve(new URLSearchParams(body)));
  });
}

// ---- HTML Templates ----

const LOGIN_PAGE = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><title>Login — AcmeCorp Demo</title>
<style>
  body { font-family: system-ui, sans-serif; display: flex; justify-content: center; align-items: center; min-height: 100vh; margin: 0; background: #f3f4f6; }
  .card { background: white; padding: 2rem; border-radius: 8px; box-shadow: 0 1px 3px rgba(0,0,0,.1); width: 320px; }
  h1 { margin: 0 0 1.5rem; font-size: 1.25rem; color: #111; }
  label { display: block; margin-bottom: .25rem; font-size: .875rem; color: #374151; }
  input { width: 100%; padding: .5rem; margin-bottom: 1rem; border: 1px solid #d1d5db; border-radius: 4px; font-size: .875rem; box-sizing: border-box; }
  button { width: 100%; padding: .625rem; background: #4F46E5; color: white; border: none; border-radius: 4px; font-size: .875rem; cursor: pointer; }
  button:hover { background: #4338CA; }
  .error { color: #DC2626; font-size: .875rem; margin-bottom: 1rem; }
</style>
</head>
<body>
<div class="card">
  <h1>🔐 AcmeCorp Login</h1>
  <form method="POST" action="/login" id="loginForm">
    <label for="username">Username</label>
    <input type="text" id="username" name="username" placeholder="admin" required autofocus>
    <label for="password">Password</label>
    <input type="password" id="password" name="password" placeholder="password123" required>
    <button type="submit" id="submitBtn">Sign In</button>
  </form>
</div>
</body>
</html>`;

function dashboardPage(username) {
  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><title>Dashboard — AcmeCorp</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 0; background: #f3f4f6; }
  .header { background: #4F46E5; color: white; padding: 1rem 2rem; display: flex; justify-content: space-between; align-items: center; }
  .header h1 { margin: 0; font-size: 1.125rem; }
  .header a { color: white; text-decoration: none; font-size: .875rem; }
  .content { max-width: 800px; margin: 2rem auto; padding: 0 1rem; }
  .card { background: white; padding: 1.5rem; border-radius: 8px; box-shadow: 0 1px 3px rgba(0,0,0,.1); margin-bottom: 1rem; }
  .badge { background: #10B981; color: white; padding: .25rem .5rem; border-radius: 4px; font-size: .75rem; }
  .info { color: #6B7280; font-size: .875rem; }
  #token-display { font-family: monospace; font-size: .75rem; color: #6B7280; word-break: break-all; }
</style>
</head>
<body>
<div class="header">
  <h1>📊 AcmeCorp Dashboard</h1>
  <a href="/logout" id="logoutLink">Logout</a>
</div>
<div class="content">
  <div class="card">
    <h2>Welcome, ${username}! <span class="badge">Authenticated</span></h2>
    <p class="info">Session is active. This page is protected — only accessible with a valid session.</p>
  </div>
  <div class="card">
    <h3>Session Info</h3>
    <p class="info">Access Token: <span id="token-display">loading...</span></p>
    <p class="info">localStorage entries: <span id="ls-count">0</span></p>
  </div>
</div>
<script>
  // Simulate a real SPA — store auth tokens and user data in localStorage
  const token = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ1c2VyIjoiJHtVU0VSTkFNRX0iLCJpYXQiOjE3MDAwMDAwMDB9.demo_signature';
  localStorage.setItem('access_token', token);
  localStorage.setItem('refresh_token', 'rt_${Date.now()}_demo_refresh_token');
  localStorage.setItem('user', JSON.stringify({
    id: 1,
    username: '${username}',
    role: 'admin',
    preferences: { theme: 'dark', language: 'en' }
  }));
  localStorage.setItem('app_state', JSON.stringify({
    lastVisited: '/dashboard',
    sidebarOpen: true,
    notifications: 3
  }));

  document.getElementById('token-display').textContent = token.substring(0, 40) + '...';
  document.getElementById('ls-count').textContent = localStorage.length;
</script>
</body>
</html>`;
}

// ---- HTTP Server ----

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);

  // GET /login
  if (url.pathname === '/login' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(LOGIN_PAGE);
    return;
  }

  // POST /login
  if (url.pathname === '/login' && req.method === 'POST') {
    const params = await parseBody(req);
    const username = params.get('username');
    const password = params.get('password');

    if (USERS[username] && USERS[username] === password) {
      const sessionId = createSession(username);
      res.writeHead(302, {
        'Set-Cookie': [
          `session=${sessionId}; Path=/; HttpOnly; SameSite=Lax`,
          `_csrf=${randomBytes(16).toString('hex')}; Path=/; SameSite=Strict`,
        ],
        'Location': '/dashboard',
      });
      res.end();
    } else {
      res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(LOGIN_PAGE.replace('</form>', '<p class="error">Invalid credentials</p></form>'));
    }
    return;
  }

  // GET /dashboard
  if (url.pathname === '/dashboard') {
    const session = getSession(req.headers.cookie);
    if (!session) {
      res.writeHead(302, { 'Location': '/login' });
      res.end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(dashboardPage(session.username));
    return;
  }

  // GET /api/me
  if (url.pathname === '/api/me') {
    const session = getSession(req.headers.cookie);
    if (!session) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized' }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      username: session.username,
      role: 'admin',
      sessionAge: Date.now() - session.createdAt,
    }));
    return;
  }

  // GET /logout
  if (url.pathname === '/logout') {
    const match = req.headers.cookie?.match(/session=([a-f0-9]+)/);
    if (match) sessions.delete(match[1]);
    res.writeHead(302, {
      'Set-Cookie': 'session=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT',
      'Location': '/login',
    });
    res.end();
    return;
  }

  // GET / → redirect to /dashboard
  if (url.pathname === '/') {
    res.writeHead(302, { 'Location': '/dashboard' });
    res.end();
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('Not Found');
});

server.listen(PORT, () => {
  console.log(`[demo-app] Server running on http://localhost:${PORT}`);
  console.log(`[demo-app] Credentials: admin / password123`);
});

export default server;
