// 点名模块状态
const pickerState = {
  names: [],
  pool: [],
  spinning: false,
  unlockTimerId: null,
};

// 计时器模块状态
const timerState = {
  totalSeconds: 45 * 60,
  remainingSeconds: 45 * 60,
  running: false,
  intervalId: null,
};

// 计时环参数
const RING_RADIUS = 118;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

// DOM 引用缓存
const els = {
  clockDate: document.getElementById("clockDate"),
  clockTime: document.getElementById("clockTime"),

  pickedName: document.getElementById("pickedName"),
  totalCount: document.getElementById("totalCount"),
  remainingCount: document.getElementById("remainingCount"),
  pickerHint: document.getElementById("pickerHint"),
  pickerRoundBadge: document.getElementById("pickerRoundBadge"),
  pickBtn: document.getElementById("pickBtn"),
  resetRoundBtn: document.getElementById("resetRoundBtn"),
  reloadNamesBtn: document.getElementById("reloadNamesBtn"),

  timerRing: document.getElementById("timerRing"),
  timerText: document.getElementById("timerText"),
  timerStatus: document.getElementById("timerStatus"),
  timerStateBadge: document.getElementById("timerStateBadge"),
  timerProgressText: document.getElementById("timerProgressText"),
  customMinutes: document.getElementById("customMinutes"),
  applyCustomBtn: document.getElementById("applyCustomBtn"),
  startTimerBtn: document.getElementById("startTimerBtn"),
  pauseTimerBtn: document.getElementById("pauseTimerBtn"),
  resumeTimerBtn: document.getElementById("resumeTimerBtn"),
  resetTimerBtn: document.getElementById("resetTimerBtn"),
  presetButtons: Array.from(document.querySelectorAll("[data-minutes]")),

  weatherPublicId: document.getElementById("weatherPublicId"),
  refreshWeatherBtn: document.getElementById("refreshWeatherBtn"),
  weatherEmoji: document.getElementById("weatherEmoji"),
  weatherCondition: document.getElementById("weatherCondition"),
  weatherLocation: document.getElementById("weatherLocation"),
  weatherTemp: document.getElementById("weatherTemp"),
  weatherFeels: document.getElementById("weatherFeels"),
  weatherHumidity: document.getElementById("weatherHumidity"),
  weatherWind: document.getElementById("weatherWind"),
  weatherPrecip: document.getElementById("weatherPrecip"),
  weatherPressure: document.getElementById("weatherPressure"),
  weatherUpdateText: document.getElementById("weatherUpdateText"),

  toast: document.getElementById("toast"),
};

let toastTimer = null;

// 页面初始化：绑定事件、拉配置、加载名单、启动天气轮询。
window.addEventListener("DOMContentLoaded", async () => {
  bindEvents();
  initClock();
  initTimerRing();

  await loadConfig();
  await loadNames(false);
  setTimerMinutes(45, false);
  await refreshWeather(false);

  window.setInterval(() => {
    refreshWeather(false);
  }, 10 * 60 * 1000);
});

// 统一事件绑定入口
function bindEvents() {
  els.pickBtn.addEventListener("click", pickRandomName);
  els.resetRoundBtn.addEventListener("click", () => resetRound(true));
  els.reloadNamesBtn.addEventListener("click", () => loadNames(true));

  els.presetButtons.forEach((button) => {
    button.addEventListener("click", () => {
      const minutes = Number(button.dataset.minutes);
      setTimerMinutes(minutes, true);
    });
  });

  els.applyCustomBtn.addEventListener("click", () => {
    const minutes = Number(els.customMinutes.value);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 240) {
      showToast("请输入 1~240 之间的整数分钟");
      return;
    }
    setTimerMinutes(minutes, true);
  });

  els.startTimerBtn.addEventListener("click", startTimer);
  els.pauseTimerBtn.addEventListener("click", pauseTimer);
  els.resumeTimerBtn.addEventListener("click", resumeTimer);
  els.resetTimerBtn.addEventListener("click", resetTimer);

  els.refreshWeatherBtn.addEventListener("click", () => refreshWeather(true));
}

// 顶部时钟
function initClock() {
  updateClock();
  window.setInterval(updateClock, 1000);
}

function updateClock() {
  const now = new Date();
  els.clockDate.textContent = now.toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "long",
  });
  els.clockTime.textContent = now.toLocaleTimeString("zh-CN", { hour12: false });
}

// 后端配置
async function loadConfig() {
  try {
    const response = await fetch("/api/config", { cache: "no-store" });
    const payload = await response.json();
    if (!response.ok || !payload.ok) {
      throw new Error(payload.error || "配置加载失败");
    }

    const config = payload.data;
    els.weatherPublicId.textContent = `凭据ID: ${config.weatherPublicId}`;
  } catch (error) {
    showToast(`配置加载失败：${String(error)}`);
  }
}

// 名单读取
async function loadNames(showFeedback) {
  try {
    const response = await fetch("/api/names", { cache: "no-store" });
    const payload = await response.json();
    if (!response.ok || !payload.ok) {
      throw new Error(payload.error || "名单加载失败");
    }

    pickerState.names = payload.data.names || [];
    resetRound(false);
    if (showFeedback) {
      showToast(`已加载 ${pickerState.names.length} 位同学`);
    }
  } catch (error) {
    pickerState.names = [];
    pickerState.pool = [];
    updatePickerStats();
    els.pickedName.textContent = "名单加载失败";
    els.pickerHint.textContent = String(error);
    els.pickerRoundBadge.textContent = "不可用";
    if (showFeedback) {
      showToast("名单加载失败");
    }
  }
}

// 点名池重置
function resetRound(showFeedback) {
  if (pickerState.names.length === 0) {
    pickerState.pool = [];
    updatePickerStats();
    els.pickerHint.textContent = "请先准备 人名.txt 并重新加载名单。";
    els.pickerRoundBadge.textContent = "等待名单";
    return;
  }

  pickerState.pool = shuffle([...pickerState.names]);
  updatePickerStats();
  els.pickerHint.textContent = "点击“随机点人”开始抽取。";
  els.pickerRoundBadge.textContent = "本轮进行中";
  if (showFeedback) {
    showToast("已重置本轮点名");
  }
}

function updatePickerStats() {
  els.totalCount.textContent = String(pickerState.names.length);
  els.remainingCount.textContent = String(pickerState.pool.length);
}

// 点名流程：滚动展示 -> 锁定结果 -> 冷却解锁按钮
function pickRandomName() {
  if (pickerState.spinning) {
    return;
  }

  if (pickerState.names.length === 0) {
    showToast("当前无名单，请重新加载");
    return;
  }

  if (pickerState.pool.length === 0) {
    els.pickerRoundBadge.textContent = "本轮完成";
    els.pickerHint.textContent = "本轮已抽完全部同学，请重置本轮。";
    showToast("本轮已抽完全部同学");
    return;
  }

  pickerState.spinning = true;
  els.pickBtn.disabled = true;
  els.pickBtn.textContent = "正在点人...";
  els.pickedName.classList.add("spinning");

  let spinCount = 0;
  const spinMax = 16;
  const spinId = window.setInterval(() => {
    els.pickedName.textContent = randomFrom(pickerState.names);
    spinCount += 1;
    if (spinCount >= spinMax) {
      window.clearInterval(spinId);
      finalizePick();
    }
  }, 75);
}

function finalizePick() {
  const pickedIndex = Math.floor(Math.random() * pickerState.pool.length);
  const [picked] = pickerState.pool.splice(pickedIndex, 1);

  els.pickedName.classList.remove("spinning");
  els.pickedName.textContent = picked;
  els.pickerHint.textContent = `恭喜 ${picked}，请准备回答问题。`;

  if (pickerState.pool.length === 0) {
    els.pickerRoundBadge.textContent = "本轮完成";
  }

  updatePickerStats();
  pickerState.spinning = false;
  if (pickerState.unlockTimerId !== null) {
    window.clearTimeout(pickerState.unlockTimerId);
  }
  pickerState.unlockTimerId = window.setTimeout(() => {
    els.pickBtn.disabled = false;
    els.pickBtn.textContent = "随机点人";
    pickerState.unlockTimerId = null;
  }, 1000);
}

// 计时器核心逻辑
function initTimerRing() {
  els.timerRing.style.strokeDasharray = `${RING_LENGTH}`;
  els.timerRing.style.strokeDashoffset = `${RING_LENGTH}`;
}

function setTimerMinutes(minutes, showFeedback) {
  if (!Number.isInteger(minutes) || minutes < 1) {
    return;
  }

  stopTimerInterval();
  timerState.running = false;
  timerState.totalSeconds = minutes * 60;
  timerState.remainingSeconds = timerState.totalSeconds;

  els.customMinutes.value = String(minutes);
  setTimerBadge("待机");
  els.timerStatus.textContent = "等待开始";
  updateTimerUI();
  highlightPreset(minutes);

  if (showFeedback) {
    showToast(`已设置 ${minutes} 分钟课时`);
  }
}

function startTimer() {
  if (timerState.running) {
    return;
  }
  if (timerState.remainingSeconds <= 0) {
    showToast("请先设置计时时长");
    return;
  }

  timerState.running = true;
  setTimerBadge("进行中");
  els.timerStatus.textContent = "计时中";
  updateTimerUI();

  timerState.intervalId = window.setInterval(() => {
    timerState.remainingSeconds -= 1;
    updateTimerUI();

    if (timerState.remainingSeconds <= 0) {
      finishTimer();
    }
  }, 1000);
}

function pauseTimer() {
  if (!timerState.running) {
    return;
  }
  stopTimerInterval();
  timerState.running = false;
  setTimerBadge("已暂停");
  els.timerStatus.textContent = "暂停中";
}

function resumeTimer() {
  if (timerState.running || timerState.remainingSeconds <= 0) {
    return;
  }

  timerState.running = true;
  setTimerBadge("进行中");
  els.timerStatus.textContent = "继续计时";

  timerState.intervalId = window.setInterval(() => {
    timerState.remainingSeconds -= 1;
    updateTimerUI();

    if (timerState.remainingSeconds <= 0) {
      finishTimer();
    }
  }, 1000);
}

function resetTimer() {
  stopTimerInterval();
  timerState.running = false;
  timerState.remainingSeconds = timerState.totalSeconds;
  setTimerBadge("待机");
  els.timerStatus.textContent = "等待开始";
  updateTimerUI();
}

function finishTimer() {
  stopTimerInterval();
  timerState.running = false;
  timerState.remainingSeconds = 0;
  setTimerBadge("已结束");
  els.timerStatus.textContent = "下课时间到";
  updateTimerUI();
  showToast("下课时间到");
}

function stopTimerInterval() {
  if (timerState.intervalId !== null) {
    window.clearInterval(timerState.intervalId);
    timerState.intervalId = null;
  }
}

function updateTimerUI() {
  const remaining = Math.max(0, timerState.remainingSeconds);
  const elapsed = Math.max(0, timerState.totalSeconds - remaining);
  const progress = timerState.totalSeconds > 0 ? elapsed / timerState.totalSeconds : 0;
  const dashOffset = RING_LENGTH * (1 - progress);

  els.timerText.textContent = formatDuration(remaining);
  els.timerProgressText.textContent = `${formatDuration(elapsed)} / ${formatDuration(timerState.totalSeconds)}`;
  els.timerRing.style.strokeDashoffset = `${dashOffset}`;
}

function setTimerBadge(text) {
  els.timerStateBadge.textContent = text;
}

function highlightPreset(minutes) {
  els.presetButtons.forEach((button) => {
    button.classList.toggle("active", Number(button.dataset.minutes) === minutes);
  });
}

function formatDuration(seconds) {
  const safeSeconds = Math.max(0, seconds);
  const minutes = Math.floor(safeSeconds / 60)
    .toString()
    .padStart(2, "0");
  const remainSeconds = Math.floor(safeSeconds % 60)
    .toString()
    .padStart(2, "0");
  return `${minutes}:${remainSeconds}`;
}

// 天气（自动定位）刷新
async function refreshWeather(showFeedback) {
  els.weatherCondition.textContent = "正在定位并获取天气...";
  els.weatherLocation.textContent = "定位中...";

  try {
    const response = await fetch("/api/weather", {
      cache: "no-store",
    });
    const payload = await response.json();
    if (!response.ok || !payload.ok) {
      throw new Error(payload.error || "天气获取失败");
    }

    renderWeather(payload.data);
    if (showFeedback) {
      showToast("当前位置天气已更新");
    }
  } catch (error) {
    els.weatherCondition.textContent = "天气获取失败";
    els.weatherLocation.textContent = String(error);
    if (showFeedback) {
      showToast("天气刷新失败");
    }
  }
}

function renderWeather(data) {
  const locationText = [data.city, data.district, data.province].filter(Boolean).join(" · ");

  els.weatherEmoji.textContent = pickWeatherEmoji(data.condition || "");
  els.weatherCondition.textContent = `${data.condition || "-"}  ${data.temp || "-"}°C`;
  els.weatherLocation.textContent = locationText || "-";
  els.weatherTemp.textContent = `${data.temp || "-"}°C`;
  els.weatherFeels.textContent = `${data.feelsLike || "-"}°C`;
  els.weatherHumidity.textContent = `${data.humidity || "-"}%`;
  els.weatherWind.textContent = `${data.windDir || "-"} ${data.windScale || "-"}级`;
  els.weatherPrecip.textContent = `${data.precip || "-"} mm`;
  els.weatherPressure.textContent = `${data.pressure || "-"} hPa`;
  els.weatherUpdateText.textContent = `更新时间：${data.updateTime || "-"}`;
}

function pickWeatherEmoji(conditionText) {
  if (conditionText.includes("雷")) {
    return "⛈️";
  }
  if (conditionText.includes("雪")) {
    return "❄️";
  }
  if (conditionText.includes("雨")) {
    return "🌧️";
  }
  if (conditionText.includes("晴")) {
    return "☀️";
  }
  if (conditionText.includes("云") || conditionText.includes("阴")) {
    return "☁️";
  }
  if (conditionText.includes("雾") || conditionText.includes("霾")) {
    return "🌫️";
  }
  return "⛅";
}

// 轻提示
function showToast(message) {
  if (!message) {
    return;
  }

  els.toast.textContent = message;
  els.toast.classList.add("show");

  if (toastTimer !== null) {
    window.clearTimeout(toastTimer);
  }

  toastTimer = window.setTimeout(() => {
    els.toast.classList.remove("show");
  }, 1800);
}

function shuffle(list) {
  for (let i = list.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

function randomFrom(list) {
  if (list.length === 0) {
    return "-";
  }
  return list[Math.floor(Math.random() * list.length)];
}
