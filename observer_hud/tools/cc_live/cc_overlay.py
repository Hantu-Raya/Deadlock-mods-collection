"""Live crowd-control-by-source overlay (prototype).

Reads a match's broadcast (or a demo / saved recording), applies the server's CC rule per
modifier, and serves an overlay page for an OBS browser source.

    py cc_overlay.py --match 147939108                 # live: URL from deadlock-api, whole match replayed first
    py cc_overlay.py --url http://dist1-ord1.steamcontent.com/tv/<id>_<token>
    py cc_overlay.py --saved .tmp/cc_live/rec-147939108 --speed 8
    py cc_overlay.py --demo match.dem --metadata match-metadata.json --speed 0
    py cc_overlay.py --watch-console      # follow whatever this PC's game spectates (needs -consolelog)

Then open http://127.0.0.1:8765/ (board), /?view=ticker, /?view=hero&hero=<id>.
JSON: /state.json, /assets.json.

Needs the catalog from cc_catalog.py (default .tmp/cc_live/catalog.json).
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import threading
import time
import traceback
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from broadcast import ModifierStream, open_source
from cc_catalog import DEFAULT_OUT
from cc_tracker import CC_TYPES, Catalog, CCTracker

HERE = Path(__file__).resolve().parent
API = "https://api.deadlock-api.com"
CACHE = DEFAULT_OUT.parent


def api_json(path: str, timeout: float = 60.0):
    request = urllib.request.Request(API + path, headers={"User-Agent": "observer-hud-cc-live/0.1"})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return json.loads(response.read())


def broadcast_url_for(match_id: int, log) -> str:
    for entry in api_json("/v1/matches/live/urls"):
        if entry.get("match_id") == match_id:
            return entry["broadcast_url"]
    log(f"[overlay] {match_id} not in /live/urls; asking deadlock-api to spectate it (6/h without a key)")
    data = api_json(f"/v1/matches/{match_id}/live/url", timeout=120)
    return data["broadcast_url"] if isinstance(data, dict) else str(data)


def match_players(match_id: int) -> list[dict]:
    for match in api_json("/v1/matches/active"):
        if match.get("match_id") == match_id:
            return [{"hero_id": p["hero_id"], "team": p["team"], "account_id": p.get("account_id")} for p in match["players"]]
    return []


def load_assets(log) -> dict:
    """Hero and source names/images from deadlock-api, cached for a day."""
    path = CACHE / "assets.json"
    if path.exists() and time.time() - path.stat().st_mtime < 86400:
        return json.loads(path.read_text(encoding="utf-8"))
    assets = {"heroes": {}, "sources": {}}
    try:
        for hero in api_json("/v1/assets/heroes"):
            images = hero.get("images", {})
            assets["heroes"][str(hero["id"])] = {"name": hero.get("name"), "codename": hero.get("class_name"),
                                                 "icon": images.get("icon_image_small_webp") or images.get("icon_image_small")}
        for item in api_json("/v1/assets/items", timeout=120):
            assets["sources"][item["class_name"]] = {"name": item.get("name"), "type": item.get("type"),
                                                     "image": item.get("image_webp") or item.get("image"), "hero": item.get("hero")}
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(assets), encoding="utf-8")
    except Exception as error:  # the overlay still works with class names
        log(f"[overlay] assets unavailable: {error}")
    return assets


class Session:
    """Reader thread + tracker + cached snapshot."""

    def __init__(self, args, log=print):
        self.args = args
        self.log = log
        self.catalog = Catalog(Path(args.catalog))
        self.tracker = CCTracker(self.catalog)
        self.stream = ModifierStream(on_entry=self.tracker.on_entry, on_tick=self.tracker.on_tick)
        self.lock = threading.Lock()
        self.status = "starting"
        self.error = None
        self.match_id = args.match
        self.players: list[dict] = []
        self.snapshot_cache = (0.0, None)
        self.source_label = ""
        self.stopped = False

    def stop(self):
        self.stopped = True

    def start(self):
        threading.Thread(target=self._run, daemon=True).start()

    def _run(self):
        try:
            args = self.args
            url = args.url
            if args.match and not url:
                url = broadcast_url_for(args.match, self.log)
            if args.match:
                try:
                    self.players = match_players(args.match)
                except Exception as error:
                    self.log(f"[overlay] no team info: {error}")
            if args.metadata:
                meta = json.loads(Path(args.metadata).read_text(encoding="utf-8"))
                info = meta.get("match_info", meta)
                self.match_id = info.get("match_id", self.match_id)
                self.players = [{"hero_id": p["hero_id"], "team": p["team"], "account_id": p.get("account_id")} for p in info["players"]]
            if self.players:
                self.tracker.set_teams({p["hero_id"]: p["team"] for p in self.players})
            source = open_source(url=url, demo=args.demo, saved=args.saved, from_start=not args.join_live,
                                 save_dir=args.save_dir, log=self.log)
            self.source_label = url or args.demo or args.saved
            self.status = "catching up" if url and not args.join_live else "replay" if not url else "live"
            paced_from = None
            for kind, tick, data in source.packets():
                if self.stopped:
                    self.status = "stopped"
                    return
                with self.lock:
                    self.stream.feed(kind, tick, data)
                if url:
                    behind = getattr(source, "live_edge", 0) - getattr(source, "fragment", 0)
                    self.status = "catching up" if behind > 2 else "live"
                elif args.speed > 0 and kind == "packet" and self.stream.tick:
                    # replay pacing on the tick clock
                    if paced_from is None:
                        paced_from = (time.time(), self.stream.tick)
                    due = paced_from[0] + (self.stream.tick - paced_from[1]) / 64.0 / args.speed
                    delay = due - time.time()
                    if delay > 0:
                        time.sleep(delay)
            self.status = "ended"
        except Exception as error:
            self.error = f"{error}"
            self.status = "error"
            self.log(traceback.format_exc())

    def snapshot(self) -> dict:
        now = time.time()
        cached_at, cached = self.snapshot_cache
        if cached is not None and now - cached_at < 0.5:
            return cached
        with self.lock:
            totals = self.tracker.totals()
            recent = self.tracker.recent()
            game_time = self.tracker.game_time()
            stats = dict(self.tracker.stats)
        heroes = {p["hero_id"]: p for p in self.players}
        for hero in list(totals["dealt"]) + list(totals["received"]) + [h for h in totals["handles"].values() if h]:
            if hero and hero not in heroes:
                heroes[hero] = {"hero_id": hero, "team": None, "account_id": None}
        snapshot = {
            "match_id": self.match_id,
            "status": self.status,
            "error": self.error,
            "source": self.source_label,
            "game_time": round(game_time, 1),
            "types": CC_TYPES,
            "heroes": sorted(heroes.values(), key=lambda p: (p["team"] if p["team"] is not None else 9, p["hero_id"])),
            "dealt": {str(h): {t: round(v) for t, v in d.items()} for h, d in totals["dealt"].items()},
            "received": {str(h): {t: round(v) for t, v in d.items()} for h, d in totals["received"].items()},
            "sources": {str(h): {s: {t: round(v) for t, v in d.items()} for s, d in src.items()} for h, src in totals["sources"].items()},
            "recent": recent,
            "dropped": totals["dropped"],
            "stats": stats,
            "catalog_build": self.catalog.build,
        }
        self.snapshot_cache = (now, snapshot)
        return snapshot


class Holder:
    """The current session; --watch-console swaps it when the game starts another broadcast."""

    def __init__(self, session: Session | None = None):
        self.session = session
        self.waiting = "waiting for the game to spectate a broadcast"


# engine2 6895, default log level (ENGINE.md): the host state request names the broadcast URL.
PLAYCAST_LINE = re.compile(r"Playing Broadcast \((https?://[^)\s]+)\)")


def default_console_log() -> Path | None:
    for library in ("F:/SteamLibrary", "G:/SteamLibrary", "E:/SteamLibrary", "D:/steam", "C:/Program Files (x86)/Steam"):
        path = Path(library) / "steamapps/common/Deadlock/game/citadel/console.log"
        if path.parent.exists():
            return path
    return None


def watch_console(path: Path, holder: Holder, args, log=print, poll: float = 1.0):
    """Tail the game's console.log (launch option -consolelog). Each new 'Playing Broadcast (url)'
    starts a fresh session on that URL; the log is rewritten at every game start."""
    current_url = None
    position = 0
    identity = None
    while True:
        try:
            stat = path.stat()
        except FileNotFoundError:
            time.sleep(poll)
            continue
        if identity != stat.st_ctime or stat.st_size < position:  # new game session: reread from the top
            identity, position = stat.st_ctime, 0
        if stat.st_size > position:
            with path.open("rb") as handle:
                handle.seek(position)
                chunk = handle.read()
            position += len(chunk)
            urls = PLAYCAST_LINE.findall(chunk.decode("utf-8", "replace"))
            if urls and urls[-1] != current_url:
                current_url = urls[-1]
                log(f"[overlay] game is spectating {current_url}")
                session_args = argparse.Namespace(**vars(args))
                session_args.url = current_url
                session_args.match = match_id_from_url(current_url)
                session = Session(session_args, log=log)
                previous, holder.session = holder.session, session
                if previous:
                    previous.stop()
                session.start()
        time.sleep(poll)


def match_id_from_url(url: str) -> int | None:
    try:
        return int(url.rstrip("/").rsplit("/", 1)[1].split("_", 1)[0])
    except (IndexError, ValueError):
        return None


def make_handler(holder: Holder, assets: dict):
    page = (HERE / "overlay.html").read_bytes()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def _send(self, body: bytes, content_type: str):
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Cache-Control", "no-store")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            path = self.path.split("?", 1)[0]
            if path in ("/", "/index.html", "/overlay.html"):
                self._send(page, "text/html; charset=utf-8")
            elif path == "/state.json":
                session = holder.session
                state = session.snapshot() if session else {
                    "match_id": None, "status": holder.waiting, "error": None, "source": "", "game_time": 0,
                    "types": CC_TYPES, "heroes": [], "dealt": {}, "received": {}, "sources": {}, "recent": [],
                    "dropped": {}, "stats": {}, "catalog_build": None}
                self._send(json.dumps(state).encode(), "application/json")
            elif path == "/assets.json":
                self._send(json.dumps(assets).encode(), "application/json")
            else:
                self.send_error(404)

    return Handler


def main(argv=None):
    parser = argparse.ArgumentParser(description="Live CC-by-source overlay (prototype).")
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--match", type=int, help="live match id (broadcast URL from deadlock-api)")
    source.add_argument("--url", help="broadcast URL")
    source.add_argument("--demo", help=".dem file")
    source.add_argument("--saved", help="folder written by --save-dir")
    source.add_argument("--watch-console", nargs="?", const="", metavar="CONSOLE_LOG",
                        help="follow the broadcast this PC's game spectates (console.log; game launched with -consolelog)")
    parser.add_argument("--metadata", help="match metadata JSON (teams for a demo or recording)")
    parser.add_argument("--join-live", action="store_true", help="broadcast: start at the live keyframe instead of replaying the match")
    parser.add_argument("--save-dir", help="broadcast: also record the fragments here")
    parser.add_argument("--speed", type=float, default=1.0, help="demo/recording pace (0 = as fast as possible)")
    parser.add_argument("--catalog", default=str(DEFAULT_OUT))
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--host", default="127.0.0.1")
    args = parser.parse_args(argv)
    if args.url and args.match is None:
        args.match = match_id_from_url(args.url)

    if not Path(args.catalog).exists():
        parser.error(f"no catalog at {args.catalog}; run cc_catalog.py first")
    assets = load_assets(print)
    if args.watch_console is not None:
        log_path = Path(args.watch_console) if args.watch_console else default_console_log()
        if log_path is None:
            parser.error("no Deadlock install found; pass the console.log path")
        holder = Holder()
        print(f"[overlay] watching {log_path} for 'Playing Broadcast'")
        threading.Thread(target=watch_console, args=(log_path, holder, args), daemon=True).start()
    else:
        holder = Holder(Session(args))
        holder.session.start()
    server = ThreadingHTTPServer((args.host, args.port), make_handler(holder, assets))
    print(f"[overlay] http://{args.host}:{args.port}/  (views: ?view=board | ticker | hero&hero=<id>)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
