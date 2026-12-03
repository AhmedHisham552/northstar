---
name: pull
description: Bring the tasks assigned to the user in their tracker (Jira, GitHub, Linear or another they described) into the goals pane as a card to pick from. Use when the user runs /northstar:pull or asks to pull, sync or import their assigned tickets or tasks into their goals.
---

Call the `update_goals` tool with the command `pull`.

It returns the steps for the user's configured tracker. Follow them exactly. If it says no task source is set, tell the user how to set one and stop.
