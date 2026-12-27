const { core, console, event, file, menu, mpv, preferences, sidebar, utils } = iina;

const PLUGIN_ID = "io.github.someconfusednoises.discord-rpc";
const PLUGINS_DIR = utils.resolvePath("~/Library/Application Support/com.colliderli.iina/plugins");
const PLUGIN_DIR_CANDIDATES = [
  `${PLUGINS_DIR}/iina-discord-rpc.iinaplugin-dev`,
  `${PLUGINS_DIR}/${PLUGIN_ID}.iinaplugin-dev`,
  `${PLUGINS_DIR}/${PLUGIN_ID}.iinaplugin`,
  `${PLUGINS_DIR}/${PLUGIN_ID}-2.iinaplugin`,
  `${PLUGINS_DIR}/${PLUGIN_ID}-3.iinaplugin`,
];
const PLUGIN_DIR =
  PLUGIN_DIR_CANDIDATES.find((dir) => {
    try {
      return utils.fileInPath(`${dir}/discord`);
    } catch (_) {
      return false;
    }
  }) || PLUGIN_DIR_CANDIDATES[0];
const BINARY = `${PLUGIN_DIR}/discord`;
const LOCALES_PATH = `${PLUGIN_DIR}/locales.js`;
const WINDOW_ID = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
const WIN_STATE_KEY = `@tmp/win-${WINDOW_ID}.json`;
const WIN_STATE_PATH = utils.resolvePath(WIN_STATE_KEY);
const STATUS_KEY = "@tmp/discord.status";
const BROWSE_STATE_KEY = "@tmp/browse.json";
const JELLYFIN_PLUGIN = `${PLUGINS_DIR}/com.mhajder.iina-jellyfin.iinaplugin`;
const TMP_DIR = WIN_STATE_PATH.replace(/\/[^/]+$/, "");

const DISCORD_CLIENT_ID = "1449523090013818940";
const LARGE_IMAGE_KEY = "iina";
const SMALL_IMAGE_PLAY_KEY = "play";
const SMALL_IMAGE_PAUSE_KEY = "pause";

const PRESETS = {
  clean: {
    detailsTemplate: "{clean_title} - {se}",
    stateTemplate: "{chapter} {track_badges}",
  },
  cinephile: {
    detailsTemplate: "{clean_title} - {se}",
    stateTemplate: "{video_badge} {track_badges}",
  },
  minimal: {
    detailsTemplate: "{clean_title} - {se}",
    stateTemplate: "{video_badge}",
  },
  music: {
    detailsTemplate: "{title}",
    stateTemplate: "{music_badge}",
  },
};

const DEFAULT_PREFS = {
  language: "auto",
  activityType: "auto",
  statusDisplayType: "0",
  preset: "clean",
  detailsTemplate: "{clean_title} - {se}",
  stateTemplate: "{chapter} {track_badges}",
  largeTextTemplate: "IINA {codec} {audio} {bitrate}",
  smallTextTemplate: "{status}",
  playingText: "",
  pausedText: "",
  idleText: "",
  timestampMode: "remaining",
  pauseHideMinutes: "0",
  blacklist: "",
  autoStart: true,
  showWhenPaused: true,
  hideFilenameExtension: true,
  cleanTitleEnabled: true,
  privacyMode: false,
};

const FALLBACK_EN = {
  name: "English",
  playing: "Playing",
  paused: "Paused",
  idle: "Idle",
  watching: "Watching",
  listening: "Listening to",
  playingVerb: "Playing",
  privacyVideo: "Watching a video",
  privacyAudio: "Listening to audio",
  browsing: "Browsing Jellyfin",
  active: "Connected",
  waiting: "Waiting for Discord…",
  stopped: "Stopped",
  start: "Start Rich Presence",
  stop: "Stop Rich Presence",
  noMedia: "No media loaded",
  shortcut: "Shortcut: Shift + D",
  osdStarted: "Discord Rich Presence: Started",
  osdStopped: "Discord Rich Presence: Stopped",
  osdPrivacyOn: "Discord RPC: Privacy Mode On",
  osdPrivacyOff: "Discord RPC: Privacy Mode Off",
  menuToggle: "Toggle Discord Rich Presence",
  menuPrivacy: "Toggle Privacy Mode",
  menuSidebar: "Show Discord Sidebar",
  menuPreset: "Style Preset",
  menuActivity: "Activity Type",
  menuTimestamp: "Timestamp",
};

function loadLocales() {
  try {
    const raw = file.read(LOCALES_PATH);
    if (raw) {
      const startIdx = raw.indexOf("{");
      const endIdx = raw.lastIndexOf("}");
      if (startIdx >= 0 && endIdx > startIdx) {
        return JSON.parse(raw.slice(startIdx, endIdx + 1));
      }
    }
  } catch (err) {
    console.error("Failed to load locales.js: " + err);
  }
  return { en: FALLBACK_EN };
}

const LOCALES = loadLocales();
let detectedAppLang = "en";
let running = false;
let browsingEnabled = Boolean(getPref("autoStart", true));
let connectionStatus = "stopped"; // "stopped" | "waiting" | "connected"
let pausedSince = null;
let timerId = null;
let sidebarReady = false;
let sidebarLoaded = false;
let lastSnapshotStr = "";
let lastPreview = {
  details: "",
  state: "",
  activityType: 3,
  elapsedSec: 0,
  durationSec: 0,
  paused: false,
  hasMedia: false,
};

function normalizeLangTag(tag) {
  if (!tag) return "en";
  const cleaned = String(tag).trim().replace(/^["']|["'],?$/g, "");
  if (!cleaned) return "en";
  if (LOCALES[cleaned]) return cleaned;
  const lower = cleaned.toLowerCase();
  if (lower.startsWith("zh-hans") || lower === "zh-cn" || lower === "zh-sg") {
    return LOCALES["zh-Hans"] ? "zh-Hans" : "en";
  }
  const base = lower.split(/[-_]/)[0];
  return LOCALES[base] ? base : "en";
}

function parseFirstAppleLanguage(stdout) {
  if (!stdout) return "";
  const match = stdout.match(/"([^"]+)"/) || stdout.match(/^\s*([A-Za-z]{2,3}(?:-[A-Za-z0-9]+)*)/m);
  return match ? match[1] : "";
}

async function detectAppLanguage() {
  try {
    const appRes = await utils.exec("/usr/bin/defaults", ["read", "com.colliderli.iina", "AppleLanguages"]);
    const appTag = parseFirstAppleLanguage(appRes.stdout);
    if (appTag) {
      detectedAppLang = normalizeLangTag(appTag);
      return;
    }
  } catch (_) {}
  try {
    const sysRes = await utils.exec("/usr/bin/defaults", ["read", "-g", "AppleLanguages"]);
    const sysTag = parseFirstAppleLanguage(sysRes.stdout);
    if (sysTag) {
      detectedAppLang = normalizeLangTag(sysTag);
      return;
    }
  } catch (_) {}
  detectedAppLang = "en";
}

function getPref(key, fallback) {
  const val = preferences.get(key);
  if (val === undefined || val === null) {
    return fallback !== undefined ? fallback : DEFAULT_PREFS[key];
  }
  return val;
}

function getAllPrefs() {
  const out = {};
  Object.keys(DEFAULT_PREFS).forEach((key) => {
    out[key] = getPref(key, DEFAULT_PREFS[key]);
  });
  const activePreset = PRESETS[String(out.preset || "")];
  if (activePreset) {
    out.detailsTemplate = activePreset.detailsTemplate;
    out.stateTemplate = activePreset.stateTemplate;
  }
  return out;
}

function getActiveLang() {
  const prefLang = String(getPref("language", "auto") || "auto");
  if (prefLang === "auto") return detectedAppLang;
  return LOCALES[prefLang] ? prefLang : "en";
}

function getStrings() {
  const lang = getActiveLang();
  return Object.assign({}, FALLBACK_EN, LOCALES.en || {}, LOCALES[lang] || {});
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "";
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => (n < 10 ? "0" + n : String(n));
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function formatResolution(width, height) {
  const w = Number.isFinite(width) && width > 0 ? Math.round(width) : 0;
  const h = Number.isFinite(height) && height > 0 ? Math.round(height) : 0;
  if (!w && !h) return "";
  if (w >= 7600 || h >= 4300) return "8K";
  if (w >= 3800 || h >= 2100) return "4K";
  if (w >= 2520 || h >= 1420) return "1440p";
  if (w >= 1900 || (h >= 1060 && h <= 1100)) return "1080p";
  if (w >= 1260 && w <= 1300 && h <= 720) return "720p";
  return h ? `${h}p` : "";
}

function formatCodec(rawCodec) {
  if (!rawCodec) return "";
  const map = {
    hevc: "HEVC",
    h264: "H.264",
    av1: "AV1",
    vp9: "VP9",
    mpeg4: "MPEG-4",
    prores: "ProRes",
  };
  const key = String(rawCodec).toLowerCase();
  return map[key] || String(rawCodec).toUpperCase();
}

function formatLangCode(raw) {
  if (!raw) return "";
  const map = {
    jpn: "JP",
    ja: "JP",
    eng: "EN",
    en: "EN",
    ron: "RO",
    rum: "RO",
    ro: "RO",
    deu: "DE",
    ger: "DE",
    de: "DE",
    fra: "FR",
    fre: "FR",
    fr: "FR",
    spa: "ES",
    es: "ES",
    ita: "IT",
    it: "IT",
    por: "PT",
    pt: "PT",
    kor: "KO",
    ko: "KO",
    zho: "ZH",
    chi: "ZH",
    zh: "ZH",
    und: "",
  };
  const key = String(raw).trim().toLowerCase().split(/[-_]/)[0];
  if (key in map) return map[key];
  return key.length <= 3 ? key.toUpperCase() : "";
}

function formatFps(fps) {
  if (!Number.isFinite(fps) || fps <= 0) return "";
  const rounded = Math.round(fps);
  return `${rounded}fps`;
}

function formatBitrate(bps) {
  if (!Number.isFinite(bps) || bps <= 0) return "";
  if (bps >= 1000000) return `${(bps / 1000000).toFixed(1)} Mbps`;
  if (bps >= 1000) return `${Math.round(bps / 1000)} kbps`;
  return "";
}

function detectHDR(rawFilename) {
  const gamma = (mpv.getString("video-params/gamma") || "").toLowerCase();
  const primaries = (mpv.getString("video-params/primaries") || "").toLowerCase();
  const name = String(rawFilename || "");
  if (/\b(dv|dovi|dolby[ ._-]?vision)\b/i.test(name)) return "DV";
  if (gamma === "pq" || gamma === "hlg" || primaries === "bt.2020" || /\bhdr(10\+?)?\b/i.test(name)) {
    return /\bhdr10\+/i.test(name) ? "HDR10+" : "HDR";
  }
  return "";
}

function detectAudio(rawFilename) {
  const codec = (mpv.getString("audio-codec-name") || "").toLowerCase();
  const channels = mpv.getNumber("audio-params/channel-count");
  const name = String(rawFilename || "");
  if (/\batmos\b/i.test(name)) return "Atmos";
  if (Number.isFinite(channels) && channels >= 8) return "7.1";
  if (Number.isFinite(channels) && channels >= 6) return "5.1";
  const map = {
    flac: "FLAC",
    alac: "ALAC",
    opus: "Opus",
    aac: "AAC",
    mp3: "MP3",
    eac3: "DD+",
    ac3: "AC3",
    dts: "DTS",
    truehd: "TrueHD",
  };
  return map[codec] || (codec ? codec.toUpperCase() : "");
}

function isBlacklisted(rawPath, rawFilename) {
  const raw = String(getPref("blacklist", "") || "").trim();
  if (!raw) return false;
  const hay = `${rawPath || ""} ${rawFilename || ""}`.toLowerCase();
  if (!hay.trim()) return false;
  const rules = raw
    .split(/[,\n]+/)
    .map((r) => r.trim().toLowerCase())
    .filter(Boolean);
  return rules.some((rule) => hay.includes(rule));
}

function parseMediaName(rawName, isAudioOnly) {
  let s = String(rawName || "").trim();
  if (!s) {
    return { cleanTitle: "", searchTitle: "", year: "", season: "", episode: "", se: "", isSeries: false };
  }
  const rawBase = s
    .replace(/\.(mkv|mp4|mov|avi|m4v|webm|ts|m2ts|mp3|flac|m4a|wav|ogg|opus|alac|ape|dsf)$/i, "")
    .trim() || s;
  if (/%[0-9A-Fa-f]{2}/.test(s)) {
    try {
      s = decodeURIComponent(s);
    } catch (_) {}
  }
  s = s
    .replace(/（/g, "(")
    .replace(/）/g, ")")
    .replace(/［/g, "[")
    .replace(/］/g, "]")
    .replace(/[－]/g, "-")
    .replace(/⭐\uFE0F?/g, " ")
    .replace(/\u3000/g, " ")
    .replace(/\.(mkv|mp4|mov|avi|m4v|webm|ts|m2ts|mp3|flac|m4a|wav|ogg|opus|alac|ape|dsf)$/i, "")
    .replace(/^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:org|com|net|io|to|ro|me|tv|cc|mx|si|se|ru|info|biz|xyz|ws|su|li)\s*[-–—:|]+\s*/i, "");
  if (isAudioOnly) {
    s = s.replace(/^(?:\d{1,2}-)?\d{1,2}\s*[.-]\s+(?=\S)/, "");
  }
  let year = "";
  const bracketYear = s.match(/[(\[]((?:19|20)\d{2})[)\]]/);
  if (bracketYear) {
    year = bracketYear[1];
  }

  let season = "";
  let episode = "";
  let se = "";
  let isSeries = false;

  const HARD_TECH_RE =
    /(?:^|[\s._+/-]+)(2160p|1080[pi]|720p|480p|360p|4k(?:[_ -]?(?:sdr|hdr\d*\+?))?|uhd|uhdbdrip|bd-?remux|\d{3,4}x\d{3,4}|web[-._ ]?dl|web[-._ ]?rip|web(?=[-._ ]+(?:h\.?26[45]|x26[45]|hevc|avc|av1|aac|ac3|ddp|eac3)|-[a-z0-9]+$)|bluray|blu-ray|bdrip|brrip|hdrip|hdts|hdcam|camrip|telesync|remux|dvdrip|dvdscr|dvd(?=[-._ ]+(?:x26[45]|h\.?26[45]|hevc|xvid|aac|ac3))|hdtv|pdtv|amzn|atvp|dsnp|hmax|hulu|pcok|pmtp|bcore|bili|bilibili|adn|truefrench|vostfr|subfrench|subita|subesp|rosub(?:bed)?|subro|dublat[-._ ]+in[-._ ]+romana|dublat[-._ ]+ro|english[-._ ]+hardcoded[-._ ]+subs?|hardcoded[-._ ]+subs?|dual[-._ ]?audio|multi[-._ ]?subs?|x264|x265|h\.?264|h\.?265|hevc|avc|av1|xvid|divx|ddp?a?\+?\d(?:\.\d)?|atmos|truehd|dts(?:-hd)?|aac\d*(?:\.\d+)?|flac(?:x\d+)?|alac|mp3|wav|dsd|dsf|m4a|ac3|eac3|\d{2,3}[-._ ]?kbps|320k|lossless|hi-?res|24-?bit|16-?bit|\d{2,3}(?:\.\d)?[-._ ]?khz|hdr10?(?:plus|\+)?|dovi|sdr|10-?bit|8-?bit|hi10p?|repack|mixed(?=[-._ ]+(?:x26[45]|h\.?26[45]|hevc|avc))|(?:mp4|mkv|avi)(?=\s*$|[-._ ]+(?:x26[45]|h\.?26[45]|hevc|aac|ac3|1080p|720p|480p))|\d+(?:\.\d+)?fps)\b/i;

  const SOFT_TAIL_RE =
    /(?:^|[\s._-]+)(?:nf|cr|bd|ov|vf2?|dv|opus|raws?|dual|multi|proper|hybrid|imax|remastered|extended|unrated|uncensored|dubbed|subbed|batch|complete|oav|ova|mp4|mkv|avi|web|dvd|mixed)\s*$/i;

  const withoutCjkPrefix = s
    .replace(/【[^】]*】/g, " ")
    .replace(/★[^★]*★/g, " ")
    .trim();

  const leadingBracketMatch = withoutCjkPrefix.match(/^\[([^\]]+)\]/);
  let stripped = withoutCjkPrefix
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\{[^})]*[})]/g, " ");
  const leadingNumParen = stripped.match(/^\s*(\(\d{1,3}\))(?=[\s._]+[A-Za-z])/);
  if (leadingNumParen) {
    stripped = stripped.replace(/^\s*\((\d{1,3})\)/, "\u0001$1\u0002");
  }
  for (let i = 0; i < 3 && /\([^()]*\)/.test(stripped); i++) {
    stripped = stripped.replace(/\([^()]*\)/g, " ");
  }
  stripped = stripped
    .replace(/\u0001(\d{1,3})\u0002/g, "($1)")
    .replace(/\([^)]*(?:2160p|1080[pi]|720p|480p|4k|web|bluray|bdrip|dvd|x26[45]|h\.?26[45]|hevc|avc|10-?bit|aac|ac3|eac3|mixed)[^)]*$/i, " ")
    .replace(/^(?:\s*[-:|–—]+)+\s*/, "")
    .replace(/(?:\s*[-:|–—]+)+\s*$/g, "")
    .trim();

  const preTechCheck = stripped.search(HARD_TECH_RE);
  const preTechPart = (preTechCheck > 0 ? stripped.slice(0, preTechCheck) : stripped)
    .replace(/[._-]+/g, " ")
    .trim();
  if (
    leadingBracketMatch &&
    !HARD_TECH_RE.test(" " + leadingBracketMatch[1]) &&
    /^(?:(?:19|20)\d{2}|\d{1,2}(?:\s+(?:19|20)\d{2})?)$/.test(preTechPart)
  ) {
    stripped = `[${leadingBracketMatch[1]}] ${stripped}`.trim();
  }

  if (!stripped || stripped.length < 2) {
    const brackets = Array.from(withoutCjkPrefix.matchAll(/\[([^\]]+)\]/g)).map((m) => m[1].trim());
    const metaRe =
      /^(?:2160p|1080[pi]|720p|480p|4k(?:[_ -]?(?:sdr|hdr\d*\+?))?|uhd|uhdbdrip|bd-?remux|hevc|avc|av1|x264|x265|10-?bit|8-?bit|hi10p?|web-?rip|web-?dl|bdrip|remux|aac|ac3|flac(?:x\d+)?|opus|mkv|mp4|pgs|sdr|hdr\d*\+?|gb|big5|chs|cht|jpn|eng|end|batch|国漫|简繁.*|繁日.*|简日.*|(?:19|20)\d{2})$/i;
    const candidates = [];
    for (let i = 0; i < brackets.length; i++) {
      const b = brackets[i];
      if (!b || metaRe.test(b) || HARD_TECH_RE.test(" " + b)) continue;
      const cjkEp = b.match(/^第?(\d{1,4})[集话話]?$/) || b.match(/^第(\d{1,4})[集话話]\b/);
      if (cjkEp) {
        episode = `E${cjkEp[1].padStart(2, "0")}`;
        se = episode;
        isSeries = true;
        continue;
      }
      if (/^\d{2,3}-\d{2,3}/.test(b)) {
        isSeries = true;
        continue;
      }
      if (i === 0 && brackets.length > 2 && /team|raws|sub|字幕/i.test(b)) continue;
      candidates.push(b);
    }
    const latinCand = candidates.find((c) => /[A-Za-z]{3,}/.test(c));
    stripped = latinCand || candidates[0] || stripped;
  }

  s = stripped
    .replace(/(^|[^\dA-Za-z])(\d{1,2})_(\d{1,2})(?=$|[^\dA-Za-z])/g, "$1$2/$3")
    .replace(/_+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();

  if (/\s+\|\s+/.test(s)) {
    s = s.split(/\s+\|\s+/)[0].trim();
  }
  if (/\s*\/\s*/.test(s) && /[^\x00-\x7F]/.test(s) && !/「[^」]*\/[^」]*」/.test(s)) {
    const parts = s.split(/\s*\/\s*/).map((p) => p.trim()).filter(Boolean);
    const latin = parts.find((p) => /[A-Za-z]{3,}/.test(p));
    s = latin || parts[0];
  }

  const formatEpNum = (numStr) => {
    const parts = String(numStr).split(".");
    return parts.length === 2 ? `${parts[0].padStart(2, "0")}.${parts[1]}` : parts[0].padStart(2, "0");
  };

  let hadHardTech = false;
  const seMatch =
    s.match(/\bS(\d{1,2})[.\s-]?E(\d{1,3}(?:\.\d)?)(?:[-–]E?(\d{2,3})|[.\s]?E(\d{1,3}))?\b/i) ||
    s.match(/\b(\d{1,2})x(\d{2,3})\b/i);
  if (seMatch) {
    const sNum = seMatch[1].padStart(2, "0");
    const eNum = formatEpNum(seMatch[2]);
    const eEnd = seMatch[3] || seMatch[4];
    season = `S${sNum}`;
    episode = eEnd ? `E${eNum}-E${formatEpNum(eEnd)}` : `E${eNum}`;
    se = `${season}${episode}`;
    isSeries = true;
    s = s.slice(0, seMatch.index);
  } else {
    const dateEp = s.match(/(?:^|[\s._-])((?:19|20)\d{2})[._ -](0[1-9]|1[0-2])[._ -](0[1-9]|[12]\d|3[01])(?=[\s._-]|$)/);
    if (dateEp && dateEp.index > 0) {
      se = `${dateEp[1]}-${dateEp[2]}-${dateEp[3]}`;
      isSeries = true;
      s = s.slice(0, dateEp.index);
    } else {
      const cjkInlineEp = s.match(/\s*第(\d{1,4})[集话話]/);
      if (cjkInlineEp && cjkInlineEp.index > 0) {
        episode = `E${formatEpNum(cjkInlineEp[1])}`;
        se = episode;
        isSeries = true;
        s = s.slice(0, cjkInlineEp.index);
      } else {
        const epMatch = s.match(
          /(?:\s+-\s+(?:ep?\.?\s*)?|[\s._]+(?:ep\.?|episode|#)\s*|[\s._]+e)(\d{1,4}(?:\.\d)?)(?:v\d+)?(?=\s*$|\s+-\s+|[\s._]+(?:2160p|1080[pi]|720p|480p|4k|x264|x265|h\.?26[45]|hevc|avc|av1|web|bd|bluray|hdtv|nf|amzn|atvp|dsnp|10-?bit|aac|ddp|flac|opus|dual|sub|rosub|vostfr|multi|uncensored|\d+(?:\.\d+)?fps))/i
        );
        const epNumVal = epMatch ? Number(epMatch[1]) : NaN;
        if (epMatch && epMatch.index > 0 && !(epNumVal >= 1900 && epNumVal <= 2099)) {
          const eNum = formatEpNum(epMatch[1]);
          episode = `E${eNum}`;
          isSeries = true;
          s = s.slice(0, epMatch.index);
          const trailingS = s.match(/[\s._-]+S(\d{1,2})\s*$/i);
          if (trailingS && trailingS.index > 0) {
            season = `S${trailingS[1].padStart(2, "0")}`;
            se = `${season}${episode}`;
            s = s.slice(0, trailingS.index);
          } else {
            se = episode;
          }
        } else {
          const seasonRange = s.match(
            /(?:[\s._-]+-\s*|[\s._-]+)(?:Season[\s._-]*(\d{1,2})(?:[\s._-]*(?:[-–]|to)[\s._-]*(\d{1,2}))?[\s._-]+)?S(\d{1,2})(?:[\s._-]*(?:[-–]|to)[\s._-]*S?(\d{1,2}))?(?=\s*$|\s*\+|[\s._-]+(?:2160p|1080[pi]|720p|480p|4k|web|bd|bluray|dvd|hdtv|x264|x265|h\.?26[45]|hevc|10-?bit|batch|complete|vf|vostfr|subfrench|uncensored|multi|mixed|br|mp4|mkv))/i
          );
          if (seasonRange && seasonRange.index > 0) {
            const sStart = seasonRange[3].padStart(2, "0");
            const sEnd = seasonRange[4] ? seasonRange[4].padStart(2, "0") : "";
            season = `S${sStart}`;
            se = sEnd ? `S${sStart}-S${sEnd}` : season;
            isSeries = true;
            s = s.slice(0, seasonRange.index);
          } else {
            const textSeasonRange = s.match(
              /(?:[\s._-]+-\s*|[\s._-]+)Season[\s._-]*(\d{1,2})[\s._-]*(?:[-–]|to)[\s._-]*(\d{1,2})(?=\s*$|[\s._-]+(?:complete|batch|mp4|mkv|x26[45]|1080p|720p|480p|web|bluray|dvd|-))/i
            );
            if (textSeasonRange && textSeasonRange.index > 0) {
              season = `S${textSeasonRange[1].padStart(2, "0")}`;
              se = `${season}-S${textSeasonRange[2].padStart(2, "0")}`;
              isSeries = true;
              s = s.slice(0, textSeasonRange.index);
            }
          }
        }
      }
    }
  }

  const techCut = s.search(HARD_TECH_RE);
  if (techCut > 0) {
    hadHardTech = true;
    s = s.slice(0, techCut);
  }

  let cutAtYear = false;
  if (!year) {
    const yearMatches = Array.from(s.matchAll(/(?:^|[\s._-])((?:19|20)\d{2})(?=[\s._-]|$)/g)).filter(
      (m) =>
        !(m.index >= 4 && /(?:19|20)\d{2}-$/.test(s.slice(0, m.index + 1))) &&
        !/^-(?:19|20)\d{2}\b/.test(s.slice(m.index + m[0].length))
    );
    const lastYear = yearMatches.length ? yearMatches[yearMatches.length - 1] : null;
    if (lastYear && lastYear.index > 0) {
      year = lastYear[1];
      s = s.slice(0, lastYear.index);
      cutAtYear = true;
    }
  }

  if (hadHardTech && !cutAtYear) {
    for (let i = 0; i < 3; i++) {
      const next = s.replace(SOFT_TAIL_RE, "").trim();
      if (!next || next === s) break;
      s = next;
    }
  }

  s = s
    .replace(/(\d)\.(\d)/g, "$1\u0000$2")
    .replace(/\.+/g, " ")
    .replace(/\u0000/g, ".")
    .replace(/\s+(?:JAPANESE|CHINESE|KOREAN|FRENCH|SPANISH|ITALIAN|GERMAN|RUSSIAN|HINDI|ROMANIAN)$/, "")
    .replace(/^(?:\s*[-:|–—]+)+\s*/, "")
    .replace(/(?:\s*[-:|–—]+)+\s*$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();

  const epRangeTail = s.match(/\s+(\d{1,3})-(\d{1,3})(?:\s+(?:complete|batch|end))?$/i);
  if (epRangeTail && epRangeTail.index > 0 && Number(epRangeTail[2]) > Number(epRangeTail[1])) {
    isSeries = true;
    s = s.slice(0, epRangeTail.index).trim();
  }

  // Fallback to the raw filename (without extension) if parsing couldn't extract a real title
  if (!s || !/[\p{L}\p{N}]/u.test(s)) {
    return { cleanTitle: rawBase, searchTitle: rawBase, year: "", season: "", episode: "", se: "", isSeries: false };
  }

  let searchTitle = s;
  const seasonTextMatch = searchTitle.match(/\s+(?:season\s*\d+|\d+(?:st|nd|rd|th)\s+season)\s*$/i);
  if (seasonTextMatch) {
    isSeries = true;
    searchTitle = searchTitle.slice(0, seasonTextMatch.index).trim() || searchTitle;
  }

  const displayBase = s;
  const cleanTitle = year && !isSeries ? `${displayBase} (${year})` : displayBase;
  return { cleanTitle, searchTitle, year, season, episode, se, isSeries };
}

function renderTemplate(template, vars) {
  if (!template) return "";
  let out = String(template).replace(/\{([a-zA-Z0-9_]+)\}/g, (_, key) => {
    const val = vars[key];
    return val === undefined || val === null ? "" : String(val);
  });
  out = out
    .replace(/\[\s*[•·|│—/]\s*/g, "[")
    .replace(/\s*[•·|│—/]\s*\]/g, "]")
    .replace(/\(\s*[•·|│—/]\s*/g, "(")
    .replace(/\s*[•·|│—/]\s*\)/g, ")")
    .replace(/\(\s*\)/g, "")
    .replace(/\[\s*\]/g, "")
    .replace(/(\s*[•·|│—/]\s*)+/g, (m) => {
      const sepMatch = m.match(/[•·|│—/]/);
      return sepMatch ? ` ${sepMatch[0]} ` : " ";
    })
    .replace(/^\s*[•·|│—/]\s*|\s*[•·|│—/]\s*$/g, "")
    .replace(/ +-\s*(?=$)/g, "")
    .replace(/^\s*- +/g, "")
    .replace(/\u2002{2,}/g, "\u2002")
    .replace(/ {2,}/g, " ")
    .replace(/^[\s\u2002]+|[\s\u2002]+$/g, "");
  return out;
}

// Jellyfin/Emby put the access token in the stream URL's query: never show or store it.
function hideToken(name) {
  return /[?&](?:api[_-]?key|x-emby-token)=/i.test(name) ? name.replace(/\?.*$/, "") : name;
}

// Titles set by the Jellyfin plugin: "Series S01E02 - Episode" or "Movie (2010)".
function parseForcedTitle(title) {
  const ep = title.match(/^(.+?) (S\d{2,})(E\d{2,}) - /);
  if (ep) return { title: ep[1], clean_title: ep[1], year: "", season: ep[2], episode: ep[3], se: ep[2] + ep[3] };
  const movie = title.match(/^.+ \((\d{4})\)$/);
  return movie ? { title, clean_title: title, year: movie[1], season: "", episode: "", se: "" } : null;
}

function readMediaContext(strings) {
  const hideExt = Boolean(getPref("hideFilenameExtension", true));
  const cleanEnabled = Boolean(getPref("cleanTitleEnabled", true));
  const rawPath = mpv.getString("path") || "";
  const rawFilename = hideToken(mpv.getString("filename") || "");
  const noExtFilename = hideToken(mpv.getString("filename/no-ext") || rawFilename);
  const filename = hideExt ? noExtFilename : rawFilename;
  const metaTitle = mpv.getString("metadata/by-key/title") || "";
  let artist =
    mpv.getString("metadata/by-key/artist") ||
    mpv.getString("metadata/by-key/album_artist") ||
    "";
  const album = mpv.getString("metadata/by-key/album") || "";

  const forcedTitle = mpv.getString("force-media-title") || "";
  let title = hideToken(forcedTitle || metaTitle || mpv.getString("media-title") || "");
  if (!title || title === rawFilename) {
    title = filename;
  }

  const chapter = mpv.getString("chapter-metadata/title") || "";
  const timePos = mpv.getNumber("time-pos");
  const duration = mpv.getNumber("duration");
  const paused = Boolean(mpv.getFlag("pause"));
  const hasMedia = Boolean(rawFilename || title);

  if (paused && hasMedia) {
    if (pausedSince === null) pausedSince = Date.now();
  } else {
    pausedSince = null;
  }

  const vcodec = mpv.getString("video-format") || "";
  const acodec = mpv.getString("audio-codec-name") || "";
  const inMusicMode = Boolean(core.window && core.window.musicMode);
  const isAudioOnly = inMusicMode || (hasMedia && !vcodec && Boolean(acodec));

  const parsed = parseMediaName(title || filename, isAudioOnly);
  let cleanTitle = cleanEnabled && !(isAudioOnly && metaTitle) ? parsed.cleanTitle || title : title;
  if (isAudioOnly && !metaTitle && cleanEnabled) {
    const parts = cleanTitle.split(/\s+-\s+/);
    if (!artist && parts.length === 2 && parts[0].trim() && parts[1].trim()) {
      artist = parts[0].trim();
      cleanTitle = parts[1].trim();
    }
    title = cleanTitle;
  }

  const percentNum =
    Number.isFinite(timePos) && Number.isFinite(duration) && duration > 0
      ? Math.min(100, Math.max(0, Math.round((timePos / duration) * 100)))
      : NaN;
  const remainingSec =
    Number.isFinite(timePos) && Number.isFinite(duration) && duration >= timePos
      ? duration - timePos
      : NaN;

  const playingLabel = String(getPref("playingText", "") || "").trim() || strings.playing;
  const pausedLabel = String(getPref("pausedText", "") || "").trim() || strings.paused;
  const idleLabel = String(getPref("idleText", "") || "").trim() || strings.idle;
  const status = !hasMedia ? idleLabel : paused ? pausedLabel : playingLabel;

  const width = mpv.getNumber("video-params/w") || mpv.getNumber("dwidth") || mpv.getNumber("width");
  const height = mpv.getNumber("video-params/h") || mpv.getNumber("dheight") || mpv.getNumber("height");
  const fpsVal = mpv.getNumber("container-fps") || mpv.getNumber("estimated-vf-fps");
  const bitrateVal = mpv.getNumber("video-bitrate");
  const audioLangRaw =
    (core.audio && core.audio.currentTrack && core.audio.currentTrack.lang) ||
    mpv.getString("current-tracks/audio/lang") ||
    "";
  const subLangRaw =
    (core.subtitle && core.subtitle.currentTrack && core.subtitle.currentTrack.lang) ||
    mpv.getString("current-tracks/sub/lang") ||
    "";

  const speedNum = mpv.getNumber("speed");
  const speed =
    Number.isFinite(speedNum) && Math.abs(speedNum - 1) > 0.02
      ? `${Number(speedNum.toFixed(2))}x`
      : "";

  const plPos = mpv.getNumber("playlist-pos");
  const plCount = mpv.getNumber("playlist-count");
  const playlist =
    Number.isFinite(plPos) && Number.isFinite(plCount) && plCount > 1
      ? `${Math.floor(plPos) + 1}/${Math.floor(plCount)}`
      : "";

  const resolution = formatResolution(width, height);
  const codec = formatCodec(vcodec);
  const hdr = detectHDR(rawFilename);
  const audio = detectAudio(rawFilename);
  const audioLangCode = formatLangCode(audioLangRaw);
  const subLangCode = formatLangCode(subLangRaw);
  const fps = formatFps(fpsVal);
  const bitrate = formatBitrate(bitrateVal);

  const video_badge = [resolution, hdr, fps].filter(Boolean).join(" ");
  const audio_badge = audioLangCode;
  const sub_badge = subLangCode ? `CC ${subLangCode}` : "";
  let track_badges = "";
  if (audioLangCode && subLangCode) {
    track_badges = audioLangCode === subLangCode ? `(${audioLangCode}, CC)` : `(${audioLangCode}, CC ${subLangCode})`;
  } else if (audioLangCode) {
    track_badges = `(${audioLangCode})`;
  } else if (subLangCode) {
    track_badges = `(CC ${subLangCode})`;
  }
  const musicMeta = [artist, album].filter(Boolean).join(" - ");
  const music_badge = musicMeta && audio ? `${musicMeta} (${audio})` : (musicMeta || audio);

  return {
    hasMedia,
    paused,
    isAudioOnly,
    blacklisted: isBlacklisted(rawPath, rawFilename),
    timePos,
    duration,
    percentNum: Number.isFinite(percentNum) ? percentNum : 0,
    vars: {
      title,
      clean_title: cleanTitle,
      filename,
      chapter,
      status,
      elapsed: formatDuration(timePos),
      duration: formatDuration(duration),
      remaining: formatDuration(remainingSec),
      percent: Number.isFinite(percentNum) ? `${percentNum}%` : "",
      resolution,
      codec,
      hdr,
      audio,
      audio_lang: audioLangCode,
      sub_lang: subLangCode ? `Sub ${subLangCode}` : "",
      fps,
      bitrate,
      video_badge,
      audio_badge,
      sub_badge,
      track_badges,
      music_badge,
      speed,
      playlist,
      artist,
      album,
      year: parsed.year,
      season: parsed.season,
      episode: parsed.episode,
      se: parsed.se,
      ...parseForcedTitle(forcedTitle),
    },
  };
}

function resolveActivityType(ctx) {
  const pref = String(getPref("activityType", "auto") || "auto");
  if (pref === "auto") {
    return ctx.isAudioOnly ? 2 : 3;
  }
  const n = Number(pref);
  return [0, 2, 3].includes(n) ? n : 3;
}

function buildPayload() {
  const strings = getStrings();
  const ctx = readMediaContext(strings);
  const showWhenPaused = Boolean(getPref("showWhenPaused", true));
  const privacyMode = Boolean(getPref("privacyMode", false));
  const pauseHideMinutes = Number(getPref("pauseHideMinutes", "0")) || 0;
  const pausedTooLong =
    ctx.paused &&
    pauseHideMinutes > 0 &&
    pausedSince !== null &&
    Date.now() - pausedSince >= pauseHideMinutes * 60 * 1000;

  const safeType = resolveActivityType(ctx);
  const statusDisplayNum = Number(getPref("statusDisplayType", "0"));
  const safeDisplayType = [0, 1, 2].includes(statusDisplayNum) ? statusDisplayNum : 0;

  const active =
    running &&
    ctx.hasMedia &&
    !ctx.blacklisted &&
    (!ctx.paused || (showWhenPaused && !pausedTooLong));

  let details = "";
  let state = "";
  let largeImageText = "";
  let smallImageText = "";

  if (privacyMode) {
    details = ctx.isAudioOnly ? strings.privacyAudio : strings.privacyVideo;
    state = ctx.vars.status;
    largeImageText = "IINA";
    smallImageText = ctx.vars.status;
  } else {
    const activePreset = PRESETS[String(getPref("preset", "clean") || "clean")];
    const detailsTpl = activePreset
      ? activePreset.detailsTemplate
      : getPref("detailsTemplate", DEFAULT_PREFS.detailsTemplate);
    const stateTpl = activePreset
      ? activePreset.stateTemplate
      : getPref("stateTemplate", DEFAULT_PREFS.stateTemplate);
    details = renderTemplate(detailsTpl, ctx.vars);
    state = renderTemplate(stateTpl, ctx.vars);
    if (!state && activePreset) {
      state = ctx.vars.video_badge || ctx.vars.status;
    }
    largeImageText = renderTemplate(getPref("largeTextTemplate", DEFAULT_PREFS.largeTextTemplate), ctx.vars);
    smallImageText = renderTemplate(getPref("smallTextTemplate", DEFAULT_PREFS.smallTextTemplate), ctx.vars);
  }

  let startTimestamp = 0;
  let endTimestamp = 0;
  const tsMode = String(getPref("timestampMode", "remaining"));
  if (active && !ctx.paused && tsMode !== "none" && Number.isFinite(ctx.timePos)) {
    const now = Math.floor(Date.now() / 1000);
    if (tsMode === "elapsed") {
      startTimestamp = Math.max(0, now - Math.floor(ctx.timePos));
    } else if (tsMode === "remaining" && Number.isFinite(ctx.duration) && ctx.duration > ctx.timePos) {
      startTimestamp = Math.max(0, now - Math.floor(ctx.timePos));
      endTimestamp = now + Math.floor(ctx.duration - ctx.timePos);
    }
  }

  if (ctx.hasMedia) {
    const { elapsed, remaining, percent, ...stable } = ctx.vars;
    const key = JSON.stringify(stable);
    if (key !== lastSnapshotStr) {
      lastSnapshotStr = key;
      try {
        preferences.set("lastMediaSnapshot", JSON.stringify(ctx.vars));
        preferences.sync();
      } catch (err) {
        console.error("Failed to save lastMediaSnapshot: " + err);
      }
    }
  }

  lastPreview = {
    details: details || ctx.vars.clean_title || ctx.vars.title || "",
    state,
    activityType: safeType,
    elapsedSec: Number.isFinite(ctx.timePos) ? Math.max(0, Math.floor(ctx.timePos)) : 0,
    durationSec: Number.isFinite(ctx.duration) ? Math.max(0, Math.floor(ctx.duration)) : 0,
    paused: ctx.paused,
    hasMedia: ctx.hasMedia,
  };

  return {
    clientId: DISCORD_CLIENT_ID,
    active,
    paused: ctx.paused,
    updatedAt: Date.now(),
    type: safeType,
    statusDisplayType: privacyMode ? 0 : safeDisplayType,
    details,
    state,
    largeImageKey: LARGE_IMAGE_KEY,
    largeImageText,
    smallImageKey: ctx.paused ? SMALL_IMAGE_PAUSE_KEY : SMALL_IMAGE_PLAY_KEY,
    smallImageText,
    startTimestamp,
    endTimestamp,
  };
}

function readLiveConnectionStatus() {
  if (!running) return "stopped";
  try {
    const raw = (file.read(STATUS_KEY) || "").trim();
    if (raw === "connected" || raw === "waiting") return raw;
  } catch (_) {}
  return "waiting";
}

function syncSidebar() {
  if (!sidebarReady) return;
  const strings = getStrings();
  const ui = Object.assign({}, (LOCALES.en && LOCALES.en.ui) || {}, strings.ui || {});
  try {
    sidebar.postMessage("state", {
      running,
      connectionStatus: readLiveConnectionStatus(),
      lang: getActiveLang(),
      langName: strings.name || "English",
      details: lastPreview.details,
      state: lastPreview.state,
      activityType: lastPreview.activityType,
      elapsedSec: lastPreview.elapsedSec,
      durationSec: lastPreview.durationSec,
      paused: lastPreview.paused,
      hasMedia: lastPreview.hasMedia,
      prefs: getAllPrefs(),
      strings: {
        active: strings.active,
        waiting: strings.waiting,
        stopped: strings.stopped,
        start: strings.start,
        stop: strings.stop,
        noMedia: strings.noMedia,
        shortcut: strings.shortcut,
        watching: strings.watching,
        listening: strings.listening,
        playingVerb: strings.playingVerb,
        playing: strings.playing,
        paused: strings.paused,
      },
      ui,
    });
  } catch (err) {
    console.error("Failed to sync sidebar: " + err);
  }
}

function applyPreset(presetKey, showOsd) {
  const preset = PRESETS[presetKey];
  preferences.set("preset", presetKey);
  if (preset) {
    preferences.set("detailsTemplate", preset.detailsTemplate);
    preferences.set("stateTemplate", preset.stateTemplate);
  }
  preferences.sync();
  if (showOsd) {
    const label = presetKey.charAt(0).toUpperCase() + presetKey.slice(1);
    core.osd(`Discord RPC: ${label}`);
  }
  updatePresence();
}

function setActivityType(val, label) {
  preferences.set("activityType", val);
  preferences.sync();
  core.osd(`Discord RPC: ${label}`);
  updatePresence();
}

function setTimestampMode(val, label) {
  preferences.set("timestampMode", val);
  preferences.sync();
  core.osd(`Discord RPC: ${label}`);
  updatePresence();
}

function togglePrivacy() {
  const next = !Boolean(getPref("privacyMode", false));
  preferences.set("privacyMode", next);
  preferences.sync();
  const strings = getStrings();
  core.osd(next ? strings.osdPrivacyOn : strings.osdPrivacyOff);
  updatePresence();
}

function initSidebar() {
  if (sidebarLoaded) return;
  try {
    sidebar.loadFile("sidebar.html");
    sidebar.onMessage("ready", () => {
      sidebarReady = true;
      updatePresence();
    });
    sidebar.onMessage("toggle", toggle);
    sidebar.onMessage("togglePrivacy", togglePrivacy);
    sidebar.onMessage("setPref", (msg) => {
      if (!msg || typeof msg.key !== "string" || !(msg.key in DEFAULT_PREFS)) return;
      if (msg.key === "preset" && PRESETS[msg.value]) {
        applyPreset(msg.value);
        return;
      }
      preferences.set(msg.key, msg.value);
      if (msg.key === "detailsTemplate" || msg.key === "stateTemplate") {
        preferences.set("preset", "custom");
      }
      preferences.sync();
      updatePresence();
    });
    sidebar.onMessage("resetPrefs", () => {
      Object.entries(DEFAULT_PREFS).forEach(([key, val]) => {
        preferences.set(key, val);
      });
      preferences.sync();
      updatePresence();
    });
    sidebarLoaded = true;
  } catch (err) {
    console.error("Failed to load sidebar.html: " + err);
  }
}

function writeWindowState(payload) {
  try {
    file.write(WIN_STATE_KEY, JSON.stringify(payload));
  } catch (err) {
    console.error("Failed to write window state: " + err);
  }
}

// What the helper shows while the Jellyfin plugin's browser is open and nothing is playing.
function writeBrowseState() {
  try {
    file.write(BROWSE_STATE_KEY, JSON.stringify({
      clientId: DISCORD_CLIENT_ID,
      active: browsingEnabled && !getPref("privacyMode", false) && file.exists(JELLYFIN_PLUGIN),
      type: 3,
      details: getStrings().browsing,
      largeImageKey: LARGE_IMAGE_KEY,
      largeImageText: "IINA",
    }));
  } catch (err) {
    console.error("Failed to write browse state: " + err);
  }
}

function ensureHelperSpawned() {
  const cmd =
    'echo "[spawn] BIN=$1 TMP=$2" > /tmp/iina-discord.log; ' +
    'TMPDIR="$(/usr/bin/getconf DARWIN_USER_TEMP_DIR)" exec "$1" "$2" >> /tmp/iina-discord.log 2>&1';
  utils.exec("/bin/sh", ["-c", cmd, "_", BINARY, TMP_DIR]).catch((err) => {
    console.error("Discord RPC helper error: " + err);
  });
}

function updatePresence() {
  const payload = buildPayload();
  writeWindowState(payload);
  writeBrowseState();
  syncSidebar();
}

function startHeartbeat() {
  if (timerId !== null || typeof setInterval !== "function") return;
  timerId = setInterval(() => {
    if (running) updatePresence();
  }, 10000);
}

function stopHeartbeat() {
  if (timerId !== null) {
    clearInterval(timerId);
    timerId = null;
  }
}

function start() {
  if (running) {
    updatePresence();
    return;
  }
  running = true;
  browsingEnabled = true;
  const strings = getStrings();
  core.osd(strings.osdStarted);
  updatePresence();
  ensureHelperSpawned();
  startHeartbeat();
  if (typeof setTimeout === "function") {
    setTimeout(() => {
      if (running) syncSidebar();
    }, 1500);
  }
}

function stop() {
  if (!running) return;
  running = false;
  browsingEnabled = false;
  writeBrowseState();
  stopHeartbeat();
  writeWindowState({
    clientId: DISCORD_CLIENT_ID,
    active: false,
    updatedAt: Date.now(),
  });
  core.osd(getStrings().osdStopped);
  syncSidebar();
}

function toggle() {
  if (running) stop();
  else start();
}

function setupMenus() {
  const strings = getStrings();
  menu.addItem(menu.item(strings.menuToggle, toggle, { keyBinding: "Shift+d" }));
  menu.addItem(menu.item(strings.menuPrivacy, togglePrivacy, { keyBinding: "Shift+p" }));
  menu.addItem(menu.item(strings.menuSidebar, () => sidebar.show(), { keyBinding: "Alt+Shift+d" }));
  menu.addItem(menu.separator());

  const presetSub = menu.item(strings.menuPreset);
  presetSub.addSubMenuItem(menu.item("Clean", () => applyPreset("clean", true), { keyBinding: "Alt+Shift+1" }));
  presetSub.addSubMenuItem(menu.item("Cinephile", () => applyPreset("cinephile", true), { keyBinding: "Alt+Shift+2" }));
  presetSub.addSubMenuItem(menu.item("Minimal", () => applyPreset("minimal", true), { keyBinding: "Alt+Shift+3" }));
  presetSub.addSubMenuItem(menu.item("Music", () => applyPreset("music", true), { keyBinding: "Alt+Shift+4" }));
  menu.addItem(presetSub);

  const activitySub = menu.item(strings.menuActivity);
  activitySub.addSubMenuItem(menu.item("Auto", () => setActivityType("auto", "Auto"), { keyBinding: "Alt+Shift+a" }));
  activitySub.addSubMenuItem(menu.item("Watching", () => setActivityType("3", "Watching"), { keyBinding: "Alt+Shift+w" }));
  activitySub.addSubMenuItem(menu.item("Listening", () => setActivityType("2", "Listening"), { keyBinding: "Alt+Shift+l" }));
  menu.addItem(activitySub);

  const tsSub = menu.item(strings.menuTimestamp);
  tsSub.addSubMenuItem(menu.item("Progress Bar", () => setTimestampMode("remaining", "Progress Bar"), { keyBinding: "Alt+Shift+r" }));
  tsSub.addSubMenuItem(menu.item("Elapsed", () => setTimestampMode("elapsed", "Elapsed"), { keyBinding: "Alt+Shift+e" }));
  tsSub.addSubMenuItem(menu.item("Hidden", () => setTimestampMode("none", "Timestamp Hidden"), { keyBinding: "Alt+Shift+h" }));
  menu.addItem(tsSub);
}

detectAppLanguage().then(() => {
  writeBrowseState();
  if (browsingEnabled && file.exists(JELLYFIN_PLUGIN)) ensureHelperSpawned();
  syncSidebar();
});

event.on("iina.window-loaded", () => {
  initSidebar();
});

initSidebar();
setupMenus();

event.on("iina.file-loaded", () => {
  pausedSince = null;
  if (Boolean(getPref("autoStart", true))) {
    start();
  } else {
    updatePresence();
  }
});

event.on("mpv.pause.changed", () => {
  if (running) updatePresence();
});

event.on("mpv.media-title.changed", () => {
  if (running) updatePresence();
});

event.on("mpv.chapter.changed", () => {
  if (running) updatePresence();
});

event.on("mpv.seek", () => {
  if (running) updatePresence();
});

event.on("mpv.speed.changed", () => {
  if (running) updatePresence();
});

event.on("mpv.aid.changed", () => {
  if (running) updatePresence();
});

event.on("mpv.sid.changed", () => {
  if (running) updatePresence();
});

event.on("iina.window-will-close", () => {
  running = false;
  stopHeartbeat();
  writeWindowState({ clientId: DISCORD_CLIENT_ID, active: false, updatedAt: Date.now() });
  utils.exec("/bin/rm", ["-f", WIN_STATE_PATH]).catch(() => {});
});