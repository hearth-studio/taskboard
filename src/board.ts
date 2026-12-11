import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  PermissionFlagsBits,
  RESTJSONErrorCodes,
  StringSelectMenuBuilder,
  DiscordAPIError,
  type Client,
  type GuildBasedChannel,
} from "discord.js";
import { getSettings, openTasks, recentDone, updateSettings } from "./db.js";
import { BRAND_COLOR, MAX_OPEN, taskLine, zoneFor } from "./tasks.js";
import { formatDue } from "./time.js";

const MAX_LINES_PER_SECTION = 15;

function section(title: string, lines: string[], empty: string): string {
  const shown = lines.slice(0, MAX_LINES_PER_SECTION);
  const more = lines.length - shown.length;
  const body = shown.length ? shown.join("\n") : `-# ${empty}`;
  return `### ${title}\n${body}${more > 0 ? `\n-# …and ${more} more. Use \`/task list\` to see all.` : ""}`;
}

/** The board message: an embed with three sections, a task picker, and Add / My tasks buttons. */
export function renderBoard(guildId: string) {
  const zone = zoneFor(guildId);
  const open = openTasks(guildId);
  const doing = open.filter((t) => t.status === "doing");
  const todo = open.filter((t) => t.status === "todo");
  const done = recentDone(guildId, 5);

  let description = [
    section(`🔨 In progress (${doing.length})`, doing.map((t) => taskLine(t, zone)), "Nothing in progress."),
    section(`📋 To do (${todo.length})`, todo.map((t) => taskLine(t, zone)), "Nothing to do. Add a task below."),
    section("✅ Done recently", done.map((t) => taskLine(t, zone)), "Nothing finished yet."),
  ].join("\n");
  if (description.length > 4096) description = `${description.slice(0, 4090)}…`;

  const embed = new EmbedBuilder()
    .setColor(BRAND_COLOR)
    .setTitle("Task board")
    .setDescription(description)
    .setFooter({ text: `${open.length}/${MAX_OPEN} open · pick a task below to claim, start or finish it` })
    .setTimestamp();

  const components: ActionRowBuilder<StringSelectMenuBuilder | ButtonBuilder>[] = [];
  if (open.length) {
    const menu = new StringSelectMenuBuilder()
      .setCustomId("tb:pick")
      .setPlaceholder("Pick a task to update…")
      .addOptions(
        open.slice(0, 25).map((t) => ({
          label: `#${t.number} ${t.title}`.slice(0, 100),
          value: String(t.number),
          description: [t.status === "doing" ? "In progress" : "To do", t.due_date ? `due ${formatDue(t.due_date, zone)}` : null]
            .filter(Boolean)
            .join(" · ")
            .slice(0, 100),
        })),
      );
    components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu));
  }
  components.push(
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("tb:add").setLabel("Add task").setEmoji("➕").setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId("tb:mine").setLabel("My tasks").setEmoji("🙋").setStyle(ButtonStyle.Secondary),
    ),
  );
  return { embeds: [embed], components, allowedMentions: { parse: [] } };
}

/** Returns what's stopping the bot from keeping a board in this channel, or null. */
export function boardProblem(channel: GuildBasedChannel): string | null {
  const me = channel.guild.members.me;
  const perms = me && channel.permissionsFor(me);
  if (!perms) return `I can't check my permissions in ${channel}.`;
  const missing = (
    [
      [PermissionFlagsBits.ViewChannel, "View Channel"],
      [PermissionFlagsBits.SendMessages, "Send Messages"],
      [PermissionFlagsBits.EmbedLinks, "Embed Links"],
    ] as const
  )
    .filter(([flag]) => !perms.has(flag))
    .map(([, name]) => name);
  return missing.length ? `I need **${missing.join(", ")}** in ${channel}.` : null;
}

const GONE = new Set<number>([RESTJSONErrorCodes.UnknownMessage, RESTJSONErrorCodes.UnknownChannel, RESTJSONErrorCodes.MissingAccess]);

async function editBoard(client: Client, guildId: string): Promise<void> {
  const s = getSettings(guildId);
  if (!s.board_channel_id || !s.board_message_id) return;
  try {
    const channel = await client.channels.fetch(s.board_channel_id);
    if (!channel?.isSendable()) throw new Error("not sendable");
    await channel.messages.edit(s.board_message_id, renderBoard(guildId));
  } catch (err) {
    if (err instanceof DiscordAPIError && GONE.has(err.code as number)) {
      // Board message or channel was deleted: forget it until someone runs /board post again.
      updateSettings(guildId, { board_channel_id: null, board_message_id: null });
      console.log(`[board] a server's board is gone (${err.code}); cleared`);
    } else {
      console.warn("[board] refresh failed:", (err as Error).message);
    }
  }
}

const pending = new Map<string, NodeJS.Timeout>();

/** Re-renders the server's board soon, batching bursts of changes into one edit. */
export function refreshBoard(client: Client, guildId: string): void {
  if (pending.has(guildId)) return;
  pending.set(
    guildId,
    setTimeout(() => {
      pending.delete(guildId);
      void editBoard(client, guildId);
    }, 1500),
  );
}
