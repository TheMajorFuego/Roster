# Roster

Roster is a static, offline-first group planner. It stores workspace data in this browser's local storage; there is no account or backend.

## Run locally

Serve this folder over localhost or HTTPS so the service worker can cache the app shell. On Windows, run `py -m http.server 8000` from this folder, then open `http://localhost:8000`.

For another device to open a shared link, the app must be served from an address that device can reach. A `localhost` link works only on the device that created it; static HTTPS hosting is enough, with no application backend.

Sync links use the app's current address. On local Wi-Fi, open the app using its reachable IP address before creating a link; `localhost` only works on the device running the app.

## Share and install

- Add roster members, events, tasks, and expenses from the navigation.
- Export an event from Schedule as an `.ics` file.
- Use Sync to create a compressed link and QR code, then paste a link from another device to merge its records.
- In supported secure-context browsers (typically Android Chrome), use Write to NFC Tag to save the generated sync link on a writable NFC tag.
- Sync links contain the workspace data in the URL fragment. Anyone with the link can read that snapshot.
- On iOS, use Share → Add to Home Screen. On Android, use the browser's install option.

Each device keeps its own copy. Share another sync link after making changes to carry them back to other devices.
