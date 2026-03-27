const DEFAULTS = {
  engineerFieldCode: "UF_CRM_ENGINEER",
  successStageId: "WON",
  bonusThreshold: 150000,
  bonusRatePercent: 7
};

const state = {
  usersById: new Map()
};

const elements = {
  reloadButton: document.getElementById("reloadButton"),
  engineerFieldInput: document.getElementById("engineerFieldInput"),
  successStageInput: document.getElementById("successStageInput"),
  bonusThresholdInput: document.getElementById("bonusThresholdInput"),
  bonusRateInput: document.getElementById("bonusRateInput"),
  statusBox: document.getElementById("statusBox"),
  totalDealsValue: document.getElementById("totalDealsValue"),
  successfulDealsValue: document.getElementById("successfulDealsValue"),
  successfulAmountValue: document.getElementById("successfulAmountValue"),
  engineerBonusValue: document.getElementById("engineerBonusValue"),
  engineersTableBody: document.querySelector("#engineersTable tbody"),
  dealsTableBody: document.querySelector("#dealsTable tbody")
};

BX24.init(() => {
  bindEvents();
  loadReport();
});

function bindEvents() {
  elements.reloadButton.addEventListener("click", loadReport);
}

async function loadReport() {
  const config = getConfig();
  setLoadingState(true);
  setStatus("Загружаю сделки и пользователей из Bitrix24...");

  try {
    const [deals, users] = await Promise.all([fetchAllDeals(config.engineerFieldCode), fetchAllUsers()]);
    state.usersById = new Map(users.map((user) => [String(user.ID), buildUserName(user)]));

    const report = buildReport(deals, config);
    renderSummary(report.summary);
    renderGroupedTable(report.byEngineer);
    renderDeals(report.successfulDeals);

    setStatus(
      `Отчет готов. Загружено сделок: ${report.summary.totalDeals}. Успешных: ${report.summary.successfulDeals}.`,
      "success"
    );
  } catch (error) {
    console.error(error);
    setStatus(`Ошибка: ${error.message}`, "error");
  } finally {
    setLoadingState(false);
  }
}

function getConfig() {
  return {
    engineerFieldCode: (elements.engineerFieldInput.value || DEFAULTS.engineerFieldCode).trim(),
    successStageId: (elements.successStageInput.value || DEFAULTS.successStageId).trim(),
    bonusThreshold: Number(elements.bonusThresholdInput.value || DEFAULTS.bonusThreshold),
    bonusRatePercent: Number(elements.bonusRateInput.value || DEFAULTS.bonusRatePercent)
  };
}

async function fetchAllDeals(engineerFieldCode) {
  return fetchAll("crm.deal.list", {
    order: { ID: "ASC" },
    select: ["ID", "TITLE", "STAGE_ID", "OPPORTUNITY", engineerFieldCode]
  });
}

async function fetchAllUsers() {
  return fetchAll("user.get", {
    sort: "ID",
    order: "ASC"
  });
}

async function fetchAll(method, params) {
  const items = [];
  let start = 0;

  while (start !== null) {
    const response = await callMethod(method, { ...params, start });
    items.push(...response.data);
    start = response.next;
  }

  return items;
}

function callMethod(method, params) {
  return new Promise((resolve, reject) => {
    BX24.callMethod(method, params, (result) => {
      if (result.error()) {
        reject(new Error(result.error_description() || result.error()));
        return;
      }

      resolve({
        data: result.data(),
        next: typeof result.more === "function" && result.more() ? result.next() : null
      });
    });
  });
}

function buildReport(deals, config) {
  const byEngineer = new Map();
  const successfulDeals = [];

  let successfulAmount = 0;
  let engineerBonus = 0;
  let successfulDealsCount = 0;

  deals.forEach((deal) => {
    const amount = Number(deal.OPPORTUNITY || 0);
    const engineer = normalizeEngineerValue(deal[config.engineerFieldCode]);
    const isSuccessful = deal.STAGE_ID === config.successStageId;
    const bonus = isSuccessful && amount > config.bonusThreshold
      ? amount * (config.bonusRatePercent / 100)
      : 0;

    incrementEngineer(byEngineer, engineer.label, amount, isSuccessful, bonus);

    if (isSuccessful) {
      successfulDeals.push({
        id: deal.ID,
        title: deal.TITLE || `Сделка #${deal.ID}`,
        engineerName: engineer.label,
        amount,
        bonus
      });
      successfulDealsCount += 1;
      successfulAmount += amount;
      engineerBonus += bonus;
    }
  });

  return {
    summary: {
      totalDeals: deals.length,
      successfulDeals: successfulDealsCount,
      successfulAmount,
      engineerBonus
    },
    byEngineer: Array.from(byEngineer.values()).sort((left, right) => {
      if (right.successfulAmount !== left.successfulAmount) {
        return right.successfulAmount - left.successfulAmount;
      }

      return right.successfulDeals - left.successfulDeals;
    }),
    successfulDeals: successfulDeals.sort((left, right) => right.amount - left.amount)
  };
}

function normalizeEngineerValue(rawValue) {
  if (Array.isArray(rawValue)) {
    const names = rawValue
      .map((item) => String(item || "").trim())
      .filter(Boolean)
      .map((item) => getUserName(item, item));

    if (names.length) {
      return { label: names.join(", ") };
    }
  }

  const value = String(rawValue || "").trim();
  if (!value) {
    return { label: "Не указан" };
  }

  return { label: getUserName(value, value) };
}

function incrementEngineer(map, name, amount, isSuccessful, bonus) {
  if (!map.has(name)) {
    map.set(name, {
      name,
      totalDeals: 0,
      successfulDeals: 0,
      successfulAmount: 0,
      bonus: 0
    });
  }

  const entry = map.get(name);
  entry.totalDeals += 1;

  if (isSuccessful) {
    entry.successfulDeals += 1;
    entry.successfulAmount += amount;
    entry.bonus += bonus;
  }
}

function renderSummary(summary) {
  elements.totalDealsValue.textContent = formatInteger(summary.totalDeals);
  elements.successfulDealsValue.textContent = formatInteger(summary.successfulDeals);
  elements.successfulAmountValue.textContent = formatCurrency(summary.successfulAmount);
  elements.engineerBonusValue.textContent = formatCurrency(summary.engineerBonus);
}

function renderGroupedTable(rows) {
  if (!rows.length) {
    elements.engineersTableBody.innerHTML = '<tr><td colspan="5">Нет данных</td></tr>';
    return;
  }

  elements.engineersTableBody.innerHTML = rows.map((row) => `
    <tr>
      <td>${escapeHtml(row.name)}</td>
      <td>${formatInteger(row.totalDeals)}</td>
      <td>${formatInteger(row.successfulDeals)}</td>
      <td>${formatCurrency(row.successfulAmount)}</td>
      <td>${formatCurrency(row.bonus)}</td>
    </tr>
  `).join("");
}

function renderDeals(deals) {
  if (!deals.length) {
    elements.dealsTableBody.innerHTML = '<tr><td colspan="5">Успешные сделки не найдены</td></tr>';
    return;
  }

  elements.dealsTableBody.innerHTML = deals.map((deal) => `
    <tr>
      <td>${escapeHtml(String(deal.id))}</td>
      <td>${escapeHtml(deal.title)}</td>
      <td>${escapeHtml(deal.engineerName)}</td>
      <td>${formatCurrency(deal.amount)}</td>
      <td>${formatCurrency(deal.bonus)}</td>
    </tr>
  `).join("");
}

function getUserName(userId, fallback) {
  if (!userId) {
    return fallback;
  }

  return state.usersById.get(String(userId)) || fallback;
}

function buildUserName(user) {
  return [user.NAME, user.LAST_NAME].filter(Boolean).join(" ").trim() || user.EMAIL || `ID ${user.ID}`;
}

function setLoadingState(isLoading) {
  elements.reloadButton.disabled = isLoading;
}

function setStatus(message, type = "") {
  elements.statusBox.className = `panel status-box ${type}`.trim();
  elements.statusBox.textContent = message;
}

function formatCurrency(value) {
  return new Intl.NumberFormat("ru-RU", {
    style: "currency",
    currency: "RUB",
    maximumFractionDigits: 0
  }).format(value || 0);
}

function formatInteger(value) {
  return new Intl.NumberFormat("ru-RU").format(value || 0);
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
