(() => {
  "use strict";

  const readLocal = (key, fallback) => {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch {
      return fallback;
    }
  };
  const writeLocal = (key, value) => {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
  };
  const body = document.getElementById("score-rows");
  const table = document.getElementById("score-table");
  const empty = document.getElementById("records-empty");
  const clearButton = document.getElementById("clear-scores");
  const form = document.getElementById("mission-form");
  const feedback = document.getElementById("mission-feedback");
  const fields = {
    callsign: document.getElementById("mission-callsign"),
    email: document.getElementById("mission-email"),
    consent: document.getElementById("mission-consent")
  };

  const makeCell = (tagName, text) => {
    const cell = document.createElement(tagName);
    cell.textContent = text;
    return cell;
  };
  const formatTime = (seconds) => `${String(Math.floor((Number(seconds) || 0) / 60)).padStart(2, "0")}:${String((Number(seconds) || 0) % 60).padStart(2, "0")}`;

  function renderScores() {
    const records = readLocal("orbit-watch-scores", []);
    const safeRecords = Array.isArray(records) ? records.filter((record) => record && Number.isFinite(Number(record.score))).slice(0, 12) : [];
    body.replaceChildren();
    table.hidden = safeRecords.length === 0;
    empty.hidden = safeRecords.length > 0;
    safeRecords.forEach((record, index) => {
      const row = document.createElement("tr");
      row.append(makeCell("th", String(index + 1).padStart(2, "0")));
      row.append(makeCell("td", String(record.name || "无名舰长").slice(0, 12)));
      row.append(makeCell("td", Math.max(0, Math.floor(Number(record.score) || 0)).toLocaleString("zh-CN")));
      row.append(makeCell("td", `W${String(Math.max(1, Number(record.wave) || 1)).padStart(2, "0")}`));
      row.append(makeCell("td", formatTime(record.time)));
      const date = record.date ? new Date(record.date) : null;
      row.append(makeCell("td", date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit" }) : "—"));
      body.append(row);
    });
  }

  function setError(input, message, errorId) {
    const error = document.getElementById(errorId);
    error.textContent = message;
    if (message) input.setAttribute("aria-invalid", "true");
    else input.removeAttribute("aria-invalid");
    return !message;
  }

  function validateForm() {
    const callsign = fields.callsign.value.trim();
    const callLength = Array.from(callsign).length;
    const callValid = callLength >= 2 && callLength <= 12;
    const email = fields.email.value.trim();
    const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && fields.email.validity.valid;
    const consentValid = fields.consent.checked;
    setError(fields.callsign, callValid ? "" : "请填写 2 到 12 个字符的舰长呼号。", "callsign-error");
    setError(fields.email, emailValid ? "" : "请填写有效的电子邮箱地址。", "email-error");
    setError(fields.consent, consentValid ? "" : "请先确认这是本地演示回执。", "consent-error");
    if (!callValid) fields.callsign.focus();
    else if (!emailValid) fields.email.focus();
    else if (!consentValid) fields.consent.focus();
    return callValid && emailValid && consentValid;
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    feedback.classList.remove("is-visible");
    if (!validateForm()) return;
    const plan = {
      callsign: fields.callsign.value.trim(),
      email: fields.email.value.trim(),
      route: document.getElementById("mission-route").value,
      savedAt: new Date().toISOString()
    };
    const stored = writeLocal("orbit-watch-mission-plan", plan);
    feedback.textContent = stored ? `呼号 ${plan.callsign} 已登记“${plan.route}”计划。回执保存在当前浏览器，没有发送到服务器。` : "浏览器暂时无法保存本地数据，但表单校验已完成；本次回执只显示在当前页面。";
    feedback.classList.add("is-visible");
    feedback.focus?.();
  });

  for (const input of [fields.callsign, fields.email]) {
    input.addEventListener("input", () => {
      input.removeAttribute("aria-invalid");
      const errorId = input === fields.callsign ? "callsign-error" : "email-error";
      document.getElementById(errorId).textContent = "";
    });
  }
  fields.consent.addEventListener("change", () => {
    fields.consent.removeAttribute("aria-invalid");
    document.getElementById("consent-error").textContent = "";
  });

  clearButton.addEventListener("click", () => {
    const records = readLocal("orbit-watch-scores", []);
    if (!Array.isArray(records) || records.length === 0) return;
    if (!window.confirm("确定清除当前浏览器保存的所有航次战绩吗？")) return;
    writeLocal("orbit-watch-scores", []);
    renderScores();
  });

  renderScores();
})();
