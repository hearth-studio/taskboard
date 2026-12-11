import {
  ChannelType,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
} from "discord.js";
import { boardProblem, renderBoard } from "../board.js";
import { getSettings, updateSettings } from "../db.js";
import { isValidZone, suggestZones, today } from "../time.js";
import { zoneFor } from "../tasks.js";
import type { Command } from "../types.js";

const command: Command = {
  data: new SlashCommandBuilder()
    .setName("board")
    .setDescription("Set up the server's task board.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((s) =>
      s
        .setName("post")
        .setDescription("Post the live task board in a channel (replaces the old one).")
        .addChannelOption((o) =>
          o
            .setName("channel")
            .setDescription("Where the board lives. Daily due-date reminders go here too")
            .addChannelTypes(ChannelType.GuildText)
            .setRequired(true),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName("timezone")
        .setDescription("Set the time zone for due dates and the 9am reminder.")
        .addStringOption((o) =>
          o.setName("zone").setDescription("e.g. America/New_York").setRequired(true).setAutocomplete(true).setMaxLength(64),
        ),
    ),

  async execute(interaction) {
    if (!interaction.inCachedGuild()) {
      await interaction.reply({ content: "Use this in a server.", flags: MessageFlags.Ephemeral });
      return;
    }
    if (interaction.options.getSubcommand() === "timezone") return setTimezone(interaction);
    return post(interaction);
  },

  async autocomplete(interaction: AutocompleteInteraction) {
    await interaction.respond(suggestZones(interaction.options.getFocused()).map((z) => ({ name: z, value: z })));
  },
};

async function post(interaction: ChatInputCommandInteraction<"cached">) {
  const picked = interaction.options.getChannel("channel", true);
  const channel = interaction.guild.channels.cache.get(picked.id);
  if (!channel?.isSendable()) {
    await interaction.reply({ content: "I can't post in that channel.", flags: MessageFlags.Ephemeral });
    return;
  }
  const problem = boardProblem(channel);
  if (problem) {
    await interaction.reply({ content: problem, flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const old = getSettings(interaction.guildId);
  const msg = await channel.send(renderBoard(interaction.guildId));
  updateSettings(interaction.guildId, {
    board_channel_id: channel.id,
    board_message_id: msg.id,
    last_digest: today(zoneFor(interaction.guildId)), // first reminder tomorrow, not right now
  });

  // Remove the previous board so there's only one.
  if (old.board_channel_id && old.board_message_id && old.board_message_id !== msg.id) {
    const oldChannel = await interaction.client.channels.fetch(old.board_channel_id).catch(() => null);
    if (oldChannel?.isTextBased() && !oldChannel.isDMBased()) await oldChannel.messages.delete(old.board_message_id).catch(() => {});
  }
  await interaction.editReply(
    `Board posted in ${channel}. It updates itself whenever a task changes, and tasks due today or overdue are listed there at 9am each day (${zoneFor(interaction.guildId)}).`,
  );
}

async function setTimezone(interaction: ChatInputCommandInteraction<"cached">) {
  const zone = interaction.options.getString("zone", true);
  if (!isValidZone(zone)) {
    await interaction.reply({
      content: `\`${zone}\` isn't a time zone I know. Pick one from the list, like \`America/New_York\`.`,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  updateSettings(interaction.guildId, { timezone: zone });
  await interaction.reply({ content: `Time zone set to **${zone}**.`, flags: MessageFlags.Ephemeral });
}

export default command;
