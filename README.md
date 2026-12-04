# Eco Khwarizmi

Eco Khwarizmi is the ecology club platform for Al-Khwarizmi University. It combines a public homepage and community directory with a member portal and permission-based administration.

## Run locally

Install [Node.js 24 LTS](https://nodejs.org/en/download). Run these commands from the project directory in PowerShell.

```powershell
Copy-Item .env.example .env
npm.cmd ci
npm.cmd start
```

Open [http://localhost:3000](http://localhost:3000). The application saves its data in three JSON files under `./data`. Existing SQLite data in `./data/club.sqlite` is imported into those files on first startup. Email/password registration works without provider setup. Configure Google and Telegram in `.env` and restart to enable those additional sign-in methods.

To run the integration test:

```powershell
npm.cmd test
```

The test suite exercises email/password registration and restart persistence, plus Google sign-in, Telegram linking, replay and claim validation, permissions, profile and feedback privacy, membership review, missions and ratings, event publication, rank review, account suspension, and audit logging. OAuth provider responses are locally signed for the integration test. Complete a separate sign-in and account-linking check in the provider consoles and the deployed site.

## Configuration

| Variable | Purpose |
| --- | --- |
| `APP_ORIGIN` | Exact browser-facing origin, without a path, such as `https://eco.example.edu`. Use `http://localhost:3000` locally. |
| `BIND_HOST`, `PORT` | Node listener address and port. The defaults are `127.0.0.1` and `3000`. |
| `DATA_DIRECTORY` | Directory for the JSON data files. The default is `./data`. |
| `OWNER_PASSWORD` | Optional initial owner password (12–128 characters); set it in the local environment or hosting dashboard, never commit it. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google OAuth web application credentials. |
| `TELEGRAM_CLIENT_ID`, `TELEGRAM_CLIENT_SECRET` | Telegram Login credentials from BotFather. |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD` | Gmail SMTP sender account and its app password for reset codes. |

- Create a Google OAuth web client and register `<APP_ORIGIN>/auth/google/callback` as an authorized redirect URI. Use `openid email profile`. If the consent screen is in testing mode, add the club owner and other test users in Google Cloud. [Google OpenID Connect setup](https://developers.google.com/identity/openid-connect/openid-connect)
- Configure Telegram Login with BotFather. Register the site’s origin and `<APP_ORIGIN>/auth/telegram/callback` in Allowed URLs and leave signing configured for RS256. For live Telegram testing, use a publicly reachable HTTPS origin. [Telegram Login setup](https://core.telegram.org/bots/telegram-login)
- To email password reset codes, enable 2-Step Verification on the sending Google account and create a Gmail app password. Set `GMAIL_USER` to that account and `GMAIL_APP_PASSWORD` to its app password in the environment (do not commit it). Password reset codes expire after 10 minutes, allow five attempts, and changing a password revokes existing sessions. A new code invalidates any earlier code.
- Set `OWNER_PASSWORD` to initialize password sign-in for the designated owner email. On startup, the server creates the owner password only if one is not already set; password resets are not overwritten on later restarts. To enable email recovery, also configure `GMAIL_USER` and `GMAIL_APP_PASSWORD`. Keep the data directory on durable storage so a reset survives redeployments. Otherwise, sign in with the owner’s verified Google account to initialize administration. Google sign-in is required for linking Telegram. Once an ordinary member links Telegram, they can use it to sign in.
- The campus hero photo and club logo are bundled as `public/campus-hero.png` and `public/club-logo.png`. To replace either asset, keep its base name; the server also accepts `.webp`, `.jpg`, or `.jpeg`. Keep the full campus composition and signage visible when preparing a replacement. Restart after adding or replacing an asset. If the files are absent, the site falls back to a green background and leaf mark.

## Data and permissions

Node serves ES modules and a JSON API from one origin. The application stores all persistent records in `data/accounts.json`, `data/content.json`, and `data/activity.json`. The JSON files are the persistent source of truth; an in-memory SQLite engine is used only to preserve existing query, validation, and transaction behavior. No SQLite database file is used for ongoing saves. The JSON files are written atomically, and a pending transaction journal allows interrupted file updates to be recovered on startup. The data format is human-readable JSON; keep the directory private and back up all three files together.

- Email/password and Google sign-in are supported. Passwords are stored as salted scrypt hashes, never as plaintext. The designated owner can use the verified Google account or the optional `OWNER_PASSWORD`; a verified Google email can link to an existing password account. Telegram identities attach to existing users through the provider’s signed response. Session cookies are HTTP-only and only hashes of the session tokens are stored. Password recovery requires the Gmail SMTP settings above.
- An account has one organizational rank and can hold multiple organizational roles. The owner assigns roles and can inspect complete profiles. Authorized role managers can edit roles they do not hold and grant permissions within their own access. Delegated user management permits account and membership decisions with a limited directory view. Public community profiles show an opt-in display name, rank and rating aggregate.
- Each month has two reserved mission slots. The month is derived from the mission’s start date. Slots remain empty until an administrator creates a mission. Reports and ratings belong to participants. Members can rate a peer once after sharing a completed mission.
- Event drafts and archived events are private. Feedback threads are visible to the author and feedback reviewers. Internal notes appear only to reviewers. Rank decisions record the reviewer and timestamp and produce audit entries.
- Mission and event media use administrator-provided HTTPS URLs. Supporting files can be hosted on the university’s asset service.

## Deploy on a server

1. Copy the source and original image assets to a server with Node.js 24. Run `npm ci --omit=dev`.
2. Set the environment variables with your hosting service or service manager. Store credentials outside the public directory and the repository. Set `APP_ORIGIN` to the HTTPS address you registered with the providers. Set `DATA_DIRECTORY` to a writable, durable directory.
3. Run `npm start` under a supervised service with a restart policy. Point your HTTPS reverse proxy at the Node listener. For example, the following Caddy configuration forwards an HTTPS site to the default loopback listener.

   ```caddy
   eco.example.edu {
       reverse_proxy 127.0.0.1:3000
   }
   ```

4. Confirm that `/health` responds successfully. Test the exact live OAuth callback URLs and verify the designated owner can open Administration. Verify a normal member cannot access owner actions and that unpublished content stays private.
5. Back up `accounts.json`, `content.json`, and `activity.json` together and test restores. Keep the data directory and backups limited to authorized operators. Render’s free web services have ephemeral filesystems, so JSON changes will not reliably survive redeployments or restarts there; use a host with persistent storage or a Render plan with a persistent disk.
