import {
  EmbedBuilder,
  InteractionContextType,
  MessageFlags,
  SlashCommandBuilder,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
  type SlashCommandIntegerOption,
} from "discord.js";
import { refreshBoard } from "../board.js";
import { deleteTask, getTask, openTasks, recentDone, setAssignee } from "../db.js";
import {
  BRAND_COLOR,
  Denied,
  MAX_OPEN,
  MAX_TITLE,
  PRIORITY_CHOICES,
  addTask,
  applyAction,
  canManage,
  isOverdue,
  taskCard,
  taskLine,
  zoneFor,
  type Action,
} from "../tasks.js";
import type { Command } from "../types.js";

type Cmd = ChatInputCommandInteraction<"cached">;

const taskOption = (o: SlashCommandIntegerOption) =>
  o.setName("task").setDescription("Which task (type to search)").setRequired(true).setAutocomplete(true);

const command: Command = {
  data: new SlashCommandBuilder()
    .setName("task")
    .setDescription("Add and update tasks on the server's task board.")
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((s) =>
      s
        .setName("add")
        .setDescription("Add a task.")
        .addStringOption((o) => o.setName("title").setDescription("What needs doing").setRequired(true).setMaxLength(MAX_TITLE))
        .addUserOption((o) => o.setName("assign").setDescription("Who should do it"))
        .addStringOption((o) => o.setName("due").setDescription("Due date, e.g. friday, dec 20, 2026-12-31").setMaxLength(60))
        .addIntegerOption((o) =>
          o
            .setName("priority")
            .setDescription("Default: normal")
            .addChoices(...PRIORITY_CHOICES.map((c) => ({ name: c.name, value: c.value }))),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName("list")
        .setDescription("Show open tasks.")
        .addUserOption((o) => o.setName("user").setDescription("Only tasks assigned to this person"))
        .addBooleanOption((o) => o.setName("mine").setDescription("Only tasks assigned to you"))
        .addBooleanOption((o) => o.setName("overdue").setDescription("Only overdue tasks")),
    )
    .addSubcommand((s) => s.setName("view").setDescription("See a task and update it with buttons.").addIntegerOption(taskOption))
    .addSubcommand((s) => s.setName("claim").setDescription("Take a task yourself.").addIntegerOption(taskOption))
    .addSubcommand((s) => s.setName("start").setDescription("Mark a task in progress.").addIntegerOption(taskOption))
    .addSubcommand((s) => s.setName("done").setDescription("Mark a task done.").addIntegerOption(taskOption))
    .addSubcommand((s) =>
      s
        .setName("assign")
        .setDescription("Assign a task to someone.")
        .addIntegerOption(taskOption)
        .addUserOption((o) => o.setName("user").setDescription("Who should do it").setRequired(true)),
    )
    .addSubcommand((s) => s.setName("delete").setDescription("Delete a task.").addIntegerOption(taskOption)),

  async execute(interaction) {
    if (!interaction.inCachedGuild()) {
      await interaction.reply({ content: "Use this in a server.", flags: MessageFlags.Ephemeral });
      return;
    }
    const sub = interaction.options.getSubcommand();
    try {
      if (sub === "add") return await add(interaction);
      if (sub === "list") return await list(interaction);
      if (sub === "view") return await view(interaction);
      if (sub === "assign") return await assign(interaction);
      if (sub === "delete") return await remove(interaction);
      return await act(interaction, sub as Action);
    } catch (err) {
      if (!(err instanceof Denied)) throw err;
      await interaction.reply({ content: err.message, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    }
  },

  async autocomplete(interaction: AutocompleteInteraction) {
    if (!interaction.guildId) return interaction.respond([]);
    const typed = interaction.options.getFocused().toString().toLowerCase().replace(/^#/, "");
    const sub = interaction.options.getSubcommand();
    const pool = [...openTasks(interaction.guildId), ...(sub === "delete" || sub === "view" ? recentDone(interaction.guildId, 10) : [])];
    const choices = pool
      .map((t) => ({ name: `#${t.number} ${t.title}${t.status === "done" ? " (done)" : ""}`.slice(0, 100), value: t.number }))
      .filter((c) => c.name.toLowerCase().includes(typed))
      .slice(0, 25);
    await interaction.respond(choices);
  },
};

function findTask(interaction: Cmd) {
  const n = interaction.options.getInteger("task", true);
  const task = getTask(interaction.guildId, n);
  if (!task) throw new Denied(`There's no task #${n}. Check \`/task list\`.`);
  return task;
}

async function add(interaction: Cmd) {
  const assignee = interaction.options.getUser("assign");
  if (assignee?.bot) throw new Denied("Tasks can't be assigned to bots.");
  const task = addTask(interaction.guildId, interaction.user.id, {
    title: interaction.options.getString("title", true),
    assigneeId: assignee?.id ?? null,
    due: interaction.options.getString("due"),
    priority: interaction.options.getInteger("priority") ?? 1,
  });
  refreshBoard(interaction.client, interaction.guildId);
  const line = taskLine(task, zoneFor(interaction.guildId));
  if (assignee && assignee.id !== interaction.user.id) {
    // Public, so the assignee gets pinged.
    await interaction.reply({ content: `➕ New task for ${assignee}: ${line}`, allowedMentions: { users: [assignee.id] } });
  } else {
    await interaction.reply({ content: `➕ Added ${line}`, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  }
}

async function list(interaction: Cmd) {
  const zone = zoneFor(interaction.guildId);
  const user = interaction.options.getBoolean("mine") ? interaction.user : interaction.options.getUser("user");
  const overdueOnly = interaction.options.getBoolean("overdue") ?? false;
  let tasks = openTasks(interaction.guildId);
  if (user) tasks = tasks.filter((t) => t.assignee_id === user.id);
  if (overdueOnly) tasks = tasks.filter((t) => isOverdue(t, zone));

  const what = [overdueOnly ? "Overdue tasks" : "Open tasks", user ? `for ${user.displayName}` : ""].filter(Boolean).join(" ");
  if (!tasks.length) {
    await interaction.reply({ content: `No ${what.toLowerCase()}. 🎉`, flags: MessageFlags.Ephemeral });
    return;
  }
  const lines = tasks.map((t) => `${t.status === "doing" ? "🔨" : "📋"} ${taskLine(t, zone)}`);
  let description = lines.join("\n");
  if (description.length > 4000) description = `${description.slice(0, 3990)}\n…`;
  const embed = new EmbedBuilder()
    .setColor(BRAND_COLOR)
    .setTitle(`${what} (${tasks.length})`)
    .setDescription(description)
    .setFooter({ text: `${openTasks(interaction.guildId).length}/${MAX_OPEN} open in this server · /task view to update one` });
  await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
}

async function view(interaction: Cmd) {
  const task = findTask(interaction);
  await interaction.reply({ ...taskCard(task, interaction.user.id), flags: MessageFlags.Ephemeral });
}

async function act(interaction: Cmd, action: Action) {
  const task = findTask(interaction);
  const msg = applyAction(task, action, interaction.member);
  refreshBoard(interaction.client, interaction.guildId);
  await interaction.reply({ content: msg, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
}

async function assign(interaction: Cmd) {
  const task = findTask(interaction);
  const user = interaction.options.getUser("user", true);
  if (user.bot) throw new Denied("Tasks can't be assigned to bots.");
  if (task.status === "done") throw new Denied(`**#${task.number}** is already done.`);
  const selfClaimingFree = !task.assignee_id && user.id === interaction.user.id;
  if (!selfClaimingFree && !canManage(task, interaction.member)) {
    throw new Denied("Only the person who added it, the person it's assigned to, or someone with Manage Server can reassign this task.");
  }
  setAssignee(task.id, user.id);
  refreshBoard(interaction.client, interaction.guildId);
  const ref = `**#${task.number}** ${task.title}`;
  if (user.id === interaction.user.id) {
    await interaction.reply({ content: `🙋 ${ref} is yours.`, flags: MessageFlags.Ephemeral });
  } else {
    await interaction.reply({ content: `📌 ${user}, you've been assigned ${ref}.`, allowedMentions: { users: [user.id] } });
  }
}

async function remove(interaction: Cmd) {
  const task = findTask(interaction);
  if (!canManage(task, interaction.member)) {
    throw new Denied("Only the person who added it, the person it's assigned to, or someone with Manage Server can delete this task.");
  }
  deleteTask(task.id);
  refreshBoard(interaction.client, interaction.guildId);
  await interaction.reply({ content: `🗑️ Deleted **#${task.number}** ${task.title}.`, flags: MessageFlags.Ephemeral });
}

export default command;
