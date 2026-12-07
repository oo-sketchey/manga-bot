# manga-bot

Checks MangaDex every 30 minutes for new English chapters of **The JOJOLands**, **Detective Conan** and **Berserk**, and sends a push notification to the **Chapter Alerts** app on your iPhone. It can also post to Discord.

## Setup

1. **Turn on GitHub Pages**: Settings › Pages › Build and deployment › *Deploy from a branch* › `main` / `/docs` › Save.
   The app will be at <https://oo-sketchey.github.io/manga-bot/>.
2. **Add the signing key**: Settings › Secrets and variables › Actions › *New repository secret*.
   Name: `VAPID_PRIVATE_KEY`. Value: the private key you were given. The public half is in `docs/app.js`.
3. **Install the app**: on your iPhone (iOS 16.4 or later), open the app URL in Safari › Share › *Add to Home Screen*. Open it from the Home Screen and tap **Turn on notifications**.
4. **Connect your phone**: tap **Copy device code**, then add it as a secret named `PUSH_SUBSCRIPTION`. To use more than one device, put all their codes in a JSON list: `[{...}, {...}]`.
5. **Test it**: Actions › *Check for new chapters* › Run workflow › tick *Send the latest chapter…* › Run.

Discord still works if the `DISCORD_WEBHOOK_URL` secret is set. Delete that secret to get phone alerts only.

## Files

- `manga_notifier.py`: the bot. Edit `MANGA` to follow other series.
- `seen_chapters.json`: chapters already sent, so nothing is sent twice.
- `docs/`: the Home Screen app. `docs/feed.json` is the list of recent alerts, which the bot updates.
