import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  PermissionFlagsBits,
  type GuildMember,
} from "discord.js";
import { countOpen, createTask, getSettings, setAssignee, setStatus, type Status, type TaskRow } from "./db.js";
import { DEFAULT_TIMEZONE, formatDue, parseDueDate, today } from "./time.js";

export const BRAND_COLOR = 0x5865f2;
/** Free tier: open (not done) tasks per server. */
export const MAX_OPEN = 50;
export const MAX_TITLE = 100;
/** Finished tasks are deleted after this many days. */
export const KEEP_DONE_DAYS = 14;

export const PRIORITY_CHOICES = [
  { name: "High", value: 2 },
  { name: "Normal", value: 1 },
  { name: "Low", value: 0 },
] as const;

export const STATUS_LABEL: Record<Status, string> = { todo: "📋 To do", doing: "🔨 In progress", done: "✅ Done" };

/** A user-facing refusal (shown as-is, not logged as an error). */
export class Denied extends Error {}

export function zoneFor(guildId: string): string {
  return getSettings(guildId).timezone ?? DEFAULT_TIMEZONE;
}

export function isOverdue(task: TaskRow, zone: string): boolean {
  return task.status !== "done" && !!task.due_date && task.due_date < today(zone);
}

function dueText(task: TaskRow, zone: string): string {
  if (!task.due_date) return "";
  const when = formatDue(task.due_date, zone);
  return isOverdue(task, zone) ? ` · ⚠️ **overdue** (${when})` : ` · 📅 ${when}`;
}

/** One line for lists and the board. */
export function taskLine(task: TaskRow, zone: string): string {
  const title = task.status === "done" ? `~~${task.title}~~` : task.title;
  const prio = task.priority === 2 ? "‼️ " : "";
  const who = task.assignee_id ? ` · <@${task.assignee_id}>` : "";
  const low = task.priority === 0 && task.status !== "done" ? " · low" : "";
  return `${prio}**#${task.number}** ${title}${who}${task.status === "done" ? "" : dueText(task, zone)}${low}`;
}

/** Ephemeral detail card for one task, with buttons that fit its state. */
export function taskCard(task: TaskRow, viewerId: string) {
  const zone = zoneFor(task.guild_id);
  const embed = new EmbedBuilder()
    .setColor(BRAND_COLOR)
    .setTitle(`#${task.number} ${task.title}`.slice(0, 256))
    .addFields(
      { name: "Status", value: STATUS_LABEL[task.status], inline: true },
      { name: "Assigned to", value: task.assignee_id ? `<@${task.assignee_id}>` : "Nobody yet", inline: true },
      { name: "Due", value: task.due_date ? dueText(task, zone).replace(/^ · /, "") : "No due date", inline: true },
      { name: "Priority", value: ["Low", "Normal", "High ‼️"][task.priority] ?? "Normal", inline: true },
      { name: "Added by", value: `<@${task.creator_id}> <t:${task.created_at}:R>`, inline: true },
    );

  const btn = (action: string, label: string, style: ButtonStyle) =>
    new ButtonBuilder().setCustomId(`tb:act:${action}:${task.number}`).setLabel(label).setStyle(style);
  const buttons: ButtonBuilder[] = [];
  if (task.status !== "done") {
    if (task.assignee_id !== viewerId) buttons.push(btn("claim", "Claim", ButtonStyle.Secondary));
    if (task.status === "todo") buttons.push(btn("start", "Start", ButtonStyle.Primary));
    buttons.push(btn("done", "Done", ButtonStyle.Success));
    if (task.assignee_id) buttons.push(btn("unassign", "Unassign", ButtonStyle.Secondary));
  } else {
    buttons.push(btn("reopen", "Reopen", ButtonStyle.Secondary));
  }
  return { embeds: [embed], components: [new ActionRowBuilder<ButtonBuilder>().addComponents(buttons)] };
}

/** Creator, assignee, or anyone with Manage Server. */
export function canManage(task: TaskRow, member: GuildMember): boolean {
  return (
    task.creator_id === member.id || task.assignee_id === member.id || member.permissions.has(PermissionFlagsBits.ManageGuild)
  );
}

export type Action = "claim" | "start" | "done" | "reopen" | "unassign";

/** Applies a status/assignment change and returns a confirmation. Throws Denied if not allowed. */
export function applyAction(task: TaskRow, action: Action, member: GuildMember): string {
  const takenBySomeoneElse = !!task.assignee_id && task.assignee_id !== member.id;
  const isManager = canManage(task, member);
  const ref = `**#${task.number}** ${task.title}`;

  switch (action) {
    case "claim":
      if (task.status === "done") throw new Denied(`${ref} is already done.`);
      if (task.assignee_id === member.id) throw new Denied(`${ref} is already yours.`);
      if (takenBySomeoneElse && !member.permissions.has(PermissionFlagsBits.ManageGuild)) {
        throw new Denied(`<@${task.assignee_id}> already has ${ref}. Ask them, or someone with Manage Server, to reassign it.`);
      }
      setAssignee(task.id, member.id);
      return `🙋 You claimed ${ref}.`;
    case "start":
      if (task.status !== "todo") throw new Denied(`${ref} is already ${task.status === "doing" ? "in progress" : "done"}.`);
      if (takenBySomeoneElse && !isManager) throw new Denied(`${ref} is assigned to <@${task.assignee_id}>.`);
      if (!task.assignee_id) setAssignee(task.id, member.id);
      setStatus(task.id, "doing");
      return `🔨 ${ref} is in progress.`;
    case "done":
      if (task.status === "done") throw new Denied(`${ref} is already done.`);
      if (takenBySomeoneElse && !isManager) throw new Denied(`${ref} is assigned to <@${task.assignee_id}>.`);
      setStatus(task.id, "done");
      return `✅ ${ref} is done. Nice work!`;
    case "reopen":
      if (task.status !== "done") throw new Denied(`${ref} isn't done.`);
      if (takenBySomeoneElse && !isManager) throw new Denied(`${ref} was assigned to <@${task.assignee_id}>.`);
      setStatus(task.id, "todo");
      return `↩️ ${ref} is back on the to-do list.`;
    case "unassign":
      if (!task.assignee_id) throw new Denied(`${ref} isn't assigned to anyone.`);
      if (!isManager) throw new Denied(`Only <@${task.assignee_id}>, the person who added it, or Manage Server can unassign ${ref}.`);
      setAssignee(task.id, null);
      return `${ref} is unassigned.`;
  }
}

/** Validates and creates a task. Throws Denied with a readable reason. */
export function addTask(
  guildId: string,
  creatorId: string,
  input: { title: string; assigneeId: string | null; due: string | null; priority: number },
): TaskRow {
  const title = input.title.replace(/\s+/g, " ").trim();
  if (!title) throw new Denied("The task needs a title.");
  if (countOpen(guildId) >= MAX_OPEN) {
    throw new Denied(`This server has ${MAX_OPEN} open tasks, the free limit. Finish or delete some first.`);
  }
  const zone = zoneFor(guildId);
  let dueDate: string | null = null;
  if (input.due?.trim()) {
    dueDate = parseDueDate(input.due, zone);
    if (!dueDate) throw new Denied(`I couldn't read \`${input.due}\` as a date. Try \`friday\`, \`dec 20\` or \`2026-12-31\`.`);
    if (dueDate < today(zone)) throw new Denied(`${formatDue(dueDate, zone)} is in the past. Pick today or later.`);
  }
  return createTask({ guildId, title: title.slice(0, MAX_TITLE), priority: input.priority, creatorId, assigneeId: input.assigneeId, dueDate });
}
