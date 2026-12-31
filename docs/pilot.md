# FlowDesk pilot runbook (ITSM-14)

One team runs its real tickets in FlowDesk for a week. The plan's bar for success: **the pilot team runs real tickets for a week**, and a requester raises and tracks a ticket unaided.

The pilot runs on this PC with Docker and is reached over the office network at `http://<this PC's address>` (today `http://192.168.1.10`). Emails go to Mailpit on this PC instead of real inboxes, until you set a mail server (see *Sending real email*).

## Before the week starts

1. **Pick the team and the dates.** One team of agents (for example Desktop Support), the requesters they serve, and anyone who approves their catalog requests. Agree a start date and a review meeting at the end of the week.
2. **Keep this PC available.** It must stay on and awake during working hours. Set *Sleep* to *Never* while plugged in, and keep Docker Desktop running (Settings, General: *Start Docker Desktop when you sign in*).
3. **Fix this PC's address.** Ask whoever runs the router for a DHCP reservation, so `192.168.1.10` doesn't change mid-week. If it does change, update `APP_URL` in `.env.pilot` and restart (see *Everyday commands*).
4. **Let colleagues reach port 80.** This PC's Wi-Fi network is set to *Public*, where Windows Firewall blocks incoming connections. In PowerShell **as administrator**, allow FlowDesk from the local network only:

   ```powershell
   New-NetFirewallRule -DisplayName "FlowDesk pilot (HTTP)" -Direction Inbound -Protocol TCP -LocalPort 80 -RemoteAddress LocalSubnet -Action Allow
   ```

   Then open `http://192.168.1.10` on another PC or a phone on the same Wi-Fi. Remove the rule after the pilot with `Remove-NetFirewallRule -DisplayName "FlowDesk pilot (HTTP)"`.
5. **Check `.env.pilot`.** It holds the database password and the first admin's password, generated at random. It is never committed. `.env.pilot.example` lists every setting.

## Start, stop, update

From `D:\Project-ITSM`:

```powershell
docker compose -f compose.pilot.yml --env-file .env.pilot up -d --build
```

The first start builds the images (a few minutes), creates the database, applies migrations and seeds categories, groups, SLA targets, the catalog, starter help articles and the first admin. Later starts keep all data. The same command applies code changes: it rebuilds and restarts only what changed, and the API applies any new migrations as it starts. Take a backup first (see *Daily checks*) when updating during the pilot week.

```powershell
docker compose -f compose.pilot.yml --env-file .env.pilot ps
```

All five services should say `Up`; `api` and `postgres` also say `healthy`. (`attachments-owner` isn't one of them: it runs for a moment at each start and stops.)

```powershell
docker compose -f compose.pilot.yml --env-file .env.pilot stop
```

Stops it and keeps the data. `up -d` starts it again.

The pilot is separate from development: its own containers, database and files. The development stack (`docker-compose.yml`, `pnpm dev:api`, `pnpm dev:web`) can run beside it.

## Turning on HTTPS

Over plain HTTP anyone on the network can read passwords and tickets. HTTPS needs two things from you:

- **A name for this PC**, such as `flowdesk.example.com`, that colleagues' computers resolve to its address. A certificate can't be made for a bare address like `192.168.1.10` by most providers.
- **A certificate for that name** that their browsers trust: from your company's own authority, or a public one such as Let's Encrypt (a DNS check works for a server that isn't on the internet).

Then:

1. Put the certificate with its chain in `certs/fullchain.pem` and its key in `certs/privkey.pem` (never committed; `CERTS_DIR` in `.env.pilot` names another folder). The web server doesn't run as root: on a Linux server, let user 101 read the key.
2. In `.env.pilot`, set `APP_URL=https://<the name>`. For a port other than 443, set `HTTPS_PORT` and add it to `APP_URL`.
3. Allow the port as in step 4 of *Before the week starts*, with `-LocalPort 443`.
4. Start it with both files, and use both in every later `docker compose` command:

   ```powershell
   docker compose -f compose.pilot.yml -f compose.https.yml --env-file .env.pilot up -d --build
   ```

Port 80 then only sends people on to HTTPS, the session cookie is sent over HTTPS alone, and browsers refuse plain HTTP for this name for a year. Everyone signs in again once. When you renew the certificate, replace the two files and restart `web`.

## Sending real email

While `SMTP_URL` is empty, every email stays in Mailpit at `http://localhost:8026` on this PC. To send real email:

1. In `.env.pilot`, set `SMTP_URL` and `MAIL_FROM`. Encryption is required unless `SMTP_STARTTLS` says otherwise. `.env.pilot.example` shows the format.
2. Give accounts real addresses first: emails to `example.com` or `itsm.local` fail or bounce.
3. Restart the API:

```powershell
docker compose -f compose.pilot.yml --env-file .env.pilot up -d api
```

4. Raise a ticket from an account with a real address, and check that the confirmation arrives.

To go back to Mailpit, empty `SMTP_URL` and `SMTP_STARTTLS`, then restart the API the same way. Links in emails open `APP_URL`, so they only work where that address does.

## Approving and raising tickets by email

- **Approve and Reject buttons** in approval emails need `SECRETS_KEY` set in `.env.pilot`. They open `APP_URL`, so from a phone they work only on the office network.
- **Tickets by email** need a real mailbox that accepts a password over IMAP, set up on the *Workspace* page; Mailpit can't be one. They also need `SECRETS_KEY`, real outgoing email for people to get answers, and the name of your mail server in the settings: until then every email is held for an admin. See *Who it's from* in the guide. If the mail server is on the office network, set `MAILBOX_PRIVATE_HOSTS=on` in `.env.pilot` and restart the API; with `SIGNUP=open`, that lets anyone who makes a workspace try addresses on the network, so close sign-up first. `INBOUND_MAIL=off` stops reading every mailbox. See *Tickets by email* in `docs/guide.md`.
- **Pulling from another FlowDesk** (the *Connections* page) works with `https://` servers on the internet. For one on the office network, set `PULL_PRIVATE_HOSTS=on` in `.env.pilot` and restart the API; as above, close sign-up first. See *Pulling from another FlowDesk* in `docs/guide.md`.
- **Webhooks** go to `https://` addresses on the internet. For a system on the office network, set `WEBHOOK_PRIVATE_HOSTS=on` in `.env.pilot` and restart the API; as above, close sign-up first. They need `SECRETS_KEY`. See *Webhooks* in `docs/guide.md`.
- **REST requests** go to `https://` addresses on the internet too. For a system on the office network, set `REST_PRIVATE_HOSTS=on` in `.env.pilot` and restart the API; as above, close sign-up first, because an admin can read what answers. See *REST requests* in `docs/guide.md`.
- **Asset labels** hold the address you print from: open FlowDesk by the address phones use, not `localhost`, before printing.

## Set it up for the team (admin, about 30 minutes)

1. **Sign in** at `http://192.168.1.10` with `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` from `.env.pilot`. You're asked to choose your own password first. After that, take `SEED_ADMIN_PASSWORD` out of `.env.pilot`: only the first start needs it.
2. **Access control** (*Administration, Access control*): the default rules suit most teams. Requesters raise and follow their own incidents and requests; agents and managers work every ticket; problems, changes and assets take a manager or the role for each (*Problem manager*, *Change manager*, *Asset manager*); admins manage people, groups and setup, and can share that out with *People admin* and *Desk setup*. Change a rule only if the team works differently, for example if agents should only see tickets in their groups, or shouldn't see the user directory. Check *SLA definitions* too, and give the **List editor** role to whoever should choose the columns on lists.
3. **Categories and routing** (*Administration, Categories and routing*): check that each category goes to the pilot team's group.
4. **The team's group** (*Administration, Groups*, then the group): set its manager (they get SLA escalations). Members are added here, or by the import in step 6.
5. **Service catalog** (*Administration, Service catalog*): check the items the team fulfils, and the approver chain on each item that needs approval.
6. **People** (*Administration, Users*, then **Import from a file**): download the template, fill one row per person (`name, email, roles, group`), choose the file, **Check file**, then **Create accounts**. Roles are separated by `;`: an agent who also approves is `agent;approver`. Only agents, managers and admins join a group.
7. **Passwords.** With real email, leave *Passwords* on *Email each person a link* and there's nothing to hand over. While emails go to Mailpit, choose *Give me temporary passwords*, which shows each once: **Download passwords**, then give each person theirs in person or by chat, never in a shared channel. Each person chooses their own password at first sign-in. Delete the downloaded file afterwards.
8. **Help articles** (*Knowledge, Knowledge base*): edit or archive the four starter articles, and add a few answers the team gives often. Requesters see them when they search and while they describe a problem.

Optional: **Tables and fields** (*Administration, Tables and fields*) adds columns the team needs, such as an asset tag on incidents, and makes fields mandatory or hidden, for every record or only in some states. Start with none and add them when the team asks.

If someone forgets their password: with real email they use *Forgot your password?* on the sign-in page. Without it: *Users*, open the person, **Give a temporary password**. It's shown once, signs them out everywhere and ends their access tokens.

Turn on two-step sign-in for the admins (*account menu, Password and two-step sign-in*); the *Workspace* page can ask it of everyone who can do a lot.

## What to tell the pilot team

- Open `http://192.168.1.10` on the office network. Bookmark it.
- Requesters: you land on the self-service portal. Search for an answer first, then *Report an incident* (something is broken) or *Request something* (from the catalog). *My tickets* lists yours; when one is resolved, close it or reopen it with a comment.
- Agents: the dashboard shows your queue, what is at risk of missing its SLA, and what has breached. *Incidents* and *Service requests* are separate lists in *Modules*. Start work on a ticket to record the first response; put it on hold with a reason when you wait on someone; resolve it with a note.
- Everyone with a staff role: set your status in the menu under your name (top right): *Available*, *Busy*, *Away* or *Offline*. The team sees it on the group page, which helps decide who picks up the next ticket.
- Dashboard: *Edit* lets you move, resize, rename and change any widget for yourself.
- **There are no emails this week.** Check FlowDesk instead: requesters their home page, agents the dashboard, approvers *Approvals*. (Emails are captured on the admin's PC, so you can still see what would have been sent.)
- Feedback: raise a ticket in the *Other* category titled `Pilot feedback: …`, or note it for the review meeting.

## Daily checks (admin, 5 minutes)

1. **Is it running?** `docker compose -f compose.pilot.yml --env-file .env.pilot ps`: five services `Up`.
2. **The dashboard** (as an agent, manager or admin): *SLA performance*, *at risk now* and *breached and still open*. Follow up breaches with the group manager.
3. **Emails that would have gone out**: [http://localhost:8026](http://localhost:8026), on this PC only. Useful to check the right people would have been told.
4. **Back up the database** (keep a few days of copies):

   ```powershell
   New-Item -ItemType Directory -Force backups | Out-Null
   ```

   ```powershell
   docker compose -f compose.pilot.yml --env-file .env.pilot exec -T postgres pg_dump -U flowdesk -Fc -f /tmp/flowdesk.dump flowdesk
   ```

   ```powershell
   docker compose -f compose.pilot.yml --env-file .env.pilot cp postgres:/tmp/flowdesk.dump "backups\flowdesk-$(Get-Date -Format yyyy-MM-dd).dump"
   ```

   `backups/` is not committed. Attachments live in the `flowdesk-pilot_pilot-attachments` Docker volume.

## Security for a week on the office network

- **Plain HTTP.** Passwords and tickets cross the office network unencrypted, which is why the pilot sets `COOKIE_SECURE=false`. Acceptable for a week on a trusted network; ask pilot users not to reuse a password from another service. Anything beyond the pilot needs HTTPS: see *Turning on HTTPS*.
- **Closed by default.** Only the web app is published on the network (port 80). The database, Redis and the API are reachable only from the other containers; Mailpit only from this PC.
- **Sign-in limits.** 10 attempts a minute per person and address (`SIGNIN_LIMIT`), and 60 a minute from one address (`SIGNIN_IP_LIMIT`); more get *Too many attempts*.
- **Usage limits.** The workspace's plan (standard unless changed) limits requests, AI messages, topic steps and new records per person; admins see them under *Workspace*. See *Plans and rate limits* in [guide.md](guide.md).
- **Accounts.** Nobody can sign up: `SIGNUP` is `closed` unless `.env.pilot` says `open`, which needs real email. In your workspace only admins and people admins create accounts. A deactivated person is signed out at their next click.

## End of the week: review

Look at these with the team:

- **Did the team run its real tickets in FlowDesk all week?** That's the plan's bar.
- **Dashboard, range *7 days*:** tickets opened and resolved, SLA met and breached for first response and resolution, how long resolution took.
- **Feedback tickets and notes:** sort them into fix before launch, later, and won't do.
- **SLA targets:** were P1 to P4 realistic? (`docs/requirements.md` lists them as starting values.)
- **Decide:** widen to more teams, run another pilot week, or fix first. Before a wider launch: HTTPS, real email (`SMTP_URL`), and hosting that doesn't depend on this PC.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| Colleagues can't open the address | Check step 4 of *Before the week starts*, and that this PC's address is still `192.168.1.10` (`ipconfig`). |
| Signing in works but every click goes back to sign-in | The address in the browser must match `APP_URL`, and `COOKIE_SECURE` must be `false` for plain HTTP. |
| *Too many attempts* | Wait a minute. |
| Nothing in Mailpit (or, with `SMTP_URL` set, in real inboxes) | `docker compose -f compose.pilot.yml --env-file .env.pilot logs api` and look for `SMTP`. |
| `api` isn't `healthy` | The same `logs api` command; the start runs migrations first and prints what failed. |

**Starting over** deletes every ticket, account and file, so take a backup first:

```powershell
docker compose -f compose.pilot.yml --env-file .env.pilot down -v
```
