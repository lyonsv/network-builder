# Use your network from Claude Code and Claude Desktop (MCP)

`network-builder mcp` runs a local [Model Context Protocol](https://modelcontextprotocol.io) server over stdio. Add it to
Claude Code, or to any MCP client, and you can ask things like:

> *Who in my network could intro me to Stripe?*
> *List my angel-investor lens members in Dublin who have deep profiles.*
> *Save the top 20 as "Q4 outreach" and export them for Ahoy.*

It reads the same local database as the explorer, re-reading it on every call. You can use both at the same time, and
changes made through MCP (lens adds and removes, lists) appear in the explorer straight away.

## Setup

You need network-builder with your connections already imported. The first run of `network-builder` sets that up.

**Recommended: install once, available in every project.**

```bash
npm install -g github:lyonsv/network-builder
claude mcp add -s user network-builder -- network-builder mcp
```

**Without a global install** (slower to start the first time, while npx downloads and builds):

```bash
claude mcp add -s user network-builder -- npx -y github:lyonsv/network-builder mcp
```

**From a local clone** (after `pnpm build`):

```bash
claude mcp add -s user network-builder -- node /absolute/path/to/network-builder/dist/bin.js mcp
```

The scope option `-s` decides where the server is available:
- `user`: every project.
- `local` (the default): just this project, private to you.
- `project`: writes `.mcp.json` so you can share the setup with your team.

### Claude Desktop

`network-builder setup` adds the server to Claude Desktop too, when the app is installed. To do it by hand, add this to
`~/Library/Application Support/Claude/claude_desktop_config.json` (Claude → Settings → Developer → Edit Config), then
quit and reopen Claude Desktop. Use absolute paths, because Desktop starts servers without your shell's `PATH`
(`which node` gives the first one):

```json
{
  "mcpServers": {
    "network-builder": {
      "command": "/opt/homebrew/bin/node",
      "args": ["/absolute/path/to/network-builder/dist/bin.js", "mcp"]
    }
  }
}
```

`network-builder uninstall` removes the entry again. Skip the Desktop step with `NB_SKIP=desktop`.

To use a different database, add `-e NETWORK_BUILDER_HOME=/path/to/folder`, or append `--db /path/network.db` after
`mcp`. Check it's connected with `claude mcp list`, or `/mcp` inside Claude Code.

## Tools

| Tool | What it does | Changes data? |
|---|---|---|
| `network_search_people` | Free-text and filter search across headlines, parsed profiles and web profiles (career, investments, boards, recent themes). Filters: seniority, function, tags, company, past company, location, industry, web-profile depth, lens (with view and minimum score), Ahoy CRM status. Sort by score, name or connected date. | no |
| `network_get_person` | Everything about one person, found by id, LinkedIn URL or name: profile, web profile, recent activity, every lens score with membership, and Ahoy status. Lists the candidates if a name is ambiguous. | no |
| `network_find_connections_at` | Who works, or used to work, at a company. Useful for warm intros. | no |
| `network_list_lenses` | Lenses with cut-off, member count, stale scores, and manual adds and removes. | no |
| `network_lens_members` | A lens's members, candidates or removed people, ranked with reasons. | no |
| `network_stats` | Network overview: coverage, breakdowns, top companies, lenses, lists, spend. | no |
| `network_list_lists` / `network_get_list` | Saved lists and their people. | no |
| `network_lens_add` / `network_lens_remove` | Add people to a lens by hand, or remove (dismiss) them. Each undoes the other. | local, reversible |
| `network_set_lens_threshold` | Change a lens's score cut-off. | local, reversible |
| `network_save_list` | Create, replace or append to a named list. | local |
| `network_ahoy_plan` | **Turn a list, a lens or chosen people into ready-to-send Ahoy proposals:** companies, contacts, one deal per company in a pipeline stage, and a "why them" note per person, grouped by company in batches of ≤ 50 operations, every operation with sources. Pass the Ahoy ids you found (contacts, companies, open deals) so nothing is duplicated. The first call returns a summary; `batch: 1, 2, …` returns each batch as `create_proposal` arguments. Guessed locations are never written to Ahoy. Claude then sends each batch with Ahoy's `create_proposal` after you agree. | no (writes nothing) |
| `network_export` | Write CSVs to the outputs folder: `crm`, `full`, or `ahoy` (Companies, Contacts and Notes files). | writes files |
| `network_list_accounts` | Target accounts with status, people, connections and buying-committee coverage. | no |
| `network_get_account` | **One account as one markdown document:** ABX brief, buying committee and gaps, org chart (department → seniority, reporting lines), each person's full LinkedIn profile and notes, and your warm paths (connections who work or worked there). Found by name, alias, id or LinkedIn company URL. `detail: "summary"` leaves out the profiles. | no |
| `network_get_org_map` | **An account's marketing org:** headcounts (captured vs LinkedIn's company count and its "What they do → Marketing" count — only present when Marketing is among the top 5 functions LinkedIn shows; without it there is no coverage — plus search counts, anonymous rows, web statements, coverage), sub-function × seniority, the reporting tree with each line tagged `[confirmed]`, `[inferred 0.6]` or `[web 0.9]` plus its reason, people with no known manager, flagged people (not counted), entities and web facts with evidence URLs. `detail: "summary"` is shorter. `structuredContent` has the `OrgMap` and per-person fields. | no |
| `network_get_contact` | One key person on an account in full: placement, role, notes, every experience entry with descriptions, education, skills; optionally the raw captured page text. | no |
| `network_create_account` / `network_update_account` | Create an account, or change its name, domain, LinkedIn page, aliases, status or brief. `brief_mode: "append"` (the default) adds to the brief, e.g. a campaign plan. | local |
| `network_account_add_people` | Put connections (ids or LinkedIn URLs) or captured people on an account, optionally with a role. `contacts` adds people found elsewhere as light contacts (name, title, LinkedIn URL, evidence URL; source `mcp`), deduped by URL or name + title, so a repeat adds nothing. | local |
| `network_account_update_person` | Set role, department or level (`""` = automatic from the title), who they report to, notes, and marketing org fields: sub-function, team, legal entity, country, responsibilities, noise (`"none"` = in the org, `""` = automatic). `confirm_reports_to: true` accepts a suggested line as yours. | local |
| `network_account_remove_person` | Take someone off an account (their captured profile is kept). | local, reversible |

**Prompts:**
- `warm_intro`: find intro paths to a company or person.
- `lens_shortlist`: build a reasoned shortlist from a lens and save it, asking you first.
- `abx_campaign`: plan an account-based campaign for one account: committee and gaps, the angle for each person,
  warm paths, a 6-week multi-touch sequence and first drafts. It asks before saving the plan to the brief.

**Resources:** `account://<id>` is the same document as `network_get_account`, so a client can attach an account as
context.

**Marketing org maps** are built in the explorer and the Chrome extension: headcount capture and list walks on
LinkedIn, then **Classify** and **Research on the web** (see the README's "Map a marketing org"). Over MCP, Claude can
read the map, add people it found as light contacts, set org fields and confirm or set reporting lines. All of that is
local and free. It can't classify, research or walk LinkedIn.

People captured from LinkedIn with the [Chrome extension](../extension/README.md) are reachable **only** through the
account tools. They aren't connections, so network search, lenses and exports never include them.

Results are paged with `limit`, `offset`, `has_more` and `next_offset`. Search tools take
`response_format: "concise" | "detailed"`. Text output is capped at about 25k characters, with a note saying how to
narrow the results.

## What it deliberately doesn't do

- **Nothing that costs money or touches other systems.** It won't start web research, create or re-score lenses, send
  anything to Ahoy, classify an org, research an org on the web or walk LinkedIn lists. Web research stays in the app.
  A lens can be created from Claude Code when you ask for one and agree to the cost: Claude runs the CLI
  (`network-builder -p "<goal>" --no-serve`). Ahoy writes go through Ahoy's own `create_proposal`, which you approve in
  Ahoy; `network_ahoy_plan` only prepares those proposals, locally.
- **No deletes of your data.** Removing someone from a lens or an account is reversible (captured profiles are kept),
  and lists are only created or updated.
- **No network access.** Everything is read from and written to your local SQLite database and outputs folder.

People you've removed from a lens stay hidden from that lens's results, the same as in the explorer, and Claude is told
to respect that.

## Example prompts

- "Who in my network could intro me to Stripe? Rank them by how strong the intro would be."
- "List my angel-investor lens members in Dublin with deep profiles, and what each has been talking about lately."
- "Find heads of marketing at fintech companies I'm connected to."
- "Which candidates in my angel lens score 60–69? Add the ones who've had an exit."
- "Save the top 20 angel-lens members as 'Q4 outreach' and export it for Ahoy."
- "Plan an ABX campaign for Ledgerly." / "Who on the Initech account reports to the CFO, and who's our champion?"
- "Add my connections who work at Ledgerly to that account, and append this meeting summary to its brief."
- "Summarise Ledgerly's marketing org: who leads brand and demand gen, and which reporting lines are only guesses?"
- "Ava Lindqvist reports to Jonas; confirm that line and set her sub-function to content."
- "Give me an overview of my network: top companies, seniority mix, and how many people have web profiles."
