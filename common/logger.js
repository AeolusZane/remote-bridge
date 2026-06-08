/**
 * Structured Logger
 * Supports JSON and text output, log levels, and context fields
 */

const LEVELS = { trace: 10, debug: 20, info: 30, warn: 40, error: 50, fatal: 60 };

class Logger {
  constructor(options = {}) {
    this.level = LEVELS[options.level || process.env.LOG_LEVEL || 'info'];
    this.format = options.format || process.env.LOG_FORMAT || 'text';
    this.context = options.context || {};
    this.stream = options.stream || process.stdout;
  }

  child(context) {
    return new Logger({
      level: Object.keys(LEVELS).find(k => LEVELS[k] === this.level),
      format: this.format,
      context: { ...this.context, ...context },
      stream: this.stream,
    });
  }

  _log(level, msg, data) {
    if (LEVELS[level] < this.level) return;

    const entry = {
      time: new Date().toISOString(),
      level,
      msg,
      ...this.context,
      ...data,
    };

    if (this.format === 'json') {
      this.stream.write(JSON.stringify(entry) + '\n');
    } else {
      const ts = entry.time.slice(11, 23);
      const lvl = level.toUpperCase().padEnd(5);
      const ctx = Object.keys(this.context).length
        ? ` [${Object.entries(this.context).map(([k, v]) => `${k}=${v}`).join(' ')}]`
        : '';
      const extra = data ? ' ' + JSON.stringify(data) : '';
      this.stream.write(`${ts} ${lvl} ${msg}${ctx}${extra}\n`);
    }
  }

  trace(msg, data) { this._log('trace', msg, data); }
  debug(msg, data) { this._log('debug', msg, data); }
  info(msg, data)  { this._log('info', msg, data); }
  warn(msg, data)  { this._log('warn', msg, data); }
  error(msg, data) { this._log('error', msg, data); }
  fatal(msg, data) { this._log('fatal', msg, data); }
}

module.exports = { Logger, LEVELS };
