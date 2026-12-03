# Eco Khwarizmi

Eco Khwarizmi is the ecology club platform for Al-Khwarizmi University. It combines a public homepage and community directory with a member portal and permission-based administration.

## Run locally

Install [Node.js 24 LTS](https://nodejs.org/en/download). Run these commands from the project directory in PowerShell.

```powershell
Copy-Item .env.example .env
npm.cmd ci
npm.cmd start
```

Open [http://localhost:3000](http://localhost:3000). The application creates the SQLite database and applies pending migrations on startup. The public pages work with blank provider settings. Configure Google and Telegram in `.env` and restart to enable the corresponding sign-in controls.

To run the integration test:

```powershell
npm.cmd test
```

The test uses an in-memory database and locally signed provider responses. It exercises Google sign-in, Telegram linking, replay and claim validation, permissions, profile and feedback privacy, membership review, missions and ratings, event publication, rank review, account suspension, and audit logging. Complete a separate sign-in and account-linking check in the provider consoles and the deployed site.

## Configuration

| Variable | Purpose |
| --- | --- |
| `APP_ORIGIN` | Exact browser-facing origin, without a path, such as `https://eco.example.edu`. Use `http://localhost:3000` locally. |
| `BIND_HOST`, `PORT` | Node listener address and port. The defaults are `127.0.0.1` and `3000`. |
| `DATABASE_PATH` | Persistent SQLite file path. The default is `./data/club.sqlite`. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google OAuth web application credentials. |
| `TELEGRAM_CLIENT_ID`, `TELEGRAM_CLIENT_SECRET` | Telegram Login credentials from BotFather. |

- Create a Google OAuth web client and register `<APP_ORIGIN>/auth/google/callback` as an authorized redirect URI. Use `openid email profile`. If the consent screen is in testing mode, add the club owner and other test users in Google Cloud. [Google OpenID Connect setup](https://developers.google.com/identity/openid-connect/openid-connect)
- Configure Telegram Login with BotFather. Register the site’s origin and `<APP_ORIGIN>/auth/telegram/callback` in Allowed URLs and leave signing configured for RS256. For live Telegram testing, use a publicly reachable HTTPS origin. [Telegram Login setup](https://core.telegram.org/bots/telegram-login)
- Sign in with the designated owner’s verified Google account to initialize administration. The server assigns ownership from the signed Google identity. Google sign-in is required for the owner and for linking Telegram. Once an ordinary member links Telegram, they can use it to sign in.
- Add the original campus photograph as `public/campus-hero.webp` and the club logo as `public/club-logo.webp`. The server also accepts `.jpg`, `.jpeg`, or `.png` using the same base names. Keep the full campus composition and signage visible when preparing the image. Restart after adding or replacing an asset. The first launch without files uses a green background and a leaf mark.

## Data and permissions

Node serves ES modules and a JSON API from one origin. SQLite persists the normalized records. Its foreign keys, unique indexes and transactions enforce relationships and invariants. Database migrations are in `migrations/`.

- Google’s subject identifies a user. A verified Google email is unique, and Telegram identities attach to existing users through the provider’s signed response. Session cookies are HTTP-only and only hashes of the session tokens are stored.
- An account has one organizational rank and can hold multiple organizational roles. The owner assigns roles and can inspect complete profiles. Authorized role managers can edit roles they do not hold and grant permissions within their own access. Delegated user management permits account and membership decisions with a limited directory view. Public community profiles show an opt-in display name, rank and rating aggregate.
- Each month has two reserved mission slots. The month is derived from the mission’s start date. Slots remain empty until an administrator creates a mission. Reports and ratings belong to participants. Members can rate a peer once after sharing a completed mission.
- Event drafts and archived events are private. Feedback threads are visible to the author and feedback reviewers. Internal notes appear only to reviewers. Rank decisions record the reviewer and timestamp and produce audit entries.
- Mission and event media use administrator-provided HTTPS URLs. Supporting files can be hosted on the university’s asset service.

## Deploy on a server

1. Copy the source and original image assets to a server with Node.js 24. Run `npm ci --omit=dev`.
2. Set the environment variables with your hosting service or service manager. Store credentials outside the public directory and the repository. Set `APP_ORIGIN` to the HTTPS address you registered with the providers. Use a durable local volume for SQLite, writable by the app’s service account.
3. Run `npm start` under a supervised service with a restart policy. Point your HTTPS reverse proxy at the Node listener. For example, the following Caddy configuration forwards an HTTPS site to the default loopback listener.

   ```caddy
   eco.example.edu {
       reverse_proxy 127.0.0.1:3000
   }
   ```

4. Confirm that `/health` responds successfully. Test the exact live OAuth callback URLs and verify the designated owner can open Administration. Verify a normal member cannot access owner actions and that unpublished content stays private.
5. Schedule SQLite-aware backups from the server and test restores. SQLite uses write-ahead logging. Use SQLite’s backup tooling, or stop the service cleanly before taking a file copy. Keep database and backup access limited to the club’s authorized operators.
