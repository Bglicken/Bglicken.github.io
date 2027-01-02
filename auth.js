(() => {
  "use strict";

  const SUPABASE_URL = "https://dwvzaltgkkuhbodrorxs.supabase.co";
  const SUPABASE_PUBLISHABLE_KEY = "sb_publishable__LgSTeeq_UZ3WfmvBQRK1A_qJ89hCcR";
  const supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      flowType: "pkce"
    }
  });

  const FIXED_KEYS = new Set([
    "bglicken-hypixel-bits-multiplier",
    "hypixel-flipping-filters-v1",
    "bglicken-minion-config-v2",
    "bglicken-hypixel-dashboard-ign",
    "ben-glicken-theme"
  ]);
  const TOGGLE_PREFIX = "bglicken-hypixel-toggle-";
  const isPreferenceKey = key => FIXED_KEYS.has(key) || key.startsWith(TOGGLE_PREFIX);

  let currentUserId = null;
  window.__skyblockAccount = null;
  let currentUserEmail = "";
  let syncReady = false;
  let syncPaused = false;
  let syncTimer = null;
  let hydrationInProgressFor = null;
  let domReady = false;
  let onboardingRequired = false;
  const IGN_KEY = "bglicken-hypixel-dashboard-ign";
  const IGN_SETUP_PREFIX = "bglicken-hypixel-ign-setup-";

  function preferenceSnapshot() {
    const result = {};
    try {
      for (let index = 0; index < localStorage.length; index++) {
        const key = localStorage.key(index);
        if (key && isPreferenceKey(key)) result[key] = localStorage.getItem(key);
      }
    } catch (error) {
      console.warn("Could not read dashboard preferences:", error);
    }
    return result;
  }

  function mapsEqual(a, b) {
    const keysA = Object.keys(a || {}).sort();
    const keysB = Object.keys(b || {}).sort();
    return keysA.length === keysB.length &&
      keysA.every((key, index) => key === keysB[index] && a[key] === b[key]);
  }

  function scheduleSync() {
    if (!syncReady || syncPaused || !currentUserId) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => saveCloudPreferences().catch(error => {
      console.warn("Cloud preference sync failed:", error);
      setStatus("Cloud sync paused · " + error.message, true);
    }), 700);
  }

  async function saveCloudPreferences(map = preferenceSnapshot()) {
    if (!currentUserId) return;
    const { error } = await supabase.from("user_preferences").upsert({
      user_id: currentUserId,
      preferences: { schemaVersion: 1, localStorage: map },
      updated_at: new Date().toISOString()
    }, { onConflict: "user_id" });
    if (error) throw error;
    setStatus("Settings synced to your Google account.");
  }

  function applyPreferences(map) {
    syncPaused = true;
    try {
      const existingKeys = [];
      for (let index = 0; index < localStorage.length; index++) {
        const key = localStorage.key(index);
        if (key && isPreferenceKey(key)) existingKeys.push(key);
      }
      existingKeys.forEach(key => localStorage.removeItem(key));
      Object.entries(map || {}).forEach(([key, value]) => {
        if (isPreferenceKey(key) && typeof value === "string") localStorage.setItem(key, value);
      });
    } finally {
      syncPaused = false;
    }
  }

  function openModal() {
    const modal = document.getElementById("account-modal");
    if (modal) {
      modal.hidden = false;
      document.body.classList.add("account-modal-open");
      syncIgnSettings();
    }
  }

  function closeModal() {
    if (onboardingRequired) return;
    const modal = document.getElementById("account-modal");
    if (modal) {
      modal.hidden = true;
      document.body.classList.remove("account-modal-open");
    }
  }

  function setStatus(message, isError = false) {
    const status = document.getElementById("account-sync-status");
    if (!status) return;
    status.textContent = message;
    status.classList.toggle("is-error", isError);
  }


  // The comparison table is the single source of truth for both the mobile
  // account cards and the signed-out explanation of Uncommon benefits.
  function renderAccountComparisonViews() {
    const table = document.querySelector(".account-comparison-table");
    const scroll = table?.closest(".account-comparison-scroll");
    if (!table || !scroll) return;

    let mobile = scroll.querySelector(".account-comparison-mobile");
    if (!mobile) {
      mobile = document.createElement("div");
      mobile.className = "account-comparison-mobile";
      mobile.setAttribute("aria-label", "Account tier comparison");
      scroll.appendChild(mobile);
    }
    mobile.replaceChildren();

    const tierHeaders = Array.from(table.querySelectorAll("thead [data-tier-column]"));
    const rows = Array.from(table.querySelectorAll("tbody tr"));
    tierHeaders.forEach((header, tierIndex) => {
      const tierCode = header.dataset.tierColumn;
      const card = document.createElement("section");
      card.className = "account-tier-card";
      card.dataset.tierColumn = tierCode;

      const heading = document.createElement("h3");
      const rarity = header.querySelector(".tier-rarity");
      const subtitle = header.querySelector(".tier-subtitle");
      const title = document.createElement("span");
      title.className = rarity?.className || "tier-rarity";
      title.textContent = rarity?.textContent || header.textContent.trim();
      heading.appendChild(title);
      if (subtitle?.textContent.trim()) {
        const sub = document.createElement("small");
        sub.textContent = subtitle.textContent.trim();
        heading.appendChild(sub);
      }
      card.appendChild(heading);

      const list = document.createElement("dl");
      rows.forEach(row => {
        const feature = row.querySelector("th[scope='row']")?.textContent.trim() || "Feature";
        const value = row.querySelectorAll("td")[tierIndex]?.textContent.trim() || "—";
        const item = document.createElement("div");
        item.className = "account-tier-feature";
        const term = document.createElement("dt");
        term.textContent = feature;
        const description = document.createElement("dd");
        description.textContent = value;
        item.append(term, description);
        list.appendChild(item);
      });
      card.appendChild(list);
      mobile.appendChild(card);
    });

    const benefits = document.getElementById("account-signin-features");
    if (benefits) {
      benefits.replaceChildren();
      const commonHeader = tierHeaders.find(header => header.dataset.tierColumn === "common");
      const uncommonHeader = tierHeaders.find(header => header.dataset.tierColumn === "basic");
      const commonIndex = tierHeaders.indexOf(commonHeader);
      const uncommonIndex = tierHeaders.indexOf(uncommonHeader);
      rows.forEach(row => {
        const feature = row.querySelector("th[scope='row']")?.textContent.trim() || "Feature";
        const cells = row.querySelectorAll("td");
        const commonValue = cells[commonIndex]?.textContent.trim() || "";
        const uncommonValue = cells[uncommonIndex]?.textContent.trim() || "";
        if (!commonValue || !uncommonValue || commonValue === uncommonValue) return;
        const item = document.createElement("li");
        item.textContent = feature + ": " + uncommonValue + " (Common: " + commonValue + ")";
        benefits.appendChild(item);
      });
      if (!benefits.children.length) {
        const item = document.createElement("li");
        item.textContent = "Your dashboard account benefits are shown in the account comparison.";
        benefits.appendChild(item);
      }
    }
    highlightCurrentTier();
  }

  function highlightCurrentTier() {
    const table = document.querySelector(".account-comparison-table");
    if (!table) return;
    const tierCode = currentUserId ? (window.__skyblockAccount?.tierCode || "basic") : "common";
    table.querySelectorAll("[data-tier-column]").forEach(cell => {
      const active = cell.dataset.tierColumn === tierCode;
      cell.classList.toggle("is-current-tier", active);
      cell.setAttribute("aria-current", active ? "true" : "false");
    });
    document.querySelectorAll(".account-tier-card[data-tier-column]").forEach(card => {
      card.classList.toggle("is-current-tier", card.dataset.tierColumn === tierCode);
    });
    table.querySelectorAll("tbody tr").forEach(row => {
      row.querySelectorAll("td").forEach((cell, index) => {
        const column = table.querySelectorAll("thead [data-tier-column]")[index];
        const active = column?.dataset.tierColumn === tierCode;
        cell.classList.toggle("is-current-tier", !!active);
      });
    });
  }

  function showAccountView() {
    const button = document.getElementById("account-trigger");
    if (button) button.textContent = currentUserId ? "Account" : "Sign In";
    const signedIn = document.getElementById("account-signed-in");
    const signedOut = document.getElementById("account-signed-out");
    if (signedIn) signedIn.hidden = !currentUserId;
    if (signedOut) signedOut.hidden = !!currentUserId;
    const email = document.getElementById("account-user-email");
    if (email) email.textContent = currentUserEmail;
    showAccountScreen(currentUserId ? "account" : "signin");
    syncIgnSettings();
    updateWelcome();
    highlightCurrentTier();
  }

  async function loadAccountTier(userId) {
    const fallback = { tierCode: "basic", tierName: "Basic", status: "active", features: {} };
    try {
      const { data: entitlement, error: entitlementError } = await supabase
        .from("user_account_entitlements")
        .select("tier_code,status")
        .eq("user_id", userId)
        .maybeSingle();
      if (entitlementError) throw entitlementError;
      const tierCode = entitlement?.tier_code || "basic";
      const [{ data: tier }, { data: featureRows }] = await Promise.all([
        supabase.from("account_tiers").select("display_name").eq("code", tierCode).maybeSingle(),
        supabase.from("account_tier_features").select("feature_key,feature_value").eq("tier_code", tierCode)
      ]);
      const features = Object.fromEntries((featureRows || []).map(row => [row.feature_key, row.feature_value]));
      window.__skyblockAccount = {
        tierCode,
        tierName: tier?.display_name || tierCode,
        status: entitlement?.status || "active",
        features
      };
      highlightCurrentTier();
    } catch (error) {
      console.warn("Could not load account tier; using Basic defaults:", error);
      window.__skyblockAccount = fallback;
    }
  }

  function displayName() {
    const metadata = window.__skyblockAuthUser?.user_metadata || {};
    return metadata.full_name || metadata.name || metadata.given_name ||
      (currentUserEmail ? currentUserEmail.split("@")[0] : "Player");
  }

  function updateWelcome() {
    const el = document.getElementById("skyblock-welcome");
    if (!el) return;
    el.hidden = !currentUserId;
    el.textContent = currentUserId ? "Welcome back, " + displayName() : "";
  }

  function syncIgnSettings() {
    const input = document.getElementById("account-minecraft-ign");
    if (input && document.activeElement !== input) input.value = localStorage.getItem(IGN_KEY) || "";
    const save = document.getElementById("account-save-ign");
    if (save) save.textContent = onboardingRequired ? "Continue" : "Save Minecraft IGN";
    const close = document.getElementById("account-close");
    if (close) close.hidden = onboardingRequired;
    const title = document.getElementById("account-modal-title");
    const subtitle = document.getElementById("account-modal-subtitle");
    if (title) title.textContent = onboardingRequired ? "Set Up Your Minecraft Profile" : "My Account";
    if (subtitle) subtitle.textContent = onboardingRequired
      ? "Finish setting up your dashboard account."
      : "";
  }

  function showAccountScreen(screen) {
    const signedOut = document.getElementById("account-signed-out");
    const signedIn = document.getElementById("account-signed-in");
    const upgrade = document.getElementById("account-upgrade-view");
    if (signedOut) signedOut.hidden = screen !== "signin";
    if (signedIn) signedIn.hidden = screen !== "account";
    if (upgrade) upgrade.hidden = screen !== "upgrade";
    const title = document.getElementById("account-modal-title");
    const subtitle = document.getElementById("account-modal-subtitle");
    if (screen === "signin") {
      if (title) title.textContent = "Sign In";
      if (subtitle) subtitle.textContent = "";
    } else if (screen === "upgrade") {
      if (title) title.textContent = "Upgrade Account";
      if (subtitle) subtitle.textContent = "Account type comparisons";
    } else {
      syncIgnSettings();
    }
  }

  async function saveMinecraftIgn() {
    const input = document.getElementById("account-minecraft-ign");
    const ign = (input?.value || "").trim();
    if (!/^[A-Za-z0-9_]{3,16}$/.test(ign)) {
      setStatus("Enter a valid Minecraft username (3–16 letters, numbers, or underscores).", true);
      input?.focus();
      return;
    }
    localStorage.setItem(IGN_KEY, ign);
    if (currentUserId) localStorage.setItem(IGN_SETUP_PREFIX + currentUserId, "complete");
    onboardingRequired = false;
    syncReady = true;
    try {
      await saveCloudPreferences();
      setStatus("Minecraft IGN saved and synced to your Google account.");
    } catch (error) {
      setStatus("Minecraft IGN saved on this device, but cloud sync failed: " + error.message, true);
    }
    showAccountView();
    closeModal();
  }

  async function hydrateFromCloud(session) {
    const userId = session?.user?.id;
    if (!userId) return;
    if (currentUserId === userId && (syncReady || hydrationInProgressFor === userId)) return;

    currentUserId = userId;
    currentUserEmail = session.user.email || "";
    window.__skyblockAuthUser = session.user;
    window.__skyblockAccount = { tierCode: "basic", tierName: "Basic", status: "active", features: {} };
    // Render the signed-in account state as soon as the persisted session is
    // restored; tier and preference hydration can continue in the background.
    showAccountView();
    await loadAccountTier(userId);
    syncReady = false;
    hydrationInProgressFor = userId;
    setStatus("Verifying your Google account and loading settings…");

    try {
      const { data, error } = await supabase
        .from("user_preferences")
        .select("preferences")
        .eq("user_id", userId)
        .maybeSingle();

      if (error) {
        setStatus("Signed in as " + (currentUserEmail || "your Google account") +
          ", but cloud settings could not be loaded: " + error.message, true);
        return;
      }

      const storedCloudMap = data?.preferences?.localStorage &&
        typeof data.preferences.localStorage === "object"
        ? data.preferences.localStorage
        : {};
      const cloudMap = Object.fromEntries(
        Object.entries(storedCloudMap).filter(([key, value]) =>
          isPreferenceKey(key) && typeof value === "string")
      );
      const cloudHasIgn = typeof cloudMap[IGN_KEY] === "string" && !!cloudMap[IGN_KEY].trim();
      const setupStatusKey = IGN_SETUP_PREFIX + userId;
      const localMap = preferenceSnapshot();
      const hasCloud = Object.keys(cloudMap).length > 0;
      const hasLocal = Object.keys(localMap).length > 0;

      if (hasCloud && hasLocal && !mapsEqual(cloudMap, localMap)) {
        // Merge automatically. Local values win for duplicate keys, and the
        // merged result is saved before reload so the prompt cannot recur.
        const merged = { ...cloudMap, ...localMap };
        applyPreferences(merged);
        await saveCloudPreferences(merged);
        if (!cloudHasIgn) localStorage.setItem(setupStatusKey, "required");
        syncReady = true;
        setStatus("Signed in as " + (currentUserEmail || "your Google account") +
          ". Local and cloud settings have been merged.");
        window.location.reload();
        return;
      }

      if (hasCloud && !hasLocal) {
        applyPreferences(cloudMap);
        syncReady = true;
        setStatus("Signed in as " + (currentUserEmail || "your Google account") +
          ". Your saved cloud settings are loaded.");
        window.location.reload();
        return;
      }

      if (!hasCloud && hasLocal) {
        syncReady = true;
        await saveCloudPreferences(localMap);
      } else {
        syncReady = true;
      }

      setStatus("Signed in with Google as " + (currentUserEmail || "your account") +
        ". Settings are synced.");
      onboardingRequired = localStorage.getItem(setupStatusKey) === "required" || !cloudHasIgn;
      if (onboardingRequired) localStorage.setItem(setupStatusKey, "required");
      showAccountView();
      if (onboardingRequired) openModal();
    } catch (error) {
      setStatus("Signed in as " + (currentUserEmail || "your Google account") +
        ", but settings sync failed: " + error.message, true);
    } finally {
      if (hydrationInProgressFor === userId) hydrationInProgressFor = null;
    }
  }

  async function signIn() {
    setStatus("Connecting to Google…");
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        // Never send the current fragment/query back to Supabase. The dashboard
        // can have a trailing "#" from in-page navigation, which breaks the
        // implicit token response by producing a double-hash callback URL.
        redirectTo: window.location.origin + window.location.pathname,
        scopes: "openid email profile",
        queryParams: { prompt: "select_account" }
      }
    });
    if (error) setStatus("Google sign-in failed: " + error.message, true);
  }

  async function signOut() {
    const { error } = await supabase.auth.signOut();
    if (error) {
      setStatus("Could not sign out: " + error.message, true);
      return;
    }
    currentUserId = null;
    currentUserEmail = "";
    syncReady = false;
    hydrationInProgressFor = null;
    showAccountView();
    setStatus("Signed out. Your settings remain saved on this device.");
  }

  function bindUi() {
    renderAccountComparisonViews();
    document.getElementById("account-trigger")?.addEventListener("click", openModal);
    document.getElementById("account-close")?.addEventListener("click", closeModal);
    document.getElementById("account-google-signin")?.addEventListener("click", signIn);
    document.getElementById("account-signout")?.addEventListener("click", signOut);
    document.getElementById("account-save-ign")?.addEventListener("click", saveMinecraftIgn);
    document.getElementById("account-upgrade")?.addEventListener("click", () => showAccountScreen("upgrade"));
    document.getElementById("account-upgrade-back")?.addEventListener("click", () => showAccountScreen("account"));
    const modal = document.getElementById("account-modal");
    modal?.addEventListener("click", event => {
      if (event.target === modal && !onboardingRequired) closeModal();
    });
    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && !onboardingRequired) closeModal();
    });
  }

  const originalSetItem = Storage.prototype.setItem;
  Storage.prototype.setItem = function(key, value) {
    const result = originalSetItem.call(this, key, value);
    if (this === window.localStorage && isPreferenceKey(String(key))) scheduleSync();
    return result;
  };
  const originalRemoveItem = Storage.prototype.removeItem;
  Storage.prototype.removeItem = function(key) {
    const result = originalRemoveItem.call(this, key);
    if (this === window.localStorage && isPreferenceKey(String(key))) scheduleSync();
    return result;
  };
  window.addEventListener("storage", event => {
    if (event.storageArea === localStorage && event.key && isPreferenceKey(event.key)) scheduleSync();
  });

  document.addEventListener("DOMContentLoaded", async () => {
    domReady = true;
    bindUi();
    setStatus("Checking your Google sign-in…");
    try {
      const { data, error } = await supabase.auth.getSession();
      if (error) throw error;

      let verifiedUser = null;
      if (data.session) {
        // Confirm the saved session with Supabase before initializing the
        // dashboard or exposing either account state.
        const { data: userData, error: userError } = await supabase.auth.getUser();
        if (userError) throw userError;
        verifiedUser = userData?.user || null;
      }

      if (verifiedUser && data.session) {
        await hydrateFromCloud({ ...data.session, user: verifiedUser });
      } else {
        currentUserId = null;
        currentUserEmail = "";
        window.__skyblockAuthUser = null;
        window.__skyblockAccount = null;
        onboardingRequired = false;
        showAccountView();
        setStatus("Not signed in. Settings are saved locally on this device.");
      }
    } catch (error) {
      currentUserId = null;
      currentUserEmail = "";
      window.__skyblockAuthUser = null;
      window.__skyblockAccount = null;
      window.__skyblockAccountVerificationError = error.message;
      showAccountView();
      setStatus("Could not verify sign-in status: " + error.message, true);
    } finally {
      // The dashboard stays behind the startup screen until account status
      // and (when signed in) cloud preferences have been initialized.
      document.documentElement.classList.remove("auth-pending");
    }
  });

  supabase.auth.onAuthStateChange((event, session) => {
    if (!domReady) return;
    if (session && event !== "INITIAL_SESSION") {
      setTimeout(() => hydrateFromCloud(session), 0);
    } else if (event === "SIGNED_OUT") {
      currentUserId = null;
      currentUserEmail = "";
      window.__skyblockAuthUser = null;
      window.__skyblockAccount = null;
      onboardingRequired = false;
      syncReady = false;
      hydrationInProgressFor = null;
      showAccountView();
      setStatus("Signed out. Your settings remain saved on this device.");
    }
  });
})();