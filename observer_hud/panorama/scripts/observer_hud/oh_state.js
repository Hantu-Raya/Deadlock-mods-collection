// Observer HUD match state ($.OHState): the bar, the aliases, the status column and the editor all
// read the state through normalize, so a value the editor accepts is the value the bar shows.
// State: { v: 1, style ("names" | "desk"), event, stage, bestOf (1|3|5|7), banCount (2|3),
//          amber/sapphire: { name, tag, logo: { url }, series, bans: [heroId, heroId, heroId] },
//          org: { name, logo: { url } }, info: { title, value, caption }, graph: { show, every, size, x, y },
//          logo: { shape, size, gap, show },
//          cues: { bridge, urn, rift, mid }, buys,
//          players: { "<Steam account>": { a: alias, n: last seen in-game name } },
//          legacy: { "<in-game name>": "<alias>" }, pending: { "<in-game name>": "<alias>" },
//          dev: { debuffs, debuffPollMs, logStatus } }
// style picks the look: "names" (Base Game+ Names) or "desk" (Night Desk, default since 0.3.3). org is the
// organiser wordmark or logo in the centre; info is Night Desk's optional card (no title: hidden);
// graph.show is how long Night Desk's soul lead graph shows at each mark (s; 0 off, -1 always);
// graph.every is the mark interval (s: 1, 2, 3, 5 or 10 minutes; default 5:00); size is a percentage
// (GRAPH_LIMITS.size, laid out larger around the graph's top centre) and x/y move it in px from its spot
// under the clock (GRAPH_LIMITS; [min, max, step]).
// logo is the team logo (design 16): shape circle or square (square default since 0.3.3), size in px
// (LOGO_LIMITS; past 30 px each team's stock cards move outward by size - 30), gap in px between the logo's
// tab and the team name; show false hides the team logos and monograms on both looks (Night Desk then has
// no logo tabs: the centre plate and the names close up; user 2026-12-03).
// cues: when each objective timer shows: the seconds before a spawn (15, 30, 60, 120; default 30),
// 0 off, -1 always. The rift is only 0 or -1 (the game warns 20 s ahead and never earlier).
// buys: seconds a purchase notice shows on the buyer's top-bar card (BUYS_SHOW; 0 off).
// Every field falls back on its own to the default when missing or invalid; text that is too long is
// rejected, never truncated. series runs from 0 to the wins bestOf needs. bans hold CitadelHeroImage
// hero IDs (0 = empty): always BAN_SLOTS (3), of which banCount (2 or 3) show on the bar, the editor and
// the lobby; a slot past banCount is kept, so switching back to 3 brings it back (a save or code from
// before the third ban gets an empty third slot and banCount 2).
// Aliases (v2): players are keyed by Steam account (at most 24); legacy holds the
// v1 name-keyed aliases (a raw "aliases" key of an older save or code lands there; they still apply by name
// and one click binds each to an account); pending are aliases typed before the card's account was known
// (by name, this session only: never saved, never shared).
// Share codes: OHC1.<fnv1a of the JSON>.<base64url JSON> with JSON { s: 1, state }.
(() => {
  "use strict";

  const TEAMS = ["amber", "sapphire"];
  // The stock top-bar teams, fixed by game team: TeamFriendly is Amber (team 2), TeamEnemy is Sapphire
  // (team 3). key: the state key; panelId: the stock team panel; rowClass: the shop purchase row's class
  // for that buyer's team; own/other: the status column's colour for a status from that team / the other.
  // One table for the host, the column and the purchase notices (explicit keys for Closure).
  const TEAM_PANELS = Object.freeze([
    Object.freeze({ key: "amber", panelId: "TeamFriendly", rowClass: "isTeam1Purchase", own: "OHByAmber", other: "OHBySapphire" }),
    Object.freeze({ key: "sapphire", panelId: "TeamEnemy", rowClass: "isTeam2Purchase", own: "OHBySapphire", other: "OHByAmber" })
  ]);
  const LIMITS = { event: 40, stage: 28, name: 28, tag: 4, alias: 24, gameName: 32, org: 24, infoTitle: 24, infoValue: 16, infoCaption: 32 };
  const STYLES = ["names", "desk"];
  const GRAPH_SHOW = [0, 15, 30, 60, -1];
  const GRAPH_EVERY = [60, 120, 180, 300, 600];
  const GRAPH_LIMITS = { size: [70, 150, 10], x: [-600, 600, 10], y: [-40, 300, 5] };
  // Night Desk team logo (design 16): circle or square, size in px, gap in px between its tab and the name.
  const LOGO_SHAPES = ["circle", "square"];
  const LOGO_LIMITS = { size: [24, 50, 2], gap: [4, 48, 2] };
  // A whole number on the field's step inside its limits, else null.
  const onStep = (value, limits) => {
    const [min, max, step] = limits;
    return Number.isInteger(value) && value >= min && value <= max && (value - min) % step === 0 ? value : null;
  };
  const graphStep = (value, key) => onStep(value, GRAPH_LIMITS[key]);
  const logoStep = (value, key) => onStep(value, LOGO_LIMITS[key]);
  const CUE_SHOW = [0, 15, 30, 60, 120, -1];
  const RIFT_SHOW = [0, -1];
  const BEST_OF = [1, 3, 5, 7];
  // Ban slots stored per team; banCount (BAN_COUNTS) is how many show. The default keeps 2 (0.3.0).
  const BAN_SLOTS = 3;
  const BAN_COUNTS = [2, 3];
  const MAX_ALIASES = 24;
  const MAX_URL = 512;
  const MAX_HERO_ID = 1000;
  const DEBUFF_POLL_STEPS = [100, 250, 500, 1000, 2000];
  // Purchase notices: seconds each shows on the buyer's card (0 off); DLF showed 5.
  const BUYS_SHOW = [0, 3, 5, 8, 15];
  // A team name cleared to nothing shows the side's own name.
  const DEFAULT_NAMES = { amber: "AMBER", sapphire: "SAPPHIRE" };
  // The editor's boxes start filled with sample values (user 2026-10-22: real text, not only hints);
  // they show on the top bar until edited, and RESET returns to them. Logo URLs and aliases start empty.
  const DEFAULTS = Object.freeze({
    v: 1, style: "desk", event: "Community Cup Season 2", stage: "Grand Final", bestOf: 3, banCount: 2,
    amber: { name: "Night Owls", tag: "NOW", logo: { url: "" }, series: 0, bans: [0, 0, 0] },
    sapphire: { name: "Brass Saints", tag: "BRS", logo: { url: "" }, series: 0, bans: [0, 0, 0] },
    org: { name: "Community Cup", logo: { url: "" } },
    info: { title: "Prize pool", value: "$2,130", caption: "Donate to increase" },
    graph: { show: 30, every: 300, size: 100, x: 0, y: 0 },
    logo: { shape: "square", size: 30, gap: 12, show: true },
    cues: { bridge: 30, urn: 30, rift: -1, mid: 30 },
    buys: 5,
    players: {}, legacy: {}, pending: {},
    dev: { debuffs: true, debuffPollMs: 250, logStatus: false }
  });

  const clone = (value) => JSON.parse(JSON.stringify(value));
  const winsNeeded = (bestOf) => Math.floor(bestOf / 2) + 1;

  // The game and first-to captions. An org variant translates them (orgs/<org>/org.json "captions";
  // apply-org.py replaces these two literals). {n} is the number; "one|many" picks the form by it.
  const CAPTIONS = { game: "GAME {n}", first: "FIRST TO {n}" };
  const caption = (kind, n) => {
    const forms = CAPTIONS[kind].split("|");
    return forms[n === 1 ? 0 : forms.length - 1].replace("{n}", String(n));
  };

  // Control characters count as whitespace and a lone surrogate half becomes U+FFFD: neither draws, and
  // each would cost 6 characters in a share code's JSON (so the longest legal setup still fits one code).
  const CONTROLS = /[\x00-\x1f\x7f-\x9f]/g;
  const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
  // Collapses whitespace; null when not a string or longer than max (rejected, not cut).
  function cleanText(value, max) {
    if (typeof value !== "string") return null;
    const text = value.replace(CONTROLS, " ").replace(LONE_SURROGATE, (m, before) => (before === undefined ? "" : before) + "\uFFFD")
      .replace(/\s+/g, " ").trim();
    return text.length <= max ? text : null;
  }

  const HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?::\d{1,5})?$/i;
  // "" (no logo), an absolute http(s) URL with a plain host, or null when invalid. A URL that is too
  // long or carries credentials, spaces, controls or backslashes is rejected, never truncated.
  function cleanUrl(value) {
    if (typeof value !== "string") return null;
    const url = value.trim();
    if (!url) return "";
    LONE_SURROGATE.lastIndex = 0;
    if (url.length > MAX_URL || /[\x00-\x20\x7f-\x9f\\]/.test(url) || LONE_SURROGATE.test(url)) return null;
    const match = /^https?:\/\/([^/?#]*)([/?#].*)?$/i.exec(url);
    return match && HOST.test(match[1]) ? url : null;
  }

  // The images to try for a logo URL, in order; the editor keeps the URL as typed. The game loads PNG,
  // JPEG, still WebP and GIF; animated WebP draws grey bars while ImageLoaded still fires (DLF ENGINE.md,
  // live 2026-10-16) and video does not load. So image and GIF hosts are asked for the file itself:
  // imgur page and .gifv/.mp4/.webm/.webp links the GIF, then the still image (an id serves its stored
  // image under either extension; user 2026-10-23 "support imgur and more with gifs"); Giphy and Tenor
  // links the GIF (a Tenor page link plus .gif redirects to it); Discord's media proxy and fxtwitter
  // WebP as GIF (DLF's logoSource); Discord CDN emoji, avatars and icons as GIF when animated, else
  // PNG; X's WebP as PNG; GitHub blob pages raw; Dropbox share pages with raw=1. Other URLs load as typed.
  const URL_PARTS = /^(https?:\/\/)([^/?#]+)([^?#]*)(?:\?([^#]*))?(?:#.*)?$/i;
  const imgur = (id) => [`https://i.imgur.com/${id}.gif`, `https://i.imgur.com/${id}.png`];
  const giphy = (id) => [`https://media.giphy.com/media/${id}/giphy.gif`];
  function logoSources(url) {
    const match = typeof url === "string" ? URL_PARTS.exec(url) : null;
    if (!match) return url ? [url] : [];
    const base = match[1] + match[2] + match[3];
    const host = match[2].toLowerCase();
    const path = match[3];
    const params = match[4] ? match[4].split("&").filter((part) => part) : [];
    const withQuery = (start, list) => (list.length ? `${start}?${list.join("&")}` : start);
    const without = (name) => params.filter((part) => part.split("=")[0].toLowerCase() !== name);
    let m = null;
    if (/^(?:www\.|m\.)?imgur\.com$/.test(host) && (m = /^\/([A-Za-z0-9]{5,10})(?:\.[A-Za-z0-9]{3,4})?\/?$/.exec(path))) return imgur(m[1]);
    if (host === "i.imgur.com" && (m = /^\/([A-Za-z0-9]{5,10})\.(?:gifv|mp4|webm|webp)$/i.exec(path))) return imgur(m[1]);
    if (/^(?:www\.)?giphy\.com$/.test(host) && (m = /^\/(?:gifs|stickers|embed)\/(?:[^/]*-)?([A-Za-z0-9]{6,40})\/?$/.exec(path))) return giphy(m[1]);
    if (/^media\d*\.giphy\.com$/.test(host) && (m = /^\/media\/(?:[^/]+\/)?([A-Za-z0-9]{6,40})\/[\w-]+\.(?:webp|mp4)$/i.exec(path))) return giphy(m[1]);
    if (host === "i.giphy.com" && (m = /^\/([A-Za-z0-9]{6,40})\.(?:webp|mp4)$/i.exec(path))) return [`https://i.giphy.com/${m[1]}.gif`];
    // Tenor media keys are an 11-character id plus a 5-character format code; AAAAC is the full GIF.
    if (/^media\d*\.tenor\.com$/.test(host) && (m = /^(\/(?:m\/)?[A-Za-z0-9_-]{11})[A-Za-z0-9_-]{5}(\/[\w-]+)\.(?:gif|webp|mp4)$/.exec(path))) {
      return [`https://${host}${m[1]}AAAAC${m[2]}.gif`];
    }
    if (/^(?:www\.)?tenor\.com$/.test(host) && /^\/(?:[a-z]{2}(?:-[A-Z]{2})?\/)?view\/[\w-]+-\d+$/.test(path)) return [`https://${host}${path}.gif`];
    if (/\.webp$/i.test(path)) {
      if (/^(?:media|images-ext-\d+)\.discordapp\.net$/.test(host)) return [withQuery(base, without("format").concat("format=gif"))];
      if (/^(?:gif\.)?fxtwitter\.com$/.test(host)) return [withQuery(base.replace(/\.webp$/i, ".gif"), params)];
      if (host === "cdn.discordapp.com" && /^\/(?:emojis|avatars|icons)\//.test(path)) {
        const animated = params.some((part) => /^animated=true$/i.test(part)) || /\/a_[^/]*$/.test(path);
        return [withQuery(base.replace(/\.webp$/i, animated ? ".gif" : ".png"), without("animated"))];
      }
      if (host === "pbs.twimg.com") return [withQuery(base.replace(/\.webp$/i, ""), ["format=png"].concat(without("format")))];
    }
    if (host === "pbs.twimg.com" && params.some((part) => /^format=webp$/i.test(part))) {
      return [withQuery(base, params.map((part) => (/^format=webp$/i.test(part) ? "format=png" : part)))];
    }
    if (/^(?:www\.)?github\.com$/.test(host) && (m = /^\/([^/]+)\/([^/]+)\/blob\/(.+)$/.exec(path))) return [`https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}`];
    if (/^(?:www\.)?dropbox\.com$/.test(host) && /^\/(?:s|scl\/fi)\//.test(path)) {
      return [withQuery(base, params.filter((part) => !/^(?:dl|raw)=/i.test(part)).concat("raw=1"))];
    }
    return [url];
  }

  const pick = (value, fallback) => value === null || value === undefined ? fallback : value;
  const cleanInt = (value, min, max) => Number.isInteger(value) && value >= min && value <= max ? value : null;

  // name -> alias maps (legacy and pending): at most MAX_ALIASES; `into` already holds earlier sources.
  function normalizeAliases(raw, into) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return into;
    for (const key of Object.keys(raw)) {
      if (Object.keys(into).length >= MAX_ALIASES) break;
      const name = cleanText(key, LIMITS.gameName);
      const alias = cleanText(raw[key], LIMITS.alias);
      if (!name || !alias) continue;
      into[name] = alias;
    }
    return into;
  }

  // A Steam account id as the text the engine gives (1 to 4294967295, no leading zero); 0 is a bot.
  const isAccount = (key) => typeof key === "string" && /^[1-9]\d{0,9}$/.test(key) && Number(key) <= 4294967295;
  // players: account -> { a: alias, n: the in-game name last seen }; a bad account or alias is dropped,
  // a last-seen name that is too long is dropped alone.
  function normalizePlayers(raw) {
    const players = {};
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return players;
    let count = 0;
    for (const key of Object.keys(raw)) {
      if (count >= MAX_ALIASES) break;
      const entry = raw[key];
      if (!isAccount(key) || !entry || typeof entry !== "object") continue;
      const alias = cleanText(entry.a, LIMITS.alias);
      if (!alias) continue;
      players[key] = { a: alias, n: cleanText(entry.n, LIMITS.gameName) || "" };
      count++;
    }
    return players;
  }

  function normalize(raw, defaults) {
    const source = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    const base = defaults || DEFAULTS;
    const bestOf = BEST_OF.includes(source.bestOf) ? source.bestOf : base.bestOf;
    const state = {
      v: 1,
      style: STYLES.includes(source.style) ? source.style : base.style,
      event: pick(cleanText(source.event, LIMITS.event), base.event),
      stage: pick(cleanText(source.stage, LIMITS.stage), base.stage),
      bestOf,
      banCount: BAN_COUNTS.includes(source.banCount) ? source.banCount : BAN_COUNTS.includes(base.banCount) ? base.banCount : DEFAULTS.banCount
    };
    for (const team of TEAMS) {
      const entry = source[team] && typeof source[team] === "object" ? source[team] : {};
      const fallback = base[team];
      const logo = entry.logo && typeof entry.logo === "object" ? entry.logo : {};
      const bans = [];
      for (let slot = 0; slot < BAN_SLOTS; slot++) {
        // A slot an older (shorter) list lacks is empty; a bad value keeps the fallback's.
        const id = Array.isArray(entry.bans) ? cleanInt(entry.bans[slot], 0, MAX_HERO_ID) : null;
        const missing = Array.isArray(entry.bans) && slot >= entry.bans.length;
        bans.push(pick(id, missing ? 0 : fallback.bans[slot] || 0));
      }
      // A hero is banned once: a repeat of an earlier slot is dropped.
      for (let slot = 1; slot < BAN_SLOTS; slot++) if (bans[slot] && bans.indexOf(bans[slot]) < slot) bans[slot] = 0;
      const series = pick(cleanInt(entry.series, 0, winsNeeded(bestOf)), Math.min(fallback.series, winsNeeded(bestOf)));
      state[team] = {
        name: cleanText(entry.name, LIMITS.name) || (entry.name === "" ? DEFAULT_NAMES[team] : fallback.name),
        tag: pick(cleanText(entry.tag, LIMITS.tag), fallback.tag).toUpperCase(),
        logo: { url: pick(cleanUrl(logo.url), fallback.logo.url) },
        series,
        bans
      };
    }
    // A hero banned by both teams keeps only the Amber ban.
    state.sapphire.bans = state.sapphire.bans.map((id) => id && state.amber.bans.includes(id) ? 0 : id);
    const org = source.org && typeof source.org === "object" ? source.org : {};
    const orgLogo = org.logo && typeof org.logo === "object" ? org.logo : {};
    state.org = {
      name: pick(cleanText(org.name, LIMITS.org), base.org.name),
      logo: { url: pick(cleanUrl(orgLogo.url), base.org.logo.url) }
    };
    const info = source.info && typeof source.info === "object" ? source.info : {};
    state.info = {
      title: pick(cleanText(info.title, LIMITS.infoTitle), base.info.title),
      value: pick(cleanText(info.value, LIMITS.infoValue), base.info.value),
      caption: pick(cleanText(info.caption, LIMITS.infoCaption), base.info.caption)
    };
    const graph = source.graph && typeof source.graph === "object" ? source.graph : {};
    state.graph = {
      show: GRAPH_SHOW.includes(graph.show) ? graph.show : base.graph.show,
      every: GRAPH_EVERY.includes(graph.every) ? graph.every : base.graph.every,
      size: pick(graphStep(graph.size, "size"), base.graph.size),
      x: pick(graphStep(graph.x, "x"), base.graph.x),
      y: pick(graphStep(graph.y, "y"), base.graph.y)
    };
    const logo = source.logo && typeof source.logo === "object" ? source.logo : {};
    state.logo = {
      shape: LOGO_SHAPES.includes(logo.shape) ? logo.shape : base.logo.shape,
      size: pick(logoStep(logo.size, "size"), base.logo.size),
      gap: pick(logoStep(logo.gap, "gap"), base.logo.gap),
      show: typeof logo.show === "boolean" ? logo.show : base.logo.show
    };
    const cues = source.cues && typeof source.cues === "object" ? source.cues : {};
    state.cues = {};
    for (const kind of ["bridge", "urn", "rift", "mid"]) {
      const allowed = kind === "rift" ? RIFT_SHOW : CUE_SHOW;
      state.cues[kind] = allowed.includes(cues[kind]) ? cues[kind] : base.cues[kind];
    }
    state.buys = BUYS_SHOW.includes(source.buys) ? source.buys : base.buys;
    state.players = normalizePlayers(source.players);
    state.legacy = normalizeAliases(source.aliases, normalizeAliases(source.legacy, {}));
    state.pending = normalizeAliases(source.pending, {});
    const dev = source.dev && typeof source.dev === "object" ? source.dev : {};
    state.dev = {
      debuffs: typeof dev.debuffs === "boolean" ? dev.debuffs : base.dev.debuffs,
      debuffPollMs: DEBUFF_POLL_STEPS.includes(dev.debuffPollMs) ? dev.debuffPollMs : base.dev.debuffPollMs,
      logStatus: typeof dev.logStatus === "boolean" ? dev.logStatus : base.dev.logStatus
    };
    return state;
  }

  // ---- match cards (plan phase 4) ------------------------------------------------------------------
  // A card names the two teams of one match by the Steam accounts of their players:
  //   { a: [accounts of the Amber side], b: [Sapphire side] (1-6 numbers each, no repeats), t: [[name, tag, logo
  //     URL], [name, tag, logo URL]] (Amber's, Sapphire's), r: [organiser name, logo URL] | 0,
  //     w: 0 | 1 | 2 (the winner: 1 Amber, 2 Sapphire), id: match id text | "", at: seconds (newer wins) }.
  // The HUD sends it to the post-game board as "OHM1:<json>" on ClientUI_FireOutput and to the store page's
  // matches key; the board takes a card that shares at least MATCH_MIN of the match's accounts. Anything
  // else sent on that channel (another mod, a forged message) fails cleanCard: bad names and URLs fall
  // back to "" (the stock name shows), bad shapes and sizes are refused whole.
  const MATCH_MIN = 10;
  const CARD_PREFIX = "OHM1:";
  const MAX_CARD = 2400;
  function cardIds(raw, taken) {
    if (!Array.isArray(raw) || raw.length > 6) return null;
    const out = [];
    for (const value of raw) {
      const key = typeof value === "number" ? String(value) : value;
      if (!isAccount(key) || taken.has(key)) return null;
      taken.add(key);
      out.push(Number(key));
    }
    return out;
  }
  // [name, tag, logo URL] as a card keeps a team: three entries, bad text or URL emptied (the stock one
  // shows); null when it is not a triple.
  function cleanTeam(entry) {
    if (!Array.isArray(entry) || entry.length !== 3) return null;
    return [cleanText(entry[0], LIMITS.name) || "", (cleanText(entry[1], LIMITS.tag) || "").toUpperCase(), cleanUrl(entry[2]) || ""];
  }
  function cleanCard(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const taken = new Set();
    const a = cardIds(raw.a, taken);
    const b = cardIds(raw.b, taken);
    if (!a || !b || a.length + b.length < 2 || !Array.isArray(raw.t) || raw.t.length !== 2) return null;
    const t = [];
    for (const entry of raw.t) {
      const team = cleanTeam(entry);
      if (!team) return null;
      t.push(team);
    }
    let r = 0;
    if (Array.isArray(raw.r) && raw.r.length === 2) {
      const name = cleanText(raw.r[0], LIMITS.org) || "";
      const logo = cleanUrl(raw.r[1]) || "";
      if (name || logo) r = [name, logo];
    }
    const card = {
      a: a, b: b, t: t, r: r, w: raw.w === 1 || raw.w === 2 ? raw.w : 0,
      id: typeof raw.id === "string" && /^\d{1,12}$/.test(raw.id) ? raw.id : "",
      at: Number.isInteger(raw.at) && raw.at >= 0 && raw.at < 4e9 ? raw.at : 0
    };
    return JSON.stringify(card).length <= MAX_CARD ? card : null;
  }
  // The card in a ClientUI_FireOutput message, or null (not ours, too long, not JSON, not a card).
  function decodeHandoff(message) {
    if (typeof message !== "string" || message.length > MAX_CARD + CARD_PREFIX.length || message.slice(0, CARD_PREFIX.length) !== CARD_PREFIX) return null;
    try {
      return cleanCard(JSON.parse(message.slice(CARD_PREFIX.length)));
    } catch (e) {
      return null;
    }
  }
  const encodeHandoff = (card) => CARD_PREFIX + JSON.stringify(card);
  // How many of the wanted accounts (strings) are on one side of a card.
  const sideShared = (ids, wanted) => ids.reduce((n, id) => n + (wanted.has(String(id)) ? 1 : 0), 0);
  const cardShared = (card, wanted) => sideShared(card.a, wanted) + sideShared(card.b, wanted);
  // The best card for these accounts (strings, up to 12): at least MATCH_MIN shared; a card written for
  // this match id first (the newest of them: a later snapshot of the same match), then one without an id
  // (the most shared, then the newest); null when none.
  function pickCard(cards, accounts, id) {
    const wanted = new Set(accounts);
    let best = null;
    let bestRank = -1;
    for (const card of cards) {
      const shared = cardShared(card, wanted);
      if (shared < MATCH_MIN || (card.id && card.id !== id)) continue;
      const rank = card.id ? 3e12 + card.at : 2e12 + shared * 1e10 + card.at;
      if (rank > bestRank) {
        best = card;
        bestRank = rank;
      }
    }
    return best;
  }
  // Which card team is the board's team 1: 0 when the card's Amber side shares more with it, else 1.
  function cardSide(card, team1, team2) {
    const one = new Set(team1);
    const two = new Set(team2);
    return sideShared(card.a, one) + sideShared(card.b, two) >= sideShared(card.a, two) + sideShared(card.b, one) ? 0 : 1;
  }

  // Up to three capitals for a team without a tag ("Night Owls" -> "NO").
  function monogram(team) {
    if (team.tag) return team.tag;
    const words = team.name.split(" ").filter(Boolean);
    const letters = words.length > 1 ? words.map((word) => word.charAt(0)).join("") : team.name.slice(0, 3);
    return letters.slice(0, 3).toUpperCase();
  }

  // FNV-1a over UTF-16 code units, as 8 hex digits.
  function checksum(text) {
    let hash = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619) >>> 0;
    }
    return ("0000000" + hash.toString(16)).slice(-8);
  }

  const SHARE_PREFIX = "OHC1.";
  const SHARE_SCHEMA = 1;
  // Every legal setup fits one code: the longest (every text and link at its limit in 3-byte characters,
  // 24 players and 24 name aliases) is 18961 characters (validator "state: share codes"). The game's text
  // boxes and ClientUI_FireOutput carry codes this long (live 6842, LIVE-VERIFIED.md).
  const MAX_SHARE = 20480;
  const SHARE_TOO_LONG = "This setup is too long for a code. Shorten aliases or logo links, then copy again.";
  const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  function toBase64Url(text) {
    const bytes = encodeURIComponent(text).replace(/%([0-9A-F]{2})/g, (m, hex) => String.fromCharCode(parseInt(hex, 16)));
    let out = "";
    for (let i = 0; i < bytes.length; i += 3) {
      const n = (bytes.charCodeAt(i) << 16) | ((bytes.charCodeAt(i + 1) || 0) << 8) | (bytes.charCodeAt(i + 2) || 0);
      const chars = Math.min(4, bytes.length - i + 1);
      for (let k = 0; k < chars; k++) out += B64.charAt((n >> (18 - 6 * k)) & 63);
    }
    return out;
  }
  function fromBase64Url(text) {
    if (!/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) return null;
    let percent = "";
    for (let i = 0; i < text.length; i += 4) {
      const chunk = text.slice(i, i + 4);
      let n = 0;
      for (let k = 0; k < 4; k++) n = (n << 6) | (k < chunk.length ? B64.indexOf(chunk.charAt(k)) : 0);
      for (let k = 0; k < chunk.length - 1; k++) percent += "%" + ("0" + ((n >> (16 - 8 * k)) & 255).toString(16)).slice(-2);
    }
    try {
      return decodeURIComponent(percent);
    } catch (e) {
      return null;
    }
  }
  // The DEV settings are diagnostics for this PC and the pending aliases belong to this session; neither
  // travels in a code. A setup whose code would pass MAX_SHARE (possible with many long non-Latin aliases
  // and long logo links; real setups are about 2600) gets "" instead of a code its own import rejects.
  function encodeShare(state) {
    const shared = clone(state);
    delete shared.dev;
    delete shared.pending;
    const json = JSON.stringify({ s: SHARE_SCHEMA, state: shared });
    const code = SHARE_PREFIX + checksum(json) + "." + toBase64Url(json);
    return code.length > MAX_SHARE ? "" : code;
  }
  // A decoded code's raw state as this PC's setup: fields it lacks take the defaults, and this PC's DEV
  // settings stay (the editor's SHARE page and the lobby's import, through oh_link.js).
  function importShared(raw, dev) {
    const next = raw && typeof raw === "object" ? clone(raw) : {};
    next.dev = dev;
    return normalize(next, Object.assign(clone(DEFAULTS), { dev: dev }));
  }
  // A hero is banned once: banning it in one slot takes it out of every other (next is a copy being
  // edited; id 0 empties the slot).
  function moveBan(next, team, slot, id) {
    if (id > 0) for (const key of TEAMS) next[key].bans = next[key].bans.map((ban) => ban === id ? 0 : ban);
    next[team].bans[slot] = id;
  }
  // The bans a team shows: its first banCount slots (the bar, the editor and the lobby).
  function shownBans(state, team) {
    const count = BAN_COUNTS.includes(state.banCount) ? state.banCount : DEFAULTS.banCount;
    return state[team].bans.slice(0, count);
  }
  // { kind: "valid", state } | { kind: "unsupported" } (a newer code) | { kind: "corrupt" }; state is raw.
  function decodeShare(raw) {
    const text = typeof raw === "string" ? raw.replace(/\s+/g, "") : "";
    if (text.length > MAX_SHARE || text.slice(0, SHARE_PREFIX.length) !== SHARE_PREFIX) return { kind: "corrupt" };
    const parts = text.slice(SHARE_PREFIX.length).split(".");
    const json = parts.length === 2 ? fromBase64Url(parts[1]) : null;
    if (json === null || checksum(json) !== parts[0]) return { kind: "corrupt" };
    let body = null;
    try { body = JSON.parse(json); } catch (e) { return { kind: "corrupt" }; }
    if (!body || typeof body !== "object") return { kind: "corrupt" };
    if (body.s !== SHARE_SCHEMA) return { kind: Number.isInteger(body.s) && body.s > SHARE_SCHEMA ? "unsupported" : "corrupt" };
    return { kind: "valid", state: body.state };
  }

  // The saved setup record on the store page: "OHS1.<fnv1a32>.<{s:1,state}>", at most RECORD_LIMIT
  // characters (oh_menu.js writes and reads it; pg_board.js reads its aliases). Session aliases (pending)
  // are never saved.
  const RECORD_PREFIX = "OHS1.";
  const RECORD_SCHEMA = 1;
  const RECORD_LIMIT = 8192;
  function encodeRecord(state) {
    const kept = clone(state);
    delete kept.pending;
    const body = JSON.stringify({ s: RECORD_SCHEMA, state: kept });
    return `${RECORD_PREFIX}${checksum(body)}.${body}`;
  }
  // { kind: "valid", state } (state is raw) | { kind: "absent" } | { kind: "newer" } | { kind: "corrupt" }.
  function decodeRecord(record) {
    if (record === null || record === undefined) return { kind: "absent" };
    if (typeof record !== "string" || record.length > RECORD_LIMIT || record.slice(0, 5) !== RECORD_PREFIX ||
        record.charAt(13) !== "." || checksum(record.slice(14)) !== record.slice(5, 13)) return { kind: "corrupt" };
    let body = null;
    try { body = JSON.parse(record.slice(14)); } catch (e) { return { kind: "corrupt" }; }
    if (!body || typeof body !== "object" || !body.state || typeof body.state !== "object") return { kind: "corrupt" };
    if (body.s !== RECORD_SCHEMA) return { kind: Number.isInteger(body.s) && body.s > RECORD_SCHEMA ? "newer" : "corrupt" };
    return { kind: "valid", state: body.state };
  }

  const valid = (panel) => {
    try {
      return !!panel && panel.IsValid();
    } catch (e) {
      return false;
    }
  };

  // A stock clock label ("25:12", "1:02:03" or "-0:15") -> seconds; null when unreadable.
  function parseClock(text) {
    const match = /^\s*(-?)(\d+):(\d{2})(?::(\d{2}))?\s*$/.exec(String(text || ""));
    if (!match) return null;
    const parts = match[4] === undefined ? [0, +match[2], +match[3]] : [+match[2], +match[3], +match[4]];
    const seconds = parts[0] * 3600 + parts[1] * 60 + parts[2];
    return match[1] ? -seconds : seconds;
  }

  // Explicit keys: the Closure externs keep property names written as "key:" or ".key".
  $.OHState = Object.freeze({
    ATTR: "observer_hud_state",
    TEAMS: TEAMS, LIMITS: LIMITS, BEST_OF: BEST_OF, BAN_SLOTS: BAN_SLOTS, BAN_COUNTS: BAN_COUNTS, MAX_HERO_ID: MAX_HERO_ID, MAX_URL: MAX_URL,
    DEBUFF_POLL_STEPS: DEBUFF_POLL_STEPS, BUYS_SHOW: BUYS_SHOW, MAX_SHARE: MAX_SHARE, SHARE_TOO_LONG: SHARE_TOO_LONG, STYLES: STYLES, GRAPH_SHOW: GRAPH_SHOW, GRAPH_EVERY: GRAPH_EVERY, GRAPH_LIMITS: GRAPH_LIMITS, LOGO_SHAPES: LOGO_SHAPES, LOGO_LIMITS: LOGO_LIMITS, CUE_SHOW: CUE_SHOW, RIFT_SHOW: RIFT_SHOW,
    defaults: () => clone(DEFAULTS),
    normalize: normalize, cleanText: cleanText, cleanUrl: cleanUrl, logoSources: logoSources, monogram: monogram, winsNeeded: winsNeeded, caption: caption,
    checksum: checksum, encodeShare: encodeShare, decodeShare: decodeShare, importShared: importShared, moveBan: moveBan, shownBans: shownBans, valid: valid, clone: clone,
    RECORD_LIMIT: RECORD_LIMIT, encodeRecord: encodeRecord, decodeRecord: decodeRecord,
    parseClock: parseClock, TEAM_PANELS: TEAM_PANELS, isAccount: isAccount, MAX_ALIASES: MAX_ALIASES,
    MATCH_MIN: MATCH_MIN, cleanCard: cleanCard, cleanTeam: cleanTeam, decodeHandoff: decodeHandoff, encodeHandoff: encodeHandoff,
    pickCard: pickCard, cardSide: cardSide, cardShared: cardShared
  });
})();
