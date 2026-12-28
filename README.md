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

**[Setup](#setup)** ([Claude Code](#claude-code) · [Codex and Gemini](#codex-and-gemini) · [Update](#update) · [Uninstall](#uninstall)) · **[Features](#features)** · **[Usage](#usage)** · **[Settings](#settings)** · **[Troubleshooting](#troubleshooting)**

```
✦ Northstar             ⇅  4 goals

▶ a Ship onboarding guide   2 left
  ○ a3 Screenshots
  ○ a4 Review
  ✓ 2 done

my-app
▸ b Fix flaky login test    3 left
  next: Reproduce it locally

General
▸ c Prepare demo            1 left
  next: Book the room

other-repo
▸ d Pricing page            2 left
  next: Copy review

▸ Done today                     3
▸ Parked                         1
```

▶ is this session's goal, open to show what is left. The others show their next step until you click them. Finished and parked work stays closed at the bottom. You can change what starts open in [Settings](#settings).

## Setup

Set up each agent you use. They all share the same goals.

| Agent | You need | Install with |
| --- | --- | --- |
| [Claude Code](#claude-code) | Claude Code 2.1.333 or newer | `/plugin install` |
| [Codex and Gemini](#codex-and-gemini) | Node 22 or newer | `npm install`, then `northstar init` |

### Claude Code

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
/ns sub a Outline; First draft; Screenshots; Review
/ns focus a
```

In Codex, type `$ns` instead of `/ns`. Each goal has a letter, shown in the pane, so use yours if you already have goals. The rest of the commands are in [Usage](#usage).

### Update

Update it in every agent you use.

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

The first line undoes what `northstar init` changed.

## Features

- **Side pane** that stays beside the chat, about 32 columns wide.
- **What is left, at a glance.** Your session's goal is open with its remaining steps. Every other goal is two lines: its name with how much is left, and its next step. Click a goal to open or close it, and click its `✓ 2 done` line to see the finished steps.
- **Focus.** Each session has its own **Now** goal (▶), so tabs working in parallel don't take it from each other. To switch, open a goal and click **▶ work on this** beside its title (just **▶** in a narrow pane): it moves to the top and the old one closes. The hint line under the prompt keeps the goal in view (`· ◎ Now ◑ a Ship onboarding guide 2/4`).
- **Hands-off updates.** Claude sees your open goals with each prompt. When you start talking about another goal, it switches focus. When its work finishes a sub-task, it ticks it. A toast tells you, with a one-line undo.
- **Live progress.** Whatever is being worked on spins in the pane (`⠹ a3 Screenshots`) until it's ticked. Claude and its agents mark sub-tasks as they start them.
- **Long goals get a short title.** Paste a paragraph into `/ns add` and Haiku turns it into a short title. The full text is kept as the goal's details, shown faded under the Now goal and handed word for word to Claude and the agents `/northstar:work` dispatches. A `;` splits goals only when every part is short (60 characters or fewer), so a pasted paragraph stays one goal.
- **Done today.** Click it to see what got finished today, newest first: ticked sub-tasks and goals (`✓`) and ad-hoc work (`·`), each with a short name (`t1`, `t2`) so `/ns undo t2` can remove a wrong ad-hoc entry. It shows five, and `+N more` opens the rest. It starts fresh each day.
- **Ad-hoc work is logged for you.** When Claude finishes something that isn't a goal (a Slack rewrite, a quick fix), it logs one line with `did`, so summaries and standups stop missing it. It never adds goals on its own: when new multi-step work matches no open goal, it shows a "Track as a goal?" card in the pane, and the goal is added only if you press Add.
- **Grouping card.** When three or more of today's ad-hoc items share a topic, a faded card in the pane offers to group them as a goal. **Group** (or `/ns yes`) files them as that goal's ticked sub-tasks; **Dismiss** (or `/ns no`) drops the card, and the same grouping isn't offered again.
- **Parked.** Open goals with nothing to do next move to a Parked section at the bottom of the pane: every open sub-task is waiting, every sub-task is done, or nothing changed for 3 working days (the `parkDays` setting). Click Parked to see them with their idle days, open one to see what it waits for, and click **▶ work on this** to bring it back. Once a day, Claude ends a reply with one line asking for a next step (the `parkedReminder` setting).
- **Waiting.** `/ns wait a2 events from product` marks a sub-task (or goal) as blocked on someone else. It shows dimmed with `⏸`, the goal's next step skips it, and standups list it under WAITING. Ticking it or `/ns unwait a2` clears it.
- **Pull your assigned tasks.** Set `taskSource` to Jira, GitHub, Linear or Other, then run `/northstar:pull`. Claude fetches your open tasks with the connection you already have, skips the ones already tracked, and suggests a goal for each on a card. Untick what you don't want and press Add. Northstar never changes the tracker; Claude asks before moving a ticket.
- **Sub-tasks** with a goal's progress worked out from them. The pane shows how many are left. A goal without sub-tasks shows a percentage once it has moved.
- **Labels per repo.** Goals added with `@here` belong to the repo you are in, and every worktree of that repo shares them. The pane groups goals by repo, this one first. Click another repo's heading to close or open it. Untagged goals are **General**.
- **Change log.** Adds, ticks, progress, focus and removals are recorded with their time and an optional note.
- **Summaries.** `yesterday`, `today`, `week` or any date range, as an exact log plus a short update ready to paste into Slack or a standup thread.
- **Work on goals from one session.** `/northstar:work a c` has Claude gather context and ask you everything up front. Once you confirm, it dispatches one background agent per goal, with progress ticking into the pane as they finish.
- **Ask about your log.** Claude answers "what did I do this week?" from your log.

### What differs in Codex and Gemini

- The pane is a split of your terminal, not part of the agent's own screen.
- `/northstar:pull` and opening or closing a label (`@label`) work only in Claude Code.
- You can't click in the pane yet, and work in progress does not spin. Switch to the pane and use these keys: `t` opens or closes Done today, `p` Parked, `a` all goals (and the ones outside this repo, when [`goalsShown`](#pane) leaves them out), and `q` quits.
- Summaries show in the chat, not in the pane, and the agent writes the update itself from the log.
- The pane uses plain terminal colours, so it looks a little different from the one in Claude Code.

## Usage

Type `/ns` in Claude Code and Gemini, and `$ns` in Codex: `/ns tick a2` is `$ns tick a2` there. In Claude Code, `/ns` is short for `/northstar`, so `/northstar tick a2` works too.

Every open goal has a letter (`a`), and its sub-tasks add a number (`a2`).

| Command | What it does |
| --- | --- |
| `/ns add A; B` | Add goals to General (`add` is optional) |
| `/ns add @here A` | Add a goal to the repo you are in |
| `/ns add @label A` | Add a goal to any label |
| `/ns sub a A; B` | Add sub-tasks to goal a |
| `/ns tick a2 "note"` | Tick (or untick) sub-task a2, with an optional note |
| `/ns a 60 "note"` | Set progress of a goal without sub-tasks |
| `/ns done a` | Mark goal a done |
| `/ns rm a` / `rm a2` / `rm b, c, a2` | Remove goals and sub-tasks, one or many |
| `/ns focus a` / `focus off` | Set or clear this session's Now goal |
| `/ns start a2` / `stop` | Mark work in progress: it spins in the pane until ticked or stopped |
| `/ns did Rewrote the status sync` | Log ad-hoc work under Done today |
| `/ns undo t2` | Remove logged item t2 (without it: the newest) |
| `/ns offer Cash forecast spike` | Show a "Track as a goal?" card in the pane (Claude uses this) |
| `/ns group Slack fixes: t4, t5, t6` | Show a card offering to group those ad-hoc items as a goal (Claude uses this) |
| `/ns wait a2 events from product` | Mark sub-task a2 as waiting on someone; `/ns unwait a2` clears it |
| `/ns top a2` | Move sub-task a2 to the top of its goal; `up` and `down` move one place, for goals too. Or click ⇅ in the pane for arrows on every row |
| `/ns yes` / `/ns no` | Accept or dismiss the card in the pane (grouping, "Track as a goal?" or a pull) |
| `/northstar:pull` | Bring the tasks assigned to you into the pane as a card (needs `taskSource`) |
| `/ns rename a New name` | Rename a goal (`a2` for a sub-task); its sub-tasks and details stay |
| `/ns move a, b @label` | Move goals to a label (`@general` to clear, `@here` for this repo); `tag` still works |
| `/ns @label` | Open or close another label in the pane (or click its header) |
| `/ns yesterday` / `today` / `week` | Summary for that period |
| `/ns from 2026-11-01 to 2026-11-15` | Summary for any date range |
| `/northstar:work a c` | Plan and dispatch work on goals a and c (see below) |
| `/northstar:work b4 b5 workflow` | Work on chosen sub-tasks only, run as workflows |
| `/ns done-list` | List finished goals, with their permanent numbers |
| `/ns` | Claude Code: open the pane and show help. Codex and Gemini: list your open goals |

A goal keeps its letter while it is open, wherever it moves. Once it is finished or removed, the letter can go to a new goal, after the other free letters have had their turn. The letters i, l, o and t are never used for goals. With more than 22 open goals, new ones get two letters (`aa`).

Capital letters work too. Each goal also has a permanent number, kept in `goals.json` and the log, and every command still takes it: `53`, `#53` or `53.2`.

In the Claude Code pane, a goal row opens or closes the goal, a sub-task row ticks it, and **▶ work on this** makes the goal this session's Now goal, by click or keyboard.

**Ask your agent** in plain words: "add a goal to review the PR for this repo", "tick the screenshots sub-task", "write my standup". It uses the `update_goals` tool, which takes the same commands.

## Working on goals

In Claude Code, `/northstar:work a b2 … [agents|workflow]` (a skill that ships with the plugin) turns this session into an orchestrator. Pass whole goals (`a c`), chosen sub-tasks (`b4 b5`), or both:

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

## Settings

The defaults suit most people, and every setting is optional. How to change them:

- **Claude Code:** run `/plugin` and open **northstar**.
- **Codex and Gemini:** set the shell variable, for example `export NORTHSTAR_OPEN_GOALS=all` in your `~/.bashrc` or `~/.zshrc`, then open a new shell and start your agent again.

A setting without a shell variable works only in Claude Code. A value that is not one of the choices counts as the default.

### Pane

| Setting | Choices | Default | What it does | Shell variable |
| --- | --- | --- | --- | --- |
| `openGoals` | `current`, `all`, `none` | `current` | Which goals start open. With `none`, every goal shows only its name and next step, the current one too | `NORTHSTAR_OPEN_GOALS` |
| `doneToday` | `closed`, `open`, `hidden` | `closed` | How the Done today section starts. `hidden` leaves it out; the card that offers to group work still shows | `NORTHSTAR_DONE_TODAY` |
| `goalsShown` | `all`, `repo` | `all` | `repo` shows only this repo's goals and your current goal. The rest, General included, wait behind one row, such as `▸ 4 goals outside this repo`. Click it to see them, or press `a` in the Codex and Gemini pane | `NORTHSTAR_GOALS_SHOWN` |

What you open or close by hand stays that way for the session. With `current`, moving to another goal opens that one and closes the last.

### Reminders and updates

| Setting | Choices | Default | What it does | Shell variable |
| --- | --- | --- | --- | --- |
| `parkedReminder` | on, off | on | Once a day, your agent ends a reply by asking for a next step on parked goals. Off stops the question; the Parked list stays | `NORTHSTAR_PARKED_REMINDER=0` for off |
| `parkDays` | `2`, `3`, `5`, `7` | `3` | Working days without a change before an open goal moves to Parked | `NORTHSTAR_PARK_DAYS` (any whole number from 1) |
| `autoUpdate` | on, off | on | Your open goals go with each prompt, so your agent can switch focus and tick sub-tasks on its own. Off also stops the parked reminder | `NORTHSTAR_AUTO_UPDATE=0` for off |
| `workWeek` | `mon-fri`, `sun-thu` | `mon-fri` | Which days count as working days for `yesterday`, `week` and `parkDays` | `NORTHSTAR_WORK_WEEK` |

### Task tracker

Claude Code only.

| Setting | Choices | Default | What it does |
| --- | --- | --- | --- |
| `taskSource` | `none`, `jira`, `github`, `linear`, `other` | `none` | Where `/northstar:pull` fetches your tasks |
| `taskQuery` | any text | empty | Which tasks, in plain words. For `other`, also say which tracker. Empty uses the source's default |
| `autoPull` | on, off | off | Pull once on your first prompt of the day. The card still waits for your press |

### Advanced

| Setting | Choices | Default | What it does | Shell variable |
| --- | --- | --- | --- | --- |
| `dataDir` | any folder | `~/.northstar` | Where `goals.json` and `log/` are kept | `NORTHSTAR_DIR` |
| `dispatch` | `agents`, `workflow` | `agents` | How `/northstar:work` runs each goal: `agents` is lighter, `workflow` is more thorough and uses more agents | none, Claude Code only |

If you move the goals folder, move it for every agent, or they stop sharing one list.

## How it works

- **Files.** Everything lives in one folder (default `~/.northstar`):
  - `goals.json`: the current goals and their letters.
  - `log/YYYY-MM.jsonl`: one line per change, one file per month.
  - `lock/`: a few tiny files that make saves take turns. Nothing of yours is in it.

  Plain files, so you can back them up, sync them or grep them. They survive reinstalling the plugin.
- **Labels.** `@here` resolves to the folder name of the repo's main checkout (`git rev-parse --git-common-dir`), so worktrees share a label. Outside git it is the current folder's name.
- **Focus.** One Now goal per session. A new session starts with none, and Claude sets it from the first prompt that clearly belongs to a goal (or use `/ns focus`); a tab that hasn't prompted for 4 hours drops off the other tabs' lists.
- **Finished goals** move to Done today for the rest of the day, then leave the pane. They stay in the log, the summaries and `/ns done-list`.
- **Many sessions at once.** Claude Code, Codex and Gemini sessions take turns to save, so changes made at the same moment are all kept. If one crashes while saving, the next waits about three seconds and carries on. If a change can't be saved, you are told. Every open pane picks up changes from other sessions within a few seconds. This needs Northstar 0.8.0 or newer in every agent, so [update them together](#update).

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
