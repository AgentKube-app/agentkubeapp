# The hosted console

What AgentKube.app's console looks like when you sign in. The screenshots show an example workspace,
"Northwind Health" (a fictional clinic), started from the example on sign-up.

**On this page**

- [A project](#a-project)
- [An agent's steps](#an-agents-steps)
- [The project repository](#the-project-repository)
- [The project team](#the-project-team)
- [Related](#related)

The left side is the same on every page: your projects, and under the open project its Requirements, Conversations,
Agents (each agent by name), Tests, Go live, Monitor, Project repository and Project team. Below them are the
organization's Inbox, Gallery, Repository and Settings, then the connection line ("Hosted · all services active") and
who you are signed in as.

## A project

A project groups agents with their requirements, conversations and team. Its requirements live in
`projects/<slug>/requirements.md` and show beside the conversation that shaped them.

![A project: the requirements document beside the conversation that drafted it](../assets/hosted/project.png)

Create one from **+ New** in the sidebar or with `aka project new <name>`.

## An agent's steps

Open an agent and choose **Steps**: each step as a card (scripted, guided or autonomous), what it captures, where it
goes next, and the Guardrails. On the right are the agent's settings: model, engine, tools, skills, knowledge, channels,
memory, schedules and the tool packages installed on your gateway. Edits write to the agent's file,
`agents/<name>.md`.

![An agent's steps, with its settings on the right](../assets/hosted/agent-steps.png)

The same from the terminal: `aka agent <name> steps` (or `show`), and `aka agent <name> edit` to change it in a
conversation with the builder.

## The project repository

Every file the project owns, as a tree: agent files, step instructions, requirements. Open a file to read it rendered or
in the editor; **Edit in chat** opens the builder on it. The badge says where the file is kept (your workspace, or your
own GitHub repository once you connect one).

![The project repository: the agent files and one opened](../assets/hosted/project-repository.png)

From the terminal: `aka files`, `aka files show <path>`, and `aka project <name> repo` for where the files are kept.

## The project team

**Project team** lists who can work on this project and their roles, which can be limited to environments. Groups from
Settings › Teams and groups can be added to the project.

![The project team: people and their roles on this project](../assets/hosted/project-team.png)

**Hand-off teams** are the people an agent hands a conversation to: each team's hours, members, where it receives
hand-offs (Inbox, email) and which agents hand off to it. They are stored in `teams.yaml`.

![Hand-off teams: on-call nurses and billing, with their hours and agents](../assets/hosted/handoff-teams.png)

From the terminal: `aka teams`, `aka members`, `aka groups`.

## Related

- [Getting started](getting-started.md)
- [Projects and agents](../concepts/projects-and-agents.md)
- [Roles and access](../concepts/roles-and-access.md)
- [CLI reference](../reference/cli.md)
