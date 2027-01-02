(() => {
  "use strict";

  const SUPABASE_URL = "https://dwvzaltgkkuhbodrorxs.supabase.co";
  const SUPABASE_PUBLISHABLE_KEY = "sb_publishable__LgSTeeq_UZ3WfmvBQRK1A_qJ89hCcR";
  const supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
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
  let syncReady = false;
  let syncPaused = false;
  let syncTimer = null;
  let pendingConflict = null;
  let domReady = false;
  let queuedSession = null;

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
    setStatus("Settings synced to your account.");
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
    }
  }

  function closeModal() {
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

  function showConflict(cloudMap, localMap) {
    pendingConflict = { cloudMap, localMap };
    const signIn = document.getElementById("account-signin-view");
    const conflict = document.getElementById("account-conflict-view");
    if (signIn) signIn.hidden = true;
    if (conflict) conflict.hidden = false;
    setStatus("Choose which settings to keep on this device.");
    openModal();
  }

  function showAccountView() {
    const signIn = document.getElementById("account-signin-view");
    const conflict = document.getElementById("account-conflict-view");
    if (signIn) signIn.hidden = false;
    if (conflict) conflict.hidden = true;
    const button = document.getElementById("account-trigger");
    if (button) button.textContent = currentUserId ? "Account" : "Sign In";
    const signedIn = document.getElementById("account-signed-in");
    const signedOut = document.getElementById("account-signed-out");
    if (signedIn) signedIn.hidden = !currentUserId;
    if (signedOut) signedOut.hidden = !!currentUserId;
  }

  async function hydrateFromCloud(session) {
    const userId = session.user.id;
    if (currentUserId === userId && syncReady) return;
    currentUserId = userId;
    syncReady = false;
    showAccountView();
    setStatus("Checking your cloud settings…");

    const { data, error } = await supabase
      .from("user_preferences")
      .select("preferences")
      .eq("user_id", userId)
      .maybeSingle();

    if (error) {
      setStatus("Signed in, but settings could not be loaded: " + error.message, true);
      return;
    }

    const cloudMap = data?.preferences?.localStorage && typeof data.preferences.localStorage === "object"
      ? data.preferences.localStorage
      : {};
    const localMap = preferenceSnapshot();
    const hasCloud = Object.keys(cloudMap).length > 0;
    const hasLocal = Object.keys(localMap).length > 0;

    if (hasCloud && hasLocal) {
      if (JSON.stringify(cloudMap) !== JSON.stringify(localMap)) {
        showConflict(cloudMap, localMap);
        return;
      }
      syncReady = true;
      setStatus("Your local and cloud settings are already in sync.");
      showAccountView();
      return;
    }

    if (hasCloud) {
      applyPreferences(cloudMap);
      syncReady = true;
      window.location.reload();
      return;
    } else {
      syncReady = true;
      try {
        await saveCloudPreferences(localMap);
      } catch (saveError) {
        setStatus("Signed in, but initial settings sync failed: " + saveError.message, true);
      }
    }
    showAccountView();
  }

  async function chooseMerge() {
    if (!pendingConflict) return;
    const merged = { ...pendingConflict.cloudMap, ...pendingConflict.localMap };
    applyPreferences(merged);
    try {
      await saveCloudPreferences(merged);
      syncReady = true;
      pendingConflict = null;
      setStatus("Local settings merged into your cloud account.");
      window.location.reload();
    } catch (error) {
      setStatus("Could not merge settings: " + error.message, true);
    }
  }

  function chooseCloud() {
    if (!pendingConflict) return;
    applyPreferences(pendingConflict.cloudMap);
    pendingConflict = null;
    syncReady = true;
    setStatus("Cloud settings loaded on this device.");
    window.location.reload();
  }

  async function signIn() {
    setStatus("Opening Google sign-in…");
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: window.location.href,
        scopes: "openid email profile"
      }
    });
    if (error) setStatus("Google sign-in is not configured yet: " + error.message, true);
  }

  async function signOut() {
    const { error } = await supabase.auth.signOut();
    if (error) {
      setStatus("Could not sign out: " + error.message, true);
      return;
    }
    currentUserId = null;
    syncReady = false;
    pendingConflict = null;
    showAccountView();
    setStatus("Signed out. Your settings remain saved on this device.");
  }

  function bindUi() {
    const trigger = document.getElementById("account-trigger");
    const close = document.getElementById("account-close");
    const signInButton = document.getElementById("account-google-signin");
    const signOutButton = document.getElementById("account-signout");
    const mergeButton = document.getElementById("account-merge-local");
    const cloudButton = document.getElementById("account-use-cloud");
    const modal = document.getElementById("account-modal");

    trigger?.addEventListener("click", openModal);
    close?.addEventListener("click", closeModal);
    signInButton?.addEventListener("click", signIn);
    signOutButton?.addEventListener("click", signOut);
    mergeButton?.addEventListener("click", chooseMerge);
    cloudButton?.addEventListener("click", chooseCloud);
    modal?.addEventListener("click", event => {
      if (event.target === modal) closeModal();
    });
    document.addEventListener("keydown", event => {
      if (event.key === "Escape") closeModal();
    });
  }

  // Observe the dashboard's existing localStorage writes without changing its
  // local-first behavior. Only actual user preferences are eligible for sync.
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

  document.addEventListener("DOMContentLoaded", () => {
    domReady = true;
    bindUi();
    showAccountView();
    if (queuedSession) {
      const session = queuedSession;
      queuedSession = null;
      hydrateFromCloud(session).catch(error => setStatus("Could not load cloud settings: " + error.message, true));
    }
  });
  supabase.auth.onAuthStateChange((event, session) => {
    if (session) {
      if (!domReady) {
        queuedSession = session;
        return;
      }
      setTimeout(() => hydrateFromCloud(session).catch(error => {
        setStatus("Could not load cloud settings: " + error.message, true);
      }), 0);
    } else if (event === "SIGNED_OUT") {
      currentUserId = null;
      syncReady = false;
      pendingConflict = null;
      if (domReady) {
        showAccountView();
        setStatus("Signed out. Your settings remain saved on this device.");
      }
    }
  });
})();