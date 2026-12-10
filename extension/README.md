# Network Builder for LinkedIn (Chrome extension)

Does two things, both only when you click:

1. **Exports your connections** from LinkedIn's Connections page into Network Builder
   ([Exporting your connections](#exporting-your-connections)). **Get new connections** picks up just the people
   you've connected with since last time.
2. **Adds people to accounts.** A **＋ Network Builder** button next to *Message / More* on LinkedIn profiles files the
   person, with their full profile, under an **account** (a company you're targeting). From there Claude can plan an
   ABX campaign with `network_get_account`. On a company's **People** tab or a **people search**, a
   **⇣ Map to Network Builder** button files the list you're looking at under an account
   ([Mapping a team from a list](#mapping-a-team-from-a-list)).

- **Reads only what is on your screen, and only when you click.** For a profile, it then opens that person's own
  "Show all" lists (experience, education, skills, certifications, languages, volunteering, honours) in a minimized
  window, reads them and closes it, so it captures every role with dates and tenure, just as you'd see clicking
  through. Full profiles are always one click per person; nothing opens profiles for you.
- **Lists are walked only in the tab you're looking at**, after you press Start, at human pace and within caps (below).
- **Sends only to your own machine** (`http://127.0.0.1:<port>`). It contacts no other server.
- **People you capture for accounts are not added to your network.** They live under the account, never in your
  connections, lenses or exports. Only the connections export adds people to your network.

## Install (unpacked)

1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. Click **Load unpacked** and choose this `extension/` folder.
3. Pin it: 🧩 menu → pin **Network Builder for LinkedIn**.

## Pair it with Network Builder

1. Start Network Builder: the desktop app, or `network-builder` in a terminal.
2. In the explorer, open **Accounts → 🧩 Chrome extension…** and click **Copy pairing code**.
3. Click the extension icon, paste the code and click **Pair**.

The code holds the explorer's local address and a capture token. The token only lets the extension *add* people to
accounts. **Reset pairing** in the same dialog revokes it.

## Using it

Open a profile, click **＋ Network Builder**, then:

1. Check the **account**. It's prefilled from the person's current company. Typing a new name creates that account.
2. Optionally set their **buying-committee role** and add **notes**.
3. Click **Add to Network Builder**.

Adding someone again refreshes their profile, and the earlier capture is kept.

While the panel is open it reads the full lists (a few seconds; a minimized Chrome window appears briefly). The panel
shows what it read, and after saving, how many roles and schools were stored. If LinkedIn won't open the lists, the
visible profile is saved instead.

After updating the extension's files, click ↻ on its card in `chrome://extensions` and reload your LinkedIn tabs.

## Exporting your connections

1. Open your Connections page: <https://www.linkedin.com/mynetwork/invite-connect/connections/> (the popup has an
   **Open my Connections page** button). LinkedIn has to be in English.
2. Click the extension icon, then:
   - **Get new connections**: reads newest first (LinkedIn's default *Sort by: Recently added*) and stops after 20
     people in a row that Network Builder already has. Seconds for a few new people. If Network Builder isn't running
     or paired, it can't tell who's new, so it reads the whole list (and says so).
   - **Full export**: reads your whole list, which also refreshes everyone's job titles.
3. **Keep the LinkedIn tab in front** while it scrolls, about a minute per 500 connections. Chrome slows down background
   tabs, so the export pauses (and says so) while the tab is hidden. You can close the popup.
4. When it's done:
   - **Paired and Network Builder running:** the connections go straight in. The popup says how many were new and
     how many were already there. Network Builder then reads the new headlines with Claude (cached per person and
     title, so only new or changed titles cost anything: about $0.20 per 1,000), the same as `network-builder import`.
   - **Otherwise:** `linkedin-connections-YYYY-MM-DD.csv` downloads. Start Network Builder and click **Send to Network
     Builder** in the popup, or import the file (**File → Import Connections CSV…**, or `network-builder import <file>`).

Re-running is safe: people are merged by profile URL, so new connections are added and job titles refreshed. Nobody is
removed, and your lenses, removals and lists are untouched. Lenses don't score newcomers on their own: refresh the lens
in the app, or run `network-builder lens rescore "<lens>" --stale`.

**When loading stalls (around 1,900 connections).** LinkedIn tapers off there: the list switches to a "load more"
button and loads slowly or stops for a while. After several retries with nothing new, the page and the popup ask you to
choose **Pause 60s & retry** (as often as you like; it also waits longer between loads each time) or **Stop and keep
what's collected**. A stopped or partial run is still sent (or downloaded): merging means nothing is lost, and the next
run fills the gap.

**It fails loudly** rather than quietly giving you less: no cards found (LinkedIn changed its page, or it isn't in
English), the list ending before the count in the page header (about 1% short is normal: LinkedIn counts deactivated
members), a rate-limit or "Something went wrong" banner, a login or security checkpoint, or the tab closed mid-run
(the popup notices the missing heartbeat and keeps what was collected). **Copy diagnostics** in the popup helps with bug
reports. The code is `connections.js` (the LinkedIn tab) and `connections-lib.js` (CSV, dates, sending), merged in from
the former *LinkedIn Connections Exporter* extension, which you can remove from Chrome.

## Mapping a team from a list

1. Run a LinkedIn **people search** for the team, e.g. *marketing* filtered to the company. (A keyword search on a
   company's **People** tab now redirects to these search results: 10 per page with a **Next** button.)
2. Click **⇣ Map to Network Builder** (bottom right). Check the **account** (preselected when the account's LinkedIn
   page is this company) and the **most rows this run**.
3. Click **Start mapping** and keep the tab in front. **Cancel** stops at once.

**Headcount only.** LinkedIn's people search no longer shows a result count, so the size of the org comes from the
company **People** tab. On that tab (without a keyword search, for the company total), make the member count and the
**What they do** box visible — flip the insights carousel to it if needed — and click **Capture headcount only**. It
reads "N associated members" and the What they do counts that are visible — on LinkedIn's current layout only the top 5
functions, so Marketing may be missing (the job-function filter doesn't filter the page either). On older layouts with
a **Show more** in that box it clicks it at most once, as a fallback. It saves the counts and reads no people. Do it once per company page (each legal entity's page adds up in the org map). For a group company,
capture the headcount and walk the search for each entity page, picking the same account each time.

What it does and doesn't do:

- **Starts only when you press Start** on that page. Nothing runs by itself, on a timer, or in another tab.
- **Runs only in the visible tab.** It pauses as soon as you switch tabs or minimize the window and carries on when
  you come back. It never opens windows or tabs for a list.
- **Human pace:** 2.5–4 s between loads, slower (up to 8 s more) whenever LinkedIn loads nothing new; search pages turn
  at most once every 4–7 s, with the visible **Next** button.
- **Caps:** 300 rows per run by default, 500 at most, and 1,000 rows a day in this browser. Network Builder also refuses
  more than 1,000 rows for one run.
- **Stops immediately** on a LinkedIn checkpoint, captcha, sign-in page, "unusual activity" or limit message, when the
  list ends, or when you leave the page. Complete any check yourself and wait before mapping again.
- **Reads only what you can see:** each result's name, headline, location and profile link, the "N associated members"
  count and the **What they do** numbers. No hidden fields, no data attributes, no requests of its own to LinkedIn.
- **"LinkedIn Member" rows** (people outside your network) are kept only as anonymous counts, never as contacts.
- Everyone else is saved as a *light contact* on the account (no full profile). Open a person and click
  **＋ Network Builder** when you want their full profile.
- If Network Builder isn't running, the walk pauses with the error and a **Retry** button (lists are not queued).
- **Slow pages:** when LinkedIn shows grey placeholder cards, the panel says "Waiting for LinkedIn to load page N… 12s".
  After 60 seconds without new results the walk stops as *stalled*: reload the page and start again (people already
  read are saved).
- **It continues its own pagination across page loads.** On some accounts LinkedIn's **Next** loads the next page as a
  whole new page. The extension remembers the running walk for that tab (only while Chrome is open), waits for the
  results to appear, and if the new page is the next page of the same search within 30 seconds of its own Next click,
  the walk carries on ("Continuing on page N") with the same run, cap and counts.
- **If the page reloads mid-walk for any other reason**, the walk stops and the run is closed: "Done — reached the end
  of the results (N people)" when LinkedIn went back to an earlier page of the same search right after **Next** (it does
  that past the last results page), otherwise "the walk stopped". **It never starts or resumes a walk by itself
  otherwise** — click **Start** again if you want more.
- Runs that never finish (tab closed, app quit) are closed by Network Builder as *abandoned* after 10 minutes without
  activity, when you start a new run for that account or when Network Builder starts.

**LinkedIn's terms restrict automated browsing.** LinkedIn may limit or restrict accounts that browse a lot. Keep runs
small, map one team at a time, and stop if you see a security check.

## When something's wrong

| You see | What it means / what to do |
|---|---|
| Badge **!**, "Not paired" | Pair it (above). A connections export still works: it downloads a CSV instead. |
| "Network Builder isn't running" | Start the app or `network-builder`. Profiles you save meanwhile wait in the extension (the badge shows how many) and are sent automatically once it answers. Retries run every minute. |
| "Pairing rejected" | The pairing was reset, or you're using a different database. Paste a fresh code. |
| Port changed | If another program had the explorer's usual port, it picked a new one. Re-pair from the popup. |
| Red badge with a number | Some saved profiles were refused (e.g. the account was deleted). Open the popup to see why, then **Retry** or **Remove** each one. |
| "Extension was updated — reload this tab" | Reload the LinkedIn tab after updating the extension. |
| A search walk ends after page 1 with "LinkedIn went back to page 1 after page 1" | Update to 0.3.3+ (Next did a full page load; the walk now continues across it). |
| A search walk reads 0 rows though results are visible | Update to 0.3.2+ (2nd-degree cards with mutual connections were skipped on LinkedIn's newer layout). |
| "Waiting for LinkedIn to load page N…" for a long time | LinkedIn is slow; after 60 s the walk stops as *stalled*. Reload the page and start again. |

LinkedIn changes its page markup from time to time. The extension also sends the page's visible text, and Network
Builder falls back to that, so profiles still come through. Parsing lives in `src/accounts/capture.ts` and
`src/accounts/list-capture.ts` (with tests), so most fixes don't require reinstalling the extension. Finding list
cards on the page lives in `list-reader.js` (known selectors first, then a structural fallback).
