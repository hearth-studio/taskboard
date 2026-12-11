import { EmbedBuilder, MessageFlags, SlashCommandBuilder } from "discord.js";
import { BRAND_COLOR, KEEP_DONE_DAYS, MAX_OPEN } from "../tasks.js";
import type { Command } from "../types.js";

const command: Command = {
  data: new SlashCommandBuilder().setName("help").setDescription("How to use taskboard."),
  async execute(interaction) {
    const embed = new EmbedBuilder()
      .setColor(BRAND_COLOR)
      .setTitle("taskboard: a shared to-do list for your server")
      .setDescription(
        [
          "**`/task add`** adds a task, with an optional person, due date (`friday`, `dec 20`) and priority.",
          "**`/task list`** shows open tasks. Filter by person, just yours, or overdue.",
          "**`/task claim`**, **`start`**, **`done`**, **`assign`**, **`delete`** update a task. **`/task view`** shows one with buttons.",
          "",
          "**`/board post`** (Manage Server) puts a live board in a channel: In progress, To do and Done recently.",
          "• Pick a task from the menu on the board to claim, start or finish it.",
          "• **Add task** and **My tasks** buttons work right from the board.",
          "• Every day at 9am, tasks due today or overdue are listed there and their owners are pinged.",
          "**`/board timezone`** sets the time zone for due dates.",
          "",
          "Anyone can add and claim tasks. Reassigning, deleting, or finishing someone else's task is for the person who added it, the assignee, or Manage Server.",
          `Up to ${MAX_OPEN} open tasks per server. Finished tasks are cleared after ${KEEP_DONE_DAYS} days.`,
        ].join("\n"),
      );
    await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  },
};

export default command;
