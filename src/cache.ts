import { mkdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as sleep } from 'node:timers/promises'

const home =
  process.env.LOCALAPPDATA ||
  process.env.XDG_STATE_HOME ||
  join(homedir(), '.local', 'state')
export const dir = process.env.IHERB_CLI_DIR || join(home, 'iherb-cli')
const mcp = process.env.IHERB_STATE_DIR || join(home, 'iherb-mcp')
const minute = 60_000

function sharedPause() {
  try {
    const state = JSON.parse(readFileSync(join(mcp, 'shared.json'), 'utf8'))
    return Number(state.paused_until || 0) * 1000 || 0
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 0
    throw new Error('Cannot read the iHerb MCP cooldown file')
  }
}

export function retryTime(header: string | null, now: number, strikes: number) {
  const server =
    header && /^\d+$/.test(header)
      ? now + Number(header) * 1000
      : Date.parse(header || '')
  return Math.max(
    Number.isFinite(server) ? server : 0,
    now + minute * (strikes === 0 ? 5 : strikes === 1 ? 30 : 120),
  )
}

export class Cache {
  db: DatabaseSync
  source: 'iherb' | 'dsld' | 'artg' | 'manufacturer'
  constructor(source: Cache['source'] = 'iherb') {
    this.source = source
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(
      join(dir, source === 'iherb' ? 'catalog.sqlite' : source + '.sqlite'),
    )
    this.db.exec('PRAGMA busy_timeout=30000')
    if (this.db.prepare('PRAGMA user_version').get()?.user_version === 1) return
    this.db.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS items (key TEXT PRIMARY KEY, saved INTEGER, data TEXT);
      CREATE TABLE IF NOT EXISTS gate (id INTEGER PRIMARY KEY, next INTEGER, blocked INTEGER, strikes INTEGER);
      INSERT OR IGNORE INTO gate VALUES (1,0,0,0);
      PRAGMA user_version=1;
      COMMIT;
    `)
  }

  status() {
    const row = this.db.prepare('SELECT * FROM gate').get()
    if (!row) throw new Error('Missing request gate in cache database')
    const until = Math.max(
      Number(row.blocked),
      this.source === 'iherb' ? sharedPause() : 0,
    )
    return {
      pausedUntil: until > Date.now() ? new Date(until).toISOString() : null,
      next: Number(row.next),
      strikes: Number(row.strikes),
    }
  }

  put(key: string, value: unknown) {
    this.db
      .prepare('INSERT OR REPLACE INTO items VALUES (?,?,?)')
      .run(key, Date.now(), JSON.stringify(value))
  }

  peek<T>(key: string, minutes: number, offline: boolean): T | null {
    const row = this.db
      .prepare('SELECT data,saved FROM items WHERE key=?')
      .get(key)
    if (
      !row ||
      (!offline && Date.now() - Number(row.saved) >= minutes * minute)
    )
      return null
    return JSON.parse(String(row.data))
  }

  private async reserveSlot() {
    const gate = this.status()
    if (gate.pausedUntil)
      throw new Error(this.source + ' paused until ' + gate.pausedUntil)
    if (gate.next > Date.now()) {
      await sleep(gate.next - Date.now())
      const pause = this.status().pausedUntil
      if (pause) throw new Error(this.source + ' paused until ' + pause)
    }
    this.db.prepare('UPDATE gate SET next=?').run(Date.now() + 5000)
  }

  async read<T>(
    key: string,
    minutes: number,
    offline: boolean,
    request: (reserveSlot: () => Promise<void>) => Promise<Response>,
    parse: (body: string) => T | Promise<T>,
    extract: (response: Response) => Promise<string> = (response) =>
      response.text(),
  ): Promise<T> {
    const lookup = () =>
      this.db.prepare('SELECT saved,data FROM items WHERE key=?').get(key)
    const cached = lookup()
    if (
      cached &&
      (offline || Date.now() - Number(cached.saved) < minutes * minute)
    ) {
      if (offline)
        console.error(
          'Cached',
          new Date(Number(cached.saved)).toISOString(),
          key,
        )
      return JSON.parse(String(cached.data))
    }
    if (offline) throw new Error('No cached result for ' + key)

    // One writer owns the network slot. A process exit releases SQLite's lock.
    for (;;) {
      try {
        this.db.exec('BEGIN IMMEDIATE')
        break
      } catch (e) {
        if ((e as { errcode?: number }).errcode !== 5) throw e
        await sleep(100)
      }
    }
    try {
      const hit = lookup()
      if (hit && Date.now() - Number(hit.saved) < minutes * minute)
        return JSON.parse(String(hit.data))
      await this.reserveSlot()
      const response = await request(() => this.reserveSlot())
      const body =
        response.ok && response.headers.get('cf-mitigated') !== 'challenge'
          ? await extract(response)
          : ''
      if (
        [403, 429].includes(response.status) ||
        response.headers.get('cf-mitigated') === 'challenge' ||
        /<title>\s*(Just a moment|Attention Required)|\/cdn-cgi\/challenge-platform\/.*orchestrate/i.test(
          body,
        ) ||
        (response.status === 503 && response.headers.has('retry-after'))
      ) {
        const until = retryTime(
          response.headers.get('retry-after'),
          Date.now(),
          this.status().strikes,
        )
        this.db
          .prepare('UPDATE gate SET blocked=?, strikes=strikes+1')
          .run(until)
        throw new Error(
          `${this.source} blocked request (HTTP ${response.status}). Paused until ${new Date(until).toISOString()}`,
        )
      }
      if (!response.ok)
        throw new Error(this.source + ' HTTP ' + response.status)
      const value = await parse(body)
      this.put(key, value)
      this.db.exec('UPDATE gate SET strikes=0, blocked=0')
      this.db
        .prepare('DELETE FROM items WHERE saved < ?')
        .run(Date.now() - 30 * 1440 * minute)
      return value
    } finally {
      // A rejected request must still persist its cooldown.
      this.db.exec('COMMIT')
    }
  }
}
