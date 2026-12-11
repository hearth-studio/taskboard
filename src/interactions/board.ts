import {
  ActionRowBuilder,
  EmbedBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
} from "discord.js";
import { refreshBoard } from "../board.js";
import { getTask, openTasks } from "../db.js";
import { BRAND_COLOR, Denied, MAX_TITLE, addTask, applyAction, taskCard, taskLine, zoneFor, type Action } from "../tasks.js";

const ACTIONS = new Set<Action>(["claim", "start", "done", "reopen", "unassign"]);

async function deny(interaction: ButtonInteraction | StringSelectMenuInteraction | ModalSubmitInteraction, err: unknown) {
  if (!(err instanceof Denied)) throw err;
  const msg = { content: err.message, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } } as const;
  if (interaction.replied || interaction.deferred) await interaction.followUp(msg);
  else await interaction.reply(msg);
}

/** Board menu: open the picked task's card. */
export async function handlePick(interaction: StringSelectMenuInteraction): Promise<void> {
  if (!interaction.inCachedGuild()) return;
  const task = getTask(interaction.guildId, Number(interaction.values[0]));
  if (!task) {
    await interaction.reply({ content: "That task was deleted.", flags: MessageFlags.Ephemeral });
    refreshBoard(interaction.client, interaction.guildId);
    return;
  }
  await interaction.reply({ ...taskCard(task, interaction.user.id), flags: MessageFlags.Ephemeral });
}

/** Buttons on a task card: tb:act:<action>:<number>. */
export async function handleAction(interaction: ButtonInteraction): Promise<void> {
  if (!interaction.inCachedGuild()) return;
  const [, , action, num] = interaction.customId.split(":");
  if (!ACTIONS.has(action as Action)) return;
  const task = getTask(interaction.guildId, Number(num));
  if (!task) {
    await interaction.update({ content: "That task was deleted.", embeds: [], components: [] });
    return;
  }
  try {
    const msg = applyAction(task, action as Action, interaction.member);
    refreshBoard(interaction.client, interaction.guildId);
    const updated = getTask(interaction.guildId, task.number)!;
    await interaction.update({ content: msg, ...taskCard(updated, interaction.user.id), allowedMentions: { parse: [] } });
  } catch (err) {
    await deny(interaction, err);
  }
}

/** "Add task" button: open a modal. */
export async function handleAddButton(interaction: ButtonInteraction): Promise<void> {
  const title = new TextInputBuilder()
    .setCustomId("title")
    .setLabel("What needs doing?")
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(MAX_TITLE);
  const due = new TextInputBuilder()
    .setCustomId("due")
    .setLabel("Due date (optional)")
    .setPlaceholder("friday, dec 20, 2026-12-31")
    .setStyle(TextInputStyle.Short)
    .setRequired(false)
    .setMaxLength(60);
  const mine = new TextInputBuilder()
    .setCustomId("mine")
    .setLabel("Assign it to yourself? (yes / no)")
    .setValue("no")
    .setStyle(TextInputStyle.Short)
    .setRequired(false)
    .setMaxLength(3);
  await interaction.showModal(
    new ModalBuilder()
      .setCustomId("tb:addm")
      .setTitle("Add a task")
      .addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(title),
        new ActionRowBuilder<TextInputBuilder>().addComponents(due),
        new ActionRowBuilder<TextInputBuilder>().addComponents(mine),
      ),
  );
}

export async function handleAddModal(interaction: ModalSubmitInteraction): Promise<void> {
  if (!interaction.inCachedGuild()) return;
  try {
    const mine = /^y/i.test(interaction.fields.getTextInputValue("mine").trim());
    const task = addTask(interaction.guildId, interaction.user.id, {
      title: interaction.fields.getTextInputValue("title"),
      due: interaction.fields.getTextInputValue("due"),
      assigneeId: mine ? interaction.user.id : null,
      priority: 1,
    });
    refreshBoard(interaction.client, interaction.guildId);
    await interaction.reply({
      content: `➕ Added ${taskLine(task, zoneFor(interaction.guildId))}`,
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
  } catch (err) {
    await deny(interaction, err);
  }
}

/** "My tasks" button. */
export async function handleMine(interaction: ButtonInteraction): Promise<void> {
  if (!interaction.inCachedGuild()) return;
  const zone = zoneFor(interaction.guildId);
  const tasks = openTasks(interaction.guildId).filter((t) => t.assignee_id === interaction.user.id);
  if (!tasks.length) {
    await interaction.reply({ content: "Nothing assigned to you. Pick a task from the board to claim one.", flags: MessageFlags.Ephemeral });
    return;
  }
  const embed = new EmbedBuilder()
    .setColor(BRAND_COLOR)
    .setTitle(`Your tasks (${tasks.length})`)
    .setDescription(tasks.map((t) => `${t.status === "doing" ? "🔨" : "📋"} ${taskLine(t, zone)}`).join("\n").slice(0, 4096));
  await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
}
