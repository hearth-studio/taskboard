import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

const dataDir = resolve(process.env.DATA_DIR || "data");
mkdirSync(dataDir, { recursive: true });

const db = new Database(join(dataDir, "taskboard.db"));
db.pragma("journal_mode = WAL");

db.exec(`
  CREATE TABLE IF NOT EXISTS tasks (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id    TEXT    NOT NULL,
    number      INTEGER NOT NULL, -- per-server task number shown to users (#1, #2, ...)
    title       TEXT    NOT NULL,
    status      TEXT    NOT NULL CHECK (status IN ('todo', 'doing', 'done')),
    priority    INTEGER NOT NULL DEFAULT 1, -- 0 low, 1 normal, 2 high
    creator_id  TEXT    NOT NULL,
    assignee_id TEXT,
    due_date    TEXT, -- YYYY-MM-DD in the server's time zone
    created_at  INTEGER NOT NULL,
    done_at     INTEGER
  );
  CREATE UNIQUE INDEX IF NOT EXISTS tasks_number ON tasks(guild_id, number);

  CREATE TABLE IF NOT EXISTS guild_settings (
    guild_id         TEXT PRIMARY KEY,
    timezone         TEXT,
    board_channel_id TEXT,
    board_message_id TEXT,
    last_digest      TEXT -- YYYY-MM-DD of the last daily reminder
  );
`);

export type Status = "todo" | "doing" | "done";

export interface TaskRow {
  id: number;
  guild_id: string;
  number: number;
  title: string;
  status: Status;
  priority: number;
  creator_id: string;
  assignee_id: string | null;
  due_date: string | null;
  created_at: number;
  done_at: number | null;
}

export interface GuildSettings {
  guild_id: string;
  timezone: string | null;
  board_channel_id: string | null;
  board_message_id: string | null;
  last_digest: string | null;
}

const now = () => Math.floor(Date.now() / 1000);

/** Open tasks first by status, then priority (high first), then due date, then number. */
const ORDER = `ORDER BY CASE status WHEN 'doing' THEN 0 WHEN 'todo' THEN 1 ELSE 2 END, priority DESC,
  due_date IS NULL, due_date, number`;

export function createTask(t: {
  guildId: string;
  title: string;
  priority: number;
  creatorId: string;
  assigneeId: string | null;
  dueDate: string | null;
}): TaskRow {
  return db.transaction(() => {
    const { n } = db.prepare(`SELECT COALESCE(MAX(number), 0) + 1 AS n FROM tasks WHERE guild_id = ?`).get(t.guildId) as { n: number };
    const res = db
      .prepare(
        `INSERT INTO tasks (guild_id, number, title, status, priority, creator_id, assignee_id, due_date, created_at)
         VALUES (?, ?, ?, 'todo', ?, ?, ?, ?, ?)`,
      )
      .run(t.guildId, n, t.title, t.priority, t.creatorId, t.assigneeId, t.dueDate, now());
    return db.prepare(`SELECT * FROM tasks WHERE id = ?`).get(res.lastInsertRowid) as TaskRow;
  })();
}

export function getTask(guildId: string, number: number): TaskRow | undefined {
  return db.prepare(`SELECT * FROM tasks WHERE guild_id = ? AND number = ?`).get(guildId, number) as TaskRow | undefined;
}

export function openTasks(guildId: string): TaskRow[] {
  return db.prepare(`SELECT * FROM tasks WHERE guild_id = ? AND status != 'done' ${ORDER}`).all(guildId) as TaskRow[];
}

export function recentDone(guildId: string, limit: number): TaskRow[] {
  return db
    .prepare(`SELECT * FROM tasks WHERE guild_id = ? AND status = 'done' ORDER BY done_at DESC LIMIT ?`)
    .all(guildId, limit) as TaskRow[];
}

export function countOpen(guildId: string): number {
  return (db.prepare(`SELECT COUNT(*) AS n FROM tasks WHERE guild_id = ? AND status != 'done'`).get(guildId) as { n: number }).n;
}

/** Open tasks due on or before `date`, across all servers that have a board. */
export function dueTasks(guildId: string, date: string): TaskRow[] {
  return db
    .prepare(`SELECT * FROM tasks WHERE guild_id = ? AND status != 'done' AND due_date <= ? ${ORDER}`)
    .all(guildId, date) as TaskRow[];
}

export function setStatus(id: number, status: Status): void {
  db.prepare(`UPDATE tasks SET status = ?, done_at = ? WHERE id = ?`).run(status, status === "done" ? now() : null, id);
}

export function setAssignee(id: number, userId: string | null): void {
  db.prepare(`UPDATE tasks SET assignee_id = ? WHERE id = ?`).run(userId, id);
}

export function deleteTask(id: number): void {
  db.prepare(`DELETE FROM tasks WHERE id = ?`).run(id);
}

/** Deletes tasks that were finished more than `days` days ago. */
export function pruneDone(days: number): number {
  return db.prepare(`DELETE FROM tasks WHERE status = 'done' AND done_at < ?`).run(now() - days * 86400).changes;
}

export function getSettings(guildId: string): GuildSettings {
  return (
    (db.prepare(`SELECT * FROM guild_settings WHERE guild_id = ?`).get(guildId) as GuildSettings | undefined) ?? {
      guild_id: guildId,
      timezone: null,
      board_channel_id: null,
      board_message_id: null,
      last_digest: null,
    }
  );
}

export function updateSettings(guildId: string, patch: Partial<Omit<GuildSettings, "guild_id">>): void {
  const s = { ...getSettings(guildId), ...patch };
  db.prepare(
    `INSERT INTO guild_settings (guild_id, timezone, board_channel_id, board_message_id, last_digest) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (guild_id) DO UPDATE SET timezone = excluded.timezone, board_channel_id = excluded.board_channel_id,
       board_message_id = excluded.board_message_id, last_digest = excluded.last_digest`,
  ).run(guildId, s.timezone, s.board_channel_id, s.board_message_id, s.last_digest);
}

export function boardGuilds(): GuildSettings[] {
  return db.prepare(`SELECT * FROM guild_settings WHERE board_channel_id IS NOT NULL`).all() as GuildSettings[];
}

export function storedGuildIds(): string[] {
  const rows = db.prepare(`SELECT guild_id FROM tasks UNION SELECT guild_id FROM guild_settings`).all() as { guild_id: string }[];
  return rows.map((r) => r.guild_id);
}

export function deleteGuildData(guildId: string): void {
  db.transaction(() => {
    db.prepare(`DELETE FROM tasks WHERE guild_id = ?`).run(guildId);
    db.prepare(`DELETE FROM guild_settings WHERE guild_id = ?`).run(guildId);
  })();
}
