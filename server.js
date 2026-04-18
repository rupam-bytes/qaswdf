/**
 * SECCOM 2025 Treasure Hunt - Backend API
 * Express.js + AWS DynamoDB
 * Supports 1000 concurrent players
 */

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const AWS = require('aws-sdk');
const WebSocket = require('ws');
const http = require('http');
const compression = require('compression');

// ─── AWS CONFIG ───────────────────────────────────────────────────────────────
AWS.config.update({ region: process.env.AWS_REGION || 'ap-south-1' });
const dynamodb = new AWS.DynamoDB.DocumentClient({ 
  maxRetries: 3,
  httpOptions: { timeout: 5000 }
});

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server, path: '/ws' });

// ─── CONSTANTS ────────────────────────────────────────────────────────────────
const TABLES = {
  TEAMS:       process.env.TABLE_TEAMS       || 'th_teams',
  CLUES:       process.env.TABLE_CLUES       || 'th_clues',
  SUBMISSIONS: process.env.TABLE_SUBMISSIONS || 'th_submissions',
  GAME_STATE:  process.env.TABLE_GAME_STATE  || 'th_game_state',
  BROADCASTS:  process.env.TABLE_BROADCASTS  || 'th_broadcasts',
  ADMINS:      process.env.TABLE_ADMINS      || 'th_admins',
  LOCATIONS:   process.env.TABLE_LOCATIONS   || 'th_locations',
};
const JWT_SECRET       = process.env.JWT_SECRET || 'CHANGE_THIS_IN_PRODUCTION_VERY_LONG_SECRET';
const ADMIN_JWT_SECRET = process.env.ADMIN_JWT_SECRET || 'ADMIN_CHANGE_THIS_TOO';
const PORT             = process.env.PORT || 3000;

// ─── MIDDLEWARE ───────────────────────────────────────────────────────────────
app.use(compression());
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({
  origin: process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(',') : '*',
  credentials: true,
}));
app.use(express.json({ limit: '10kb' }));
app.use(express.static('public')); // Serves player portal at /

// Rate limiting
const apiLimiter = rateLimit({ windowMs: 60_000, max: 120, standardHeaders: true });
const authLimiter = rateLimit({ windowMs: 60_000, max: 10 });
const submitLimiter = rateLimit({ windowMs: 60_000, max: 20 });
app.use('/api/', apiLimiter);
app.use('/api/auth/', authLimiter);

// ─── WEBSOCKET BROADCAST ──────────────────────────────────────────────────────
const clients = new Map(); // teamId → Set<ws>

wss.on('connection', (ws, req) => {
  const token = new URL(req.url, 'http://localhost').searchParams.get('token');
  let teamId = null;
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    teamId = decoded.teamId;
    if (!clients.has(teamId)) clients.set(teamId, new Set());
    clients.get(teamId).add(ws);
    console.log(`[WS] Team ${teamId} connected. Total: ${[...clients.values()].reduce((s,c)=>s+c.size,0)}`);
  } catch {
    ws.close(4001, 'Invalid token');
    return;
  }

  ws.on('close', () => {
    if (teamId && clients.has(teamId)) {
      clients.get(teamId).delete(ws);
      if (clients.get(teamId).size === 0) clients.delete(teamId);
    }
  });

  ws.on('error', console.error);
  ws.send(JSON.stringify({ type: 'connected', teamId }));
});

function broadcastToAll(payload) {
  const msg = JSON.stringify(payload);
  let count = 0;
  for (const [, connections] of clients) {
    for (const ws of connections) {
      if (ws.readyState === WebSocket.OPEN) { ws.send(msg); count++; }
    }
  }
  console.log(`[WS] Broadcast to ${count} clients`);
}

function broadcastToTeam(teamId, payload) {
  const msg = JSON.stringify(payload);
  const conns = clients.get(teamId);
  if (conns) conns.forEach(ws => ws.readyState === WebSocket.OPEN && ws.send(msg));
}

// ─── AUTH MIDDLEWARE ──────────────────────────────────────────────────────────
function authPlayer(req, res, next) {
  const token = (req.headers.authorization || '').replace('Bearer ', '');
  try {
    req.team = jwt.verify(token, JWT_SECRET);
    next();
  } catch { res.status(401).json({ error: 'Unauthorized' }); }
}

function authAdmin(req, res, next) {
  const token = (req.headers.authorization || '').replace('Bearer ', '');
  try {
    req.admin = jwt.verify(token, ADMIN_JWT_SECRET);
    next();
  } catch { res.status(401).json({ error: 'Admin unauthorized' }); }
}

// ─── HELPERS ──────────────────────────────────────────────────────────────────
async function dbGet(TableName, Key) {
  try {
    const r = await dynamodb.get({ TableName, Key }).promise();
    return r.Item || null;
  } catch (e) { console.error('[DDB GET]', e.message); throw e; }
}

async function dbPut(TableName, Item) {
  try {
    await dynamodb.put({ TableName, Item }).promise();
    return Item;
  } catch (e) { console.error('[DDB PUT]', e.message); throw e; }
}

async function dbUpdate(TableName, Key, UpdateExpression, ExpressionAttributeValues, ExpressionAttributeNames) {
  const params = { TableName, Key, UpdateExpression, ExpressionAttributeValues, ReturnValues: 'ALL_NEW' };
  if (ExpressionAttributeNames) params.ExpressionAttributeNames = ExpressionAttributeNames;
  const r = await dynamodb.update(params).promise();
  return r.Attributes;
}

async function dbQuery(TableName, KeyConditionExpression, ExpressionAttributeValues, IndexName, opts = {}) {
  const params = { TableName, KeyConditionExpression, ExpressionAttributeValues, ...opts };
  if (IndexName) params.IndexName = IndexName;
  const r = await dynamodb.query(params).promise();
  return r.Items || [];
}

async function dbScan(TableName, FilterExpression, ExpressionAttributeValues, opts = {}) {
  const params = { TableName, ...opts };
  if (FilterExpression) { params.FilterExpression = FilterExpression; params.ExpressionAttributeValues = ExpressionAttributeValues; }
  const r = await dynamodb.scan(params).promise();
  return r.Items || [];
}

async function getGameState() {
  const state = await dbGet(TABLES.GAME_STATE, { stateId: 'global' });
  return state || { stateId: 'global', currentTier: 1, gameActive: true, startTime: Date.now() };
}

// ─── ROUTES: PLAYER AUTH ──────────────────────────────────────────────────────

// POST /api/auth/register
app.post('/api/auth/register', authLimiter, async (req, res) => {
  try {
    const { teamName, password, memberNames } = req.body;
    if (!teamName || !password || teamName.length < 2 || teamName.length > 40) {
      return res.status(400).json({ error: 'Team name must be 2-40 characters' });
    }
    if (password.length < 6) return res.status(400).json({ error: 'Password too short (min 6)' });

    // Check name uniqueness via scan (small table during registration)
    const existing = await dbScan(
      TABLES.TEAMS,
      'teamNameLower = :n',
      { ':n': teamName.toLowerCase() }
    );
    if (existing.length > 0) return res.status(409).json({ error: 'Team name already taken' });

    const teamId = uuidv4();
    const hashedPwd = await bcrypt.hash(password, 10);
    const team = {
      teamId, teamName,
      teamNameLower: teamName.toLowerCase(),
      passwordHash: hashedPwd,
      memberNames: memberNames || [],
      score: 0,
      solvedClues: [],
      rabbitHoles: 0,
      createdAt: Date.now(),
      lastActive: Date.now(),
    };
    await dbPut(TABLES.TEAMS, team);

    const token = jwt.sign({ teamId, teamName }, JWT_SECRET, { expiresIn: '12h' });
    res.json({ token, teamId, teamName });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Registration failed' });
  }
});

// POST /api/auth/login
app.post('/api/auth/login', authLimiter, async (req, res) => {
  try {
    const { teamName, password } = req.body;
    const teams = await dbScan(
      TABLES.TEAMS,
      'teamNameLower = :n',
      { ':n': (teamName || '').toLowerCase() }
    );
    if (!teams.length) return res.status(401).json({ error: 'Team not found' });
    const team = teams[0];
    const valid = await bcrypt.compare(password || '', team.passwordHash);
    if (!valid) return res.status(401).json({ error: 'Wrong password' });

    await dbUpdate(TABLES.TEAMS, { teamId: team.teamId }, 'SET lastActive = :t', { ':t': Date.now() });
    const token = jwt.sign({ teamId: team.teamId, teamName: team.teamName }, JWT_SECRET, { expiresIn: '12h' });
    res.json({ token, teamId: team.teamId, teamName: team.teamName });
  } catch (e) { res.status(500).json({ error: 'Login failed' }); }
});

// ─── ROUTES: GAME STATE ───────────────────────────────────────────────────────

// GET /api/game/state
app.get('/api/game/state', authPlayer, async (req, res) => {
  try {
    const state = await getGameState();
    const team = await dbGet(TABLES.TEAMS, { teamId: req.team.teamId });
    const latestBroadcasts = await dbQuery(
      TABLES.BROADCASTS, 'pk = :pk',
      { ':pk': 'BROADCAST' }, 'pk-ts-index',
      { ScanIndexForward: false, Limit: 5 }
    );
    res.json({ gameState: state, team, broadcasts: latestBroadcasts });
  } catch (e) { res.status(500).json({ error: 'Failed to load state' }); }
});

// GET /api/clues  — returns clues up to current tier (without flags)
app.get('/api/clues', authPlayer, async (req, res) => {
  try {
    const state = await getGameState();
    const clues = await dbScan(TABLES.CLUES);
    const team = await dbGet(TABLES.TEAMS, { teamId: req.team.teamId });
    const solvedSet = new Set(team?.solvedClues || []);

    const filtered = clues
      .filter(c => c.unlockTier <= state.currentTier)
      .map(c => ({
        clueId: c.clueId, title: c.title, clueText: c.clueText,
        hint: c.hint, unlockTier: c.unlockTier,
        solved: solvedSet.has(c.clueId),
        points: c.points || 100,
      }))
      .sort((a, b) => a.unlockTier - b.unlockTier);

    res.json({ clues: filtered, currentTier: state.currentTier });
  } catch (e) { res.status(500).json({ error: 'Failed to load clues' }); }
});

// POST /api/clues/submit
app.post('/api/clues/submit', authPlayer, submitLimiter, async (req, res) => {
  try {
    const { clueId, flag } = req.body;
    if (!clueId || !flag) return res.status(400).json({ error: 'Missing clueId or flag' });

    const [clue, team, state] = await Promise.all([
      dbGet(TABLES.CLUES, { clueId }),
      dbGet(TABLES.TEAMS, { teamId: req.team.teamId }),
      getGameState(),
    ]);

    if (!clue) return res.status(404).json({ error: 'Clue not found' });
    if (clue.unlockTier > state.currentTier) return res.status(403).json({ error: 'Clue not unlocked yet' });
    if (team.solvedClues?.includes(clueId)) return res.status(409).json({ result: 'already_solved' });

    const submittedFlag = (flag || '').trim().toUpperCase();
    const correctFlag   = (clue.flag || '').trim().toUpperCase();
    const rabbitFlag    = (clue.rabbitHoleFlag || '').trim().toUpperCase();

    let result, scoreChange = 0, message;

    if (submittedFlag === correctFlag) {
      result = 'correct';
      scoreChange = clue.points || 100;
      message = '🎉 Correct! You found the flag!';
      
      const newSolvedClues = [...(team.solvedClues || []), clueId];
      const newScore = (team.score || 0) + scoreChange;
      await dbUpdate(
        TABLES.TEAMS, { teamId: team.teamId },
        'SET score = :s, solvedClues = :sc, lastActive = :t',
        { ':s': newScore, ':sc': newSolvedClues, ':t': Date.now() }
      );

    } else if (rabbitFlag && submittedFlag === rabbitFlag) {
      result = 'rabbit_hole';
      scoreChange = -20;
      message = '🕳️ You fell into a rabbit hole! -20 points.';
      const newScore = Math.max(0, (team.score || 0) + scoreChange);
      await dbUpdate(TABLES.TEAMS, { teamId: team.teamId },
        'SET score = :s, rabbitHoles = rabbitHoles + :one, lastActive = :t',
        { ':s': newScore, ':one': 1, ':t': Date.now() }
      );
    } else {
      result = 'incorrect';
      message = '❌ Wrong flag. Keep trying!';
    }

    // Log submission
    await dbPut(TABLES.SUBMISSIONS, {
      submissionId: uuidv4(), teamId: team.teamId,
      teamName: team.teamName, clueId, flag: submittedFlag,
      result, scoreChange, ts: Date.now(),
    });

    // Push live leaderboard update if correct
    if (result === 'correct') {
      const lb = await getLeaderboard();
      broadcastToAll({ type: 'leaderboard_update', leaderboard: lb });
    }

    res.json({ result, message, scoreChange });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Submission failed' });
  }
});

// GET /api/leaderboard
app.get('/api/leaderboard', authPlayer, async (req, res) => {
  try {
    const lb = await getLeaderboard();
    res.json({ leaderboard: lb });
  } catch (e) { res.status(500).json({ error: 'Leaderboard failed' }); }
});

async function getLeaderboard() {
  const teams = await dbScan(TABLES.TEAMS);
  return teams
    .filter(t => !t.isAdmin)
    .sort((a, b) => b.score - a.score || a.lastActive - b.lastActive)
    .slice(0, 100)
    .map((t, i) => ({
      rank: i + 1, teamId: t.teamId, teamName: t.teamName,
      score: t.score || 0, solvedCount: (t.solvedClues || []).length,
      rabbitHoles: t.rabbitHoles || 0, memberNames: t.memberNames || [],
    }));
}

// POST /api/location  — team location tracking
app.post('/api/location', authPlayer, async (req, res) => {
  try {
    const { lat, lng, accuracy } = req.body;
    await dbPut(TABLES.LOCATIONS, {
      teamId: req.team.teamId, teamName: req.team.teamName,
      lat, lng, accuracy, ts: Date.now(),
    });
    res.json({ ok: true });
  } catch { res.status(500).json({ error: 'Location update failed' }); }
});

// ─── ROUTES: ADMIN AUTH ───────────────────────────────────────────────────────

// POST /api/admin/login
app.post('/api/admin/login', authLimiter, async (req, res) => {
  try {
    const { email, password } = req.body;
    const admins = await dbScan(TABLES.ADMINS, 'email = :e', { ':e': email?.toLowerCase() });
    if (!admins.length) return res.status(401).json({ error: 'Invalid credentials' });
    const admin = admins[0];
    const valid = await bcrypt.compare(password || '', admin.passwordHash);
    if (!valid) return res.status(401).json({ error: 'Invalid credentials' });
    const token = jwt.sign({ adminId: admin.adminId, email: admin.email }, ADMIN_JWT_SECRET, { expiresIn: '8h' });
    res.json({ token, adminId: admin.adminId });
  } catch { res.status(500).json({ error: 'Admin login failed' }); }
});

// ─── ROUTES: ADMIN API ────────────────────────────────────────────────────────

// GET /api/admin/dashboard
app.get('/api/admin/dashboard', authAdmin, async (req, res) => {
  try {
    const [teams, clues, state, broadcasts] = await Promise.all([
      dbScan(TABLES.TEAMS),
      dbScan(TABLES.CLUES),
      getGameState(),
      dbQuery(TABLES.BROADCASTS, 'pk = :pk', { ':pk': 'BROADCAST' }, 'pk-ts-index',
        { ScanIndexForward: false, Limit: 20 }),
    ]);
    const leaderboard = teams
      .filter(t => !t.isAdmin)
      .sort((a, b) => b.score - a.score)
      .map((t, i) => ({ rank: i+1, ...t }));
    res.json({ leaderboard, clues, state, broadcasts, totalTeams: leaderboard.length, activeClients: [...clients.values()].reduce((s,c)=>s+c.size,0) });
  } catch (e) { res.status(500).json({ error: 'Dashboard load failed' }); }
});

// POST /api/admin/clues
app.post('/api/admin/clues', authAdmin, async (req, res) => {
  try {
    const { title, clueText, flag, rabbitHoleFlag, hint, unlockTier, points } = req.body;
    if (!title || !clueText || !flag || !unlockTier) return res.status(400).json({ error: 'Missing required fields' });
    const clue = {
      clueId: uuidv4(), title, clueText, flag: flag.trim().toUpperCase(),
      rabbitHoleFlag: (rabbitHoleFlag || '').trim().toUpperCase() || null,
      hint: hint || null, unlockTier: Number(unlockTier), points: points || 100,
      createdAt: Date.now(),
    };
    await dbPut(TABLES.CLUES, clue);
    res.json({ clue });
  } catch { res.status(500).json({ error: 'Add clue failed' }); }
});

// PUT /api/admin/clues/:id
app.put('/api/admin/clues/:id', authAdmin, async (req, res) => {
  try {
    const { title, clueText, flag, rabbitHoleFlag, hint, unlockTier, points } = req.body;
    const updated = await dbUpdate(
      TABLES.CLUES, { clueId: req.params.id },
      'SET #t = :t, clueText = :ct, #f = :f, rabbitHoleFlag = :rhf, hint = :h, unlockTier = :ut, points = :p',
      { ':t': title, ':ct': clueText, ':f': flag.trim().toUpperCase(),
        ':rhf': (rabbitHoleFlag||'').trim().toUpperCase()||null,
        ':h': hint||null, ':ut': Number(unlockTier), ':p': points||100 },
      { '#t': 'title', '#f': 'flag' }
    );
    res.json({ clue: updated });
  } catch { res.status(500).json({ error: 'Update clue failed' }); }
});

// DELETE /api/admin/clues/:id
app.delete('/api/admin/clues/:id', authAdmin, async (req, res) => {
  try {
    await dynamodb.delete({ TableName: TABLES.CLUES, Key: { clueId: req.params.id } }).promise();
    res.json({ ok: true });
  } catch { res.status(500).json({ error: 'Delete failed' }); }
});

// POST /api/admin/game/tier
app.post('/api/admin/game/tier', authAdmin, async (req, res) => {
  try {
    const { tier } = req.body;
    const updated = await dbUpdate(
      TABLES.GAME_STATE, { stateId: 'global' },
      'SET currentTier = :t, updatedAt = :u',
      { ':t': Number(tier), ':u': Date.now() }
    );
    broadcastToAll({ type: 'tier_update', tier: Number(tier) });
    res.json({ state: updated });
  } catch { res.status(500).json({ error: 'Set tier failed' }); }
});

// POST /api/admin/game/toggle
app.post('/api/admin/game/toggle', authAdmin, async (req, res) => {
  try {
    const { active } = req.body;
    const updated = await dbUpdate(
      TABLES.GAME_STATE, { stateId: 'global' },
      'SET gameActive = :a, updatedAt = :u',
      { ':a': !!active, ':u': Date.now() }
    );
    broadcastToAll({ type: 'game_toggle', active: !!active });
    res.json({ state: updated });
  } catch { res.status(500).json({ error: 'Toggle failed' }); }
});

// POST /api/admin/broadcast
app.post('/api/admin/broadcast', authAdmin, async (req, res) => {
  try {
    const { message } = req.body;
    if (!message) return res.status(400).json({ error: 'Message required' });
    const broadcast = {
      broadcastId: uuidv4(), pk: 'BROADCAST',
      message, ts: Date.now(), sentBy: req.admin.email,
    };
    await dbPut(TABLES.BROADCASTS, broadcast);
    broadcastToAll({ type: 'broadcast', message, ts: broadcast.ts });
    res.json({ broadcast });
  } catch { res.status(500).json({ error: 'Broadcast failed' }); }
});

// GET /api/admin/teams
app.get('/api/admin/teams', authAdmin, async (req, res) => {
  try {
    const teams = await dbScan(TABLES.TEAMS);
    res.json({ teams: teams.filter(t => !t.isAdmin) });
  } catch { res.status(500).json({ error: 'Failed to fetch teams' }); }
});

// DELETE /api/admin/teams/:id
app.delete('/api/admin/teams/:id', authAdmin, async (req, res) => {
  try {
    await dynamodb.delete({ TableName: TABLES.TEAMS, Key: { teamId: req.params.id } }).promise();
    res.json({ ok: true });
  } catch { res.status(500).json({ error: 'Delete team failed' }); }
});

// POST /api/admin/teams/:id/score
app.post('/api/admin/teams/:id/score', authAdmin, async (req, res) => {
  try {
    const { score } = req.body;
    await dbUpdate(TABLES.TEAMS, { teamId: req.params.id }, 'SET score = :s', { ':s': Number(score) });
    const lb = await getLeaderboard();
    broadcastToAll({ type: 'leaderboard_update', leaderboard: lb });
    res.json({ ok: true });
  } catch { res.status(500).json({ error: 'Score update failed' }); }
});

// GET /api/admin/locations  — live team locations
app.get('/api/admin/locations', authAdmin, async (req, res) => {
  try {
    const locations = await dbScan(TABLES.LOCATIONS);
    res.json({ locations });
  } catch { res.status(500).json({ error: 'Failed to fetch locations' }); }
});

// GET /api/admin/submissions
app.get('/api/admin/submissions', authAdmin, async (req, res) => {
  try {
    const subs = await dbScan(TABLES.SUBMISSIONS, null, null, { Limit: 500 });
    res.json({ submissions: subs.sort((a,b)=>b.ts-a.ts) });
  } catch { res.status(500).json({ error: 'Failed to fetch submissions' }); }
});

// ─── HEALTH CHECK ─────────────────────────────────────────────────────────────
app.get('/health', (req, res) => res.json({ status: 'ok', clients: [...clients.values()].reduce((s,c)=>s+c.size,0) }));

// ─── START ────────────────────────────────────────────────────────────────────
server.listen(PORT, () => console.log(`[SERVER] Running on port ${PORT}`));

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('SIGTERM received, shutting down gracefully');
  server.close(() => process.exit(0));
});
