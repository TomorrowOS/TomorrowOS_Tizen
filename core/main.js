const CMS_ENDPOINT = "ws://192.168.1.106:3000";

function getHttpEndPoint(cmsEndpoint){
  return  cmsEndpoint
    .replace("ws://", "http://")
    .replace("wss://", "https://");

}

const HTTP_ENDPOINT = getHttpEndPoint(CMS_ENDPOINT)

const codeEl = document.getElementById("code");
const statusEl = document.getElementById("status");

const DownloadStatus = document.getElementById("DownloadStatus");

const deviceIdEl = document.getElementById("deviceId");
const contentArea = document.getElementById("contentArea");
const contentPanel = document.getElementById("contentPanel");
const pairingArea = document.getElementById("pairingArea");
const brandLogoEl = document.getElementById("brandLogo");
const PLAYLIST_CHECK_INTERVAL_MS = 15000;

let currentBrand = null;
const playerState = {
  policy: null,
  activePlaylist: null,
  activePlaylistKey: null,
  playlistTimer: null,
  contentTimer: null,
  activeElement: null,
  activeWidget: null,
  backgroundCacheSession: 0
};

const VIDEO_CACHE_STORAGE_KEY = "tomorrowos.videoCacheByUrl";
const IMAGE_CACHE_STORAGE_KEY = "tomorrowos.imageCacheByUrl";
const WIDGET_CACHE_STORAGE_KEY = "tomorrowos.widgetCacheBySource";
const VIDEO_EXTENSIONS = [".mp4", ".webm", ".m4v", ".mov", ".mkv", ".avi", ".3gp"];
const IMAGE_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp"];
const DEFAULT_WIDGET_ENTRY_FILE = "index.html";
const mediaCache = {
  videosByUrl: loadCacheIndex(VIDEO_CACHE_STORAGE_KEY),
  imagesByUrl: loadCacheIndex(IMAGE_CACHE_STORAGE_KEY),
  widgetsBySource: loadCacheIndex(WIDGET_CACHE_STORAGE_KEY)
};
const inFlightCacheByKey = {};
const inFlightWidgetByKey = {};
const activeDownloads = {};


const deviceId = 
   localStorage.getItem("deviceId") || window.webapis?.productinfo?.getDuid?.() || null

localStorage.setItem("deviceId", deviceId);

function connect() {
  statusEl.textContent = "Connecting to CMS...";

  const socket = new WebSocket(CMS_ENDPOINT);

  socket.onopen = () => {
    const pairedDeviceId = localStorage.getItem("pairedDeviceId");
    const pairingToken = localStorage.getItem("pairingToken");

    if (pairedDeviceId && pairingToken) {
      socket.send(JSON.stringify({
        type: "device.resume",
        deviceId: pairedDeviceId,
        pairingToken,
        platform: "tizen",
        playerVersion: "0.1.0"
      }));

      statusEl.textContent = "Resuming paired device...";
      codeEl.textContent = "------";
      deviceIdEl.textContent = `Device ID: ${pairedDeviceId}`;
      return;
    }

    socket.send(JSON.stringify({
      type: "device.hello",
      deviceId,
      platform: "tizen",
      playerVersion: "0.1.0"
    }));

    statusEl.textContent = "Connected. Requesting pairing code...";
  };

  socket.onmessage = async (event) => {
    const msg = JSON.parse(event.data);

    if (msg.type === "pairing.code" && msg.method === "tomorrowos.pairing.createCode") {
      codeEl.textContent = msg.code;
      deviceIdEl.textContent = `Device ID: ${msg.deviceId}`;
      statusEl.textContent = "Enter this code in the CMS pairing page";
    }

    if (msg.type === "device.resumed" && msg.method === "tomorrowos.pairing.resume") {
      codeEl.textContent = "PAIRED";
      statusEl.textContent = "Device resumed successfully";
      deviceIdEl.textContent = `Device ID: ${msg.deviceId}`;
    }

    if (msg.type === "device.resume.failed") {
      localStorage.removeItem("pairedDeviceId");
      localStorage.removeItem("pairingToken");
      localStorage.removeItem("pairedAt");

      codeEl.textContent = "------";
      statusEl.textContent = "Resume failed. Requesting new pairing code...";

      socket.send(JSON.stringify({
        type: "device.hello",
        deviceId,
        platform: "tizen",
        playerVersion: "0.1.0"
      }));
    }

    if (msg.type === "pairing.verified" && msg.method === "tomorrowos.pairing.verify") {
      localStorage.setItem("pairedDeviceId", msg.deviceId);
      localStorage.setItem("pairingToken", msg.pairingToken);
      localStorage.setItem("pairedAt", new Date().toISOString());

      codeEl.textContent = "PAIRED";
      statusEl.textContent = "Device successfully paired";
      deviceIdEl.textContent = `Device ID: ${msg.deviceId}`;
     }


    //Get Device Info

    if (msg.type === "command" && msg.method === "device.info.get") {
      try {
        const info = getDeviceInfo();

        socket.send(JSON.stringify({
          type: "command.result",
          commandId: msg.commandId,
          method: msg.method,
          status: "success",
          data: info
        }));

        } catch (err) {
          socket.send(JSON.stringify({
            type: "command.result",
            commandId: msg.commandId,
            method: msg.method,
            status: "failed",
            error: err.message
          }));
        }
    }

    if (msg.type === "command" && msg.method === "device.info.getCapabilities") {
      try {
        const capabilities = getDeviceCapabilities();
        socket.send(JSON.stringify({
          type: "command.result",
          commandId: msg.commandId,
          method: msg.method,
          status: "success",
          data: capabilities
        }));
      } catch (err) {
        socket.send(JSON.stringify({
          type: "command.result",
          commandId: msg.commandId,
          method: msg.method,
          status: "failed",
          error: err.message
        }));
      }
    }

    //reboot Device
    if (msg.type === "command" && msg.method === "device.power.reboot") {
      try {
        const rebootDevice = window.webapis?.systemcontrol?.rebootDevice;

        if (typeof rebootDevice !== "function") {
          throw new Error("Tizen systemcontrol reboot API not available");
        }

        socket.send(JSON.stringify({
          type: "command.result",
          commandId: msg.commandId,
          method: msg.method,
          status: "accepted",
          data: {
            message: "Reboot command accepted"
          }
        }));


       window.webapis.systemcontrol.rebootDevice();
    

      } catch (err) {
        socket.send(JSON.stringify({
          type: "command.result",
          commandId: msg.commandId,
          method: msg.method,
          status: "failed",
          error: err.message
        }));
      }
    }



//Handle setPolicy 
  if (msg.type === "command" && msg.method === "device.content.setPolicy") {
    const policy = normalizePolicy(msg.params);

    try{
      const result = await applyPolicy(policy, { announceOnFallback: true });
      socket.send(JSON.stringify({
        type: "command.result",
        commandId: msg.commandId,
        method: msg.method,
        status: "success",
        data: result
      }));
    }catch (err) {
      socket.send(JSON.stringify({
        type: "command.result",
        commandId: msg.commandId,
        method: msg.method,
        status: "failed",
        error: err.message,
        stack: err.stack
      }));
    }
  }

  if (msg.type === "command" && msg.method === "device.content.clear") {
    try {
      const result = await clearContentPolicy();
      socket.send(JSON.stringify({
        type: "command.result",
        commandId: msg.commandId,
        method: msg.method,
        status: "success",
        data: result
      }));
    } catch (err) {
      socket.send(JSON.stringify({
        type: "command.result",
        commandId: msg.commandId,
        method: msg.method,
        status: "failed",
        error: err.message
      }));
    }
  }

    
  };

  socket.onclose = () => {
    statusEl.textContent = "Disconnected. Retrying...";
    setTimeout(connect, 3000);
  };

  socket.onerror = () => {
    statusEl.textContent = "WebSocket error";
  };
}

// connect();



async function loadBrand() {
  const response = await fetch(`${HTTP_ENDPOINT}/brand.json`);
  const brand = await response.json();
  currentBrand = brand;
  applyBrand(brand);
}


// Set brand

function applyBrand(brand) {
  document.documentElement.style.setProperty("--color-primary", brand.primaryColor);
  document.documentElement.style.setProperty("--color-background", brand.backgroundColor || "#FAFAF9");
  document.documentElement.style.setProperty("--color-text", brand.textColor || "#0A0908");

  document.getElementById("brandName").textContent = brand.name || "TomorrowOS";
  document.getElementById("brandTagline").textContent = brand.tagline || "";

  document.getElementById("activationHeadline").textContent =
    brand.activationScreen?.headline || "Connect this screen";

  document.getElementById("activationInstructions").textContent =
    brand.activationScreen?.instructions || "Enter the code in your dashboard to activate this screen.";

  if (brand.logoPath) {
    document.getElementById("brandLogo").src = `${HTTP_ENDPOINT}/${brand.logoPath}`;
  }
}

window.onload = function () {
  connect();
  loadBrand();
};

function getDeviceInfo() {
  try {
  return {
    online: navigator.onLine,
    deviceId:window.webapis?.productinfo?.getDuid?.() || null,
    model: window.webapis?.productinfo?.getModel?.() || null,
    firmware: window.webapis?.productinfo?.getFirmware?.() || null,
    // localStorageState: {
    //   deviceId: localStorage.getItem("deviceId"),
    //   pairedDeviceId: localStorage.getItem("pairedDeviceId"),
    //   hasPairingToken: !!localStorage.getItem("pairingToken"),
    //   pairedAt: localStorage.getItem("pairedAt")
    // },
    systemControlVersion : getSystemControlInfo()
  } }
  catch(err){
     return {
      model: null,
      firmware: null,
      error: err.message
    };
  }
}

function getDeviceCapabilities() {
  const isTizenRuntime = !!window.webapis;

  if (isTizenRuntime) {
    return {
      capabilities: {
        "device.info.get": {
          supported: true
        },
        "device.power.reboot": {
          supported: true
        },
        "device.content.setPolicy": {
          supported: true
        },
        "device.content.clear": {
          supported: true
        }
      }
    };
  }

  return {
    capabilities: {
      "device.info.get": {
        supported: false
      },
      "device.power.reboot": {
        supported: false
      },
      "device.content.setPolicy": {
        supported: false
      },
      "device.content.clear": {
        supported: false
      }
    }
  };
}

function getSystemControlInfo() {
  try {
    const systemcontrol = window.webapis?.systemcontrol;

    return {
      available: !!systemcontrol,
      keys: systemcontrol ? Object.keys(systemcontrol) : [],
      version:
        typeof systemcontrol?.getVersion === "function"
          ? systemcontrol.getVersion()
          : null,
      rebootAvailable:
        typeof systemcontrol?.rebootDevice === "function"
    };
  } catch (err) {
    return {
      available: false,
      error: err.message
    };
  }
}


function normalizePolicy(params = {}) {
  const explicitPolicy = params.policy && typeof params.policy === "object" ? params.policy : null;
  if (explicitPolicy) {
    return explicitPolicy;
  }

  if (Array.isArray(params.playlist)) {
    return {
      playlists: [{ id: "default", name: "Default", items: params.playlist }],
      fallback: { type: "brand" }
    };
  }

  return {
    playlists: [],
    fallback: { type: "brand" }
  };
}

function clearPlaybackTimers() {
  if (playerState.contentTimer) {
    clearTimeout(playerState.contentTimer);
    playerState.contentTimer = null;
  }
}

function clearPolicySchedulerTimer() {
  if (playerState.playlistTimer) {
    clearTimeout(playerState.playlistTimer);
    playerState.playlistTimer = null;
  }
}

function stopActiveWidget() {
  if (!playerState.activeWidget) return;

  try {
    if (typeof playerState.activeWidget.destroy === "function") {
      playerState.activeWidget.destroy();
    }
  } catch (err) {
    setDebug(`Widget destroy failed: ${err.message}`);
  }

  playerState.activeWidget = null;
}

function stopPlayback() {
  clearPlaybackTimers();
  stopActiveWidget();
  playerState.activeElement = null;
}

function toMinutes(hhmm) {
  if (typeof hhmm !== "string" || !hhmm.includes(":")) return null;
  const [hh, mm] = hhmm.split(":").map(Number);
  if (Number.isNaN(hh) || Number.isNaN(mm)) return null;
  return (hh * 60) + mm;
}

function isPlaylistActive(playlist, now = new Date()) {
  const schedule = playlist?.schedule;
  if (!schedule || !schedule.start || !schedule.end) return true;

  const start = toMinutes(schedule.start);
  const end = toMinutes(schedule.end);
  if (start === null || end === null) return true;

  const current = now.getHours() * 60 + now.getMinutes();

  if (start <= end) {
    return current >= start && current < end;
  }

  return current >= start || current < end;
}

function getPlayableItems(playlist) {
  return Array.isArray(playlist?.items)
    ? playlist.items.filter((item) => typeof item?.url === "string" && item.url.trim())
    : [];
}

function getPlaylistKey(playlist, index) {
  if (playlist?.id) return `id:${playlist.id}`;
  if (playlist?.name) return `name:${playlist.name}`;
  return `idx:${index}`;
}

function pickActivePlaylist(policy) {
  const playlists = Array.isArray(policy?.playlists) ? policy.playlists : [];
  for (let i = 0; i < playlists.length; i += 1) {
    const playlist = playlists[i];
    if (getPlayableItems(playlist).length === 0) continue;
    if (!isPlaylistActive(playlist)) continue;

    return {
      playlist,
      key: getPlaylistKey(playlist, i)
    };
  }

  return null;
}

function scheduleNextPolicyTick() {
  clearPolicySchedulerTimer();

  playerState.playlistTimer = setTimeout(async () => {
    if (!playerState.policy) return;

    try {
      await syncPolicyPlayback();
    } catch (err) {
      setDebug(`Playlist refresh failed: ${err.message}`);
      await showBrandFallback();
    } finally {
      if (playerState.policy) {
        scheduleNextPolicyTick();
      }
    }
  }, PLAYLIST_CHECK_INTERVAL_MS);
}

async function applyPolicy(policy, options = {}) {
  playerState.policy = policy;
  playerState.backgroundCacheSession += 1;
  preCacheFirstPolicyContent(policy).catch((err) => {
    setDebug(`Initial pre-cache failed: ${err.message}`);
  });
  const result = await syncPolicyPlayback(options);
  scheduleNextPolicyTick();
  return result;
}

async function clearContentPolicy() {
  playerState.backgroundCacheSession += 1;
  playerState.policy = null;
  playerState.activePlaylist = null;
  playerState.activePlaylistKey = null;

  clearPolicySchedulerTimer();
  stopPlayback();
  cancelActiveDownloads();
  clearInFlightCacheMarkers();
  clearInFlightWidgetMarkers();

  await showBrandFallback("Content cleared. Waiting for next policy.");

  return {
    status: "cleared",
    fallback: "brand"
  };
}

function clearInFlightCacheMarkers() {
  const keys = Object.keys(inFlightCacheByKey);
  for (let i = 0; i < keys.length; i += 1) {
    delete inFlightCacheByKey[keys[i]];
  }
}

function clearInFlightWidgetMarkers() {
  const keys = Object.keys(inFlightWidgetByKey);
  for (let i = 0; i < keys.length; i += 1) {
    delete inFlightWidgetByKey[keys[i]];
  }
}

async function syncPolicyPlayback(options = {}) {
  const active = pickActivePlaylist(playerState.policy);
  if (!active) {
    const fallbackMessage = options.announceOnFallback
      ? "Set policy successfully. Waiting for scheduled playlist."
      : "";
    const shouldRenderFallback = playerState.activePlaylistKey !== null || !!fallbackMessage;
    if (shouldRenderFallback) {
      stopPlayback();
      await showBrandFallback(fallbackMessage);
    }

    playerState.activePlaylist = null;
    playerState.activePlaylistKey = null;
    return {
      status: "fallback",
      reason: "no_active_playlist",
      fallback: "brand"
    };
  }

  const isSamePlaylist =
    playerState.activePlaylistKey === active.key &&
    playerState.activePlaylist !== null &&
    !!playerState.contentTimer;

  if (!isSamePlaylist) {
    stopPlayback();
    playerState.activePlaylist = active.playlist;
    playerState.activePlaylistKey = active.key;
    await playPlaylistSequence(active.playlist, 0);
  }

  return {
    status: "playing",
    playlistId: active.playlist.id || "unnamed",
    itemCount: getPlayableItems(active.playlist).length
  };
}

async function playPlaylistSequence(playlist, startIndex) {
  const items = getPlayableItems(playlist);
  if (items.length === 0) {
    await showBrandFallback();
    return;
  }

  const safeIndex = ((startIndex % items.length) + items.length) % items.length;
  const item = items[safeIndex];

  const playback = await showContent(item, {
    playlistId: playlist.id || "unnamed",
    index: safeIndex,
    total: items.length
  });

  if (safeIndex === 0) {
    startBackgroundCacheForRemainingItems(playlist, 1);
  }

  const durationMs = getContentDurationMs(item, playback);
  playerState.contentTimer = setTimeout(() => {
    playPlaylistSequence(playlist, safeIndex + 1).catch(async (err) => {
      setDebug(`Playlist item failed: ${err.message}`);
      await showBrandFallback();
    });
  }, durationMs);
}

function getContentDurationMs(item, playback) {
  if (Number.isFinite(item?.durationMs) && item.durationMs >= 1000) {
    return item.durationMs;
  }

  if (playback.type === "image") return 10000;
  if (playback.type === "video") return 30000;
  if (playback.type === "widget") return 20000;
  return 15000;
}

function getContentType(url, explicitType) {
  if (typeof explicitType === "string" && explicitType.trim()) {
    return explicitType.toLowerCase();
  }

  const lower = getLowerPathFromUrl(url);
  if (IMAGE_EXTENSIONS.some((ext) => lower.endsWith(ext))) return "image";
  if (VIDEO_EXTENSIONS.some((ext) => lower.endsWith(ext))) return "video";
  if (lower.endsWith(".wgt") || lower.endsWith(".zip")) return "widget";
  return "web";
}

function renderBrandFallback() {
  pairingArea.style.display = "none";
  contentPanel.style.display = "block";
  contentArea.innerHTML = "";
  contentArea.style.display = "flex";
  contentArea.style.alignItems = "center";
  contentArea.style.justifyContent = "center";
  contentArea.style.width = "100%";
  contentArea.style.height = "100%";

  const wrapper = document.createElement("div");
  wrapper.style.width = "100%";
  wrapper.style.height = "100%";
  wrapper.style.display = "flex";
  wrapper.style.flexDirection = "column";
  wrapper.style.alignItems = "center";
  wrapper.style.justifyContent = "center";
  wrapper.style.background = currentBrand?.backgroundColor || "#FAFAF9";
  wrapper.style.color = currentBrand?.textColor || "#0A0908";
  wrapper.style.gap = "16px";
  wrapper.style.textAlign = "center";
  wrapper.style.margin = "0 auto";

  const logo = document.createElement("img");
  logo.src = brandLogoEl?.src || "";
  logo.alt = currentBrand?.name || "Brand";
  logo.style.maxWidth = "60%";
  logo.style.maxHeight = "40%";
  logo.style.objectFit = "contain";
  logo.style.display = logo.src ? "block" : "none";

  const title = document.createElement("div");
  title.textContent = currentBrand?.name || "TomorrowOS";
  title.style.fontSize = "2rem";
  title.style.fontWeight = "600";

  const subtitle = document.createElement("div");
  subtitle.textContent = currentBrand?.tagline || "Ready for your next campaign";
  subtitle.style.opacity = "0.85";

  wrapper.appendChild(logo);
  wrapper.appendChild(title);
  wrapper.appendChild(subtitle);
  contentArea.appendChild(wrapper);

  const landscape = window.innerWidth >= window.innerHeight;
  wrapper.style.padding = landscape ? "4vh 10vw" : "10vh 6vw";
}

async function showBrandFallback(message = "") {
  renderBrandFallback();
  if (message) {
    const note = document.createElement("div");
    // note.textContent = message;
    note.style.marginTop = "16px";
    note.style.padding = "10px 14px";
    note.style.borderRadius = "8px";
    note.style.background = "rgba(0, 0, 0, 0.08)";
    note.style.fontSize = "0.95rem";
    note.style.maxWidth = "80%";
    note.style.textAlign = "center";
    contentArea.firstChild?.appendChild(note);
  }
  return {
    status: "fallback",
    fallback: "brand"
  };
}


//Show content
async function showContent(content, context = {}) {
  const rawUrl = typeof content === "string" ? content : content?.url;
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    throw new Error("Content URL is required");
  }

  const url = rawUrl.trim();
  const type = getContentType(url, content?.type);

  pairingArea.style.display = "none";
  contentPanel.style.display = "block";
  contentArea.innerHTML = "";

  setDebug(
    `Playing ${type} ${context.playlistId ? `[${context.playlistId} ${context.index + 1}/${context.total}]` : ""}`
  );

  if (type === "image") {
    const cache = await ensureContentCached(content);
    if (cache.localPath) {
      setDebug(cache.hit ? "Image cache hit. Playing local cached image..." : "Image cached. Playing local image...");
      showImage(cache.localPath);
      return {
        type: "image",
        content_url: url,
        cached: true,
        cache_hit: cache.hit,
        local_path: cache.localPath
      };
    }
    throw new Error("Image cache path not available");
  }

  if (type === "video") {
    const cache = await ensureContentCached(content);
    if (cache.localPath) {
      setDebug(cache.hit ? "Video cache hit. Playing local cached video..." : "Video cached. Playing local video...");
      showVideo(cache.localPath);
      return {
        type: "video",
        content_url: url,
        cached: true,
        cache_hit: cache.hit,
        local_path: cache.localPath
      };
    }
    throw new Error("Video cache path not available");
  }

  if (type === "widget") {
    const widget = await prepareWidgetPackage(content);
    showWidget(widget.launchUrl);
    playerState.activeWidget = {
      destroy: () => {
        playerState.activeWidget = null;
      }
    };

    return {
      type: "widget",
      content_url: url,
      cached: true,
      local_path: widget.localPath,
      launch_url: widget.launchUrl
    };
  }

  showWeb(url);

  return {
    type: "web",
    content_url: url,
    cached: false
  };
}

async function preCacheFirstPolicyContent(policy) {
  const playlists = Array.isArray(policy?.playlists) ? policy.playlists : [];
  for (let i = 0; i < playlists.length; i += 1) {
    const items = getPlayableItems(playlists[i]);
    if (items.length === 0) continue;
    await ensureContentCached(items[0], { silent: true });
    return;
  }
}

function startBackgroundCacheForRemainingItems(playlist, startIndex) {
  const sessionId = playerState.backgroundCacheSession;
  cachePlaylistSequentially(playlist, startIndex, sessionId).catch((err) => {
    setDebug(`Background cache failed: ${err.message}`);
  });
}

async function cachePlaylistSequentially(playlist, startIndex, sessionId) {
  const items = getPlayableItems(playlist);
  if (items.length <= 1) return;

  for (let i = Math.max(startIndex, 0); i < items.length; i += 1) {
    if (sessionId !== playerState.backgroundCacheSession) return;
    await ensureContentCached(items[i], { silent: true });
  }
}

function getCacheRequestKey(type, url) {
  return `${type}:${url}`;
}

async function ensureContentCached(content, options = {}) {
  const rawUrl = typeof content === "string" ? content : content?.url;
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    return { localPath: null, hit: false, cached: false };
  }

  const url = rawUrl.trim();
  const type = getContentType(url, content?.type);

  if (type !== "image" && type !== "video") {
    return { localPath: null, hit: false, cached: false };
  }

  const cachedPath = await getCachedMediaPath(type, url);
  if (cachedPath) {
    return { localPath: cachedPath, hit: true, cached: true };
  }

  const cacheKey = getCacheRequestKey(type, url);
  if (!inFlightCacheByKey[cacheKey]) {
    inFlightCacheByKey[cacheKey] = (async () => {
      if (!options.silent) {
        setDebug(`${type === "video" ? "Video" : "Image"} detected. Starting cache download...`);
      }

      const ext = type === "video"
        ? getFileExtensionFromUrl(url, ".mp4")
        : getFileExtensionFromUrl(url, ".jpg");
      const prefix = type === "video" ? "video" : "image";
      const fileName = sanitizeFileName(`${prefix}-${Date.now()}${ext}`, `${prefix}${ext}`);
      const localPath = await downloadToCache(url, fileName);
      rememberMediaCache(type, url, localPath);
      return localPath;
    })().finally(() => {
      delete inFlightCacheByKey[cacheKey];
    });
  }

  const localPath = await inFlightCacheByKey[cacheKey];
  if (!options.silent) {
    setDebug("Download finished. Playing local media...");
  }

  return { localPath, hit: false, cached: true };
}


function showImage(url) {
  const img = document.createElement("img");

  img.src = url;
  img.style.width = "100%";
  img.style.height = "100%";
  img.style.objectFit = "contain";
  img.style.background = "black";

  contentArea.appendChild(img);
}

function showVideo(url) {
  const video = document.createElement("video");

  video.src = url;
  video.autoplay = true;
  video.loop = true;
  video.muted = true;
  video.controls = false;
  video.style.width = "100%";
  video.style.height = "100%";
  video.style.objectFit = "contain";

  contentArea.appendChild(video);
  playerState.activeElement = video;
  video.play();
}

function showWeb(url) {
  const iframe = document.createElement("iframe");

  iframe.src = url;
  iframe.style.width = "100%";
  iframe.style.height = "100%";
  iframe.style.border = "0";

  contentArea.appendChild(iframe);
  playerState.activeElement = iframe;
}

function showWidget(url) {
  const iframe = document.createElement("iframe");
  iframe.src = url;
  iframe.style.width = "100%";
  iframe.style.height = "100%";
  iframe.style.border = "0";
  iframe.setAttribute("data-content-type", "widget");
  contentArea.appendChild(iframe);
  playerState.activeElement = iframe;
}


// Create local folders
function ensureDir(path) {
  return new Promise((resolve, reject) => {
    tizen.filesystem.resolve(
      path,
      (dir) => resolve(dir),
      (err) => {

        const parts = path.split("/");
        let current = "";

        function createNext(i) {
          if (i >= parts.length) return resolve();

          current += (i === 0 ? "" : "/") + parts[i];

          tizen.filesystem.resolve(
            current,
            () => createNext(i + 1),
            () => {
              tizen.filesystem.resolve(
                parts.slice(0, i).join("/") || "Downloads",
                (parent) => {
                  parent.createDirectory(parts[i]);
                  createNext(i + 1);
                },
                reject,
                "rw"
              );
            },
            "rw"
          );
        }

        createNext(0);
      },
      "rw"
    );
  });
}


async function initStorage() {
  await ensureDir("downloads/tomorrowos");
  await ensureDir("downloads/tomorrowos/staging");
  await ensureDir("downloads/tomorrowos/current");
}

const storageReady = initStorage();



function setDebug(message) {
  console.log("[TomorrowOS]", message);
  DownloadStatus.textContent = message;
}

function loadCacheIndex(storageKey) {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (err) {
    return {};
  }
}

function persistCacheIndex(storageKey, cacheMap) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(cacheMap));
  } catch (err) {
    setDebug(`Persist cache failed: ${err.message}`);
  }
}

function getCacheBucket(type) {
  if (type === "video") {
    return {
      map: mediaCache.videosByUrl,
      key: VIDEO_CACHE_STORAGE_KEY
    };
  }

  if (type === "image") {
    return {
      map: mediaCache.imagesByUrl,
      key: IMAGE_CACHE_STORAGE_KEY
    };
  }

  throw new Error(`Unsupported cache type: ${type}`);
}

function rememberMediaCache(type, url, localPath) {
  const bucket = getCacheBucket(type);
  bucket.map[url] = localPath;
  persistCacheIndex(bucket.key, bucket.map);
}

function dropMediaCache(type, url) {
  const bucket = getCacheBucket(type);
  if (!bucket.map[url]) return;
  delete bucket.map[url];
  persistCacheIndex(bucket.key, bucket.map);
}

function isLocalPathAvailable(path) {
  if (typeof path !== "string" || !path.trim()) return Promise.resolve(false);
  if (!window.tizen?.filesystem?.resolve) return Promise.resolve(true);

  return new Promise((resolve) => {
    tizen.filesystem.resolve(
      path,
      () => resolve(true),
      () => resolve(false),
      "r"
    );
  });
}

async function getCachedMediaPath(type, url) {
  const bucket = getCacheBucket(type);
  const localPath = bucket.map[url];
  if (!localPath) return null;

  const available = await isLocalPathAvailable(localPath);
  if (!available) {
    dropMediaCache(type, url);
    return null;
  }

  return localPath;
}

function getLowerPathFromUrl(url) {
  if (typeof url !== "string") return "";
  try {
    const parsed = new URL(url);
    return parsed.pathname.toLowerCase();
  } catch (err) {
    return url.split("?")[0].split("#")[0].toLowerCase();
  }
}

function getFileExtensionFromUrl(url, fallbackExt) {
  const lowerPath = getLowerPathFromUrl(url);
  const dotIndex = lowerPath.lastIndexOf(".");
  if (dotIndex < 0) return fallbackExt;
  const ext = lowerPath.slice(dotIndex);
  if (!/^\.[a-z0-9]+$/.test(ext)) return fallbackExt;
  return ext;
}


async function downloadToCache(url, fileName) {
  await storageReady;

  return new Promise((resolve, reject) => {
    try {
      setDebug("Preparing download...");

      if (!window.tizen?.download) {
        throw new Error("tizen.download API not available");
      }

      const destination = "downloads/tomorrowos/staging";

      setDebug("Creating download request...");

      const request = new tizen.DownloadRequest(
        url,
        destination,
        fileName
      );

      const listener = {
        onprogress: function (id, receivedSize, totalSize) {
          setDebug(`Downloading... ${receivedSize}/${totalSize}`);
        },

        oncompleted: function (id, fullPath) {
          delete activeDownloads[id];
          setDebug(`Download completed: ${fullPath}`);
          resolve(fullPath);
        },

        onfailed: function (id, error) {
          delete activeDownloads[id];
          setDebug(`Download failed: ${error.name} ${error.message}`);
          reject(new Error(error.name + ": " + error.message));
        },

        oncanceled: function (id) {
          delete activeDownloads[id];
          setDebug(`Download canceled: ${id}`);
          reject(new Error("Download canceled"));
        },

        onpaused: function (id) {
          setDebug(`Download paused: ${id}`);
        }
      };

      setDebug("Starting download...");

      const downloadId = tizen.download.start(request, listener);
      activeDownloads[downloadId] = true;

      setDebug(`Download started: ${downloadId}`);

    } catch (err) {
      setDebug(`Download setup failed: ${err.message}`);
      reject(new Error(`downloadToCache setup failed: ${err.message}`));
    }
  });
}

function cancelActiveDownloads() {
  if (!window.tizen?.download?.cancel) return;

  const downloadIds = Object.keys(activeDownloads);
  for (let i = 0; i < downloadIds.length; i += 1) {
    const idText = downloadIds[i];
    const id = Number(idText);
    try {
      tizen.download.cancel(Number.isNaN(id) ? idText : id);
    } catch (err) {
      setDebug(`Cancel download failed (${idText}): ${err.message}`);
    } finally {
      delete activeDownloads[idText];
    }
  }
}

function sanitizeFileName(baseName, fallback) {
  if (typeof baseName !== "string" || !baseName.trim()) return fallback;
  return baseName.replace(/[^\w.\-]/g, "_");
}

async function prepareWidgetPackage(url) {
  const source = typeof url === "string" ? { url } : (url || {});
  const packageUrl = typeof source.url === "string" ? source.url.trim() : "";
  const explicitLaunchUrl = typeof source.launchUrl === "string"
    ? source.launchUrl.trim()
    : (typeof source.entryUrl === "string" ? source.entryUrl.trim() : "");
  const lowerPackageUrl = packageUrl.toLowerCase();
  const isPackageUrl = lowerPackageUrl.endsWith(".wgt") || lowerPackageUrl.endsWith(".zip");
  const entryFile = typeof source.entryFile === "string" && source.entryFile.trim()
    ? source.entryFile.trim()
    : DEFAULT_WIDGET_ENTRY_FILE;
  const widgetKey = getWidgetCacheKey(source);

  // Stable V1 behavior:
  // - .zip/.wgt is treated as package source for local caching and local launch
  // - launchUrl/entryUrl (or direct html url) is used for non-package widget urls
  const launchUrl = explicitLaunchUrl || (!isPackageUrl ? packageUrl : "");
  if (!isPackageUrl && !launchUrl) {
    throw new Error("Widget URL is required");
  }

  let localPath = null;
  if (isPackageUrl) {
    const cachedEntryUrl = await getCachedWidgetEntryPath(widgetKey);
    if (cachedEntryUrl) {
      return {
        localPath: mediaCache.widgetsBySource[widgetKey]?.packagePath || null,
        launchUrl: cachedEntryUrl
      };
    }

    if (!inFlightWidgetByKey[widgetKey]) {
      inFlightWidgetByKey[widgetKey] = (async () => {
        const ext = lowerPackageUrl.endsWith(".wgt") ? ".wgt" : ".zip";
        const fileName = sanitizeFileName(`widget-${Date.now()}${ext}`, `widget${ext}`);
        const packagePath = await downloadToCache(packageUrl, fileName);
        const extractDir = await extractWidgetArchiveToLocal(packagePath, widgetKey);
        const localEntryPath = await findWidgetEntryPath(extractDir, entryFile);
        if (!localEntryPath) {
          throw new Error(`Widget entry file not found after extract: ${entryFile}`);
        }
        const localEntryUrl = await toLocalFileUrl(localEntryPath);

        rememberWidgetCache(widgetKey, {
          packagePath,
          extractDir,
          localEntryPath,
          localEntryUrl
        });

        return {
          localPath: packagePath,
          launchUrl: localEntryUrl
        };
      })().finally(() => {
        delete inFlightWidgetByKey[widgetKey];
      });
    }

    return inFlightWidgetByKey[widgetKey];
  }

  return {
    localPath,
    launchUrl
  };
}

function getWidgetCacheKey(source = {}) {
  const packageUrl = typeof source.url === "string" ? source.url.trim() : "";
  const version = typeof source.version === "string" && source.version.trim()
    ? source.version.trim()
    : "v1";
  return `${packageUrl}::${version}`;
}

function getWidgetFolderName(cacheKey) {
  let hash = 0;
  for (let i = 0; i < cacheKey.length; i += 1) {
    hash = ((hash << 5) - hash) + cacheKey.charCodeAt(i);
    hash |= 0;
  }
  return `widget_${Math.abs(hash)}`;
}

function rememberWidgetCache(cacheKey, data) {
  mediaCache.widgetsBySource[cacheKey] = data;
  persistCacheIndex(WIDGET_CACHE_STORAGE_KEY, mediaCache.widgetsBySource);
}

function dropWidgetCache(cacheKey) {
  if (!mediaCache.widgetsBySource[cacheKey]) return;
  delete mediaCache.widgetsBySource[cacheKey];
  persistCacheIndex(WIDGET_CACHE_STORAGE_KEY, mediaCache.widgetsBySource);
}

async function getCachedWidgetEntryPath(cacheKey) {
  const record = mediaCache.widgetsBySource[cacheKey];
  if (!record || typeof record.localEntryPath !== "string") return null;

  const available = await isLocalPathAvailable(record.localEntryPath);
  if (!available) {
    dropWidgetCache(cacheKey);
    return null;
  }

  if (typeof record.localEntryUrl === "string" && record.localEntryUrl.trim()) {
    return record.localEntryUrl;
  }

  const localEntryUrl = await toLocalFileUrl(record.localEntryPath);
  rememberWidgetCache(cacheKey, {
    ...record,
    localEntryUrl
  });
  return localEntryUrl;
}

async function extractWidgetArchiveToLocal(packagePath, cacheKey) {
  await storageReady;
  if (!window.tizen?.archive?.open) {
    throw new Error("tizen.archive API not available for widget extraction");
  }

  const folderName = getWidgetFolderName(cacheKey);
  const targetDir = `downloads/tomorrowos/current/widgets/${folderName}_${Date.now()}`;
  await ensureDir("downloads/tomorrowos/current/widgets");
  await ensureDir(targetDir);

  return new Promise((resolve, reject) => {
    try {
      tizen.archive.open(
        packagePath,
        "r",
        (archive) => {
          try {
            archive.extractAll(
              targetDir,
              () => {
                archive.close();
                resolve(targetDir);
              },
              (err) => {
                archive.close();
                reject(new Error(`Widget extract failed: ${err.message || err.name || err}`));
              }
            );
          } catch (err) {
            try {
              archive.close();
            } catch (_) {
              // ignore close errors after extract failure
            }
            reject(new Error(`Widget extract setup failed: ${err.message}`));
          }
        },
        (err) => {
          reject(new Error(`Open widget archive failed: ${err.message || err.name || err}`));
        }
      );
    } catch (err) {
      reject(new Error(`Archive API error: ${err.message}`));
    }
  });
}

async function findWidgetEntryPath(extractDir, entryFile) {
  const normalizedEntry = String(entryFile || DEFAULT_WIDGET_ENTRY_FILE).replace(/^\/+/, "").trim();
  if (!normalizedEntry) return null;

  const direct = `${extractDir}/${normalizedEntry}`.replace(/\\/g, "/");
  if (await isLocalPathAvailable(direct)) return direct;

  const fileName = normalizedEntry.split("/").pop();
  if (!fileName) return null;

  const found = await findFileByNameRecursively(extractDir, fileName, 4);
  return found;
}

function findFileByNameRecursively(rootPath, fileName, maxDepth) {
  if (!window.tizen?.filesystem?.resolve) return Promise.resolve(null);

  function walk(path, depthLeft) {
    return new Promise((resolve) => {
      tizen.filesystem.resolve(
        path,
        (entry) => {
          if (!entry || !entry.isDirectory || depthLeft < 0) return resolve(null);
          entry.listFiles(
            async (children) => {
              for (let i = 0; i < children.length; i += 1) {
                const child = children[i];
                if (!child) continue;
                if (!child.isDirectory && child.name === fileName) {
                  return resolve(child.fullPath || null);
                }
              }

              for (let i = 0; i < children.length; i += 1) {
                const child = children[i];
                if (!child?.isDirectory) continue;
                const found = await walk(child.fullPath, depthLeft - 1);
                if (found) return resolve(found);
              }

              return resolve(null);
            },
            () => resolve(null)
          );
        },
        () => resolve(null),
        "r"
      );
    });
  }

  return walk(rootPath, maxDepth);
}

function toLocalFileUrl(path) {
  if (typeof path !== "string" || !path.trim()) return Promise.resolve(path);
  if (!window.tizen?.filesystem?.resolve) return Promise.resolve(path);

  return new Promise((resolve) => {
    tizen.filesystem.resolve(
      path,
      (entry) => {
        if (typeof entry?.toURI === "function") {
          return resolve(entry.toURI());
        }
        const fullPath = entry?.fullPath || path;
        const normalized = fullPath.startsWith("/") ? fullPath : `/${fullPath}`;
        return resolve(`file://${normalized}`);
      },
      () => {
        const normalized = path.startsWith("/") ? path : `/${path}`;
        resolve(`file://${normalized}`);
      },
      "r"
    );
  });
}