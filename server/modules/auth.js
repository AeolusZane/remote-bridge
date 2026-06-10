/**
 * JWT Authentication & RBAC
 * Handles token generation, verification, and role-based access control
 */

const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { Logger } = require('../../common/logger');

const log = new Logger({ context: { module: 'auth' } });

// Built-in roles
const ROLES = {
  admin:    { level: 100, permissions: ['*'] },
  operator: { level: 50,  permissions: ['command:send', 'command:read', 'daemon:read', 'file:transfer', 'history:read'] },
  viewer:   { level: 10,  permissions: ['command:read', 'daemon:read', 'history:read'] },
};

class AuthManager {
  constructor(config) {
    this.jwtSecret = config.get('auth.jwtSecret', 'change-me');
    this.jwtExpiresIn = config.get('auth.jwtExpiresIn', '24h');
    this.jwtRefreshExpiresIn = config.get('auth.jwtRefreshExpiresIn', '7d');
    this.authToken = config.get('auth.authToken', '');
    this.adminUser = config.get('auth.adminUser', 'admin');
    this.adminPassword = config.get('auth.adminPassword', 'admin');
    this.users = new Map();  // username -> { passwordHash, role }
    this.refreshTokens = new Set();
  }

  // Initialize with default admin user
  async init() {
    const hash = await bcrypt.hash(this.adminPassword, 10);
    this.users.set(this.adminUser, { passwordHash: hash, role: 'admin' });
    log.info(`Auth manager initialized (default admin user created)`);
  }

  // Register a new user
  async registerUser(username, password, role = 'operator') {
    if (!ROLES[role]) throw new Error(`Invalid role: ${role}`);
    const passwordHash = await bcrypt.hash(password, 10);
    this.users.set(username, { passwordHash, role });
    log.info(`User registered: ${username} (role: ${role})`);
  }

  // Login - returns access + refresh tokens
  async login(username, password) {
    const user = this.users.get(username);
    if (!user) throw new Error('Invalid credentials');

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) throw new Error('Invalid credentials');

    const accessToken = this._sign({ sub: username, role: user.role }, this.jwtExpiresIn);
    const refreshToken = this._sign({ sub: username, type: 'refresh' }, this.jwtRefreshExpiresIn);
    this.refreshTokens.add(refreshToken);

    log.info(`User logged in: ${username}`);
    return { accessToken, refreshToken, role: user.role };
  }

  // Refresh access token
  refresh(refreshToken) {
    if (!this.refreshTokens.has(refreshToken)) {
      throw new Error('Invalid refresh token');
    }

    const payload = this._verify(refreshToken);
    if (payload.type !== 'refresh') throw new Error('Not a refresh token');

    const user = this.users.get(payload.sub);
    if (!user) throw new Error('User not found');

    this.refreshTokens.delete(refreshToken);
    const newRefresh = this._sign({ sub: payload.sub, type: 'refresh' }, this.jwtRefreshExpiresIn);
    this.refreshTokens.add(newRefresh);

    return {
      accessToken: this._sign({ sub: payload.sub, role: user.role }, this.jwtExpiresIn),
      refreshToken: newRefresh,
    };
  }

  // Verify token (JWT or legacy token)
  verify(token) {
    // Try JWT first
    try {
      const payload = this._verify(token);
      return { valid: true, user: payload.sub, role: payload.role };
    } catch (e) {
      // Fall back to legacy token
      if (token === this.authToken) {
        return { valid: true, user: 'legacy', role: 'admin' };
      }
      return { valid: false, error: e.message };
    }
  }

  // Check permission
  hasPermission(role, permission) {
    const roleDef = ROLES[role];
    if (!roleDef) return false;
    if (roleDef.permissions.includes('*')) return true;
    return roleDef.permissions.includes(permission);
  }

  // Express middleware
  middleware(requiredPermission) {
    return (req, res, next) => {
      const authHeader = req.headers['authorization'];
      if (!authHeader) return res.status(401).json({ error: 'No authorization header' });

      const token = authHeader.replace('Bearer ', '');
      const result = this.verify(token);

      if (!result.valid) {
        return res.status(401).json({ error: `Authentication failed: ${result.error}` });
      }

      if (requiredPermission && !this.hasPermission(result.role, requiredPermission)) {
        return res.status(403).json({ error: `Insufficient permissions. Required: ${requiredPermission}` });
      }

      req.auth = result;
      next();
    };
  }

  // WebSocket auth verification (returns payload or null)
  verifyWS(token) {
    const result = this.verify(token);
    return result.valid ? result : null;
  }

  _sign(payload, expiresIn) {
    return jwt.sign(payload, this.jwtSecret, { expiresIn });
  }

  _verify(token) {
    return jwt.verify(token, this.jwtSecret);
  }
}

module.exports = { AuthManager, ROLES };
