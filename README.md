# KOReader Highlights

Import highlights from a [KOReader](https://koreader.rocks) Kobo into [Obsidian](https://obsidian.md) as one note per book.

Status: disabled in the author's vault. A BookOrbit plugin for books.diego.codes will replace it.

## What it does

- Reads the `metadata.*.lua` file in each `.sdr` sidecar folder on the Kobo (the root of the device and its top-level folders, except hidden ones and `fonts`).
- Connects over **USB** (a mounted volume) or **WiFi** (SSH to KOReader's SSH server).
- Writes one note per book, named after the book title, with frontmatter (`type`, `aliases`, `tags`, `author`, `source`, `progress`, `reading_status`, `start_date`, `end_date`, empty `goodreads_id` and `cover`).
- Groups highlights by chapter. Each highlight is a quote with its date as a daily-note link and a block ID such as `^2025-03-14-000001`.
- Takes start and end dates from KOReader's reading statistics (`statistics.sqlite3`): the first and last page view of each book.
- Maps KOReader's status: `complete` becomes `reading_status: read`, `reading` stays `reading`.

On a later import an existing note keeps its frontmatter, gets its `reading_status` and `progress` updated, and has its body rewritten from the device. If the frontmatter has a `cover` value, the body starts with that image. A note whose `reading_status` is already `read` is never touched.

The plugin is desktop only and runs shell tools: `ssh`, `ssh-keygen`, `arp`, `nc`, `route` and `ifconfig` for WiFi, and `sqlite3` for reading dates over USB. Network discovery uses macOS flags (`nc -G`, `route -n get`).

## Install from source

```bash
npm ci && npm run build
```

Copy `main.js`, `manifest.json` and `styles.css` to `<vault>/.obsidian/plugins/koreader-highlights/`, then enable **KOReader Highlights** in **Settings → Community plugins**.

## Settings

| Setting | Default | Notes |
| --- | --- | --- |
| Connection method | USB | USB or WiFi (SSH). |
| Kobo mount path | `/Volumes/KOBOeReader` | USB only. The plugin checks for a `.kobo` folder there. |
| Set up WiFi connection | | WiFi only. Takes the Kobo's IP address. See below. |
| Kobo MAC address | | WiFi only, read-only. Recorded during setup. **Reset** clears it. |
| SSH port | `2222` | WiFi only. |
| Output folder | `Reference/Books` | Created if missing. |
| Source label | `KOReader` | Value of the `source` frontmatter field. |

### WiFi setup

1. On the Kobo, open KOReader's SSH server settings (cog → Network → SSH server), enable **Login without password**, and start the server.
2. In the plugin settings, choose **WiFi (SSH)**, enter the IP shown on the Kobo, and click **Connect and set up**.
3. The plugin creates an ECDSA key pair in its `ssh-keys/` folder, adds the public key to KOReader's `settings/SSH/authorized_keys`, and stores the Kobo's MAC address from the ARP table.
4. Disable **Login without password** on the Kobo.

On each import the plugin finds the Kobo's IP by its MAC address in the ARP table. If the entry has expired, it asks before probing `.100`–`.254` of the local subnet on the SSH port.

## Usage

Click the book icon in the ribbon, or run **Import highlights from Kobo** from the command palette. A notice reports how many notes were created and updated.

## Development

```bash
npm ci
npm run dev     # watch build
npm run build   # type-check and production build
npm run lint
```

Source lives in `src/`: `main.ts` (commands and note writing), `kobo-scanner.ts` (finds `.sdr` folders), `lua-parser.ts` (parses KOReader metadata), `reading-dates.ts` (statistics database), `note-generator.ts`, `ssh-connection.ts`, `kobo-discovery.ts` and `settings.ts`.

## License

[0-BSD](LICENSE).
