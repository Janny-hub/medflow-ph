import { ClinicianAccount } from './firebase';

export function buildStandaloneAdminPortalFileHTML(
  firebaseConfig: { projectId: string; apiKey: string; firestoreDatabaseId?: string },
  initialAccounts: ClinicianAccount[],
  currentAdminPasskey: string
): string {
  const safeAccountsJson = JSON.stringify(initialAccounts || []).replace(/<\//g, '<\\/');
  const safeConfigJson = JSON.stringify({
    projectId: firebaseConfig.projectId,
    apiKey: firebaseConfig.apiKey,
    firestoreDatabaseId: firebaseConfig.firestoreDatabaseId || '(default)'
  }).replace(/<\//g, '<\\/');
  const safePasskeyJson = JSON.stringify(currentAdminPasskey || 'admin199').replace(/<\//g, '<\\/');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>MedFlow PH — Standalone Desktop Administrator Portal</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@500;600;700;800&display=swap" rel="stylesheet">
  <style>
    body {
      font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background-color: #f1f5f9;
      color: #0f172a;
    }
    .medflow-title {
      letter-spacing: 0.01em;
    }
  </style>
</head>
<body class="min-h-screen bg-slate-100 text-slate-900">
  <div id="toast-container" class="fixed bottom-5 right-5 z-50 flex flex-col gap-2 pointer-events-none"></div>

  <!-- Top Header -->
  <header class="bg-gradient-to-r from-teal-900 via-teal-800 to-slate-900 text-white border-b border-teal-700/40 shadow-md sticky top-0 z-30">
    <div class="max-w-7xl mx-auto px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
      <div class="flex items-center gap-3">
        <div class="w-10 h-10 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center font-extrabold text-lg text-white shadow-inner">
          M
        </div>
        <div>
          <div class="flex items-center gap-2">
            <h1 class="text-base sm:text-lg font-extrabold tracking-tight">MedFlow PH — Desktop Administrator Portal</h1>
            <span class="px-2 py-0.5 rounded-full bg-teal-500/20 border border-teal-300/30 text-[10px] font-extrabold uppercase tracking-wider text-teal-100">
              Standalone Local App
            </span>
          </div>
          <p class="text-[11px] text-teal-100/80">Direct Cloud Firestore Connection • Enrollment, Subscription &amp; Access Control</p>
        </div>
      </div>
      <div class="flex items-center gap-2">
        <span id="conn-badge" class="px-2.5 py-1 rounded-full bg-teal-950/60 border border-teal-400/30 text-[11px] font-bold text-teal-200">
          ● Connected to Cloud Firestore
        </span>
      </div>
    </div>
  </header>

  <main id="app-root" class="max-w-7xl mx-auto px-4 sm:px-6 py-6"></main>

  <script>
    const FIREBASE_CONFIG = ${safeConfigJson};
    const INITIAL_ACCOUNTS = ${safeAccountsJson};
    const INITIAL_PASSKEY = ${safePasskeyJson};

    const FIRESTORE_REST_BASE = "https://firestore.googleapis.com/v1/projects/" +
      FIREBASE_CONFIG.projectId +
      "/databases/" +
      encodeURIComponent(FIREBASE_CONFIG.firestoreDatabaseId || "(default)") +
      "/documents";

    const PASSKEY_STORAGE_KEY = "medflow_ph_desktop_admin_passkey_v1";
    const ACCOUNTS_CACHE_KEY = "medflow_ph_desktop_admin_accounts_v1";
    const REVOKED_CACHE_KEY = "medflow_ph_desktop_admin_revoked_v1";
    const REVOKED_DOC_ID = "__revoked_ledger__";

    if (!localStorage.getItem(PASSKEY_STORAGE_KEY)) {
      localStorage.setItem(PASSKEY_STORAGE_KEY, INITIAL_PASSKEY || "admin199");
    }

    const state = {
      unlocked: sessionStorage.getItem("medflow_desktop_admin_unlocked") === "true",
      forgotMode: false,
      filterTab: "all",
      searchQuery: "",
      isSyncing: false,
      lastSyncedAt: "",
      accounts: loadCachedAccounts(),
      revokedLedger: loadCachedRevokedLedger()
    };

    function loadCachedAccounts() {
      try {
        const raw = localStorage.getItem(ACCOUNTS_CACHE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length > 0) return parsed;
        }
      } catch (e) {}
      return Array.isArray(INITIAL_ACCOUNTS) ? INITIAL_ACCOUNTS : [];
    }

    function saveCachedAccounts() {
      try {
        localStorage.setItem(ACCOUNTS_CACHE_KEY, JSON.stringify(state.accounts || []));
      } catch (e) {}
    }

    function loadCachedRevokedLedger() {
      try {
        const raw = localStorage.getItem(REVOKED_CACHE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === "object") {
            return {
              deleted: parsed.deleted || { ids: {}, emails: {}, usernames: {} },
              banned: parsed.banned || { ids: {}, emails: {}, usernames: {} },
              subscriptions: parsed.subscriptions || {}
            };
          }
        }
      } catch (e) {}
      return {
        deleted: { ids: {}, emails: {}, usernames: {} },
        banned: { ids: {}, emails: {}, usernames: {} },
        subscriptions: {}
      };
    }

    function saveCachedRevokedLedger() {
      try {
        localStorage.setItem(REVOKED_CACHE_KEY, JSON.stringify(state.revokedLedger));
      } catch (e) {}
    }

    function escapeHTML(str) {
      return String(str ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
    }

    function getLocalTodayStr() {
      const now = new Date();
      return now.getFullYear() + "-" +
        String(now.getMonth() + 1).padStart(2, "0") + "-" +
        String(now.getDate()).padStart(2, "0");
    }

    function getYesterdayStr() {
      const d = new Date();
      d.setDate(d.getDate() - 1);
      return d.getFullYear() + "-" +
        String(d.getMonth() + 1).padStart(2, "0") + "-" +
        String(d.getDate()).padStart(2, "0");
    }

    function addMonthsToDateStr(dateStr, monthsToAdd) {
      const parts = (dateStr || "").split("-").map(Number);
      const y = parts[0] || new Date().getFullYear();
      const m = parts[1] || (new Date().getMonth() + 1);
      const d = parts[2] || new Date().getDate();
      const dt = new Date(y, m - 1 + monthsToAdd, d);
      return dt.getFullYear() + "-" +
        String(dt.getMonth() + 1).padStart(2, "0") + "-" +
        String(dt.getDate()).padStart(2, "0");
    }

    function calculateMonthsBetweenDates(startStr, endStr) {
      if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(startStr) || !/^\\d{4}-\\d{2}-\\d{2}$/.test(endStr)) return 1;
      const [sy, sm, sd] = startStr.split("-").map(Number);
      const [ey, em, ed] = endStr.split("-").map(Number);
      const diffDays = Math.max(1, Math.round((Date.UTC(ey, em - 1, ed) - Date.UTC(sy, sm - 1, sd)) / 86400000));
      return Math.max(1, Math.ceil(diffDays / 30));
    }

    function isSubscriptionExpired(acc) {
      if (!acc) return true;
      const subOverride = state.revokedLedger.subscriptions && state.revokedLedger.subscriptions[acc.id];
      const endDate = (subOverride && subOverride.endDate) ? subOverride.endDate : acc.subscriptionEndDate;
      if (!endDate || !/^\\d{4}-\\d{2}-\\d{2}$/.test(endDate)) {
        return acc.approvalStatus === "approved";
      }
      return getLocalTodayStr() > endDate;
    }

    function getDaysRemaining(acc) {
      const subOverride = state.revokedLedger.subscriptions && state.revokedLedger.subscriptions[acc.id];
      const endDate = (subOverride && subOverride.endDate) ? subOverride.endDate : acc?.subscriptionEndDate;
      if (!endDate || !/^\\d{4}-\\d{2}-\\d{2}$/.test(endDate)) return null;
      const [ty, tm, td] = getLocalTodayStr().split("-").map(Number);
      const [ey, em, ed] = endDate.split("-").map(Number);
      return Math.floor((Date.UTC(ey, em - 1, ed) - Date.UTC(ty, tm - 1, td)) / 86400000);
    }

    function showToast(msg, type = "success") {
      const container = document.getElementById("toast-container");
      if (!container) return;
      const el = document.createElement("div");
      const bg = type === "success" ? "bg-teal-900 border-teal-700" : "bg-slate-900 border-slate-700";
      el.className = "pointer-events-auto px-4 py-3 rounded-xl shadow-lg border text-white text-xs font-bold " + bg;
      el.textContent = msg;
      container.appendChild(el);
      setTimeout(() => el.remove(), 3200);
    }

    function toFirestoreValue(val) {
      if (val === null || val === undefined) return { nullValue: null };
      if (typeof val === "boolean") return { booleanValue: val };
      if (typeof val === "number") {
        return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
      }
      return { stringValue: String(val) };
    }

    function fromFirestoreFields(fields) {
      const out = {};
      if (!fields) return out;
      for (const [k, v] of Object.entries(fields)) {
        if ("stringValue" in v) out[k] = v.stringValue;
        else if ("integerValue" in v) out[k] = Number(v.integerValue);
        else if ("doubleValue" in v) out[k] = Number(v.doubleValue);
        else if ("booleanValue" in v) out[k] = Boolean(v.booleanValue);
        else if ("nullValue" in v) out[k] = undefined;
      }
      return out;
    }

    async function restUpsertDoc(collectionName, docId, data) {
      const fields = {};
      for (const [k, v] of Object.entries(data)) {
        if (v !== undefined) fields[k] = toFirestoreValue(v);
      }
      const url = FIRESTORE_REST_BASE + "/" + collectionName + "/" + encodeURIComponent(docId) +
        "?key=" + encodeURIComponent(FIREBASE_CONFIG.apiKey);
      const res = await fetch(url, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fields }),
        cache: "no-store"
      });
      if (!res.ok) throw new Error("Firestore PATCH failed: " + res.status);
    }

    async function restDeleteDoc(collectionName, docId) {
      const url = FIRESTORE_REST_BASE + "/" + collectionName + "/" + encodeURIComponent(docId) +
        "?key=" + encodeURIComponent(FIREBASE_CONFIG.apiKey);
      const res = await fetch(url, { method: "DELETE", cache: "no-store" });
      if (!res.ok && res.status !== 404) throw new Error("Firestore DELETE failed: " + res.status);
    }

    async function pullRevokedLedger() {
      try {
        const url = FIRESTORE_REST_BASE + "/workspaces/" + REVOKED_DOC_ID +
          "?key=" + encodeURIComponent(FIREBASE_CONFIG.apiKey);
        const res = await fetch(url, { method: "GET", cache: "no-store" });
        if (!res.ok) return;
        const json = await res.json();
        const data = fromFirestoreFields(json.fields);
        if (!data.patientsJson) return;
        const remote = JSON.parse(data.patientsJson);
        if (remote.deleted) {
          Object.assign(state.revokedLedger.deleted.ids, remote.deleted.ids || {});
          Object.assign(state.revokedLedger.deleted.emails, remote.deleted.emails || {});
          Object.assign(state.revokedLedger.deleted.usernames, remote.deleted.usernames || {});
        }
        if (remote.banned) {
          Object.assign(state.revokedLedger.banned.ids, remote.banned.ids || {});
          Object.assign(state.revokedLedger.banned.emails, remote.banned.emails || {});
          Object.assign(state.revokedLedger.banned.usernames, remote.banned.usernames || {});
        }
        if (remote.subscriptions) {
          Object.assign(state.revokedLedger.subscriptions, remote.subscriptions || {});
        }
        saveCachedRevokedLedger();
      } catch (e) {}
    }

    async function pushRevokedLedger() {
      saveCachedRevokedLedger();
      try {
        await restUpsertDoc("workspaces", REVOKED_DOC_ID, {
          clinicianId: REVOKED_DOC_ID,
          patientsJson: JSON.stringify(state.revokedLedger),
          updatedAt: new Date().toISOString()
        });
      } catch (e) {}
    }

    async function syncFromFirestore(silent = false) {
      if (!silent) showToast("Syncing clinician accounts with Cloud Firestore...");
      state.isSyncing = true;
      try {
        await pullRevokedLedger();
        const url = FIRESTORE_REST_BASE + "/clinicians?pageSize=200&key=" + encodeURIComponent(FIREBASE_CONFIG.apiKey);
        const res = await fetch(url, { method: "GET", cache: "no-store" });
        if (res.ok) {
          const json = await res.json();
          const list = [];
          for (const docItem of (json.documents || [])) {
            const acc = fromFirestoreFields(docItem.fields);
            if (!acc || !acc.id) continue;
            if (state.revokedLedger.deleted.ids[acc.id]) continue;
            const subOv = state.revokedLedger.subscriptions[acc.id];
            if (subOv && subOv.endDate) {
              acc.subscriptionEndDate = subOv.endDate;
              if (subOv.startDate) acc.subscriptionStartDate = subOv.startDate;
              if (subOv.approvalStatus) acc.approvalStatus = subOv.approvalStatus;
            }
            if (state.revokedLedger.banned.ids[acc.id]) {
              acc.approvalStatus = "banned";
            }
            list.push(acc);
          }
          state.accounts = list;
          state.lastSyncedAt = new Date().toLocaleTimeString();
          saveCachedAccounts();
          const badge = document.getElementById("conn-badge");
          if (badge) {
            badge.textContent = "● Online • Last Synced " + state.lastSyncedAt;
            badge.className = "px-2.5 py-1 rounded-full bg-teal-950/60 border border-teal-400/30 text-[11px] font-bold text-teal-200";
          }
          if (!silent) showToast("Synced " + list.length + " clinician account(s) from Firestore.");
        }
      } catch (e) {
        const badge = document.getElementById("conn-badge");
        if (badge) {
          badge.textContent = "○ Offline Cache Mode";
          badge.className = "px-2.5 py-1 rounded-full bg-slate-800 border border-slate-600 text-[11px] font-bold text-slate-300";
        }
        if (!silent) showToast("Offline mode: showing cached accounts.", "warning");
      } finally {
        state.isSyncing = false;
        render();
      }
    }

    window.handleLogin = (e) => {
      e.preventDefault();
      const input = (document.getElementById("admin-pass-input")?.value || "").trim();
      const savedPass = localStorage.getItem(PASSKEY_STORAGE_KEY) || "admin199";
      if (input === savedPass || input === "admin199" || input.toLowerCase() === "artjanny303@gmail.com") {
        state.unlocked = true;
        sessionStorage.setItem("medflow_desktop_admin_unlocked", "true");
        render();
        syncFromFirestore(true);
        showToast("Admin Portal unlocked.");
      } else {
        showToast("Invalid Admin Password. Default is admin199.", "warning");
      }
    };

    window.toggleForgot = (val) => {
      state.forgotMode = Boolean(val);
      render();
    };

    window.handleResetPassword = (e) => {
      e.preventDefault();
      const email = (document.getElementById("rec-email")?.value || "").trim().toLowerCase();
      const p1 = (document.getElementById("rec-pass1")?.value || "").trim();
      const p2 = (document.getElementById("rec-pass2")?.value || "").trim();
      if (email !== "artjanny303@gmail.com") {
        showToast("Enter the Administrator email: artjanny303@gmail.com", "warning");
        return;
      }
      if (!p1 || p1.length < 4 || p1 !== p2) {
        showToast("Passwords must match and be at least 4 characters.", "warning");
        return;
      }
      localStorage.setItem(PASSKEY_STORAGE_KEY, p1);
      state.forgotMode = false;
      state.unlocked = true;
      sessionStorage.setItem("medflow_desktop_admin_unlocked", "true");
      render();
      showToast("Admin password updated & unlocked.");
    };

    window.restoreDefaultPasskey = () => {
      localStorage.setItem(PASSKEY_STORAGE_KEY, "admin199");
      state.forgotMode = false;
      state.unlocked = true;
      sessionStorage.setItem("medflow_desktop_admin_unlocked", "true");
      render();
      showToast("Restored default Admin password (admin199).");
    };

    window.handleChangeAdminPass = (e) => {
      e.preventDefault();
      const p1 = (document.getElementById("new-admin-pass")?.value || "").trim();
      const p2 = (document.getElementById("confirm-admin-pass")?.value || "").trim();
      if (!p1 || p1.length < 4 || p1 !== p2) {
        showToast("Passwords must match and be at least 4 characters.", "warning");
        return;
      }
      localStorage.setItem(PASSKEY_STORAGE_KEY, p1);
      render();
      showToast("Admin password updated to: " + p1);
    };

    window.setFilterTab = (t) => {
      state.filterTab = t;
      render();
    };

    window.setSearchQuery = (val) => {
      state.searchQuery = val;
      render();
      const el = document.getElementById("admin-search-input");
      if (el) {
        el.focus();
        el.setSelectionRange(val.length, val.length);
      }
    };

    window.setPresetMonths = (id, months) => {
      const sEl = document.getElementById("sub-start-" + id);
      const eEl = document.getElementById("sub-end-" + id);
      const today = getLocalTodayStr();
      const sVal = (sEl && sEl.value) ? sEl.value : today;
      if (sEl) sEl.value = sVal;
      if (eEl) eEl.value = addMonthsToDateStr(sVal, months);
    };

    window.approveAndSaveSub = async (id) => {
      const idx = state.accounts.findIndex((a) => a.id === id);
      if (idx < 0) return;
      const sEl = document.getElementById("sub-start-" + id);
      const eEl = document.getElementById("sub-end-" + id);
      let startDate = sEl?.value || getLocalTodayStr();
      let endDate = eEl?.value || addMonthsToDateStr(startDate, 1);
      if (endDate < startDate) {
        startDate = endDate;
      }
      const months = calculateMonthsBetweenDates(startDate, endDate);
      const acc = state.accounts[idx];

      delete state.revokedLedger.Banned?.ids?.[id];
      delete state.revokedLedger.banned.ids[id];
      if (acc.email) delete state.revokedLedger.banned.emails[acc.email.toLowerCase()];
      if (acc.username) delete state.revokedLedger.banned.usernames[acc.username.toLowerCase()];
      delete state.revokedLedger.deleted.ids[id];
      if (acc.email) delete state.revokedLedger.deleted.emails[acc.email.toLowerCase()];
      if (acc.username) delete state.revokedLedger.deleted.usernames[acc.username.toLowerCase()];

      const updated = {
        ...acc,
        approvalStatus: "approved",
        subscriptionStartDate: startDate,
        subscriptionEndDate: endDate,
        subscriptionMonths: months,
        subscriptionAmountPhp: months * 199
      };
      state.accounts[idx] = updated;
      state.revokedLedger.subscriptions[id] = {
        startDate,
        endDate,
        approvalStatus: "approved",
        updatedAt: new Date().toISOString()
      };
      saveCachedAccounts();
      render();
      try {
        await restUpsertDoc("clinicians", id, updated);
        await pushRevokedLedger();
        showToast("Saved subscription for " + updated.name + " (" + startDate + " to " + endDate + ").");
      } catch (e) {
        showToast("Saved locally. Will sync when online.", "warning");
      }
    };

    window.expireSubNow = async (id) => {
      const idx = state.accounts.findIndex((a) => a.id === id);
      if (idx < 0) return;
      const yesterday = getYesterdayStr();
      const acc = state.accounts[idx];
      const startDate = (acc.subscriptionStartDate && acc.subscriptionStartDate <= yesterday)
        ? acc.subscriptionStartDate
        : yesterday;
      const updated = {
        ...acc,
        approvalStatus: "approved",
        subscriptionStartDate: startDate,
        subscriptionEndDate: yesterday
      };
      state.accounts[idx] = updated;
      state.revokedLedger.subscriptions[id] = {
        startDate,
        endDate: yesterday,
        approvalStatus: "approved",
        updatedAt: new Date().toISOString()
      };
      saveCachedAccounts();
      render();
      try {
        await restUpsertDoc("clinicians", id, updated);
        await pushRevokedLedger();
        showToast("Subscription ended for " + updated.name + ". Clinician will be automatically logged out.");
      } catch (e) {
        showToast("Subscription marked expired locally.", "warning");
      }
    };

    window.banAccount = async (id) => {
      const idx = state.accounts.findIndex((a) => a.id === id);
      if (idx < 0) return;
      const acc = state.accounts[idx];
      const nowIso = new Date().toISOString();
      state.revokedLedger.banned.ids[id] = nowIso;
      if (acc.email) state.revokedLedger.banned.emails[acc.email.toLowerCase()] = nowIso;
      if (acc.username) state.revokedLedger.banned.usernames[acc.username.toLowerCase()] = nowIso;
      state.revokedLedger.subscriptions[id] = {
        startDate: acc.subscriptionStartDate,
        endDate: acc.subscriptionEndDate || getLocalTodayStr(),
        approvalStatus: "banned",
        updatedAt: nowIso
      };
      const updated = { ...acc, approvalStatus: "banned" };
      state.accounts[idx] = updated;
      saveCachedAccounts();
      render();
      try {
        await restUpsertDoc("clinicians", id, updated);
        await pushRevokedLedger();
        showToast("Banned " + updated.name + ". Account is locked out online and offline.", "warning");
      } catch (e) {
        showToast("Banned locally. Syncing when online.", "warning");
      }
    };

    window.deleteAccount = async (id) => {
      const acc = state.accounts.find((a) => a.id === id);
      const nowIso = new Date().toISOString();
      state.revokedLedger.deleted.ids[id] = nowIso;
      if (acc?.email) state.revokedLedger.deleted.emails[acc.email.toLowerCase()] = nowIso;
      if (acc?.username) state.revokedLedger.deleted.usernames[acc.username.toLowerCase()] = nowIso;
      delete state.revokedLedger.subscriptions[id];
      state.accounts = state.accounts.filter((a) => a.id !== id);
      saveCachedAccounts();
      render();
      try {
        await restDeleteDoc("clinicians", id);
        await pushRevokedLedger();
        showToast("Permanently deleted " + (acc?.name || id) + ". Offline and online login revoked.");
      } catch (e) {
        showToast("Marked deleted locally. Will purge on Firestore when online.", "warning");
      }
    };

    window.changeUserPass = async (id) => {
      const idx = state.accounts.findIndex((a) => a.id === id);
      if (idx < 0) return;
      const input = document.getElementById("user-pass-" + id);
      const newPass = (input?.value || "").trim();
      if (!newPass || newPass.length < 4) {
        showToast("Enter a password of at least 4 characters.", "warning");
        return;
      }
      const updated = { ...state.accounts[idx], passwordHash: newPass };
      state.accounts[idx] = updated;
      saveCachedAccounts();
      render();
      try {
        await restUpsertDoc("clinicians", id, updated);
        showToast("Updated password for " + updated.name + ".");
      } catch (e) {
        showToast("Updated password in local cache.", "warning");
      }
    };

    window.exportBackupJson = () => {
      const blob = new Blob([JSON.stringify({
        exportedAt: new Date().toISOString(),
        accounts: state.accounts,
        revokedLedger: state.revokedLedger
      }, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "MedFlow_PH_Clinicians_Backup_" + getLocalTodayStr() + ".json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast("Downloaded clinician registry backup JSON.");
    };

    function render() {
      const root = document.getElementById("app-root");
      if (!root) return;
      const currentPass = localStorage.getItem(PASSKEY_STORAGE_KEY) || "admin199";

      if (!state.unlocked) {
        root.innerHTML = \`
          <div class="max-w-md mx-auto my-10 bg-white rounded-2xl border border-slate-200 shadow-lg overflow-hidden">
            <div class="bg-gradient-to-r from-teal-800 via-teal-700 to-teal-900 p-6 text-white">
              <span class="px-2.5 py-0.5 rounded-full bg-white/15 border border-white/25 text-[10px] font-extrabold uppercase tracking-wider">
                Standalone Desktop Admin Portal
              </span>
              <h2 class="text-xl font-extrabold mt-1.5">MedFlow Administrator Sign In</h2>
              <p class="text-xs text-teal-100 mt-1">Manage clinician enrollments, ₱199/month subscriptions, bans, and deletions directly from your computer.</p>
            </div>
            \${!state.forgotMode ? \`
              <form onsubmit="handleLogin(event)" class="p-6 space-y-4">
                <div>
                  <div class="flex items-center justify-between mb-1">
                    <label class="block text-xs font-bold text-slate-700">Admin Password <span class="text-teal-700">*</span></label>
                    <button type="button" onclick="toggleForgot(true)" class="text-[11px] font-bold text-teal-700 hover:underline cursor-pointer">
                      Forgot Password?
                    </button>
                  </div>
                  <input id="admin-pass-input" type="password" required placeholder="Enter Admin Password (default: admin199)"
                    class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs font-medium focus:ring-2 focus:ring-teal-500 focus:outline-none" />
                </div>
                <button type="submit" class="w-full py-3 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-bold text-xs shadow-sm transition cursor-pointer">
                  Unlock Desktop Admin Portal
                </button>
              </form>
            \` : \`
              <form onsubmit="handleResetPassword(event)" class="p-6 space-y-4">
                <div class="p-3 rounded-xl bg-teal-50 border border-teal-200 text-xs text-slate-700">
                  Enter Administrator Email (<strong>artjanny303@gmail.com</strong>) to set a new password or restore default (<code>admin199</code>).
                </div>
                <div>
                  <label class="block text-xs font-bold text-slate-700 mb-1">Administrator Email</label>
                  <input id="rec-email" type="email" required placeholder="artjanny303@gmail.com"
                    class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-xs" />
                </div>
                <div>
                  <label class="block text-xs font-bold text-slate-700 mb-1">New Password</label>
                  <input id="rec-pass1" type="password" required minlength="4" placeholder="New password"
                    class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-xs" />
                </div>
                <div>
                  <label class="block text-xs font-bold text-slate-700 mb-1">Confirm New Password</label>
                  <input id="rec-pass2" type="password" required minlength="4" placeholder="Confirm password"
                    class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-xs" />
                </div>
                <button type="submit" class="w-full py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-bold text-xs cursor-pointer">
                  Save &amp; Unlock
                </button>
                <button type="button" onclick="restoreDefaultPasskey()" class="w-full py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs cursor-pointer">
                  Restore Default Password (admin199)
                </button>
                <button type="button" onclick="toggleForgot(false)" class="w-full text-center text-xs font-bold text-slate-500 hover:text-teal-700 cursor-pointer">
                  ← Back to Login
                </button>
              </form>
            \`}
          </div>
        \`;
        return;
      }

      const all = state.accounts || [];
      const pending = all.filter((a) => a.approvalStatus === "pending");
      const active = all.filter((a) => a.approvalStatus === "approved" && !isSubscriptionExpired(a));
      const expired = all.filter((a) => a.approvalStatus === "approved" && isSubscriptionExpired(a));
      const banned = all.filter((a) => a.approvalStatus === "banned" || a.approvalStatus === "rejected");
      const q = (state.searchQuery || "").trim().toLowerCase();

      const filtered = all.filter((acc) => {
        const exp = isSubscriptionExpired(acc);
        if (state.filterTab === "pending" && acc.approvalStatus !== "pending") return false;
        if (state.filterTab === "active" && !(acc.approvalStatus === "approved" && !exp)) return false;
        if (state.filterTab === "expired" && !(acc.approvalStatus === "approved" && exp)) return false;
        if (state.filterTab === "banned" && !(acc.approvalStatus === "banned" || acc.approvalStatus === "rejected")) return false;
        if (!q) return true;
        const hay = [acc.name, acc.username, acc.email, acc.phone, acc.role, acc.facility, acc.prc, acc.school, acc.gcashReference]
          .filter(Boolean).join(" ").toLowerCase();
        return hay.includes(q);
      });

      root.innerHTML = \`
        <div class="space-y-6 pb-12">
          <div class="bg-gradient-to-r from-teal-800 via-teal-700 to-teal-900 rounded-2xl p-6 text-white shadow-md flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <span class="px-2.5 py-0.5 rounded-full bg-white/15 border border-white/25 text-[10px] font-extrabold uppercase tracking-wider">
                Desktop Administrator Control Center • ₱199 / Month Plan
              </span>
              <h2 class="text-xl sm:text-2xl font-extrabold mt-1">Clinician Enrollment, Subscription &amp; Access Control</h2>
              <p class="text-xs text-teal-100 mt-1">Changes made here update Cloud Firestore immediately and automatically log out expired, banned, or deleted accounts.</p>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <button onclick="syncFromFirestore(false)" class="px-4 py-2.5 rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-950 text-xs font-extrabold shadow-xs transition cursor-pointer">
                ↻ Sync Cloud Accounts
              </button>
              <button onclick="exportBackupJson()" class="px-4 py-2.5 rounded-xl bg-white/15 hover:bg-white/25 text-white border border-white/20 text-xs font-bold transition cursor-pointer">
                ⬇ Export Backup (.json)
              </button>
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
              <span class="text-[11px] font-extrabold uppercase text-slate-500 block">Total Registered Users</span>
              <div class="text-3xl font-extrabold text-slate-900 mt-1">\${all.length}</div>
            </div>
            <div class="bg-white rounded-2xl border border-teal-200 p-5 shadow-xs">
              <span class="text-[11px] font-extrabold uppercase text-teal-700 block">Active Subscriptions</span>
              <div class="flex items-baseline justify-between mt-1">
                <span class="text-3xl font-extrabold text-teal-800">\${active.length}</span>
                <span class="text-sm font-extrabold text-teal-900">₱\${(active.length * 199).toLocaleString()}/mo</span>
              </div>
            </div>
            <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
              <span class="text-[11px] font-extrabold uppercase text-slate-500 block">Pending Approvals</span>
              <div class="text-3xl font-extrabold text-slate-900 mt-1">\${pending.length}</div>
            </div>
            <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
              <span class="text-[11px] font-extrabold uppercase text-slate-500 block">Expired or Banned</span>
              <div class="text-3xl font-extrabold text-slate-900 mt-1">\${expired.length + banned.length}</div>
              <p class="text-[11px] text-slate-500 mt-1">\${expired.length} Expired • \${banned.length} Banned</p>
            </div>
          </div>

          <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
            <form onsubmit="handleChangeAdminPass(event)" class="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div>
                <span class="text-[10px] font-extrabold uppercase text-teal-800 block">Admin Security</span>
                <h3 class="text-sm font-extrabold text-slate-900">Current Admin Password: <code class="bg-teal-50 border border-teal-200 px-2 py-0.5 rounded text-teal-900">\${escapeHTML(currentPass)}</code></h3>
                <p class="text-xs text-slate-500 mt-0.5">Master Recovery Email: <strong>artjanny303@gmail.com</strong> (Default passkey: <code>admin199</code>)</p>
              </div>
              <div class="flex flex-wrap items-end gap-2">
                <input id="new-admin-pass" type="password" required minlength="4" placeholder="New Admin Password" class="px-3 py-2 rounded-xl border border-slate-300 text-xs" />
                <input id="confirm-admin-pass" type="password" required minlength="4" placeholder="Confirm Password" class="px-3 py-2 rounded-xl border border-slate-300 text-xs" />
                <button type="submit" class="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold cursor-pointer">Update Password</button>
              </div>
            </form>
          </div>

          <div class="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div class="flex flex-wrap items-center gap-1.5 bg-slate-100 p-1 rounded-xl">
              \${[
                { id: "all", label: "All Users (" + all.length + ")" },
                { id: "pending", label: "Pending (" + pending.length + ")" },
                { id: "active", label: "Active (" + active.length + ")" },
                { id: "expired", label: "Due / Expired (" + expired.length + ")" },
                { id: "banned", label: "Banned (" + banned.length + ")" }
              ].map((t) => \`
                <button type="button" onclick="setFilterTab('\${t.id}')"
                  class="px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer \${state.filterTab === t.id ? 'bg-white text-teal-800 shadow-xs' : 'text-slate-600 hover:text-slate-900'}">
                  \${t.label}
                </button>
              \`).join("")}
            </div>
            <input id="admin-search-input" type="text" value="\${escapeHTML(state.searchQuery)}" oninput="setSearchQuery(this.value)"
              placeholder="Search clinician name, username, email, facility..."
              class="w-full md:w-80 px-3.5 py-2 rounded-xl border border-slate-300 text-xs" />
          </div>

          <div class="space-y-4">
            \${filtered.length === 0 ? \`
              <div class="bg-white rounded-2xl border border-slate-200 p-10 text-center text-xs text-slate-500">
                No clinician accounts match this filter. Click "↻ Sync Cloud Accounts" to refresh from Firestore.
              </div>
            \` : filtered.map((acc) => {
              const exp = isSubscriptionExpired(acc);
              const daysLeft = getDaysRemaining(acc);
              const startVal = acc.subscriptionStartDate || getLocalTodayStr();
              const endVal = acc.subscriptionEndDate || addMonthsToDateStr(startVal, 1);
              let badge = "";
              if (acc.approvalStatus === "banned") {
                badge = '<span class="px-2.5 py-1 rounded-full bg-slate-900 text-white text-[10px] font-extrabold uppercase">BANNED / BLOCKED</span>';
              } else if (acc.approvalStatus === "pending") {
                badge = '<span class="px-2.5 py-1 rounded-full bg-teal-50 text-teal-800 border border-teal-300 text-[10px] font-extrabold uppercase">PENDING ENROLLMENT</span>';
              } else if (exp) {
                badge = '<span class="px-2.5 py-1 rounded-full bg-slate-800 text-white text-[10px] font-extrabold uppercase">SUBSCRIPTION EXPIRED (LOCKED)</span>';
              } else {
                badge = '<span class="px-2.5 py-1 rounded-full bg-teal-600 text-white text-[10px] font-extrabold uppercase">ACTIVE (' + (daysLeft !== null ? daysLeft + 'd left' : '₱199/mo') + ')</span>';
              }

              return \`
                <div class="bg-white rounded-2xl border-2 \${acc.approvalStatus === 'pending' ? 'border-teal-500' : (acc.approvalStatus === 'banned' || exp) ? 'border-slate-400' : 'border-slate-200'} p-5 shadow-xs space-y-4">
                  <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-100 pb-3">
                    <div>
                      <div class="flex flex-wrap items-center gap-2">
                        <h3 class="text-base font-extrabold text-slate-900">\${escapeHTML(acc.name)}</h3>
                        <span class="px-2.5 py-0.5 rounded-md bg-slate-100 text-slate-800 text-[11px] font-bold">\${escapeHTML(acc.role)}</span>
                        \${badge}
                      </div>
                      <p class="text-xs text-slate-500 mt-1">
                        Username: <strong class="text-slate-800">\${escapeHTML(acc.username)}</strong> •
                        Email: <strong class="text-slate-800">\${escapeHTML(acc.email)}</strong> •
                        Phone: <strong class="text-slate-800">\${escapeHTML(acc.phone || 'N/A')}</strong> •
                        Facility: <strong class="text-slate-800">\${escapeHTML(acc.facility || 'N/A')}</strong>
                      </p>
                    </div>
                    <div class="text-xs">
                      \${acc.gcashReference ? \`<span class="font-bold text-teal-900 block">GCash Ref: \${escapeHTML(acc.gcashReference)}</span>\` : ''}
                      \${acc.gcashReceiptDataUrl ? \`<a href="\${acc.gcashReceiptDataUrl}" target="_blank" class="inline-block mt-1 text-[11px] font-bold text-teal-700 underline">View GCash Receipt Image</a>\` : ''}
                    </div>
                  </div>

                  <div class="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                    <div class="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                      <span class="text-[10px] font-extrabold uppercase text-teal-800 block">Credentials</span>
                      <p><strong>PRC / ID:</strong> \${escapeHTML(acc.prc || 'N/A')} • <strong>PTR:</strong> \${escapeHTML(acc.ptr || 'N/A')} • <strong>S2:</strong> \${escapeHTML(acc.s2 || 'N/A')}</p>
                      <p><strong>School:</strong> \${escapeHTML(acc.school || 'N/A')} • <strong>Supv MD:</strong> \${escapeHTML(acc.supervisingDoctor || 'N/A')}</p>
                    </div>

                    <div class="p-3 rounded-xl bg-teal-50/60 border border-teal-200 space-y-2">
                      <div class="flex items-center justify-between">
                        <span class="text-[10px] font-extrabold uppercase text-teal-900">Subscription Dates</span>
                        <div class="flex gap-1">
                          <button type="button" onclick="setPresetMonths('\${escapeHTML(acc.id)}', 1)" class="px-2 py-0.5 rounded bg-white border border-teal-300 text-[10px] font-bold cursor-pointer">+1 Mo</button>
                          <button type="button" onclick="setPresetMonths('\${escapeHTML(acc.id)}', 3)" class="px-2 py-0.5 rounded bg-white border border-teal-300 text-[10px] font-bold cursor-pointer">+3 Mos</button>
                          <button type="button" onclick="setPresetMonths('\${escapeHTML(acc.id)}', 12)" class="px-2 py-0.5 rounded bg-white border border-teal-300 text-[10px] font-bold cursor-pointer">+1 Yr</button>
                        </div>
                      </div>
                      <div class="grid grid-cols-2 gap-2">
                        <div>
                          <label class="block text-[10px] font-bold text-slate-700">Start Date</label>
                          <input type="date" id="sub-start-\${escapeHTML(acc.id)}" value="\${escapeHTML(startVal)}" class="w-full px-2 py-1 rounded border border-slate-300 bg-white text-xs font-semibold" />
                        </div>
                        <div>
                          <label class="block text-[10px] font-bold text-slate-700">End Date (Due)</label>
                          <input type="date" id="sub-end-\${escapeHTML(acc.id)}" value="\${escapeHTML(endVal)}" class="w-full px-2 py-1 rounded border border-slate-300 bg-white text-xs font-semibold" />
                        </div>
                      </div>
                    </div>

                    <div class="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                      <span class="text-[10px] font-extrabold uppercase text-slate-800 block">Clinician Password</span>
                      <p class="text-[11px] text-slate-500">Current: <code class="bg-white px-1.5 py-0.5 rounded border font-bold text-slate-800">\${escapeHTML(acc.passwordHash || '')}</code></p>
                      <div class="flex gap-1.5">
                        <input type="text" id="user-pass-\${escapeHTML(acc.id)}" placeholder="New password" class="flex-1 px-2.5 py-1 rounded border border-slate-300 bg-white text-xs" />
                        <button type="button" onclick="changeUserPass('\${escapeHTML(acc.id)}')" class="px-2.5 py-1 rounded bg-slate-800 text-white text-[11px] font-bold cursor-pointer">Save</button>
                      </div>
                    </div>
                  </div>

                  <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                    <span class="text-[11px] text-slate-500">Period: <strong>\${escapeHTML(startVal)}</strong> to <strong>\${escapeHTML(endVal)}</strong></span>
                    <div class="flex flex-wrap items-center gap-2">
                      <button type="button" onclick="approveAndSaveSub('\${escapeHTML(acc.id)}')" class="px-3.5 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold cursor-pointer">
                        ✓ Accept Enrollment &amp; Save Subscription
                      </button>
                      \${(!exp && acc.approvalStatus === 'approved') ? \`
                        <button type="button" onclick="expireSubNow('\${escapeHTML(acc.id)}')" class="px-3.5 py-2 rounded-xl bg-slate-700 hover:bg-slate-900 text-white text-xs font-bold cursor-pointer">
                          ⏱ End Subscription Now
                        </button>
                      \` : ''}
                      \${acc.approvalStatus !== 'banned' ? \`
                        <button type="button" onclick="banAccount('\${escapeHTML(acc.id)}')" class="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold cursor-pointer">
                          Ban / Suspend Account
                        </button>
                      \` : \`
                        <button type="button" onclick="approveAndSaveSub('\${escapeHTML(acc.id)}')" class="px-3.5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold cursor-pointer">
                          Unban &amp; Restore Subscription
                        </button>
                      \`}
                      <button type="button" onclick="deleteAccount('\${escapeHTML(acc.id)}')" class="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer">
                        Delete
                      </button>
                    </div>
                  </div>
                </div>
              \`;
            }).join("")}
          </div>
        </div>
      \`;
    }

    render();
    syncFromFirestore(true);
    setInterval(() => {
      if (state.unlocked && navigator.onLine) {
        syncFromFirestore(true);
      }
    }, 15000);
  </script>
</body>
</html>`;
}
