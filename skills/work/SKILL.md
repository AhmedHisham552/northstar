---
name: work
description: Orchestrate work on one or more goals from the goals pane - align with the user first, then dispatch a background agent per goal that ticks its sub-tasks. Use when the user runs /northstar:work or asks to work on, start or dispatch goals by letter.
argument-hint: <goals or sub-tasks, e.g. a c or b4 b5> [agents|workflow]
---

Call the `update_goals` tool with the command `work $ARGUMENTS`.

It focuses the first goal and returns the orchestration plan for those goals. Follow that plan exactly, phase by phase. If it returns an error such as `no goal z`, tell the user and stop.
