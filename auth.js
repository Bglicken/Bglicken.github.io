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
  let currentUserEmail = "";
  let syncReady = false;
  let syncPaused = false;
  let syncTimer = null;
  let hydrationInProgressFor = null;
  let domReady = false;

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

  function showAccountView() {
    const button = document.getElementById("account-trigger");
    if (button) button.textContent = currentUserId ? "Account" : "Sign In";
    const signedIn = document.getElementById("account-signed-in");
    const signedOut = document.getElementById("account-signed-out");
    if (signedIn) signedIn.hidden = !currentUserId;
    if (signedOut) signedOut.hidden = !!currentUserId;
    const email = document.getElementById("account-user-email");
    if (email) email.textContent = currentUserEmail || "Google account connected";
  }

  async function hydrateFromCloud(session) {
    const userId = session?.user?.id;
    if (!userId) return;
    if (currentUserId === userId && (syncReady || hydrationInProgressFor === userId)) return;

    currentUserId = userId;
    currentUserEmail = session.user.email || "";
    syncReady = false;
    hydrationInProgressFor = userId;
    showAccountView();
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
      const localMap = preferenceSnapshot();
      const hasCloud = Object.keys(cloudMap).length > 0;
      const hasLocal = Object.keys(localMap).length > 0;

      if (hasCloud && hasLocal && !mapsEqual(cloudMap, localMap)) {
        // Merge automatically. Local values win for duplicate keys, and the
        // merged result is saved before reload so the prompt cannot recur.
        const merged = { ...cloudMap, ...localMap };
        applyPreferences(merged);
        await saveCloudPreferences(merged);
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
      showAccountView();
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
    document.getElementById("account-trigger")?.addEventListener("click", openModal);
    document.getElementById("account-close")?.addEventListener("click", closeModal);
    document.getElementById("account-google-signin")?.addEventListener("click", signIn);
    document.getElementById("account-signout")?.addEventListener("click", signOut);
    const modal = document.getElementById("account-modal");
    modal?.addEventListener("click", event => {
      if (event.target === modal) closeModal();
    });
    document.addEventListener("keydown", event => {
      if (event.key === "Escape") closeModal();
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
    showAccountView();
    setStatus("Checking your Google sign-in…");
    const { data, error } = await supabase.auth.getSession();
    if (error) {
      setStatus("Could not verify sign-in status: " + error.message, true);
      return;
    }
    if (data.session) {
      await hydrateFromCloud(data.session);
    } else {
      currentUserId = null;
      currentUserEmail = "";
      showAccountView();
      setStatus("Not signed in. Settings are saved locally on this device.");
    }
  });

  supabase.auth.onAuthStateChange((event, session) => {
    if (!domReady) return;
    if (session && event !== "INITIAL_SESSION") {
      setTimeout(() => hydrateFromCloud(session), 0);
    } else if (event === "SIGNED_OUT") {
      currentUserId = null;
      currentUserEmail = "";
      syncReady = false;
      hydrationInProgressFor = null;
      showAccountView();
      setStatus("Signed out. Your settings remain saved on this device.");
    }
  });
})();