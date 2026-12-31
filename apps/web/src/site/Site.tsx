import { useEffect, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react'
import { Link, NavLink, Navigate, Route, Routes, useLocation } from 'react-router'
import { api, ApiError, type User } from '../api'
import { Logo } from '../Logo'
import { useMode } from '../theme'
import { OPERATOR } from './paths'
import { HelpPreview, LeavePreview, TicketPath } from './Previews'
import { TicketFilm } from './TicketFilm'
import './site.css'

interface Props {
  /** Null when nobody is signed in. */
  user: User | null
  /** The existing sign-in screen, shown at /sign-in. */
  signIn: ReactNode
  /** The same for a forgotten password, at /forgot-password. */
  forgot: ReactNode
}

/**
 * The public face of FlowDesk: what it is, how to run it, help and the legal pages, and
 * sign-up for a new workspace. Signed-in people see the same pages, with a way back to the app.
 */
/** A page of the desk opened signed out, from an email or an asset's label: they sign in, then go on to it. */
function SignInFirst() {
  const { pathname, search } = useLocation()
  return <Navigate to={`/sign-in?${new URLSearchParams({ to: pathname + search })}`} replace />
}

export default function PublicSite({ user, signIn, forgot }: Props) {
  const { pathname } = useLocation()
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [pathname])
  return (
    <Routes>
      <Route path="/sign-in" element={signIn} />
      <Route path="/forgot-password" element={forgot} />
      <Route path="/sign-up" element={<SignUp />} />
      <Route
        path="*"
        element={
          <div className="site">
            <SiteNav user={user} />
            <main id="main">
              <Routes>
                <Route path="/" element={<Home />} />
                <Route path="/self-hosting" element={<SelfHosting />} />
                <Route path="/help" element={<Help />} />
                <Route path="/terms" element={<Terms />} />
                <Route path="/privacy" element={<Privacy />} />
                <Route path="*" element={<SignInFirst />} />
              </Routes>
            </main>
            <SiteFooter />
          </div>
        }
      />
    </Routes>
  )
}

function SiteNav({ user }: { user: User | null }) {
  const { pathname } = useLocation()
  return (
    <header className="site-nav">
      <div className="site-wrap site-nav-row">
        <Link to="/" className="site-brand" aria-label="FlowDesk home">
          <Logo size={28} />
        </Link>
        <nav aria-label="Site">
          <NavLink to="/self-hosting">Self-hosting</NavLink>
          <NavLink to="/help">Help</NavLink>
        </nav>
        <div className="site-nav-actions">
          {user ? (
            <a className="button" href="/">
              Open FlowDesk
            </a>
          ) : (
            <>
              <Link to="/sign-in" className="site-link">
                Sign in
              </Link>
              <Link to="/sign-up" className="button">
                Create a workspace
              </Link>
            </>
          )}
          {/* Phones: closed again on each page. */}
          <details className="site-menu" key={pathname}>
            <summary>Menu</summary>
            <nav aria-label="Site menu">
              <Link to="/self-hosting">Self-hosting</Link>
              <Link to="/help">Help</Link>
              {!user && <Link to="/sign-in">Sign in</Link>}
              {!user && <Link to="/sign-up">Create a workspace</Link>}
            </nav>
          </details>
        </div>
      </div>
    </header>
  )
}

function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="site-wrap site-footer-row">
        <Logo size={24} />
        <nav aria-label="Footer">
          <Link to="/self-hosting">Self-hosting</Link>
          <Link to="/help">Help</Link>
          <Link to="/terms">Terms</Link>
          <Link to="/privacy">Privacy</Link>
          <Link to="/sign-in">Sign in</Link>
        </nav>
        <p className="site-small">
          This server is run by <Fill>{OPERATOR.name}</Fill> on <Fill>{OPERATOR.host}</Fill>. FlowDesk is also free to run on your own server.
        </p>
      </div>
    </footer>
  )
}

/** The real dashboard with made-up tickets, in the page's own theme. Phones get the one a phone shows. */
function Dashboard() {
  const theme = useMode()
  return (
    <picture>
      <source media="(max-width: 480px)" srcSet={`/screens/dashboard-phone-${theme}.webp`} width={880} height={1200} />
      <img
        className="site-screen"
        src={`/screens/dashboard-${theme}.webp`}
        alt="The FlowDesk dashboard: open tickets along the flow, by priority and by group."
        width={2560}
        height={1400}
        fetchPriority="high"
      />
    </picture>
  )
}

/** A spot the operator fills in before going live: marked while it still reads [like this]. */
function Fill({ children }: { children: string }) {
  return children.startsWith('[') ? <mark className="fill">{children}</mark> : <>{children}</>
}

// ------------------------------------------------------------------ home

/** Who comes to FlowDesk, and the part of it that's theirs. */
const PORTALS: [string, string][] = [
  ['Service desk', 'Agents and managers work the queues.'],
  ['Self-service', 'Everyone reports problems, asks for things and follows their tickets.'],
  ['CRM', 'Sales works deals, follow-ups and companies.'],
  ['HR', 'Everyone asks for leave and finds their payslips; managers and HR answer.'],
  ['Customers', 'They see their own account and tickets, and only what you share.'],
]

const MODULES: { group: string; items: [string, string][] }[] = [
  {
    group: 'Run the desk',
    items: [
      ['Incidents and requests', 'What broke and what’s wanted, routed to a group by category. Duplicates merge into one.'],
      ['Approvals', 'Ordered chains per catalog item, answered in FlowDesk or from the email.'],
      ['SLAs', 'Response and resolution clocks per priority, around the clock or in working hours.'],
      ['Subtasks and task board', 'Hand part of a ticket to another group, and see all the work as cards by state.'],
      ['Problems and changes', 'Find the cause behind repeat incidents, and plan changes on a calendar.'],
      ['Assets', 'What you own, who has it, and what depends on what.'],
      ['Time', 'Hours per ticket, billable or not, by person or by company.'],
      ['Reports', 'How often SLAs are met, and which tickets are at risk now.'],
    ],
  },
  {
    group: 'Help people help themselves',
    items: [
      ['Self-service portal', 'Report, request and follow tickets, with help articles suggested on the way.'],
      ['Tickets by email', 'A message to your support address becomes a ticket; replies join the conversation.'],
      ['Service status', 'One page that says what’s working, what isn’t and what’s planned.'],
      ['AI agents and topics', 'Claude, ChatGPT or Gemini with your own key, and guided chats you draw yourself.'],
    ],
  },
  {
    group: 'Look after customers',
    items: [
      ['Companies and contacts', 'Who a ticket is for, with the assets, time and SLA targets that go with them. Off until you turn it on.'],
      ['Deals', 'A pipeline board and sales figures, for people who only sell.'],
      ['Follow-ups', 'Calls, emails and meetings to come, with a reminder when one is due.'],
      ['Customer portal', 'Customers follow their tickets, see planned meetings and ask for what they need. They see only what you choose to show.'],
    ],
  },
  {
    group: 'Look after your people',
    items: [
      ['Employee records', 'Who works here and who they report to. Private details open only to the person and HR, not to admins. Off until you turn it on.'],
      ['Leave and attendance', 'Ask for leave and see what’s left. Managers can answer from the email.'],
      ['Joining and leaving', 'Checklists for HR, managers and IT, and what a leaver still has to hand back.'],
      ['Payroll and payslips', 'Pay worked out from the rates you enter, and a payslip for everyone. It pays nobody and files nothing.'],
      ['Goals and reviews', 'Goals for each person, and review rounds that both sides write.'],
      ['Hiring', 'Openings, candidates, interviews and offers, up to the employee record.'],
    ],
  },
  {
    group: 'Make it yours, and move it',
    items: [
      ['Menu sections', 'Your own links in the menu, to FlowDesk pages or websites, for the roles that need them.'],
      ['Access control', 'Rules per table, field and role, down to “only my groups’ tickets”.'],
      ['Tables and fields', 'Add columns, and make fields required or hidden by state.'],
      ['Import and export', 'Lists download as CSV, XML or JSON; CSV and XML come in with a preview first.'],
      ['Config sets', 'Record changes to your setup and apply them to another FlowDesk.'],
      ['Cloning', 'Copy a whole workspace, by file or straight across.'],
    ],
  },
]

function StartActions() {
  return (
    <div className="site-actions">
      <Link to="/sign-up" className="button big">
        Create a workspace
      </Link>
      <Link to="/self-hosting" className="button secondary big">
        Run it yourself
      </Link>
    </div>
  )
}

/** The film needs scrolling to move things, and room to show them. Everyone else gets the still page. */
const FILM = '(prefers-reduced-motion: no-preference) and (min-height: 600px)'
function useFilm() {
  return useSyncExternalStore(
    (changed) => {
      const m = window.matchMedia(FILM)
      m.addEventListener('change', changed)
      return () => m.removeEventListener('change', changed)
    },
    () => window.matchMedia(FILM).matches,
  )
}

function Home() {
  const film = useFilm()
  const intro = (
    <>
      <h1>The desk your whole company asks, on your own server</h1>
      <p className="site-lede">Tickets and SLAs from the first day. Customers and HR when you turn them on.</p>
      <StartActions />
    </>
  )
  return (
    <>
      {film ? (
        <>
          <TicketFilm intro={intro} actions={<StartActions />} />
          <section className="site-hero site-band" aria-labelledby="desk">
            <div className="site-wrap">
              <h2 id="desk">And the desk sees every one of them</h2>
              <Dashboard />
            </div>
          </section>
        </>
      ) : (
        <>
          <section className="site-hero">
            <div className="site-wrap">
              <div className="site-hero-copy">{intro}</div>
              <Dashboard />
            </div>
          </section>
          <section className="site-section site-band" aria-labelledby="flow">
            <div className="site-wrap">
              <h2 id="flow">One ticket, from reported to resolved</h2>
              <TicketPath />
            </div>
          </section>
        </>
      )}

      <section className="site-section" aria-labelledby="portals">
        <div className="site-wrap site-split">
          <div>
            <h2 id="portals">Everyone gets their own way in</h2>
            <dl className="site-modules">
              {PORTALS.map(([name, what]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{what}</dd>
                </div>
              ))}
            </dl>
          </div>
          <div className="site-pieces">
            <HelpPreview />
            <LeavePreview />
          </div>
        </div>
      </section>

      <section className="site-section site-band" aria-labelledby="modules">
        <div className="site-wrap">
          <h2 id="modules">What’s in it</h2>
          {MODULES.map(({ group, items }) => (
            <div key={group} className="site-module-group">
              <h3>{group}</h3>
              <dl className="site-modules">
                {items.map(([name, what]) => (
                  <div key={name}>
                    <dt>{name}</dt>
                    <dd>{what}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
      </section>

      <section className="site-section" aria-labelledby="who">
        <div className="site-wrap">
          <h2 id="who">For a company, or for one person</h2>
          <div className="site-kinds">
            <div>
              <h3>A company</h3>
              <p>Starts with four groups (Service Desk, Desktop Support, Application Support, Network Team), a catalog and SLA targets. Bring your people in from a spreadsheet.</p>
            </div>
            <div>
              <h3>An individual</h3>
              <p>One person looking after IT for others. Starts with a single queue and the same targets, and grows into groups when you need them.</p>
            </div>
          </div>
          <p className="site-small">Each workspace is its own: nobody in another one can see your tickets, people or settings.</p>
        </div>
      </section>

      <section className="site-section site-band" aria-labelledby="free">
        <div className="site-wrap site-split">
          <div>
            <h2 id="free">Free, and yours to run</h2>
            <p>FlowDesk costs nothing. Run it on one machine with Docker; the database, the queue and a test mailbox come with it.</p>
            <div className="site-actions">
              <Link to="/self-hosting" className="button secondary">
                What you need
              </Link>
            </div>
          </div>
          <div className="site-run">
            <p>One command starts all of it:</p>
            <pre>
              <code>docker compose -f compose.pilot.yml --env-file .env.pilot up -d --build</code>
            </pre>
          </div>
        </div>
      </section>
    </>
  )
}

// ------------------------------------------------------------------ self-hosting

function SelfHosting() {
  return (
    <article className="site-doc site-wrap">
      <h1>Run FlowDesk yourself</h1>
      <p className="site-lede">Free to run. One machine on your network is enough for a team.</p>

      <h2>What you need</h2>
      <ul>
        <li>A computer or server that stays on during working hours: Windows, macOS or Linux.</li>
        <li>Docker with Compose. The stack brings PostgreSQL 17, Redis 7 and Mailpit for test email.</li>
        <li>A fixed address on your network, and port 80 open to the people who will use it.</li>
        <li>An SMTP server, when you want real emails instead of the test mailbox.</li>
      </ul>

      <h2>Start it</h2>
      <ol>
        <li>Get the FlowDesk code onto the machine.</li>
        <li>
          Copy <code>.env.pilot.example</code> to <code>.env.pilot</code>, and set the database password, the first admin’s email and password, and <code>APP_URL</code> to the address people will open. HR records and AI agents need <code>SECRETS_KEY</code> too; the file says how to make one.
        </li>
        <li>
          Start it:
          <pre>
            <code>docker compose -f compose.pilot.yml --env-file .env.pilot up -d --build</code>
          </pre>
          The first start builds the images, creates the database and the first workspace with its admin.
        </li>
        <li>Open the address, sign in as that admin and choose your own password.</li>
      </ol>

      <h2>Who can sign up</h2>
      <p>
        Nobody, unless you say so: people join your workspace only when an admin adds them. To let anyone who reaches your server make a workspace of their own, set <code>SIGNUP=open</code> in <code>.env.pilot</code>, with real email (<code>SMTP_URL</code>), and start it again.
      </p>

      <h2>Keeping it safe</h2>
      <ul>
        <li>Back up the database every day; the runbook in <code>docs/pilot.md</code> has the command.</li>
        <li>Put it behind HTTPS before anyone uses it from outside your office network.</li>
        <li>Updates: get the new code and run the same start command. Migrations apply on their own.</li>
      </ul>
    </article>
  )
}

// ------------------------------------------------------------------ help

const FAQ: [string, ReactNode][] = [
  ['I forgot my password.', 'Ask an admin of your workspace: they set a temporary one, and you choose your own when you next sign in.'],
  ['How do I report a problem?', 'Sign in and choose Report an incident in the portal. Something you want, like software or access, is Request something.'],
  ['Where do I see my tickets?', 'My tickets in the portal lists everything you raised, newest first, with where each one stands.'],
  ['How do I add my team?', 'Admins add people one by one under Users, or import a spreadsheet of names, emails and roles.'],
  [
    'What do the roles do?',
    'Requesters raise and follow tickets. Agents work them. Managers work every part of the desk and see their groups’ load. One part can also have its own role, such as problems, changes, assets, help articles or setup, and viewers read it all. Approvers decide requests. Sales people see customers and deals, not tickets. HR keeps employee records, which admins can’t open. Admins set everything up.',
  ],
  ['When does an SLA count?', 'P1 and P2 count around the clock. P3 and P4 count working hours only, and every clock pauses while a ticket is on hold.'],
  ['Why can’t I resolve a ticket?', 'It still has open subtasks, or a field your admin made required when resolving is empty. The page says which.'],
  ['Can another company see our tickets?', 'No. Each workspace is separate: tickets, people, groups, articles and settings stay inside it.'],
  [
    'Something else?',
    <>
      Write to <Fill>{OPERATOR.email}</Fill>.
    </>,
  ],
]

function Help() {
  return (
    <article className="site-doc site-wrap">
      <h1>Help</h1>
      <p className="site-lede">Answers to what people ask first. Inside a workspace, its knowledge base has the rest.</p>
      <div className="site-faq">
        {FAQ.map(([q, a]) => (
          <details key={q}>
            <summary>{q}</summary>
            <p>{a}</p>
          </details>
        ))}
      </div>
    </article>
  )
}

// ------------------------------------------------------------------ legal

function DraftNote() {
  return (
    <p className="site-draft" role="note">
      A plain-language draft. Whoever runs this server fills in the marked parts and has a lawyer review it before anyone relies on it.
    </p>
  )
}

function Terms() {
  return (
    <article className="site-doc site-wrap">
      <h1>Terms of use</h1>
      <p className="site-small">
        Last updated <Fill>{OPERATOR.updated}</Fill>
      </p>
      <DraftNote />

      <h2>Who we are</h2>
      <p>
        This server is run by <Fill>{OPERATOR.name}</Fill>, <Fill>{OPERATOR.address}</Fill>, <Fill>{OPERATOR.country}</Fill> (“we”). These terms cover using it.
      </p>

      <h2>Your workspace</h2>
      <p>When you create a workspace, you do it for your organisation, or for yourself if you run it alone, and you confirm you may agree to these terms for it. Its first admin decides who else gets in.</p>

      <h2>What you put in it</h2>
      <p>Tickets, files, articles and people’s details stay yours. We use them only to run the service for you. Don’t store anything you have no right to keep, and don’t use FlowDesk to break the law or to harm anyone.</p>

      <h2>Keeping accounts safe</h2>
      <p>Keep passwords to yourselves. Tell us at <Fill>{OPERATOR.email}</Fill> if you think someone got into your workspace.</p>

      <h2>Price</h2>
      <p>FlowDesk is free. We may change or stop this service; we will give notice by email first, and time to export your data.</p>

      <h2>No guarantees</h2>
      <p>The service is provided as it is, without warranties. As far as the law allows, we are not liable for indirect losses, or for losses caused by interruptions or lost data. Nothing here limits liability the law doesn’t let us limit.</p>

      <h2>Ending</h2>
      <p>You can stop at any time; ask us and we delete your workspace. We may suspend a workspace that breaks these terms.</p>

      <h2>Law</h2>
      <p>
        These terms are governed by the law of <Fill>{OPERATOR.country}</Fill>.
      </p>
    </article>
  )
}

function Privacy() {
  return (
    <article className="site-doc site-wrap">
      <h1>Privacy notice</h1>
      <p className="site-small">
        Last updated <Fill>{OPERATOR.privacyUpdated}</Fill>
      </p>
      <DraftNote />

      <h2>Who looks after your data</h2>
      <p>
        <Fill>{OPERATOR.name}</Fill> runs this server. For a workspace’s own records, the organisation that created the workspace decides how they are used; we process them on its behalf.
      </p>

      <h2>What we keep</h2>
      <ul>
        <li>Account details: name, email, roles and a hashed password, never the password itself. With two-step sign-in, also the key your authenticator app uses, encrypted, and hashed recovery codes.</li>
        <li>What you write and attach in tickets, comments, subtasks, articles and the workspace’s other records, such as assets, changes and time logged.</li>
        <li>Emails to a workspace’s support address, if it connects one: the text and files become a ticket or a reply, and we list who sent what, and when. An email nothing proves is from its sender is only listed until an admin lets it in.</li>
        <li>Customers, if a workspace keeps them: the names, emails, phone numbers, job titles and employers of people it deals with, notes about them, what they ask in their portal, and its calls, meetings and deals with them. Also the quotes and invoices it makes for them: names, addresses, GSTINs, emails, amounts and payments.</li>
        <li>Employees, if a workspace keeps their records: job, department, manager and work contact details; employment type, status and dates; and private details, which are date of birth, home address, emergency contact, bank account, PAN and UAN. Also their leave: dates, type, balances and the reason they gave, which may say something about their health; and, if the employer keeps attendance, when they came in and left, never where from; and, if it works out pay here, what they’re paid and what’s taken off; and their goals and reviews. Private details, pay, reviews, reasons for leave and documents about them, such as contracts and identity papers, are stored encrypted.</li>
        <li>Job candidates, if a workspace hires with FlowDesk: name, email, phone, CV, where they came from, notes, interviews and what interviewers thought, and any offer. Everything but the name and how far they are is stored encrypted.</li>
        <li>Conversations with AI agents, if a workspace adds one: the messages and what the agent looked up or did.</li>
        <li>Notifications: what your workspace’s rules told you about its records, by email or under the bell, and whether you’ve read it.</li>
        <li>Reports people make, and who gets each one by email.</li>
        <li>Messages sent to other systems your workspace’s admins connect.</li>
        <li>A history of changes, so every record shows who did what and when.</li>
        <li>Sign-in sessions, held in a cookie that only keeps you signed in. No advertising or tracking cookies. Your browser also remembers choices such as the theme and your recent pages.</li>
        <li>Server logs, to keep the service running and find faults.</li>
      </ul>

      <h2>If you’re a customer or contact of a workspace</h2>
      <p>
        An organisation using FlowDesk may keep your details without you having an account here. It decides what it keeps and why, so ask it first. It can correct your details, or erase them from its customer records for good. That doesn’t change tickets that mention you, so ask about those too. Quotes and invoices stay for its accounts, without your name as the contact and your email. If it gives you a customer portal, you see your own tickets there, your company’s if it allows that, and nothing it hasn’t chosen to show customers.
      </p>

      <h2>If you applied for a job</h2>
      <p>
        An organisation using FlowDesk may keep your application without you having an account here. Its HR people and whoever is hiring see it; interviewers see your name and CV. Ask the organisation to correct it or delete it: deleting removes your CV and everything noted about you, though backups keep it until they’re replaced. It decides how long it keeps candidates it didn’t hire. No AI in FlowDesk reads or judges applications.
      </p>

      <h2>If your employer keeps your record here</h2>
      <p>
        Colleagues see your name, job, department, location, manager and work contact details. The people you report to, and whoever stands in for them, also see your employment type, status and dates, the dates and type of your leave, but not the reason, your attendance with any reason you give for correcting it, and your goals and reviews. Only you and the people your employer puts in HR can open your private details and your pay, and your record shows you each time HR does. HR may keep documents about you that it hasn’t shared with you; ask it if you want to know. When you join or leave, your employer’s IT team gets your name, job, manager and first or last day. You can see all of it under My details, and ask HR there to correct it. If HR entered someone as your emergency contact, tell them.
      </p>

      <h2>Why</h2>
      <p>To run the service you signed up for, to send you emails and notifications about your tickets and the records your workspace’s rules cover, and to keep it secure.</p>

      <h2>Who else sees it</h2>
      <p>
        People in your own workspace, as its admins allow, and customers it lets into its portal, who see only what’s meant for them. Nobody in another workspace, unless an admin copies or moves yours there. We don’t sell it. The server runs on <Fill>{OPERATOR.host}</Fill>, in its <Fill>{OPERATOR.region}</Fill> region, and emails go out through <Fill>{OPERATOR.emailProvider}</Fill>.
      </p>
      <p>
        An admin can also have FlowDesk tell another system when a ticket, asset, customer or other record is added or changed. That system then receives the record’s details and who changed it, and its owner decides what happens to them. An admin can also set up requests to another system and send them with values they type or, by a rule, with a record’s number, title, status and priority. The answer is shown to the admin or added to the ticket as a note for the desk. FlowDesk never sends employee records in either of these ways.
      </p>

      <h2>AI agents</h2>
      <p>
        AI is off until a workspace’s admin adds an agent from Anthropic (Claude), OpenAI (ChatGPT) or Google (Gemini), with the workspace’s own account there. When you chat with one, that provider receives your messages, your name and roles, your workspace’s name, current service notices, and the tickets and articles the agent looks up to answer you. The agent can only see what you can. The provider handles this under its own terms with the workspace, and may do so in another country. If you don’t want that, use the forms instead.
      </p>
      <p>You can also connect an AI assistant of your own with an access token. It then receives what it asks for, as you, until the token expires or you remove it.</p>

      <h2>How long</h2>
      <p>While your workspace exists, employee records included, apart from these, which are deleted sooner:</p>
      <ul>
        <li>What you typed to create a workspace, if you never opened the link: deleted after a day, when the next person signs up.</li>
        <li>AI conversations: 90 days after they start.</li>
        <li>Notifications, and what your workspace’s rules changed: 90 days.</li>
        <li>Messages sent to other systems: 30 days here. For requests an admin sets up, only when they were sent and how they went.</li>
        <li>The list of emails received: a year, while the mailbox stays connected. Tickets made from them stay.</li>
        <li>Server logs: 30 days.</li>
        <li>Records of people who have left their employer: as long as the employer decides. It deletes them.</li>
        <li>The copy kept when an admin replaces a workspace with a clone: 7 days.</li>
      </ul>
      <p>When a workspace is deleted, its data goes with it, and from backups within 30 days.</p>

      <h2>Your rights</h2>
      <p>
        You can ask to see, correct, export or delete your data, starting with the organisation whose workspace it’s in, and complain to your data protection authority. Write to <Fill>{OPERATOR.email}</Fill>.
      </p>
    </article>
  )
}

// ------------------------------------------------------------------ sign-up

type Kind = 'company' | 'individual'

function SignUp() {
  const [sentTo, setSentTo] = useState('')
  const [open, setOpen] = useState<boolean | null>(null)
  const [kind, setKind] = useState<Kind>('company')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api<{ open: boolean }>('/signup')
      .then((s) => setOpen(s.open))
      .catch(() => setOpen(true))
  }, [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    try {
      await api('/signup', {
        body: {
          organisation: { name: form.get('organisation'), kind },
          admin: { name: form.get('name'), email: form.get('email') },
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
      })
      setSentTo(String(form.get('email')))
    } catch (e) {
      setError(
        e instanceof ApiError && (e.status === 409 || e.status === 403)
          ? e.message
          : e instanceof ApiError && e.status === 429
            ? 'Too many attempts. Wait a minute, then try again.'
            : e instanceof ApiError && e.status === 400
              ? 'Check the form: names need at least 2 characters.'
              : 'Could not create the workspace. Try again.',
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="site site-signup">
      <header className="site-wrap site-signup-head">
        <Link to="/" className="site-brand" aria-label="FlowDesk home">
          <Logo size={28} />
        </Link>
        <Link to="/sign-in" className="site-link">
          Sign in instead
        </Link>
      </header>
      <main id="main" className="site-wrap site-signup-body">
        <div className="site-signup-intro">
          <h1>Create a workspace</h1>
          <p className="site-lede">Ready in a moment, with groups, SLA targets, a catalog and help articles to start from. Free.</p>
        </div>
        {open === false ? (
          <div className="site-form">
            <p>This server doesn’t take new workspaces. Ask whoever runs it for an account.</p>
            <Link to="/sign-in" className="button">
              Sign in
            </Link>
          </div>
        ) : sentTo ? (
          <div className="site-form" role="status">
            <h2>Check your inbox</h2>
            <p>We sent a link to {sentTo}. Open it to choose your password, and your workspace is ready. It works once, for a day.</p>
            <p className="site-small">Nothing after a few minutes? Look in your spam folder, or try again.</p>
            <button type="button" className="secondary" onClick={() => setSentTo('')}>
              Use another address
            </button>
          </div>
        ) : (
          <form className="site-form" onSubmit={submit}>
            <fieldset className="site-kind">
              <legend>Who is it for?</legend>
              <label className={kind === 'company' ? 'on' : ''}>
                <input type="radio" name="kind" value="company" checked={kind === 'company'} onChange={() => setKind('company')} />
                <span>
                  <strong>A company</strong>
                  <span className="site-small">Teams, groups and approvers</span>
                </span>
              </label>
              <label className={kind === 'individual' ? 'on' : ''}>
                <input type="radio" name="kind" value="individual" checked={kind === 'individual'} onChange={() => setKind('individual')} />
                <span>
                  <strong>Just me</strong>
                  <span className="site-small">One person running IT for others</span>
                </span>
              </label>
            </fieldset>
            <label>
              {kind === 'company' ? 'Company name' : 'Name for your workspace'}
              <input name="organisation" required minLength={2} maxLength={120} autoComplete="organization" placeholder={kind === 'company' ? 'Acme Ltd' : 'Riya’s IT help'} />
            </label>
            <label>
              Your name
              <input name="name" required maxLength={200} autoComplete="name" />
            </label>
            <label>
              Work email
              <input name="email" type="email" required autoComplete="email" aria-describedby="email-help" />
              <span id="email-help" className="site-small">
                We send a link here to finish. You’ll be this workspace’s admin.
              </span>
            </label>
            <label className="site-check">
              <input type="checkbox" required />
              <span>
                I agree to the <Link to="/terms">terms</Link> and have read the <Link to="/privacy">privacy notice</Link>.
              </span>
            </label>
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            <button type="submit" className="big" disabled={busy || open === null}>
              {busy ? 'Sending…' : 'Continue'}
            </button>
          </form>
        )}
      </main>
    </div>
  )
}
