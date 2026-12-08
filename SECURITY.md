# Security

Pixelblaze Emulator Mapper runs on your own computer and talks to Pixelblazes on your local network. Two parts listen for
connections:

- **The AI connector** (off until you switch it on in *Settings > AI connector*) listens on `127.0.0.1` only, so other
  computers can't reach it, and every request needs the token shown in Settings. *New token* locks out earlier setups.
- **Nothing else** accepts connections. The app connects out to Pixelblazes you choose and, for the online library,
  to patterns.electromage.com.

WiFi passwords go only to the Pixelblaze. If you tick *Remember it on this PC*, the password is kept in Windows
Credential Manager, never in the app's files, logs or backups, and never shown to the page or the AI connector.

## Reporting a problem

If you find a security problem, please don't open a public issue. Use GitHub's private
[Report a vulnerability](../../security/advisories/new) form on this repository instead, with what you found and how
to reproduce it. You'll get a reply as soon as the maintainer can look at it.
