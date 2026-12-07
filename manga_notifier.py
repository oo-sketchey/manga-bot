#!/usr/bin/env python3
"""
MangaDex -> iPhone (and Discord) notifier
Sends a push notification to the Chapter Alerts Home Screen app on your phone,
and optionally posts to a Discord channel, whenever a new ENGLISH chapter of a
tracked manga appears on MangaDex.

Usage:
    python manga_notifier.py          # run forever, checking every POLL_MINUTES
    python manga_notifier.py --once   # check once and exit (for cron / GitHub Actions)
    python manga_notifier.py --test   # send the latest chapter of each series once, to test

Settings (environment variables / GitHub secrets):
    VAPID_PRIVATE_KEY    the private half of the app's push key (phone notifications)
    PUSH_SUBSCRIPTION    the device code the app gives you; a JSON list of several also works
    DISCORD_WEBHOOK_URL  optional: also post to Discord
"""

import json
import os
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import requests

# ======================= CONFIG =======================

WEBHOOK_URL = os.environ.get("DISCORD_WEBHOOK_URL", "").strip()

# Phone push (Web Push). The public half of this key is in docs/app.js.
VAPID_PRIVATE_KEY = os.environ.get("VAPID_PRIVATE_KEY", "").strip()
PUSH_SUBSCRIPTION = os.environ.get("PUSH_SUBSCRIPTION", "").strip()
APP_URL = "https://oo-sketchey.github.io/manga-bot/"

MANGA = {
    "801513ba-a712-498c-8f57-cae55b38cc92": "Berserk",
    "ab8cbb82-d0ed-45a7-8ffe-4bfa6d43d79c": "JoJo Part 9: The JOJOLands",
    "7f30dfc3-0b80-4dcc-a3b9-0cd746fac005": "Detective Conan",
}

# Optional role ping, e.g. "<@&123456789012345678>". Leave "" for no ping.
ROLE_PING = ""

POLL_MINUTES = 15
STATE_FILE = Path(__file__).with_name("seen_chapters.json")
FEED_FILE = Path(__file__).with_name("docs") / "feed.json"  # recent alerts, shown in the app
FEED_LENGTH = 40

# MangaDex requires an honest User-Agent that identifies your app.
USER_AGENT = "DiscordMangaNotifier/1.0 (private Discord server)"

# ======================================================

API = "https://api.mangadex.org"
http = requests.Session()
http.headers["User-Agent"] = USER_AGENT
covers = {}


def log(msg):
    print(f"[{datetime.now():%Y-%m-%d %H:%M:%S}] {msg}", flush=True)


def load_state():
    if STATE_FILE.exists():
        return json.loads(STATE_FILE.read_text())
    return {}


def save_state(state):
    tmp = STATE_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, indent=2))
    tmp.replace(STATE_FILE)


def chapter_key(ch):
    # Track by chapter number so multiple groups uploading the same chapter only ping once.
    num = ch["attributes"].get("chapter")
    return f"ch:{num}" if num else f"id:{ch['id']}"


def describe(ch):
    a = ch["attributes"]
    parts = []
    if a.get("volume"):
        parts.append(f"Vol. {a['volume']}")
    parts.append(f"Ch. {a['chapter']}" if a.get("chapter") else "Extra")
    return " ".join(parts)


def fetch_english_chapters(manga_id):
    params = {
        "translatedLanguage[]": "en",
        "order[readableAt]": "desc",
        "limit": 20,
        "includes[]": "scanlation_group",
        "contentRating[]": ["safe", "suggestive", "erotica", "pornographic"],
        "includeFutureUpdates": "0",
    }
    r = http.get(f"{API}/manga/{manga_id}/feed", params=params, timeout=30)
    r.raise_for_status()
    return r.json()["data"]


def get_cover(manga_id):
    if manga_id in covers:
        return covers[manga_id]
    try:
        r = http.get(f"{API}/manga/{manga_id}", params={"includes[]": "cover_art"}, timeout=30)
        r.raise_for_status()
        for rel in r.json()["data"]["relationships"]:
            if rel["type"] == "cover_art" and rel.get("attributes"):
                url = f"https://uploads.mangadex.org/covers/{manga_id}/{rel['attributes']['fileName']}.256.jpg"
                covers[manga_id] = url
                return url
    except (requests.RequestException, ValueError, KeyError):
        pass
    return None


def chapter_url(ch):
    return ch["attributes"].get("externalUrl") or f"https://mangadex.org/chapter/{ch['id']}"


def chapter_groups(ch):
    return [
        rel["attributes"]["name"]
        for rel in ch.get("relationships", [])
        if rel["type"] == "scanlation_group" and rel.get("attributes")
    ]


def push_subscriptions():
    if not PUSH_SUBSCRIPTION:
        return []
    try:
        subs = json.loads(PUSH_SUBSCRIPTION)
    except ValueError:
        log("PUSH_SUBSCRIPTION isn't valid JSON. Copy the device code from the app again.")
        return []
    return subs if isinstance(subs, list) else [subs]


def push_to_phone(manga_id, name, ch):
    """Send a Web Push notification to every subscribed phone. True if any got it."""
    subs = push_subscriptions()
    if not (subs and VAPID_PRIVATE_KEY):
        return False
    from pywebpush import webpush, WebPushException

    a = ch["attributes"]
    body = [a["title"]] if a.get("title") else []
    groups = chapter_groups(ch)
    if groups:
        body.append(f"by {', '.join(groups)}")
    payload = json.dumps({
        "title": f"{name} — {describe(ch)}",
        "body": " · ".join(body) or "New English chapter on MangaDex",
        "url": chapter_url(ch),
        "tag": f"{manga_id}:{chapter_key(ch)}",
    })
    delivered = False
    for sub in subs:
        try:
            webpush(
                subscription_info=sub,
                data=payload,
                vapid_private_key=VAPID_PRIVATE_KEY,
                vapid_claims={"sub": "https://oo-sketchey.github.io"},  # contact for push services
                ttl=24 * 3600,
                headers={"Urgency": "high"},
            )
            delivered = True
        except WebPushException as e:
            status = getattr(e.response, "status_code", None)
            if status in (404, 410):
                log("A phone's push subscription has expired. Open the Chapter Alerts app, "
                    "turn notifications on again, and update the PUSH_SUBSCRIPTION secret.")
            else:
                log(f"Push error {status}: {e}")
    return delivered


def add_to_feed(manga_id, name, ch):
    """Record the alert in docs/feed.json so the app can list recent chapters."""
    try:
        feed = json.loads(FEED_FILE.read_text())
    except (FileNotFoundError, ValueError):
        feed = []
    a = ch["attributes"]
    feed.insert(0, {
        "series": name,
        "mangaId": manga_id,
        "label": describe(ch),
        "title": a.get("title") or "",
        "groups": chapter_groups(ch),
        "url": chapter_url(ch),
        "cover": get_cover(manga_id),
        "at": a.get("readableAt") or datetime.now(timezone.utc).isoformat(timespec="seconds"),
    })
    FEED_FILE.parent.mkdir(exist_ok=True)
    FEED_FILE.write_text(json.dumps(feed[:FEED_LENGTH], indent=2) + "\n")


def notify(manga_id, name, ch):
    """Send one chapter everywhere that's set up. True if at least one place got it."""
    sent = push_to_phone(manga_id, name, ch)
    if WEBHOOK_URL:
        sent = post_to_discord(manga_id, name, ch) or sent
    return sent


def post_to_discord(manga_id, name, ch):
    a = ch["attributes"]
    groups = chapter_groups(ch)
    embed = {
        "title": f"{name} — {describe(ch)}",
        "url": chapter_url(ch),
        "color": 0xFF6740,
        "footer": {"text": "New English chapter on MangaDex"},
    }
    if a.get("title"):
        embed["description"] = a["title"]
    if groups:
        embed["fields"] = [{"name": "Translated by", "value": ", ".join(groups), "inline": True}]
    if a.get("readableAt"):
        embed["timestamp"] = a["readableAt"]
    cover = get_cover(manga_id)
    if cover:
        embed["thumbnail"] = {"url": cover}

    payload = {"embeds": [embed]}
    if ROLE_PING:
        payload["content"] = ROLE_PING

    for _ in range(3):
        r = http.post(WEBHOOK_URL, json=payload, timeout=30)
        if r.status_code == 429:  # Discord rate limit: wait and retry
            time.sleep(float(r.json().get("retry_after", 2)))
            continue
        if r.ok:
            return True
        log(f"Discord error {r.status_code}: {r.text[:200]}")
        return False
    return False


def check_once(state):
    for manga_id, name in MANGA.items():
        try:
            chapters = fetch_english_chapters(manga_id)
        except (requests.RequestException, ValueError) as e:
            log(f"Couldn't check {name}: {e}")
            continue

        if manga_id not in state:
            # First time seeing this series: remember what's already out, don't post it.
            state[manga_id] = sorted({chapter_key(c) for c in chapters})
            save_state(state)
            if chapters:
                log(f"Now tracking {name}. Latest English chapter: {describe(chapters[0])}")
            else:
                log(f"Now tracking {name}, but found no English chapters. Double-check the ID.")
            continue

        seen = set(state[manga_id])
        for ch in reversed(chapters):  # oldest first, so posts arrive in order
            key = chapter_key(ch)
            if key in seen:
                continue
            if notify(manga_id, name, ch):
                log(f"Sent {name} {describe(ch)}")
                add_to_feed(manga_id, name, ch)
                seen.add(key)
                state[manga_id] = sorted(seen)
                save_state(state)
                time.sleep(1)
        time.sleep(0.5)  # stay well under MangaDex's rate limit


def send_test():
    for manga_id, name in MANGA.items():
        try:
            chapters = fetch_english_chapters(manga_id)
        except (requests.RequestException, ValueError) as e:
            log(f"Couldn't check {name}: {e}")
            continue
        if chapters and notify(manga_id, name, chapters[0]):
            log(f"Test sent for {name} {describe(chapters[0])}")
        else:
            log(f"No test sent for {name} (no English chapters found, or push/Discord error).")
        time.sleep(1)


def main():
    phone_ready = bool(VAPID_PRIVATE_KEY and push_subscriptions())
    if not (phone_ready or WEBHOOK_URL):
        sys.exit("Nothing to notify. Set VAPID_PRIVATE_KEY and PUSH_SUBSCRIPTION "
                 "(phone) and/or DISCORD_WEBHOOK_URL.")
    if not phone_ready:
        log("Phone push isn't set up yet (VAPID_PRIVATE_KEY / PUSH_SUBSCRIPTION); Discord only.")
    if "--test" in sys.argv:
        send_test()
        return
    state = load_state()
    if "--once" in sys.argv:
        check_once(state)
        return
    log(f"Watching {len(MANGA)} series, checking every {POLL_MINUTES} minutes.")
    while True:
        try:
            check_once(state)
        except Exception as e:
            log(f"Unexpected error: {e}")
        time.sleep(POLL_MINUTES * 60)


if __name__ == "__main__":
    main()