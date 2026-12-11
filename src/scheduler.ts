import type { Client } from "discord.js";
import { refreshBoard } from "./board.js";
import { boardGuilds, dueTasks, pruneDone, updateSettings, type GuildSettings } from "./db.js";
import { KEEP_DONE_DAYS, taskLine } from "./tasks.js";
import { DEFAULT_TIMEZONE, localHour, today } from "./time.js";

const TICK_MS = 60_000;
/** Local hour when the daily "due today and overdue" reminder goes out. */
const DIGEST_HOUR = 9;

/** Last date each board was drawn for, so "today"/"tomorrow" labels roll over at midnight. */
const renderedFor = new Map<string, string>();

async function sendDigest(client: Client, s: GuildSettings, zone: string, date: string): Promise<void> {
  const tasks = dueTasks(s.guild_id, date);
  if (!tasks.length) return;
  const channel = await client.channels.fetch(s.board_channel_id!).catch(() => null);
  if (!channel?.isSendable()) return;
  const lines = tasks.slice(0, 20).map((t) => `• ${taskLine(t, zone)}`);
  if (tasks.length > 20) lines.push(`-# …and ${tasks.length - 20} more.`);
  const assignees = [...new Set(tasks.slice(0, 20).map((t) => t.assignee_id).filter((id): id is string => !!id))];
  await channel.send({
    content: `☀️ **Due today or overdue**\n${lines.join("\n")}`.slice(0, 2000),
    allowedMentions: { users: assignees },
  });
}

async function tick(client: Client): Promise<void> {
  if (new Date().getUTCMinutes() === 0) {
    const n = pruneDone(KEEP_DONE_DAYS);
    if (n) console.log(`Deleted ${n} task(s) finished over ${KEEP_DONE_DAYS} days ago`);
  }
  for (const s of boardGuilds()) {
    if (!client.guilds.cache.has(s.guild_id)) continue;
    const zone = s.timezone ?? DEFAULT_TIMEZONE;
    const date = today(zone);
    if (renderedFor.get(s.guild_id) !== date) {
      renderedFor.set(s.guild_id, date);
      refreshBoard(client, s.guild_id);
    }
    if (s.last_digest !== date && localHour(zone) >= DIGEST_HOUR) {
      updateSettings(s.guild_id, { last_digest: date }); // mark first so a failure can't cause repeats
      await sendDigest(client, s, zone, date).catch((err) => console.warn("[digest]", (err as Error).message));
    }
  }
}

export function startScheduler(client: Client): void {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await tick(client);
    } catch (err) {
      console.error("[scheduler]", err);
    } finally {
      running = false;
    }
  };
  void run();
  setInterval(run, TICK_MS).unref();
}
