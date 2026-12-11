<p align="center"><img src="assets/icon.png" width="96" alt="taskboard icon"></p>

<h1 align="center">taskboard</h1>

<p align="center">by <a href="https://github.com/hearth-studio">Hearth</a></p>

A shared to-do list for Discord servers. Add tasks, claim them, mark them done, and keep a live board in a channel that updates itself: In progress, To do and Done recently. Good for mod teams, clans, projects and study groups.

**[Add taskboard to your server](https://discord.com/oauth2/authorize?client_id=1580802584665399398)**

Built with discord.js v14 and TypeScript.

## Run it

1. `npm install`
2. Copy the bot token (Developer Portal → Bot → Reset Token), then run `scripts/setup-env.sh` to write `.env`. Or copy `.env.example` to `.env` and fill it in by hand.
3. `npm run deploy` registers commands.
4. `npm run dev` starts the bot with auto-reload.

## Commands

| Command | What it does |
| --- | --- |
| `/task add` | Add a task, with an optional assignee, due date (`friday`, `dec 20`, `2026-12-31`) and priority. Assigning someone else pings them. |
| `/task list` | Open tasks. Filter by person, just yours, or overdue. |
| `/task view` | One task, with Claim / Start / Done / Unassign / Reopen buttons. |
| `/task claim` · `start` · `done` · `assign` · `delete` | Update a task. |
| `/board post` | Post the live board in a channel (Manage Server). |
| `/board timezone` | Time zone for due dates and the daily reminder (Manage Server). |
| `/help` | How it works. |

On the board, pick a task from the menu to claim, start or finish it, or use **Add task** and **My tasks**. At 9am (server time) tasks due today or overdue are listed in the board channel and their owners are pinged.

Anyone can add and claim tasks. Reassigning, deleting, or finishing someone else's task is for the person who added it, the assignee, or Manage Server.

Free tier: 50 open tasks per server.

## Data stored

Per task: server, number, title, status, priority, due date, who added it, who it's assigned to, and when it was created and finished. Per server: time zone, board channel and message, and the date of the last reminder. Finished tasks are deleted after 14 days, and everything for a server is deleted when taskboard is removed from it.

## Permissions

View Channels, Send Messages and Embed Links. Gateway intents: Guilds only.

Invite scopes: `bot applications.commands`, permissions integer `19456`.
