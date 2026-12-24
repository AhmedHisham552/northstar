<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo/northstar-lockup-dark-transparent.svg">
    <img src="assets/logo/northstar-lockup-light-transparent.svg" width="360" alt="Northstar">
  </picture>
</p>

**A goals pane for Claude Code, Codex and Gemini.** Keep the few things you want to get done beside the chat, see what you are working on *now*, tick sub-tasks as you go, and get your standup or weekly review written for you from what actually happened.

**One goals list, shared by every agent.** A sub-task Codex ticks shows in Claude Code's pane too.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Claude Code plugin](https://img.shields.io/badge/Claude%20Code-plugin-d97757)](https://docs.claude.com/en/docs/claude-code/plugins)


https://github.com/user-attachments/assets/7c61d209-8012-4883-b77c-3bebf6c7c2e4

**[Setup](#setup)** ([Claude Code](#claude-code) · [Codex and Gemini](#codex-and-gemini) · [Update](#update) · [Uninstall](#uninstall)) · **[Features](#features)** · **[Usage](#usage)** · **[Configuration](#configuration)** · **[Troubleshooting](#troubleshooting)**

```
✦ Northstar · Goals     ⇅  0/7
──────────────────────────────
Working on                 2/4
━━━━━━━━━━━━━━━───────────────
▶ #3 Ship onboarding guide
  ✓ 3.1 Outline
  ✓ 3.2 First draft
  ○ 3.3 Screenshots
  ○ 3.4 Review
◑ #5 Pricing page          1/2
  ○ 5.2 Copy review

my-app
○ #6 Fix flaky login test

General
◕ #2 Prepare demo            3/4

▸ other-repo                 2

▾ Today                      3
✓ 3.2 First draft
· 8 Rewrote the Slack update
✓ 3.1 Outline

▾ Parked                     1
  ◔ #4 Migrate billing        5d
    ⏸ 4.2 Vendor contract
      waiting on legal
```

▶ is this session's goal; #5 is what another open tab is on. Parked goals went quiet: waiting on someone, out of next steps, or idle.

## Setup

Set up each agent you use. They all share the same goals.

| Agent | You need | Install with |
| --- | --- | --- |
| [Claude Code](#claude-code) | Claude Code 2.1.333 or newer | `/plugin install` |
| [Codex and Gemini](#codex-and-gemini) | Node 22 or newer | `npm install`, then `northstar init` |

### Claude Code

You need version 2.1.333 or newer. On an older one the pane may not appear, and two sessions saving at once can lose a change.

**1. Install.** Run this inside Claude Code:

```
/plugin install northstar --marketplace AhmedHisham552/northstar
```

Answer `y` to add the marketplace, then pick **user** scope so the pane is there in every project.

**2. Dock the pane beside the chat.** Add this to `~/.claude/settings.json`, then restart Claude Code:

```json
{ "env": { "CLAUDE_CODE_NO_FLICKER": "1" } }
```

This turns on the fullscreen layout, which the side pane needs. Without it, the pane shows above the prompt.

**3. Open it.** Run `/ns` once. From then on the pane docks by itself when the terminal is at least 110 columns wide. Drag its edge to resize it; your width is kept.

Next: [add your first goals](#add-your-first-goals).

### Codex and Gemini

The steps are the same for both.

**1. Install.** Run this in your terminal:

```
npm install -g northstar-goals
```

**2. Connect your agents.** This finds Codex and Gemini, shows each file it will change, then asks:

```
northstar init
```

**3. Start your agent with the pane on its right:**

```
northstar run codex              # or: northstar run gemini
```

To just type `codex` or `gemini` instead, run `northstar init --aliases` once and open a new shell.

**4. Allow it, once:**

- **Codex:** run `/hooks` and trust northstar. Until then the tool and `$ns` work, but your goals are not sent with each prompt.
- **Gemini:** if you use its trusted folders, trust the folder you are in. The tool and `/ns` load only in folders you trust.

Next: [add your first goals](#add-your-first-goals).

<details>
<summary><b>Which terminals open the pane by themselves</b></summary>

| Terminal | What happens |
| --- | --- |
| tmux, Zellij, WezTerm, iTerm2, Windows Terminal | The pane opens by itself |
| kitty | The same, once `allow_remote_control` is on in its settings |
| Visual Studio Code | Open a split terminal and run `northstar watch` |
| Any other | Opens inside tmux if you have it; if not, run `northstar watch` in a second window |

</details>

<details>
<summary><b>What <code>northstar init</code> adds, and its options</b></summary>

Each agent gets:

- the `update_goals` tool, so the agent can read and change your goals
- a hook that sends your open goals with each prompt
- a short note in `AGENTS.md` or `GEMINI.md` on when to use the tool
- the `$ns` command in Codex (a skill) or the `/ns` command in Gemini. If you already have an `ns` of your own, yours is kept and this one is skipped

| Option | What it does |
| --- | --- |
| `--dry-run` | Only show the changes |
| `--agents codex` | Set up one agent |
| `--dir <folder>` | Keep the goals in another folder |
| `--aliases` | Make plain `codex` and `gemini` open the pane beside them |
| `--yes` | Do not ask |

</details>

### Add your first goals

In Claude Code and Gemini:

```
/ns add @here Ship onboarding guide; Fix flaky login test
/ns sub 1 Outline; First draft; Screenshots; Review
/ns focus 1
```

In Codex, type `$ns` instead of `/ns`. The numbers are the ones shown in the pane, so use yours if you already have goals. The rest of the commands are in [Usage](#usage).

### Update

Update Northstar in every agent you use. From 0.8.0 on, changes made at the same moment are all kept, but only if every agent has it.

**Claude Code:** run this in your terminal, then restart Claude Code:

```
claude plugin marketplace update northstar
claude plugin update northstar@northstar
```

**Codex and Gemini:** run this, then restart them. Do the same when you switch to another Node version:

```
npm install -g northstar-goals@latest
northstar init                   # says so if there is nothing to change
```

<details>
<summary><b>Upgrading from Waypoint</b></summary>

Northstar was called Waypoint before 0.5.0. Swap the old install for the new one:

```
/plugin uninstall waypoint@waypoint
/plugin marketplace remove waypoint
/plugin install northstar --marketplace AhmedHisham552/northstar
```

Your goals carry over: Northstar keeps reading `~/.waypoint` or `~/.claude-goals` until `~/.northstar` exists. Settings saved under the old name do not, so set them again with `/plugin`.

</details>

### Uninstall

Your goals stay in both cases.

**Claude Code:** run this inside Claude Code:

```
/plugin uninstall northstar@northstar
```

**Codex and Gemini:** run this in your terminal:

```
northstar init --remove
npm uninstall -g northstar-goals
```

The first line restores each file from its backup and deletes the ones `init` made. If a file changed after `init`, only Northstar's part comes out.

## Features

- **Side pane** that stays beside the chat, about 32 columns wide.
- **Focus.** Each session has its own **Now** goal, so tabs working in parallel don't take it from each other. The **Working on** block shows this tab's goal first (▶), then the goals other open tabs are on with only their open sub-tasks. It sits on top with its sub-tasks and a progress bar that fills as they are ticked, and the hint line under the prompt keeps it in view (`· ◎ Now ◑ #3 Ship onboarding guide 2/4`).
- **Hands-off updates.** Claude sees your open goals with each prompt. When you start talking about another goal, it switches focus. When its work finishes a sub-task, it ticks it. A toast tells you, with a one-line undo.
- **Live progress.** Whatever is being worked on spins in the pane (`⠹ 3.3 Screenshots`) until it's ticked. Claude and its agents mark sub-tasks as they start them.
- **Long goals get a short title.** Paste a paragraph into `/ns add` and Haiku turns it into a short title. The full text is kept as the goal's details, shown faded under the Now goal and handed word for word to Claude and the agents `/northstar:work` dispatches. A `;` splits goals only when every part is short (60 characters or fewer), so a pasted paragraph stays one goal.
- **Today.** The bottom of the pane lists what got finished today, newest first: ticked sub-tasks and goals (`✓`) and ad-hoc work (`·`), each with its number so `/ns undo 8` can remove a wrong entry. It shows five; `+N more` opens the rest and the header collapses it. It starts fresh each day.
- **Ad-hoc work is logged for you.** When Claude finishes something that isn't a goal (a Slack rewrite, a quick fix), it logs one line with `did`, so summaries and standups stop missing it. It never adds goals on its own: when new multi-step work matches no open goal, it shows a "Track as a goal?" card in the pane, and the goal is added only if you press Add.
- **Grouping card.** When three or more of today's ad-hoc items share a topic, a faded card in the pane offers to group them as a goal. **Group** (or `/ns yes`) files them as that goal's ticked sub-tasks; **Dismiss** (or `/ns no`) drops the card, and the same grouping isn't offered again.
- **Parked.** Open goals with nothing to do next move to a Parked section at the bottom of the pane: every open sub-task is waiting, every sub-task is done, or nothing changed for 3 working days (the `parkDays` setting). Each shows its idle days. Clicking one focuses it, which brings it back. Once a day, Claude ends a reply with one line asking for a next step.
- **Waiting.** `/ns wait 31.2 events from product` marks a sub-task (or goal) as blocked on someone else. It shows ⏸ with what it waits for, and standups list it under WAITING. Ticking it or `/ns unwait 31.2` clears it.
- **Pull your assigned tasks.** Set `taskSource` to Jira, GitHub, Linear or Other, then run `/northstar:pull`. Claude fetches your open tasks with the connection you already have, skips the ones already tracked, and suggests a goal for each on a card. Untick what you don't want and press Add. Northstar never changes the tracker; Claude asks before moving a ticket.
- **Sub-tasks** with a goal's progress worked out from them. Progress shows as a filling circle `○ ◔ ◑ ◕ ✓`, with a count (`2/4`) beside goals that have sub-tasks and a percentage beside those that don't, once they have moved.
- **Labels per repo.** Goals added with `@here` belong to the repo you are in, and every worktree of that repo shares them. Other repos' labels show as one header line you can click to open. Untagged goals are **General**.
- **Change log.** Adds, ticks, progress, focus and removals are recorded with their time and an optional note.
- **Summaries.** `yesterday`, `today`, `week` or any date range, as an exact log plus a short update ready to paste into Slack or a standup thread.
- **Work on goals from one session.** `/northstar:work 1 3` has Claude gather context and ask you everything up front. Once you confirm, it dispatches one background agent per goal, with progress ticking into the pane as they finish.
- **Ask about your log.** Claude answers "what did I do this week?" from your log.

### What differs in Codex and Gemini

- The pane is a split of your terminal, not part of the agent's own screen.
- `/northstar:pull` and opening or closing a label (`@label`) work only in Claude Code.
- You can't click in the pane yet, and work in progress does not spin.
- Summaries show in the chat, not in the pane, and the agent writes the update itself from the log.
- The pane uses plain terminal colours, so it looks a little different from the one in Claude Code.

## Usage

Type `/ns` in Claude Code and Gemini, and `$ns` in Codex: `/ns tick 3.2` is `$ns tick 3.2` there. In Claude Code, `/ns` is short for `/northstar`, so `/northstar tick 3.2` works too.

| Command | What it does |
| --- | --- |
| `/ns add A; B` | Add goals to General (`add` is optional) |
| `/ns add @here A` | Add a goal to the repo you are in |
| `/ns add @label A` | Add a goal to any label |
| `/ns sub 3 A; B` | Add sub-tasks to goal #3 |
| `/ns tick 3.2 "note"` | Tick (or untick) sub-task 3.2, with an optional note |
| `/ns 3 60 "note"` | Set progress of a goal without sub-tasks |
| `/ns done 3` | Mark goal #3 done |
| `/ns rm 3` / `rm 3.2` / `rm 5, 6, 3.2` | Remove goals and sub-tasks, one or many |
| `/ns focus 3` / `focus off` | Set or clear this session's Now goal |
| `/ns start 3.2` / `stop` | Mark work in progress: it spins in the pane until ticked or stopped |
| `/ns did Rewrote the status sync` | Log ad-hoc work under Today |
| `/ns undo 2` | Remove logged item 2 (no number: the newest) |
| `/ns offer Cash forecast spike` | Show a "Track as a goal?" card in the pane (Claude uses this) |
| `/ns group Slack fixes: 4, 5, 6` | Show a card offering to group those ad-hoc items as a goal (Claude uses this) |
| `/ns wait 31.2 events from product` | Mark sub-task 31.2 as waiting on someone; `/ns unwait 31.2` clears it |
| `/ns top 31.2` | Move sub-task 31.2 to the top of its goal; `up` and `down` move one place, for goals too. Or click ⇅ in the pane for arrows on every row |
| `/ns yes` / `/ns no` | Accept or dismiss the card in the pane (grouping, "Track as a goal?" or a pull) |
| `/northstar:pull` | Bring the tasks assigned to you into the pane as a card (needs `taskSource`) |
| `/ns rename 3 New name` | Rename a goal (`3.2` for a sub-task); its sub-tasks and details stay |
| `/ns move 3, 5 @label` | Move goals to a label (`@general` to clear, `@here` for this repo); `tag` still works |
| `/ns @label` | Open or close another label in the pane (or click its header) |
| `/ns yesterday` / `today` / `week` | Summary for that period |
| `/ns from 2026-11-01 to 2026-11-15` | Summary for any date range |
| `/northstar:work 1 3` | Plan and dispatch work on goals #1 and #3 (see below) |
| `/northstar:work 2.4 2.5 workflow` | Work on chosen sub-tasks only, run as workflows |
| `/ns done-list` | List finished goals |
| `/ns` | Claude Code: open the pane and show help. Codex and Gemini: list your open goals |

Goal numbers (`#3`) are permanent: they never shift when other goals are added or removed. Sub-tasks are `goal.sub` (`3.2`).

In the Claude Code pane, a goal row sets focus and a sub-task row ticks it, by click or keyboard.

**Ask your agent** in plain words: "add a goal to review the PR for this repo", "tick the screenshots sub-task", "write my standup". It uses the `update_goals` tool, which takes the same commands.

## Working on goals

In Claude Code, `/northstar:work <n|n.m> … [agents|workflow]` (a skill that ships with the plugin) turns this session into an orchestrator. Pass whole goals (`1 3`), chosen sub-tasks (`2.4 2.5`), or both:

1. **Align.** Claude reads what it can from the code, docs and tools, adds sub-tasks to any goal without them, then asks you every question it needs answered, in one message.
2. **Dispatch.** Once you confirm, it starts one background agent per goal, or one workflow per goal with `workflow` (or the `dispatch` setting), each with a self-contained brief. Each agent ticks its sub-tasks in the pane as it finishes them, and stops to report a question rather than guess.
3. **Report.** As agents finish, Claude gives you each result in a few lines and brings you any question raised, then re-dispatches with your answer.

## Standups and weekly reviews

`/ns yesterday` (the last *working* day) prints the log in a frame and the post in an orange one:

```
╭────────────────────────────────────────────────────────────────────╮
│ Tue 17 Nov                                                         │
│ PLANNED     4 goals open, focus: Ship onboarding guide             │
│ DONE        ◑ Ship onboarding guide  2/4                           │
│               ✓ First draft                                        │
│             ✓ Fix flaky login test                                 │
│ MOVED       ◔→◑ Prepare demo  1/4 → 2/4                            │
│ STILL OPEN  Migrate settings page                                  │
╰────────────────────────────────────────────────────────────────────╯
╭────────────────────────────────────────────────────────────────────╮
│ POST                                                               │
│ Yesterday I finished the first draft of the onboarding guide and   │
│ sent it for comments, and fixed the flaky login test. The demo is  │
│ halfway there. Today I'll add screenshots to the guide.            │
╰────────────────────────────────────────────────────────────────────╯
```

- **PLANNED:** goals open at the start of the period, and what was in focus.
- **DONE:** goals finished in the period, and finished sub-tasks under their goal. Each counts once, by its last state. Notes are left off screen but go into the post.
- **MOVED:** goals that made progress but are not finished.
- **STILL OPEN:** goals that did not move.
- **POST:** a short update written by a small Claude model from the log above, and only from it: a standup update for a day, a short review for `week` and date ranges.

`week` and date ranges group everything by label.

## Configuration

### Claude Code settings

Run `/plugin`, open **northstar**, and set:

| Option | Default | What it does |
| --- | --- | --- |
| `dataDir` | `~/.northstar` | Folder for `goals.json` and `log/` |
| `workWeek` | `sun-thu` | Working days for `yesterday` and `week` (`sun-thu` or `mon-fri`) |
| `autoUpdate` | on | Claude may switch focus and tick sub-tasks on its own from the conversation |
| `dispatch` | `agents` | How `/northstar:work` runs each goal: `agents` (lighter) or `workflow` (more thorough, uses more agents) |
| `taskSource` | `none` | Where `/northstar:pull` fetches your tasks: `none`, `jira`, `github`, `linear` or `other` |
| `taskQuery` | empty | Which tasks, in plain words (for `other`, also which tracker). Empty uses the source's default |
| `autoPull` | `false` | Pull once on your first prompt of the day; the card still waits for your press |
| `parkDays` | `3` | Working days without a change before an open goal moves to Parked |

### Codex and Gemini settings

Set these in your shell:

| Variable | What it does |
| --- | --- |
| `NORTHSTAR_DIR` | Folder for `goals.json` and `log/` |
| `NORTHSTAR_WORK_WEEK=mon-fri` | Working days for `yesterday` and `week` |
| `NORTHSTAR_PARK_DAYS=5` | Working days without a change before an open goal moves to Parked |
| `NORTHSTAR_AUTO_UPDATE=0` | Stop sending your goals with each prompt |

If you move the goals folder, move it for every agent, or they stop sharing one list.

## How it works

- **Files.** Everything lives in one folder (default `~/.northstar`; an install from before the rename keeps reading `~/.waypoint` or `~/.claude-goals`):
  - `goals.json`: the current goals.
  - `log/YYYY-MM.jsonl`: one line per change, one file per month.
  - `lock/`: a few tiny files that make saves take turns. Nothing of yours is in it.

  Plain files, so you can back them up, sync them or grep them. They survive reinstalling the plugin.
- **Labels.** `@here` resolves to the folder name of the repo's main checkout (`git rev-parse --git-common-dir`), so worktrees share a label. Outside git it is the current folder's name.
- **Focus.** One Now goal per session. A new session starts with none, and Claude sets it from the first prompt that clearly belongs to a goal (or use `/ns focus`); a tab that hasn't prompted for 4 hours drops off the other tabs' lists.
- **Finished goals** stay in the pane, green, on the day they were finished, then leave it. They stay in the log, the summaries and `/ns done-list`.
- **Many sessions at once.** Claude Code, Codex and Gemini sessions take turns to save, so changes made at the same moment are all kept. If one crashes while saving, the next waits about three seconds and carries on. If a change can't be saved, you are told. Every open pane picks up changes from other sessions within a few seconds. This needs Northstar 0.8.0 or newer everywhere: version 0.7.1 of the plugin does not take turns, so [update it everywhere](#update).

## Data and privacy

Your goals and log are stored on your machine, in `dataDir`. These parts go to the agent you use, as part of your normal usage:

- **With `autoUpdate` on:** your open goals and sub-tasks are attached to each prompt you send, so Claude can keep them current. Turn `autoUpdate` off to stop this.
- **When you ask for a summary:** the summary log is sent to a small Claude model to write the POST.
- **When you add a long goal:** its text is sent to a small Claude model to write the short title.
- **With Codex or Gemini set up:** the same goals go to OpenAI or Google with each prompt in those agents, and so do the summaries you ask for there. `NORTHSTAR_AUTO_UPDATE=0` stops the goals being sent with each prompt.

## Troubleshooting

- **The pane is not beside the chat in Claude Code.** Check [step 2 of the setup](#claude-code) and that the terminal is at least 110 columns wide, or open the pane with `/ns`.
- **The pane does not open beside Codex or Gemini.** Run `northstar watch` in a second window or split.
- **Codex does not know your goals.** Run `/hooks` in Codex and trust northstar.
- **The circles look misaligned.** Some fonts draw `◔ ◑ ◕` at a different width. Please open an issue with your terminal and font.
- **My v0.1 goals are gone.** v0.2 imports them once, on its first start, into the `dataDir` set at that moment. If you changed `dataDir` later, move the files from the old folder into the new one.

## Development

```
git clone https://github.com/AhmedHisham552/northstar
cd northstar
claude --plugin-dir .        # run it from this folder
claude plugin validate .
claude plugin test .
```

The code is a Claude Code hooks module in `hooks/`. `register.tsx` wires the events, and the logic is in plain modules: `model.ts`, `parse.ts`, `store.ts`, `label.ts`, `summary.ts`, `ops.ts` (what each command does) and `view.tsx`, each with a `*.test.ts` beside it.

The Codex and Gemini command is in `cli/`, on top of the same modules: `npm run build` bundles it into `dist/northstar.js`, and `bun test cli` runs its tests (`*.spec.ts`, so `claude plugin test` leaves them alone).

To install the Codex and Gemini command from source, run this in the folder, and keep the folder, as the setup points at it:

```
npm install && npm link
northstar init
```

To update it later, run `git pull && npm install && northstar init` there. To try `init` without touching your real setup:

```
T=$(mktemp -d)
HOME=$T CODEX_HOME=$T/.codex NORTHSTAR_DIR=$T/ns northstar init --yes --agents codex,gemini
find $T -type f
HOME=$T CODEX_HOME=$T/.codex NORTHSTAR_DIR=$T/ns northstar init --remove
```

## Contributing

Issues and pull requests are welcome. Please run `claude plugin validate .`, `claude plugin test .` and `bun test cli` before opening a pull request, and update this README when you add or change a command.

## License

[MIT](LICENSE)
