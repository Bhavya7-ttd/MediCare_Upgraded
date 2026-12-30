// ==========================================================================
// MediCare Web Application Script (ES Modules + Firebase)
// ==========================================================================

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";

import {
    getAuth,
    createUserWithEmailAndPassword,
    signInWithEmailAndPassword,
    sendPasswordResetEmail,
    signOut,
    onAuthStateChanged,
    sendEmailVerification,
    applyActionCode,
    GoogleAuthProvider,
    signInWithPopup,
    deleteUser
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

import { getAppLanguage, t, applyTranslations, SUPPORTED_LANGUAGES } from "./i18n.js";

import {
    getFirestore,
    doc,
    setDoc,
    getDoc,
    serverTimestamp,
    collection,
    addDoc,
    updateDoc,
    deleteDoc,
    onSnapshot,
    query,
    orderBy,
    where,
    getDocs
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

import {
    getMessaging,
    getToken,
    onMessage
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging.js";

import {
    getFunctions,
    httpsCallable,
    connectFunctionsEmulator
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-functions.js";

import {
    getStorage,
    ref as storageRef,
    uploadBytes,
    getDownloadURL
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-storage.js";

// Firebase Configuration
const firebaseConfig = {
    apiKey: "AIzaSyAjwRvLU0QITWM6XUdU6iCbqGCu71uI3WU",
    authDomain: "medicare-5011c.firebaseapp.com",
    projectId: "medicare-5011c",
    storageBucket: "medicare-5011c.firebasestorage.app",
    messagingSenderId: "417059900592",
    appId: "1:417059900592:web:7bad70ab56f29a9dc27f75"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const functions = getFunctions(app);

// Connect Functions Emulator on localhost
if (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1") {
    try {
        connectFunctionsEmulator(functions, "localhost", 5001);
        console.log("[FirebaseEmulators] Connected Firebase Functions to localhost:5001");
    } catch (emuErr) {
        console.warn("[FirebaseEmulators] Emulator connect notice:", emuErr);
    }
}

const storage = getStorage(app);


// Application State Variables
let currentUser = null;
let currentUserData = null;

let medicines = [];
let appointments = [];
let historyItems = [];
let familyMembers = [];
let caregiverAlerts = [];
let doctors = [];
let prescriptions = [];
let aiChats = [];

let unsubscribeMedicines = null;
let unsubscribeAppointments = null;
let unsubscribeHistory = null;
let unsubscribeFamilyMembers = null;
let unsubscribeCaregiverAlerts = null;
let unsubscribeDoctors = null;
let unsubscribeCaregiverViewAlerts = null;
let unsubscribeLinkedPatients = null;
let linkedPatientAlertUnsubscribers = {};
let firstLoadPatientsMap = {};
let unsubscribeAIChats = null;

let viewedPatientId = null;
let viewedPatientName = null;
let sosSending = false;
let snoozeMap = {};
let expiryAlertMap = {};
let waterReminderInterval = null;
let currentAuthTab = "login";

// Chart.js Instances
let weeklyAdherenceChartInstance = null;
let missedDosesChartInstance = null;

// --------------------------------------------------------------------------
// Language / Localization (English, Telugu, Hindi)
// --------------------------------------------------------------------------
window.t = t;
window.getAppLanguage = getAppLanguage;

function updateGreetingText() {
    const name = currentUserData?.name;
    const greeting = name ? t("welcome_name", `👋 Welcome, ${name}`, { name }) : t("welcome_generic", "👋 Welcome");
    const welcomeEl = document.getElementById("welcomeText");
    const headerWelcomeEl = document.getElementById("headerWelcomeText");
    if (welcomeEl) welcomeEl.innerText = greeting;
    if (headerWelcomeEl) headerWelcomeEl.innerText = greeting;
}

window.setAppLanguage = async function (lang, persistRemote = true) {
    const normalized = SUPPORTED_LANGUAGES.includes(lang) ? lang : "en";
    localStorage.setItem("medicare_lang", normalized);
    applyTranslations(normalized, true);
    updateGreetingText();

    // Refresh submit button label on auth card
    const submitBtnText = document.querySelector("#authSubmitBtn .btn-text");
    if (submitBtnText) {
        submitBtnText.innerText = currentAuthTab === "signup" ? t("auth_create_account") : t("auth_login");
    }

    // Refresh notification button label if permission already granted
    const statusTextHeader = document.getElementById("notificationStatusText");
    if (statusTextHeader && "Notification" in window && Notification.permission === "granted") {
        statusTextHeader.innerText = `${t("btn_reminders_enabled", "Reminders Enabled")} ✅`;
    }

    if (persistRemote && currentUser) {
        try {
            await updateDoc(doc(db, "users", currentUser.uid), { "settings.language": normalized });
        } catch (err) {
            console.warn("[i18n] Could not save language preference:", err);
        }
    }
};

// Apply saved language immediately on startup
applyTranslations(getAppLanguage(), false);

// --------------------------------------------------------------------------
// Non-Blocking Toast Notification System (Replaces alert())
// --------------------------------------------------------------------------
window.showToast = function (message, type = "info", duration = 3500, allowHtml = false) {
    const container = document.getElementById("toastContainer");
    if (!container) return;

    const toast = document.createElement("div");
    toast.className = `toast toast-${type}`;

    const span = document.createElement("span");
    if (allowHtml) {
        span.innerHTML = message;
    } else {
        span.textContent = String(message ?? "");
    }

    const closeBtn = document.createElement("button");
    closeBtn.textContent = "✕";
    closeBtn.style.cssText = "background:none;border:none;color:inherit;cursor:pointer;font-size:16px;padding:0;margin:0;width:auto;";
    closeBtn.addEventListener("click", () => toast.remove());

    toast.appendChild(span);
    toast.appendChild(closeBtn);
    container.appendChild(toast);

    setTimeout(() => {
        toast.classList.add("toast-out");
        setTimeout(() => toast.remove(), 200);
    }, duration);
};

function safeMediaUrl(rawUrl) {
    const url = String(rawUrl || "").trim();
    if (!url) return "";
    if (url.startsWith("https://") || url.startsWith("http://") || url.startsWith("data:image/")) {
        return url;
    }
    return "";
}

// --------------------------------------------------------------------------
// Accessible Confirmation Modal (Replaces confirm())
// --------------------------------------------------------------------------
window.showConfirmModal = function (title, message) {
    return new Promise((resolve) => {
        const modal = document.getElementById("confirmModal");
        const modalTitle = document.getElementById("modalTitle");
        const modalMsg = document.getElementById("modalMessage");
        const confirmBtn = document.getElementById("modalConfirmBtn");
        const cancelBtn = document.getElementById("modalCancelBtn");

        if (!modal) {
            resolve(window.confirm(message));
            return;
        }

        modalTitle.innerText = title;
        modalMsg.innerText = message;
        modal.classList.remove("hidden");

        const cleanup = () => {
            modal.classList.add("hidden");
            confirmBtn.onclick = null;
            cancelBtn.onclick = null;
        };

        confirmBtn.onclick = () => { cleanup(); resolve(true); };
        cancelBtn.onclick = () => { cleanup(); resolve(false); };
    });
};

// --------------------------------------------------------------------------
// PWA & Firebase Cloud Messaging (FCM) Initialization
// --------------------------------------------------------------------------
let swRegistration = null;

if ("serviceWorker" in navigator) {
    window.addEventListener("load", async () => {
        try {
            swRegistration = await navigator.serviceWorker.register("sw.js");
            console.log("Service Worker registered:", swRegistration.scope);

            // Force check for updates on page load
            swRegistration.update();

            if (swRegistration.waiting) {
                showSWUpdateToast();
            }

            swRegistration.addEventListener("updatefound", () => {
                const newWorker = swRegistration.installing;
                if (newWorker) {
                    newWorker.addEventListener("statechange", () => {
                        if (newWorker.state === "installed" && navigator.serviceWorker.controller) {
                            showSWUpdateToast();
                        }
                    });
                }
            });
        } catch (err) {
            console.warn("SW registration notice:", err);
        }
    });
}

function showSWUpdateToast() {
    showToast(
        `⚡ New version available! <button onclick="window.location.reload()" style="background:#fff; color:#111; border:none; padding:4px 10px; border-radius:4px; margin-left:8px; cursor:pointer; font-weight:bold;">Refresh</button>`,
        "info",
        10000,
        true
    );
}

// PWA Install Prompt & Offline/Online Status Handling
let deferredInstallPrompt = null;

function isRunningStandalonePWA() {
    return window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
}

window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    if (!isRunningStandalonePWA()) {
        const installBtn = document.getElementById("pwaInstallBtn");
        if (installBtn) installBtn.classList.remove("hidden");
    }
});

window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    const installBtn = document.getElementById("pwaInstallBtn");
    if (installBtn) installBtn.classList.add("hidden");
    showToast("MediCare installed! Launch it anytime from your home screen. 🎉", "success", 5000);
});

window.installMediCarePWA = async function () {
    if (deferredInstallPrompt) {
        deferredInstallPrompt.prompt();
        const choiceResult = await deferredInstallPrompt.userChoice;
        if (choiceResult.outcome === "accepted") {
            const installBtn = document.getElementById("pwaInstallBtn");
            if (installBtn) installBtn.classList.add("hidden");
        }
        deferredInstallPrompt = null;
    } else {
        const isIos = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
        if (isIos) {
            showToast("On iPhone/iPad: tap Share (⬆️) → 'Add to Home Screen' to install MediCare.", "info", 7000);
        } else {
            showToast("Use your browser menu (⋮) → 'Install MediCare' to install this app.", "info", 5000);
        }
    }
};

// Handle PWA shortcut deep links (?page=medicinePage etc.) after login
window.addEventListener("load", () => {
    const requestedPage = new URLSearchParams(window.location.search).get("page");
    const allowedPages = ["dashboardPage", "familyPage", "medicinePage", "appointmentPage", "doctorPage", "analyticsPage", "caregiverPage", "healthPage", "aiPage", "historyPage"];
    if (requestedPage && allowedPages.includes(requestedPage)) {
        const applyShortcutPage = setInterval(() => {
            if (currentUser && typeof window.showPage === "function") {
                window.showPage(requestedPage);
                window.history.replaceState({}, document.title, window.location.pathname);
                clearInterval(applyShortcutPage);
            }
        }, 300);
        setTimeout(() => clearInterval(applyShortcutPage), 15000);
    }
});

window.addEventListener("offline", () => {
    showToast("You're offline. App shell is cached — changes will sync when reconnected.", "warning", 5000);
});

window.addEventListener("online", () => {
    showToast("Back online! Syncing with Firebase.", "success", 3000);
});


function getDeviceId() {
    let id = localStorage.getItem("medicare_device_id");
    if (!id) {
        id = "dev_" + Math.random().toString(36).substring(2, 11) + "_" + Date.now();
        localStorage.setItem("medicare_device_id", id);
    }
    return id;
}

async function initFCM(user) {
    try {
        const isHttps = window.location.protocol === "https:" || window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
        const isIos = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;

        const pwaBanner = document.getElementById("pwaNoticeBanner");
        if (pwaBanner && (!isHttps || isIos)) {
            pwaBanner.classList.remove("hidden");
        }

        if (!("Notification" in window)) return;
        const permission = await Notification.requestPermission();
        if (permission !== "granted") return;

        const messaging = getMessaging(app);
        const options = {
            vapidKey: "BGXuWsS0_tgs7GDo2Ut0lt9t_b99PqVzXjBN6Sr24Xm7MPWU6QSMIu_U5KAMqkcUq942FsH2lPcPVS9VQZ9LNt4"
        };
        if (swRegistration) options.serviceWorkerRegistration = swRegistration;

        const token = await getToken(messaging, options).catch(e => console.warn("FCM Token notice:", e.message));

        if (token && user) {
            const deviceId = getDeviceId();
            await setDoc(doc(db, "users", user.uid, "devices", deviceId), {
                token,
                userAgent: navigator.userAgent,
                updatedAt: serverTimestamp()
            }, { merge: true });
        }

        onMessage(messaging, (payload) => {
            showToast(`🔔 ${payload.notification?.title || "Reminder"}: ${payload.notification?.body || ""}`, "info", 5000);
        });
    } catch (e) {
        console.warn("FCM Notice:", e.message);
    }
}

// --------------------------------------------------------------------------
// Authentication Flow & Tab Management
// --------------------------------------------------------------------------
let verificationRedirectTimer = null;
let suppressAuthObserver = false;

async function sendVerificationEmailSafe(user) {
    try {
        const actionCodeSettings = {
            url: `${window.location.origin}${window.location.pathname}?emailVerified=true`,
            handleCodeInApp: false
        };
        await sendEmailVerification(user, actionCodeSettings);
    } catch (verifyErr) {
        if (
            verifyErr?.code === "auth/unauthorized-continue-uri" ||
            verifyErr?.code === "auth/invalid-continue-uri" ||
            verifyErr?.code === "auth/missing-continue-uri"
        ) {
            console.warn("[Auth] Continue URL not in Authorized Domains, using default verification email:", verifyErr.code);
            await sendEmailVerification(user);
        } else {
            throw verifyErr;
        }
    }
    console.log("[Auth] Verification email request accepted by Firebase.");
}

window.resendVerificationEmail = async function () {
    const email = document.getElementById("authEmail")?.value.trim() || "";
    const password = document.getElementById("authPassword")?.value.trim() || "";
    const msg = document.getElementById("authMessage");

    if (!email || !password) {
        if (msg) {
            msg.style.color = "var(--warning-color)";
            msg.innerText = "Enter your email and password, then click 'Resend Verification Email'.";
        }
        showToast("Enter your email and password first.", "warning");
        return;
    }

    setAuthLoading(true);
    suppressAuthObserver = true;
    try {
        const userCredential = await signInWithEmailAndPassword(auth, email, password);
        await userCredential.user.reload();

        if (userCredential.user.emailVerified) {
            suppressAuthObserver = false;
            showToast("Your email is already verified! Logging you in...", "success");
            // Trigger normal login flow
            const userRef = doc(db, "users", userCredential.user.uid);
            const userSnap = await getDoc(userRef);
            if (!userSnap.exists()) {
                await createUserDocument(userCredential.user, "");
            }
            window.location.reload();
            return;
        }

        await sendVerificationEmailSafe(userCredential.user);
        await signOut(auth);

        const successText = "Verification email resent! Please check your inbox and spam/junk folder.";
        if (msg) {
            msg.style.color = "var(--success-color)";
            msg.innerText = successText;
        }
        showToast(successText, "success", 6000);
    } catch (error) {
        console.error("[resendVerificationEmail] Error:", error);
        if (auth.currentUser) {
            try { await signOut(auth); } catch (e) { }
        }
        let errText = error.message;
        if (error.code === "auth/too-many-requests") {
            errText = "Too many verification emails sent recently. Please wait a few minutes and check your spam/junk folder.";
        } else if (error.code === "auth/invalid-credential" || error.code === "auth/wrong-password") {
            errText = "Incorrect password for this account. Use 'Forgot Password?' if needed.";
        }
        if (msg) {
            msg.style.color = "var(--danger-color)";
            msg.innerText = errText;
        }
        showToast(errText, "danger", 5000);
    } finally {
        suppressAuthObserver = false;
        setAuthLoading(false);
    }
};

function clearAuthFormFields() {
    const form = document.getElementById("authForm");
    if (form) form.reset();

    const nameInput = document.getElementById("signupName");
    const emailInput = document.getElementById("authEmail");
    const passwordInput = document.getElementById("authPassword");
    if (nameInput) nameInput.value = "";
    if (emailInput) emailInput.value = "";
    if (passwordInput) {
        passwordInput.value = "";
        passwordInput.type = "password";
    }

    const toggleBtn = document.querySelector("#authForm .password-toggle");
    if (toggleBtn) toggleBtn.innerText = "👁️";
}

function redirectToLoginPage(message, color = "var(--success-color)", delayMs = 2000) {
    if (verificationRedirectTimer) {
        clearTimeout(verificationRedirectTimer);
        verificationRedirectTimer = null;
    }

    const authPage = document.getElementById("authPage");
    const appPage = document.getElementById("appPage");
    if (authPage) {
        authPage.classList.remove("hidden");
        authPage.removeAttribute("inert");
    }
    if (appPage) {
        appPage.classList.add("hidden");
        appPage.setAttribute("inert", "");
    }
    document.body.classList.add("pre-auth");

    const msg = document.getElementById("authMessage");
    if (msg && message) {
        msg.style.color = color;
        msg.innerText = message;
    }

    clearAuthFormFields();

    verificationRedirectTimer = setTimeout(() => {
        window.switchAuthTab("login", true);
        if (msg && message) {
            msg.style.color = color;
            msg.innerText = message;
        }
        const emailInput = document.getElementById("authEmail");
        if (emailInput) emailInput.focus();
        verificationRedirectTimer = null;
    }, delayMs);
}

window.switchAuthTab = function (tab, preserveMessage = false) {
    currentAuthTab = tab;
    const loginTab = document.getElementById("tabLogin");
    const signupTab = document.getElementById("tabSignup");
    const nameGroup = document.getElementById("signupNameGroup");
    const submitBtnText = document.querySelector("#authSubmitBtn .btn-text");
    const msg = document.getElementById("authMessage");

    if (tab === "signup") {
        if (signupTab) {
            signupTab.classList.add("active");
            signupTab.setAttribute("aria-selected", "true");
        }
        if (loginTab) {
            loginTab.classList.remove("active");
            loginTab.setAttribute("aria-selected", "false");
        }
        if (nameGroup) nameGroup.classList.remove("hidden");
        if (submitBtnText) submitBtnText.innerText = t("auth_create_account", "Create Account");
    } else {
        if (loginTab) {
            loginTab.classList.add("active");
            loginTab.setAttribute("aria-selected", "true");
        }
        if (signupTab) {
            signupTab.classList.remove("active");
            signupTab.setAttribute("aria-selected", "false");
        }
        if (nameGroup) nameGroup.classList.add("hidden");
        if (submitBtnText) submitBtnText.innerText = t("auth_login", "Login");
    }
    if (!preserveMessage && msg) msg.innerText = "";
};

window.togglePasswordVisibility = function (inputId, btn) {
    const input = document.getElementById(inputId);
    if (!input) return;
    if (input.type === "password") {
        input.type = "text";
        btn.innerText = "🙈";
    } else {
        input.type = "password";
        btn.innerText = "👁️";
    }
};

window.handleAuthSubmit = async function (e) {
    e.preventDefault();
    if (currentAuthTab === "signup") {
        await handleSignup();
    } else {
        await handleLogin();
    }
};

async function handleSignup() {
    const name = document.getElementById("signupName").value.trim();
    const email = document.getElementById("authEmail").value.trim();
    const password = document.getElementById("authPassword").value.trim();
    const msg = document.getElementById("authMessage");

    msg.innerText = "";
    if (!name || !email || !password) {
        msg.style.color = "var(--danger-color)";
        msg.innerText = "Please complete all fields.";
        return;
    }
    if (password.length < 6) {
        msg.style.color = "var(--danger-color)";
        msg.innerText = "Password must be at least 6 characters.";
        return;
    }

    setAuthLoading(true);
    suppressAuthObserver = true;
    let createdUser = null;
    try {
        const userCredential = await createUserWithEmailAndPassword(auth, email, password);
        createdUser = userCredential.user;

        // Send verification email IMMEDIATELY while the new user token is guaranteed fresh
        // (prevents onAuthStateChanged from signing out mid-signup and aborting verification)
        let emailSent = false;
        let emailError = null;
        try {
            await sendVerificationEmailSafe(createdUser);
            emailSent = true;
        } catch (verifyErr) {
            emailError = verifyErr;
            console.error("[Signup] sendEmailVerification failed:", verifyErr);
        }

        // Save user profile document after triggering email verification
        await createUserDocument(createdUser, name);

        await signOut(auth);

        clearAuthFormFields();
        if (emailSent) {
            const successText = "Account created! Verification email sent. Please check your inbox (and spam/junk folder), then log in.";
            window.switchAuthTab("login", true);
            msg.style.color = "var(--success-color)";
            msg.innerText = successText;
            showToast("Verification email sent! Check inbox & spam folder.", "success", 6000);
        } else {
            window.switchAuthTab("login", true);
            const failNote = emailError?.code === "auth/too-many-requests"
                ? "Account created, but too many emails were requested. Wait a few minutes and use 'Resend Verification Email'."
                : `Account created, but we couldn't send the verification email (${emailError?.code || emailError?.message}). Sign in below to resend it.`;
            msg.style.color = "var(--warning-color)";
            msg.innerHTML = `${escapeHtml(failNote)} <button type="button" class="text-link" style="display:inline;margin-left:4px;" onclick="resendVerificationEmail()">Resend Verification Email</button>`;
            showToast("Account created — please resend verification email.", "warning", 6000);
        }
    } catch (error) {
        if (auth.currentUser) {
            try { await signOut(auth); } catch (e) { }
        }
        msg.style.color = "var(--danger-color)";
        if (error.code === "auth/email-already-in-use") {
            msg.innerHTML = `This email is already registered. <button type="button" class="text-link" style="display:inline;margin:0 4px;" onclick="switchAuthTab('login', true); document.getElementById('authMessage').innerText='Enter your password to log in or resend the verification email.';">Go to Login</button> (you can log in or resend verification there).`;
        } else if (error.code === "auth/invalid-email") {
            msg.innerText = "Please enter a valid email address.";
        } else if (error.code === "auth/weak-password") {
            msg.innerText = "Password is too weak. Use at least 6 characters.";
        } else {
            msg.innerText = error.message;
        }
    } finally {
        suppressAuthObserver = false;
        setAuthLoading(false);
    }
}

async function handleEmailVerificationRedirect() {
    const params = new URLSearchParams(window.location.search);
    const mode = params.get("mode");
    const oobCode = params.get("oobCode");
    const emailVerifiedFlag = params.get("emailVerified");

    // If Customize Action URL points to this app, forward non-verifyEmail actions
    // (like password reset) to Firebase's hosted action handler so they keep working.
    if (mode && mode !== "verifyEmail" && oobCode) {
        window.location.replace(`https://medicare-5011c.firebaseapp.com/__/auth/action${window.location.search}`);
        return;
    }

    if (mode === "verifyEmail" && oobCode) {
        suppressAuthObserver = true;
        const msg = document.getElementById("authMessage");
        try {
            await applyActionCode(auth, oobCode);
            window.history.replaceState({}, document.title, window.location.pathname);
            if (auth.currentUser) {
                await signOut(auth);
            }
            const successMsg = "Account Verification Successful! Please log in with your email and password.";
            showToast("Account Verification Successful! Redirecting to Login...", "success", 6000);
            redirectToLoginPage(successMsg, "var(--success-color)", 100);
        } catch (err) {
            window.history.replaceState({}, document.title, window.location.pathname);
            const errMsg = "Verification link is invalid or expired. Please try logging in or request a new link.";
            if (msg) {
                msg.style.color = "var(--danger-color)";
                msg.innerText = errMsg;
            }
            showToast(errMsg, "danger", 5000);
        } finally {
            suppressAuthObserver = false;
        }
    } else if (emailVerifiedFlag === "true") {
        suppressAuthObserver = true;
        try {
            window.history.replaceState({}, document.title, window.location.pathname);
            if (auth.currentUser) {
                await signOut(auth);
            }
            const successMsg = "Account Verification Successful! Please log in with your email and password.";
            showToast("Account Verification Successful! Redirecting to Login...", "success", 6000);
            redirectToLoginPage(successMsg, "var(--success-color)", 100);
        } finally {
            suppressAuthObserver = false;
        }
    }
}

handleEmailVerificationRedirect();

async function handleLogin() {
    const email = document.getElementById("authEmail").value.trim();
    const password = document.getElementById("authPassword").value.trim();
    const msg = document.getElementById("authMessage");

    msg.innerText = "";
    if (!email || !password) {
        msg.style.color = "var(--danger-color)";
        msg.innerText = "Please enter email and password.";
        return;
    }

    setAuthLoading(true);
    try {
        const userCredential = await signInWithEmailAndPassword(auth, email, password);
        await userCredential.user.reload();

        if (!userCredential.user.emailVerified) {
            suppressAuthObserver = true;
            await signOut(auth);
            suppressAuthObserver = false;
            msg.style.color = "var(--danger-color)";
            msg.innerHTML = `Please verify your email address before logging in (check inbox &amp; spam folder).<br><button type="button" class="text-link" style="margin-top:6px;" onclick="resendVerificationEmail()">📩 Resend Verification Email</button>`;
            showToast("Please verify your email first.", "warning");
            return;
        }

        showToast("Login successful! Welcome back.", "success");
    } catch (error) {
        msg.style.color = "var(--danger-color)";
        switch (error.code) {
            case "auth/user-not-found": msg.innerText = "No account found with this email."; break;
            case "auth/wrong-password": msg.innerText = "Incorrect password."; break;
            case "auth/invalid-credential": msg.innerText = "Invalid credentials. Double check email and password."; break;
            default: msg.innerText = error.message;
        }
    } finally {
        setAuthLoading(false);
    }
}

window.signInWithGoogle = async function () {
    const msg = document.getElementById("authMessage");
    const googleBtn = document.getElementById("googleSignInBtn");
    if (msg) msg.innerText = "";

    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });

    if (googleBtn) googleBtn.disabled = true;
    try {
        const result = await signInWithPopup(auth, provider);
        await createUserDocument(result.user, result.user.displayName || "");
        clearAuthFormFields();
        showToast(`Welcome, ${result.user.displayName || "User"}! Signed in with Google.`, "success");
    } catch (error) {
        console.error("[GoogleSignIn] Error:", error);
        if (error.code === "auth/popup-closed-by-user" || error.code === "auth/cancelled-popup-request") {
            return;
        }
        let errText = error.message;
        if (error.code === "auth/popup-blocked") {
            errText = "Popup was blocked by your browser. Please allow popups for this site and try again.";
        } else if (error.code === "auth/unauthorized-domain") {
            errText = "This domain is not authorized in Firebase Console. Add it under Authentication → Settings → Authorized domains.";
        } else if (error.code === "auth/operation-not-allowed") {
            errText = "Google Sign-In is not enabled yet. Enable Google under Firebase Console → Authentication → Sign-in method.";
        } else if (error.code === "auth/account-exists-with-different-credential") {
            errText = "An account already exists with this email using a different sign-in method. Please log in with Email & Password.";
        }
        if (msg) {
            msg.style.color = "var(--danger-color)";
            msg.innerText = errText;
        }
        showToast(errText, "danger", 6000);
    } finally {
        if (googleBtn) googleBtn.disabled = false;
    }
};

function setAuthLoading(isLoading) {
    const btn = document.getElementById("authSubmitBtn");
    const text = btn.querySelector(".btn-text");
    const spinner = btn.querySelector(".btn-spinner");

    btn.disabled = isLoading;
    if (isLoading) {
        text.classList.add("hidden");
        spinner.classList.remove("hidden");
    } else {
        text.classList.remove("hidden");
        spinner.classList.add("hidden");
    }
}

window.forgotPassword = async function () {
    const email = document.getElementById("authEmail").value.trim();
    if (!email) {
        showToast("Please enter your email address first.", "warning");
        return;
    }
    try {
        await sendPasswordResetEmail(auth, email);
        showToast("Password reset link sent to your email.", "success");
    } catch (error) {
        showToast(error.message, "danger");
    }
};

window.logout = async function () {
    const confirmed = await showConfirmModal("Logout", "Are you sure you want to log out?");
    if (!confirmed) return;

    if (unsubscribeMedicines) unsubscribeMedicines();
    if (unsubscribeAppointments) unsubscribeAppointments();
    if (unsubscribeHistory) unsubscribeHistory();
    if (unsubscribeFamilyMembers) unsubscribeFamilyMembers();
    if (unsubscribeCaregiverAlerts) unsubscribeCaregiverAlerts();
    if (unsubscribeDoctors) unsubscribeDoctors();
    if (unsubscribeCaregiverViewAlerts) unsubscribeCaregiverViewAlerts();
    if (unsubscribeAIChats) unsubscribeAIChats();
    if (unsubscribeCaregiverRequests) unsubscribeCaregiverRequests();
    if (unsubscribeAuthorizedCaregivers) unsubscribeAuthorizedCaregivers();
    if (unsubscribeLinkedPatients) unsubscribeLinkedPatients();
    Object.values(linkedPatientAlertUnsubscribers).forEach(unsub => {
        if (typeof unsub === "function") unsub();
    });
    linkedPatientAlertUnsubscribers = {};
    firstLoadPatientsMap = {};

    await signOut(auth);
    showToast("Logged out successfully.", "info");
};

// Create User Document helper
async function createUserDocument(user, nameValue) {
    try {
        const userRef = doc(db, "users", user.uid);
        const userSnap = await getDoc(userRef);
        if (!userSnap.exists()) {
            await setDoc(userRef, {
                name: nameValue || user.displayName || user.email.split("@")[0],
                email: user.email,
                caregiverCode: generateCaregiverCode(),
                createdAt: serverTimestamp(),
                settings: { theme: "light", sound: true, voice: true }
            });
        }
    } catch (e) {
        console.error("Error creating user doc:", e);
    }
}

function generateCaregiverCode() {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let code = "";
    for (let i = 0; i < 6; i++) code += chars.charAt(Math.floor(Math.random() * chars.length));
    return "CG-" + code;
}

window.regenerateCaregiverCode = async function () {
    if (!currentUser) return;
    const confirmed = await showConfirmModal("Regenerate Code", "Generate a new caregiver code? (Valid for 24 hours). Existing linked caregivers will keep access.");
    if (!confirmed) return;

    try {
        const regenCall = httpsCallable(functions, "regenerateCaregiverCode");
        const res = await regenCall();
        const newCode = res.data?.caregiverCode;
        if (newCode) {
            currentUserData.caregiverCode = newCode;
            document.getElementById("caregiverCodeText").innerText = newCode;
            document.getElementById("myCaregiverCode").innerText = newCode;
            showToast("New secure caregiver code generated! (Valid 24h)", "success");
        }
    } catch (e) {
        console.warn("[regenerateCaregiverCode] Cloud Function failed, generating client-side:", e);
        try {
            const newCode = generateCaregiverCode();
            const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
            await updateDoc(doc(db, "users", currentUser.uid), {
                caregiverCode: newCode,
                caregiverCodeExpiresAt: expiresAt
            });
            currentUserData.caregiverCode = newCode;
            document.getElementById("caregiverCodeText").innerText = newCode;
            document.getElementById("myCaregiverCode").innerText = newCode;
            showToast("New secure caregiver code generated! (Valid 24h)", "success");
        } catch (fallbackErr) {
            showToast("Failed to regenerate code: " + (fallbackErr.message || e.message), "danger");
        }
    }
};

// --------------------------------------------------------------------------
// Auth State Observer
// --------------------------------------------------------------------------
onAuthStateChanged(auth, async (user) => {
    if (suppressAuthObserver) {
        return;
    }
    if (user) {
        currentUser = user;
        await user.reload();

        if (!user.emailVerified) {
            await signOut(auth);
            return;
        }

        await createUserDocument(user, "");
        const userRef = doc(db, "users", user.uid);
        const userSnap = await getDoc(userRef);
        currentUserData = userSnap.data() || {};

        document.getElementById("authPage").classList.add("hidden");
        document.getElementById("appPage").classList.remove("hidden");
        document.body.classList.remove("pre-auth");
        document.getElementById("appPage").removeAttribute("inert");
        document.getElementById("appPage").removeAttribute("aria-hidden");
        document.getElementById("authPage").setAttribute("inert", "");

        const savedLang = localStorage.getItem("medicare_lang") || currentUserData?.settings?.language || "en";
        localStorage.setItem("medicare_lang", SUPPORTED_LANGUAGES.includes(savedLang) ? savedLang : "en");
        applyTranslations(savedLang, false);
        updateGreetingText();
        document.getElementById("caregiverCodeText").innerText = currentUserData.caregiverCode || "---";
        document.getElementById("myCaregiverCode").innerText = currentUserData.caregiverCode || "---";

        loadTheme();
        initFCM(user);
        loadEmergencyContact();

        listenMedicines();
        listenAppointments();
        listenHistory();
        listenFamilyMembers();
        listenCaregiverAlerts();
        listenDoctors();
        listenAIChats();
        listenCaregiverRequests();
        listenAuthorizedCaregivers();
        loadLinkedPatients();
        loadPrescriptions();
    } else {
        currentUser = null;
        document.getElementById("authPage").classList.remove("hidden");
        document.getElementById("appPage").classList.add("hidden");
        document.body.classList.add("pre-auth");
        document.getElementById("appPage").setAttribute("inert", "");
        document.getElementById("authPage").removeAttribute("inert");
    }
});

// --------------------------------------------------------------------------
// Theme & Navigation Helpers
// --------------------------------------------------------------------------
window.toggleTheme = async function () {
    document.body.classList.toggle("dark-mode");
    const isDark = document.body.classList.contains("dark-mode");
    const theme = isDark ? "dark" : "light";
    document.getElementById("themeIcon").innerText = isDark ? "☀️" : "🌙";
    localStorage.setItem("medicare_theme", theme);

    if (currentUser) {
        await updateDoc(doc(db, "users", currentUser.uid), { "settings.theme": theme });
    }
};

function loadTheme() {
    const savedTheme = localStorage.getItem("medicare_theme") || currentUserData?.settings?.theme;
    if (savedTheme === "dark") {
        document.body.classList.add("dark-mode");
        document.getElementById("themeIcon").innerText = "☀️";
    } else {
        document.body.classList.remove("dark-mode");
        document.getElementById("themeIcon").innerText = "🌙";
    }
}

window.toggleMobileSidebar = function (forceState) {
    const sidebar = document.querySelector(".sidebar");
    const overlay = document.getElementById("sidebarOverlay");
    if (!sidebar) return;

    const isOpen = sidebar.classList.contains("mobile-open");
    const nextState = typeof forceState === "boolean" ? forceState : !isOpen;

    if (nextState) {
        sidebar.classList.add("mobile-open");
        if (overlay) overlay.classList.add("active");
        document.body.style.overflow = "hidden";
    } else {
        sidebar.classList.remove("mobile-open");
        if (overlay) overlay.classList.remove("active");
        document.body.style.overflow = "";
    }
};

window.showPage = function (pageId) {
    try {
        if (typeof window.toggleMobileSidebar === "function") {
            window.toggleMobileSidebar(false);
        }

        document.querySelectorAll(".page-section").forEach(p => p.classList.add("hidden"));
        document.querySelectorAll(".nav-item").forEach(item => item.classList.remove("active"));
        document.querySelectorAll(".mobile-tab-bar button").forEach(item => item.classList.remove("active"));

        const activePage = document.getElementById(pageId);
        if (activePage) {
            activePage.classList.remove("hidden");
        } else {
            throw new Error(`Page section #${pageId} not found.`);
        }

        const activeNav = document.getElementById(`nav-${pageId}`);
        if (activeNav) activeNav.classList.add("active");

        const activeTab = document.getElementById(`tab-${pageId}`);
        if (activeTab) activeTab.classList.add("active");

        if (pageId === "dashboardPage") {
            updateDashboardStats();
        } else if (pageId === "analyticsPage") {
            updateAnalyticsCharts();
        } else if (pageId === "historyPage") {
            const badge = document.getElementById("notificationBadge");
            if (badge) {
                badge.innerText = "0";
                badge.classList.add("hidden");
            }
        }

        window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
        console.error("Navigation error:", err);
        showToast("Navigation error: " + err.message, "danger");
    }
};

// --------------------------------------------------------------------------
// MEDICINES LOGIC
// --------------------------------------------------------------------------
window.addTimeField = function () {
    const container = document.getElementById("timeInputs");
    const input = document.createElement("input");
    input.type = "time";
    input.className = "medicineTime";
    input.required = true;
    container.appendChild(input);
};

window.saveMedicine = async function (e) {
    if (e) e.preventDefault();
    if (!currentUser) return;

    const editId = document.getElementById("editMedicineId").value;
    const name = document.getElementById("medicineName").value.trim();
    const dosage = document.getElementById("medicineDosage").value.trim();

    // Bug 4: Require dosage, do not default to "1" or "1 dose"
    if (!dosage) {
        showToast("Dosage is required (e.g. 500 mg, 1 tablet).", "warning");
        const dInput = document.getElementById("medicineDosage");
        if (dInput) {
            dInput.classList.add("input-highlight-error");
            dInput.focus();
        }
        return;
    }

    const category = document.getElementById("medicineCategory").value;
    const foodTiming = document.getElementById("medicineFoodTiming").value;
    const stock = Number(document.getElementById("medicineStock").value);
    const expiryDate = document.getElementById("medicineExpiry").value;
    const repeatDaily = document.getElementById("repeatDaily").checked;
    const notes = document.getElementById("medicineNotes").value.trim();
    const familySelect = document.getElementById("medicineFamilyMember");

    let familyMemberId = familySelect ? familySelect.value : "";
    let familyMemberName = familySelect && familySelect.selectedIndex >= 0 ? familySelect.options[familySelect.selectedIndex].text : "Self";

    const timeInputs = document.querySelectorAll(".medicineTime");
    let times = [];
    timeInputs.forEach(input => {
        if (input.value) {
            times.push({ time: input.value, taken: false, missed: false, notified: false });
        }
    });

    if (times.length === 0) {
        showToast("Please add at least one time for the medicine.", "warning");
        return;
    }

    // Bug 4: Duplicate detection (same name, dose, time, and member) with confirmation
    const lowerName = name.toLowerCase();
    const primaryTime = times[0]?.time;
    const isDuplicate = medicines.some(m => {
        if (editId && m.id === editId) return false;
        const sameName = m.name.toLowerCase() === lowerName;
        const sameMember = (m.familyMemberId || "") === familyMemberId;
        const sameDose = (m.dosage || "").toLowerCase() === dosage.toLowerCase();
        const sameTime = m.times && m.times.some(t => t.time === primaryTime);
        return sameName && sameMember && sameDose && sameTime;
    });

    if (isDuplicate) {
        const allowDup = await showConfirmModal(
            "Duplicate Medicine Detected",
            `A medicine "${name}" (${dosage}) at ${primaryTime} already exists for ${familyMemberName}.\n\nDo you want to save another copy anyway?`
        );
        if (!allowDup) {
            showToast("Cancelled saving duplicate medicine.", "info");
            return;
        }
    }

    // Bug 4: A medicine newly saved with a time earlier than now (like 08:00 today)
    // must NOT instantly appear as Missed. Schedule it for the next occurrence (tomorrow).
    const now = new Date();
    const currentMins = now.getHours() * 60 + now.getMinutes();
    let hasPastTimeToday = false;

    if (!editId) {
        times = times.map(t => {
            const [h, m] = t.time.split(":").map(Number);
            const doseMins = h * 60 + m;
            if (doseMins <= currentMins) {
                hasPastTimeToday = true;
                return { ...t, scheduledForTomorrow: true, taken: false, missed: false, notified: false };
            }
            return t;
        });
    }

    // Compute nextDueAt Date object (Firestore Timestamp) from first dose time
    let nextDueAt = null;
    if (times.length > 0) {
        const [h, m] = times[0].time.split(":").map(Number);
        const doseDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m, 0, 0);
        if (doseDate.getTime() <= now.getTime()) {
            doseDate.setDate(doseDate.getDate() + 1); // Next day if past
        }
        nextDueAt = doseDate;
    }

    const medicineData = {
        name, dosage, category, foodTiming, stock: stock || 0, expiryDate, repeatDaily, times, notes, familyMemberId, familyMemberName, nextDueAt, enabled: true
    };

    const submitBtn = document.querySelector("#medicinePage form button[type='submit']");
    if (submitBtn) submitBtn.disabled = true;

    try {
        if (editId) {
            await updateDoc(doc(db, "users", currentUser.uid, "medicines", editId), medicineData);
            showToast("Medicine updated successfully! ✅", "success");
        } else {
            await addDoc(collection(db, "users", currentUser.uid, "medicines"), {
                ...medicineData, createdAt: serverTimestamp()
            });
            if (hasPastTimeToday) {
                showToast(`Medicine saved! Scheduled for tomorrow (next occurrence) since today's time has already passed. ⏰`, "success", 6000);
            } else {
                showToast("Medicine saved successfully! ✅", "success");
            }
        }
        resetMedicineForm();
    } catch (err) {
        showToast("Error saving medicine: " + err.message, "danger");
    } finally {
        if (submitBtn) submitBtn.disabled = false;
    }
};

window.resetMedicineForm = function () {
    document.getElementById("editMedicineId").value = "";
    document.getElementById("medicineName").value = "";
    document.getElementById("medicineDosage").value = "";
    document.getElementById("medicineCategory").value = "";
    document.getElementById("medicineStock").value = "";
    document.getElementById("medicineExpiry").value = "";
    document.getElementById("medicineNotes").value = "";
    document.getElementById("repeatDaily").checked = true;
    document.getElementById("cancelEditMedBtn").classList.add("hidden");
    document.getElementById("timeInputs").innerHTML = `<input type="time" class="medicineTime" required>`;
};

function listenMedicines() {
    const q = query(collection(db, "users", currentUser.uid, "medicines"), orderBy("createdAt", "desc"));
    unsubscribeMedicines = onSnapshot(q, snapshot => {
        medicines = [];
        snapshot.forEach(docSnap => medicines.push({ id: docSnap.id, ...docSnap.data() }));
        displayMedicines();
        updateDashboardStats();
        updateAnalyticsCharts();
    });
}

function displayMedicines() {
    const list = document.getElementById("medicineList");
    const searchBox = document.getElementById("searchMedicine");
    const memberFilter = document.getElementById("medicineFilterMember")?.value || "";
    const searchValue = searchBox ? searchBox.value.toLowerCase() : "";

    if (!list) return;

    const filtered = medicines.filter(m => {
        const matchesSearch = m.name.toLowerCase().includes(searchValue) || m.category.toLowerCase().includes(searchValue);
        const matchesMember = memberFilter === "" || m.familyMemberId === memberFilter;
        return matchesSearch && matchesMember;
    });

    if (filtered.length === 0) {
        list.innerHTML = `
            <div class="empty-state">
                <div class="empty-icon">💊</div>
                <p class="empty-text">No medicines found.</p>
                <button class="primary-btn" style="width:auto;" onclick="showPage('medicinePage')">+ Add First Medicine</button>
            </div>
        `;
        return;
    }

    list.innerHTML = "";
    filtered.forEach(m => {
        let dosesHtml = "";
        m.times.forEach((dose, index) => {
            let statusBadge = `<span class="badge">Pending</span>`;
            let takenDisabled = "";
            let snoozeDisabled = "";

            if (dose.taken) {
                statusBadge = `<span class="badge badge-success">Taken ✅</span>`;
                takenDisabled = "disabled";
                snoozeDisabled = "disabled";
            } else if (dose.scheduledForTomorrow) {
                statusBadge = `<span class="badge" style="background:#e0e7ff;color:#4338ca;">Next: Tomorrow ⏰</span>`;
            } else if (dose.missed || isMissed(dose.time, dose)) {
                statusBadge = `<span class="badge badge-danger">Missed ❌</span>`;
            }

            dosesHtml += `
                <div class="dose-row">
                    <span>⏰ ${formatTime(dose.time)} - ${statusBadge}</span>
                    <div class="dose-actions">
                        <button class="taken-btn" onclick="markTaken('${m.id}', ${index})" ${takenDisabled}>Mark Taken</button>
                        <button class="secondary-btn" onclick="skipDose('${m.id}', ${index})" ${takenDisabled}>Skip</button>
                        <button class="snooze-btn" onclick="snoozeMedicine('${m.id}', ${index})" ${snoozeDisabled}>Snooze</button>
                    </div>
                </div>
            `;
        });

        list.innerHTML += `
            <div class="medicine-card">
                <div class="medicine-header">
                    <div>
                        <h3>${escapeHtml(m.name)} ${m.dosage ? `<small style="font-size:14px;color:var(--text-secondary);">(${escapeHtml(m.dosage)})</small>` : ""}</h3>
                        <span class="badge">${escapeHtml(m.category)}</span>
                        <span class="badge">Food: ${escapeHtml(m.foodTiming || "After Food")}</span>
                        <span class="badge ${m.stock <= 3 ? "badge-danger" : ""}">Stock: ${escapeHtml(m.stock)}</span>
                        <span class="badge">For: ${escapeHtml(m.familyMemberName || "Self")}</span>
                    </div>
                    <div>
                        <button class="secondary-btn" style="width:auto;padding:6px 12px;font-size:13px;" onclick="editMedicine('${m.id}')">Edit</button>
                        <button class="secondary-btn" style="width:auto;padding:6px 12px;font-size:13px;" onclick="refillStock('${m.id}')">Refill</button>
                        <button class="delete-btn" style="width:auto;padding:6px 12px;font-size:13px;" onclick="deleteMedicine('${m.id}')">Delete</button>
                    </div>
                </div>
                ${m.notes ? `<p style="font-size:13px;color:var(--text-secondary);margin-bottom:8px;">📝 Notes: ${escapeHtml(m.notes)}</p>` : ""}
                ${dosesHtml}
            </div>
        `;
    });
}

window.editMedicine = function (id) {
    const med = medicines.find(m => m.id === id);
    if (!med) return;

    document.getElementById("editMedicineId").value = med.id;
    document.getElementById("medicineName").value = med.name;
    document.getElementById("medicineDosage").value = med.dosage || "";
    document.getElementById("medicineCategory").value = med.category;
    document.getElementById("medicineFoodTiming").value = med.foodTiming || "After Food";
    document.getElementById("medicineStock").value = med.stock;
    document.getElementById("medicineExpiry").value = med.expiryDate || "";
    document.getElementById("repeatDaily").checked = med.repeatDaily;
    document.getElementById("medicineNotes").value = med.notes || "";
    document.getElementById("cancelEditMedBtn").classList.remove("hidden");

    const timeInputs = document.getElementById("timeInputs");
    timeInputs.innerHTML = "";
    med.times.forEach(t => {
        const input = document.createElement("input");
        input.type = "time";
        input.className = "medicineTime";
        input.value = t.time;
        input.required = true;
        timeInputs.appendChild(input);
    });

    window.scrollTo({ top: 0, behavior: "smooth" });
};

window.markTaken = async function (medId, index) {
    const med = medicines.find(m => m.id === medId);
    if (!med) return;
    if (med.stock <= 0) {
        showToast(`⚠ ${med.name} is out of stock! Please refill.`, "warning");
        return;
    }

    med.times[index].taken = true;
    med.times[index].missed = false;
    med.stock--;

    await updateDoc(doc(db, "users", currentUser.uid, "medicines", medId), { times: med.times, stock: med.stock });
    await addDoc(collection(db, "users", currentUser.uid, "history"), {
        medicineName: med.name, time: med.times[index].time, status: "Taken ✅", createdAt: serverTimestamp()
    });

    clearSpeechRepeatTimer();
    speakConfirmation("Medicine marked as taken.");
    showToast(`Marked ${med.name} as taken!`, "success");
};

window.skipDose = async function (medId, index) {
    const med = medicines.find(m => m.id === medId);
    if (!med) return;

    med.times[index].taken = false;
    med.times[index].missed = true;

    await updateDoc(doc(db, "users", currentUser.uid, "medicines", medId), { times: med.times });
    await addDoc(collection(db, "users", currentUser.uid, "history"), {
        medicineName: med.name, time: med.times[index].time, status: "Skipped ⚠️", createdAt: serverTimestamp()
    });

    clearSpeechRepeatTimer();
    showToast(`Skipped dose for ${med.name}`, "info");
};

window.snoozeMedicine = async function (medId, index) {
    const med = medicines.find(m => m.id === medId);
    if (!med) return;

    const snoozeTime = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    try {
        await updateDoc(doc(db, "users", currentUser.uid, "medicines", medId), {
            nextDueAt: snoozeTime
        });
        clearSpeechRepeatTimer();
        speakConfirmation("Reminder snoozed for 10 minutes.");
        showToast(`Medicine snoozed for 10 minutes ⏰ (Server nextDueAt updated)`, "info");
    } catch (e) {
        showToast("Failed to snooze medicine: " + e.message, "danger");
    }
};


window.refillStock = async function (medId) {
    const med = medicines.find(m => m.id === medId);
    if (!med) return;
    const newStockStr = prompt(`Refill stock count for ${med.name}:`, med.stock + 10);
    if (newStockStr === null) return;
    const newStock = Number(newStockStr);
    if (isNaN(newStock) || newStock < 0) return;

    await updateDoc(doc(db, "users", currentUser.uid, "medicines", medId), { stock: newStock });
    showToast(`Stock updated for ${med.name}!`, "success");
};

window.deleteMedicine = async function (medId) {
    const confirmed = await showConfirmModal("Delete Medicine", "Are you sure you want to delete this medicine record?");
    if (!confirmed) return;

    await deleteDoc(doc(db, "users", currentUser.uid, "medicines", medId));
    showToast("Medicine deleted.", "info");
};

// --------------------------------------------------------------------------
// FAMILY MEMBERS LOGIC
// --------------------------------------------------------------------------
window.addFamilyMember = async function (e) {
    if (e) e.preventDefault();
    if (!currentUser) return;

    const name = document.getElementById("familyMemberName").value.trim();
    const relation = document.getElementById("familyMemberRelation").value;

    if (!name || !relation) {
        showToast("Please enter name and select relation.", "warning");
        return;
    }

    try {
        await addDoc(collection(db, "users", currentUser.uid, "familyMembers"), {
            name, relation, createdAt: serverTimestamp()
        });
        document.getElementById("familyMemberName").value = "";
        document.getElementById("familyMemberRelation").value = "";
        showToast("Family member added! ✅", "success");
    } catch (err) {
        showToast(err.message, "danger");
    }
};

function listenFamilyMembers() {
    const q = query(collection(db, "users", currentUser.uid, "familyMembers"), orderBy("createdAt", "desc"));
    unsubscribeFamilyMembers = onSnapshot(q, snapshot => {
        familyMembers = [];
        snapshot.forEach(docSnap => familyMembers.push({ id: docSnap.id, ...docSnap.data() }));
        displayFamilyMembers();
        updateFamilyDropdowns();
    });
}

function displayFamilyMembers() {
    const list = document.getElementById("familyMemberList");
    const search = document.getElementById("familySearch")?.value.toLowerCase() || "";
    if (!list) return;

    const filtered = familyMembers.filter(m => m.name.toLowerCase().includes(search) || m.relation.toLowerCase().includes(search));
    if (filtered.length === 0) {
        list.innerHTML = `<div class="empty-state"><p class="empty-text">No family members added yet.</p></div>`;
        return;
    }

    list.innerHTML = "";
    filtered.forEach(m => {
        list.innerHTML += `
            <div class="medicine-card" style="display:flex;justify-content:space-between;align-items:center;">
                <div>
                    <h3>👤 ${escapeHtml(m.name)}</h3>
                    <span class="badge">${escapeHtml(m.relation)}</span>
                </div>
                <button class="delete-btn" style="width:auto;padding:6px 14px;" onclick="deleteFamilyMember('${m.id}')">Delete</button>
            </div>
        `;
    });
}

function updateFamilyDropdowns() {
    const select = document.getElementById("medicineFamilyMember");
    const filterSelect = document.getElementById("medicineFilterMember");

    if (select) {
        select.innerHTML = `<option value="">👤 Self</option>`;
        familyMembers.forEach(m => select.innerHTML += `<option value="${m.id}">${m.name} (${m.relation})</option>`);
    }
    if (filterSelect) {
        filterSelect.innerHTML = `<option value="">All Members</option>`;
        familyMembers.forEach(m => filterSelect.innerHTML += `<option value="${m.id}">${m.name} (${m.relation})</option>`);
    }
    document.getElementById("familyCount").innerText = familyMembers.length;
}

window.deleteFamilyMember = async function (id) {
    const confirmed = await showConfirmModal("Delete Member", "Delete this family member?");
    if (!confirmed) return;
    await deleteDoc(doc(db, "users", currentUser.uid, "familyMembers", id));
    showToast("Family member removed.", "info");
};

// --------------------------------------------------------------------------
// APPOINTMENTS & DOCTORS LOGIC
// --------------------------------------------------------------------------
window.addAppointment = async function (e) {
    if (e) e.preventDefault();
    if (!currentUser) return;

    const doctor = document.getElementById("doctorName").value.trim();
    const hospital = document.getElementById("hospitalName").value.trim();
    const date = document.getElementById("appointmentDate").value;
    const time = document.getElementById("appointmentTime").value;
    const notes = document.getElementById("appointmentNotes").value.trim();

    try {
        await addDoc(collection(db, "users", currentUser.uid, "appointments"), {
            doctor, hospital, date, time, notes, notified: false, createdAt: serverTimestamp()
        });
        document.getElementById("doctorName").value = "";
        document.getElementById("hospitalName").value = "";
        document.getElementById("appointmentDate").value = "";
        document.getElementById("appointmentTime").value = "";
        document.getElementById("appointmentNotes").value = "";
        showToast("Doctor appointment scheduled! 📅 (Reminder set 1 hour before)", "success");
        setTimeout(() => checkAppointmentReminders(), 1000);
    } catch (err) {
        showToast(err.message, "danger");
    }
};

function listenAppointments() {
    const q = query(collection(db, "users", currentUser.uid, "appointments"), orderBy("createdAt", "desc"));
    unsubscribeAppointments = onSnapshot(q, snapshot => {
        appointments = [];
        snapshot.forEach(docSnap => appointments.push({ id: docSnap.id, ...docSnap.data() }));
        displayAppointments();
    });
}

function displayAppointments() {
    const list = document.getElementById("appointmentList");
    if (!list) return;

    if (appointments.length === 0) {
        list.innerHTML = `<div class="empty-state"><p class="empty-text">No upcoming doctor appointments.</p></div>`;
        return;
    }

    list.innerHTML = "";
    appointments.forEach(app => {
        const reminderBadge = app.notified
            ? `<span class="badge badge-success" style="margin-bottom:8px;display:inline-block;">✅ 1-hr Reminder Sent</span>`
            : `<span class="badge" style="margin-bottom:8px;display:inline-block;">🔔 Reminder: 1 hr before</span>`;
        list.innerHTML += `
            <div class="appointment-card">
                <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap;">
                    <h3 style="margin:0;">🩺 ${escapeHtml(app.doctor)}</h3>
                    ${reminderBadge}
                </div>
                <p><b>Hospital:</b> ${escapeHtml(app.hospital || "General Practice")}</p>
                <p><b>Date & Time:</b> ${escapeHtml(app.date)} at ${formatTime(app.time)}</p>
                ${app.notes ? `<p><b>Notes:</b> ${escapeHtml(app.notes)}</p>` : ""}
                <button class="delete-btn" style="width:auto;" onclick="deleteAppointment('${app.id}')">Cancel Appointment</button>
            </div>
        `;
    });
}

window.deleteAppointment = async function (id) {
    const confirmed = await showConfirmModal("Cancel Appointment", "Cancel this appointment?");
    if (!confirmed) return;
    await deleteDoc(doc(db, "users", currentUser.uid, "appointments", id));
    showToast("Appointment cancelled.", "info");
};

window.addDoctor = async function (e) {
    if (e) e.preventDefault();
    if (!currentUser) return;

    const name = document.getElementById("doctorManageName").value.trim();
    const specialization = document.getElementById("doctorSpecialization").value.trim();
    const contact = document.getElementById("doctorContact").value.trim();
    const hospital = document.getElementById("doctorHospital").value.trim();

    try {
        await addDoc(collection(db, "users", currentUser.uid, "doctors"), {
            name, specialization, contact, hospital, createdAt: serverTimestamp()
        });
        document.getElementById("doctorManageName").value = "";
        document.getElementById("doctorSpecialization").value = "";
        document.getElementById("doctorContact").value = "";
        document.getElementById("doctorHospital").value = "";
        showToast("Doctor saved to directory! 🏥", "success");
    } catch (err) {
        showToast(err.message, "danger");
    }
};

function listenDoctors() {
    const q = query(collection(db, "users", currentUser.uid, "doctors"), orderBy("createdAt", "desc"));
    unsubscribeDoctors = onSnapshot(q, snapshot => {
        doctors = [];
        snapshot.forEach(docSnap => doctors.push({ id: docSnap.id, ...docSnap.data() }));
        displayDoctors();
    });
}

function displayDoctors() {
    const list = document.getElementById("doctorList");
    const search = document.getElementById("doctorSearch")?.value.toLowerCase() || "";
    if (!list) return;

    const filtered = doctors.filter(d => d.name.toLowerCase().includes(search) || d.specialization.toLowerCase().includes(search));
    if (filtered.length === 0) {
        list.innerHTML = `<div class="empty-state"><p class="empty-text">No doctors saved.</p></div>`;
        return;
    }

    list.innerHTML = "";
    filtered.forEach(d => {
        list.innerHTML += `
            <div class="doctor-card" style="display:flex;justify-content:space-between;align-items:center;">
                <div>
                    <h3>👨‍⚕ ${escapeHtml(d.name)}</h3>
                    <p><b>Specialization:</b> ${escapeHtml(d.specialization)}</p>
                    <p><b>Clinic:</b> ${escapeHtml(d.hospital)}</p>
                    <a href="tel:${escapeHtml(d.contact)}" class="badge badge-success" style="text-decoration:none;display:inline-block;margin-top:6px;">📞 Call ${escapeHtml(d.contact)}</a>
                </div>
                <button class="delete-btn" style="width:auto;" onclick="deleteDoctor('${d.id}')">Delete</button>
            </div>
        `;
    });
}

window.deleteDoctor = async function (id) {
    const confirmed = await showConfirmModal("Delete Doctor", "Remove this doctor from directory?");
    if (!confirmed) return;
    await deleteDoc(doc(db, "users", currentUser.uid, "doctors", id));
    showToast("Doctor removed.", "info");
};

// --------------------------------------------------------------------------
// EMERGENCY SOS & CAREGIVER SYSTEM
// --------------------------------------------------------------------------
window.saveEmergencyContact = async function (e) {
    if (e) e.preventDefault();
    if (!currentUser) return;

    const name = document.getElementById("emergencyName").value.trim();
    const phone = document.getElementById("emergencyPhone").value.trim();

    try {
        await setDoc(doc(db, "users", currentUser.uid, "emergencyContact", "info"), {
            emergencyName: name, emergencyPhone: phone, updatedAt: serverTimestamp()
        });
        showToast("Emergency contact saved!", "success");
        loadEmergencyContact();
    } catch (err) {
        showToast(err.message, "danger");
    }
};

async function loadEmergencyContact() {
    const box = document.getElementById("emergencyContactBox");
    if (!box || !currentUser) return;
    try {
        const snap = await getDoc(doc(db, "users", currentUser.uid, "emergencyContact", "info"));
        if (snap.exists()) {
            const data = snap.data();
            document.getElementById("emergencyName").value = data.emergencyName || "";
            document.getElementById("emergencyPhone").value = data.emergencyPhone || "";
            box.innerHTML = `
                <div class="medicine-card">
                    <h3>🚨 Private Emergency Contact</h3>
                    <p><b>Name:</b> ${data.emergencyName}</p>
                    <p><b>Phone:</b> ${data.emergencyPhone}</p>
                    <a href="tel:${data.emergencyPhone}" class="secondary-btn" style="display:inline-block;margin-top:10px;text-decoration:none;width:auto;">📞 Call Contact Now</a>
                </div>
            `;
        }
    } catch (e) { console.error("Load emergency contact error:", e); }
}

window.triggerSOS = async function () {
    if (!currentUser || sosSending) return;
    const confirmed = await showConfirmModal("🚨 SEND EMERGENCY SOS", "Are you sure you want to trigger an Emergency SOS Alert to your caregivers?");
    if (!confirmed) return;

    sosSending = true;
    const sosBtn = document.getElementById("sosButton");
    const statusBox = document.getElementById("sosStatus");

    sosBtn.disabled = true;
    sosBtn.innerText = "Sending SOS Broadcast...";
    statusBox.innerHTML = `<div class="toast toast-warning">Broadcasting SOS Alert to backend & caregivers...</div>`;

    try {
        const sendSOSAlertCall = httpsCallable(functions, "sendSOSAlert");
        const res = await sendSOSAlertCall({
            patientName: currentUserData?.name || "Patient",
            emergencyContactPhone: document.getElementById("emergencyPhone")?.value || ""
        });

        statusBox.innerHTML = `
            <div class="alert-card sos-alert sos-active">
                <h3>🚨 SOS BROADCAST SUCCESSFUL</h3>
                <p>Authorized Caregivers Notified: <b>${res.data?.caregiversNotified || 0}</b></p>
                <p>SMS Status: <b>${res.data?.smsStatus || "disabled"}</b></p>
            </div>
        `;
        playSOSSiren();
        showToast("🚨 Emergency SOS Alert Triggered!", "danger", 6000);
    } catch (err) {
        // Fallback: log alert in Firestore AND send closed-app push via Vercel /api/send-sos
        const emergencyPhone = document.getElementById("emergencyPhone")?.value || currentUserData?.emergencyContactPhone || "";
        const emergencyName = currentUserData?.emergencyContactName || "Emergency Contact";
        const patientName = currentUserData?.name || "Patient";

        const alertDocRef = await addDoc(collection(db, "users", currentUser.uid, "caregiverAlerts"), {
            patientId: currentUser.uid,
            patientName,
            type: "SOS",
            message: `🚨 Emergency SOS triggered by ${patientName}`,
            emergencyContactName: emergencyName,
            emergencyContactPhone: emergencyPhone,
            status: "ACTIVE",
            createdAt: serverTimestamp()
        });

        let pushSentCount = 0;
        let pushNote = "Active alert logged for caregivers with the app open.";
        try {
            const idToken = await currentUser.getIdToken();
            const sosRes = await fetch("/api/send-sos", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${idToken}`
                },
                body: JSON.stringify({
                    patientName,
                    emergencyContactPhone: emergencyPhone,
                    alertId: alertDocRef.id
                })
            });
            if (sosRes.ok) {
                const sosJson = await sosRes.json();
                pushSentCount = sosJson.pushSentCount || 0;
                pushNote = pushSentCount > 0
                    ? `Push alert delivered to ${pushSentCount} caregiver device(s).`
                    : "Alert logged (no caregiver push devices registered yet).";
            }
        } catch (pushErr) {
            console.warn("[triggerSOS] Vercel SOS push fallback notice:", pushErr);
        }

        statusBox.innerHTML = `
            <div class="alert-card sos-alert sos-active">
                <h3>🚨 SOS Alert Broadcast to Caregivers</h3>
                <p>Status: <b>${escapeHtml(pushNote)}</b></p>
                <p style="font-size:12px;margin-top:6px;">For life-threatening emergencies, call <b>108 / 911</b> directly.</p>
            </div>
        `;
        playSOSSiren();
        showToast("🚨 Emergency SOS Alert Triggered and Broadcast!", "danger", 6000);
    } finally {
        setTimeout(() => {
            sosSending = false;
            sosBtn.disabled = false;
            sosBtn.innerText = "🚨 SEND EMERGENCY SOS ALERT";
        }, 5000);
    }
};

let unsubscribeCaregiverRequests = null;
let unsubscribeAuthorizedCaregivers = null;

window.requestPatientLink = async function () {
    const code = document.getElementById("caregiverSearchCode").value.trim().toUpperCase();
    if (!code) { showToast("Enter a valid patient caregiver code.", "warning"); return; }
    if (code === currentUserData?.caregiverCode) {
        showToast("You cannot link your own caregiver code.", "warning");
        return;
    }

    try {
        const requestCaregiverLinkCall = httpsCallable(functions, "requestCaregiverLink");
        const res = await requestCaregiverLinkCall({ caregiverCode: code });
        showToast(res.data?.message || "Link request sent to patient! Awaiting approval.", "success");
        document.getElementById("caregiverSearchCode").value = "";
    } catch (err) {
        // Fallback to direct Firestore when Cloud Functions are not deployed or offline (e.g., Vercel deployment)
        console.warn("[requestPatientLink] Cloud Function call failed, trying direct Firestore fallback:", err);
        try {
            const q = query(collection(db, "users"), where("caregiverCode", "==", code));
            const snap = await getDocs(q);
            if (snap.empty) {
                showToast("Invalid or expired caregiver code.", "warning");
                return;
            }
            const patientDoc = snap.docs[0];
            const patientId = patientDoc.id;
            const patientData = patientDoc.data();

            if (patientId === currentUser.uid) {
                showToast("You cannot request a link to your own patient profile.", "warning");
                return;
            }

            if (patientData.caregiverCodeExpiresAt) {
                const expMs = patientData.caregiverCodeExpiresAt.toMillis ? patientData.caregiverCodeExpiresAt.toMillis() : new Date(patientData.caregiverCodeExpiresAt).getTime();
                if (Date.now() > expMs) {
                    showToast("Caregiver code has expired. Ask patient to generate a new code.", "warning");
                    return;
                }
            }

            await setDoc(doc(db, "users", patientId, "caregiverRequests", currentUser.uid), {
                caregiverId: currentUser.uid,
                caregiverName: currentUserData?.name || currentUser.displayName || currentUser.email?.split("@")[0] || "Caregiver",
                caregiverEmail: currentUser.email || "",
                status: "pending",
                requestedAt: serverTimestamp()
            });

            showToast("Link request sent to patient! Awaiting patient approval.", "success");
            document.getElementById("caregiverSearchCode").value = "";
        } catch (fallbackErr) {
            console.error("[requestPatientLink] Direct Firestore fallback failed:", fallbackErr);
            showToast("Link request failed: " + (fallbackErr.message || err.message), "danger");
        }
    }
};

function listenCaregiverRequests() {
    if (!currentUser) return;
    const q = query(collection(db, "users", currentUser.uid, "caregiverRequests"));
    unsubscribeCaregiverRequests = onSnapshot(q, snapshot => {
        const container = document.getElementById("caregiverRequestsList");
        if (!container) return;

        const pending = [];
        snapshot.forEach(docSnap => {
            const data = docSnap.data();
            if (data.status === "pending") pending.push({ id: docSnap.id, ...data });
        });

        if (pending.length === 0) {
            container.innerHTML = `<p class="empty-text">No pending caregiver link requests.</p>`;
            return;
        }

        container.innerHTML = "";
        pending.forEach(req => {
            const card = document.createElement("div");
            card.className = "medicine-card";
            card.style.cssText = "display:flex;justify-content:space-between;align-items:center;";

            const info = document.createElement("div");
            info.innerHTML = `
                <h3>👨‍⚕ Caregiver Request: ${escapeHtml(req.caregiverName)}</h3>
                <p style="font-size:13px;color:var(--text-secondary);">${escapeHtml(req.caregiverEmail)}</p>
            `;

            const actions = document.createElement("div");
            const approveBtn = document.createElement("button");
            approveBtn.className = "primary-btn";
            approveBtn.style.cssText = "width:auto;padding:6px 14px;";
            approveBtn.textContent = "Approve ✅";
            approveBtn.addEventListener("click", () => approveCaregiverRequest(req.caregiverId, req.caregiverName));

            const rejectBtn = document.createElement("button");
            rejectBtn.className = "delete-btn";
            rejectBtn.style.cssText = "width:auto;padding:6px 14px;margin-left:6px;";
            rejectBtn.textContent = "Reject ❌";
            rejectBtn.addEventListener("click", () => rejectCaregiverRequest(req.caregiverId));

            actions.appendChild(approveBtn);
            actions.appendChild(rejectBtn);
            card.appendChild(info);
            card.appendChild(actions);
            container.appendChild(card);
        });
    });
}

window.approveCaregiverRequest = async function (caregiverId, caregiverName) {
    if (!currentUser) return;
    try {
        const approveCall = httpsCallable(functions, "approveCaregiverRequest");
        await approveCall({ caregiverId, caregiverName });
        showToast(`Approved ${caregiverName} as authorized caregiver!`, "success");
    } catch (err) {
        console.warn("[approveCaregiverRequest] Cloud Function failed, trying direct Firestore fallback:", err);
        try {
            await updateDoc(doc(db, "users", currentUser.uid, "caregiverRequests", caregiverId), {
                status: "approved"
            });
            await setDoc(doc(db, "users", currentUser.uid, "authorizedCaregivers", caregiverId), {
                caregiverId,
                caregiverName: caregiverName || "Caregiver",
                status: "approved",
                approvedAt: serverTimestamp()
            });
            await setDoc(doc(db, "users", caregiverId, "linkedPatients", currentUser.uid), {
                patientId: currentUser.uid,
                patientName: currentUserData?.name || "Patient",
                status: "approved",
                linkedAt: serverTimestamp()
            });
            showToast(`Approved ${caregiverName} as authorized caregiver!`, "success");
        } catch (fallbackErr) {
            console.error("[approveCaregiverRequest] Direct Firestore fallback failed:", fallbackErr);
            showToast("Error approving request: " + (fallbackErr.message || err.message), "danger");
        }
    }
};

window.rejectCaregiverRequest = async function (caregiverId) {
    if (!currentUser) return;
    try {
        await deleteDoc(doc(db, "users", currentUser.uid, "caregiverRequests", caregiverId));
        showToast("Caregiver request rejected.", "info");
    } catch (err) {
        showToast("Error rejecting request: " + err.message, "danger");
    }
};

function listenAuthorizedCaregivers() {
    if (!currentUser) return;
    const q = query(collection(db, "users", currentUser.uid, "authorizedCaregivers"));
    unsubscribeAuthorizedCaregivers = onSnapshot(q, snapshot => {
        const container = document.getElementById("authorizedCaregiversList");
        if (!container) return;

        if (snapshot.empty) {
            container.innerHTML = `<p class="empty-text">No authorized caregivers yet.</p>`;
            return;
        }

        container.innerHTML = "";
        snapshot.forEach(docSnap => {
            const cg = docSnap.data();
            const card = document.createElement("div");
            card.className = "medicine-card";
            card.style.cssText = "display:flex;justify-content:space-between;align-items:center;";

            const info = document.createElement("div");
            info.innerHTML = `
                <h3>👨‍⚕ ${escapeHtml(cg.caregiverName || "Authorized Caregiver")}</h3>
                <span class="badge badge-success">Approved ✅</span>
            `;

            const revokeBtn = document.createElement("button");
            revokeBtn.className = "delete-btn";
            revokeBtn.style.cssText = "width:auto;padding:6px 14px;";
            revokeBtn.textContent = "Revoke Access";
            revokeBtn.addEventListener("click", () => revokeCaregiverAccess(cg.caregiverId));

            card.appendChild(info);
            card.appendChild(revokeBtn);
            container.appendChild(card);
        });
    });
}

window.revokeCaregiverAccess = async function (caregiverId) {
    const confirmed = await showConfirmModal("Revoke Access", "Revoke caregiver access for this user?");
    if (!confirmed) return;
    try {
        const revokeCall = httpsCallable(functions, "revokeCaregiverAccess");
        await revokeCall({ caregiverId });
        showToast("Caregiver access revoked.", "info");
    } catch (e) {
        console.warn("[revokeCaregiverAccess] Cloud Function failed, trying direct Firestore fallback:", e);
        try {
            await deleteDoc(doc(db, "users", currentUser.uid, "authorizedCaregivers", caregiverId));
            await deleteDoc(doc(db, "users", caregiverId, "linkedPatients", currentUser.uid));
            showToast("Caregiver access revoked.", "info");
        } catch (fallbackErr) {
            showToast(e.message, "danger");
        }
    }
};

window.confirmDeleteAccount = async function () {
    const confirmed = await showConfirmModal("PERMANENT ACCOUNT DELETION", "Are you sure you want to PERMANENTLY delete your account and all data? This action CANNOT be undone!");
    if (!confirmed) return;

    if (!currentUser) return;
    const uid = currentUser.uid;
    const userToDelete = currentUser;

    showToast("Deleting all user data and account...", "warning", 5000);
    try {
        const deleteCall = httpsCallable(functions, "deleteUserAccountAndData");
        await deleteCall();
        await signOut(auth);
        showToast("Account and all associated data deleted permanently.", "info", 5000);
    } catch (e) {
        console.warn("[confirmDeleteAccount] Cloud Function failed, trying client-side fallback:", e);
        try {
            const subcollections = [
                "medicines", "appointments", "history", "familyMembers", "doctors",
                "prescriptions", "emergencyContact", "caregiverAlerts", "caregiverRequests",
                "aiChats", "devices"
            ];
            for (const sub of subcollections) {
                try {
                    const snap = await getDocs(collection(db, "users", uid, sub));
                    await Promise.all(snap.docs.map(d => deleteDoc(d.ref)));
                } catch (subErr) {
                    console.warn(`[confirmDeleteAccount] Skipping subcollection ${sub}:`, subErr.message);
                }
            }
            await deleteDoc(doc(db, "users", uid));
            await deleteUser(userToDelete);
            showToast("Account and all associated data deleted permanently.", "info", 5000);
        } catch (fallbackErr) {
            console.error("[confirmDeleteAccount] Client fallback failed:", fallbackErr);
            if (fallbackErr.code === "auth/requires-recent-login") {
                showToast("For security, please sign out and sign in again before deleting your account.", "warning", 6000);
            } else {
                showToast("Account deletion failed: " + (fallbackErr.message || e.message), "danger", 6000);
            }
        }
    }
};

function playSOSSiren() {
    try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(880, now);
        osc.frequency.linearRampToValueAtTime(580, now + 0.25);
        osc.frequency.linearRampToValueAtTime(880, now + 0.5);
        osc.frequency.linearRampToValueAtTime(580, now + 0.75);
        osc.frequency.linearRampToValueAtTime(880, now + 1.0);
        gain.gain.setValueAtTime(0.35, now);
        gain.gain.linearRampToValueAtTime(0.01, now + 1.25);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 1.25);
    } catch (e) {
        console.warn("Audio siren notice:", e);
    }
}

async function loadLinkedPatients() {
    const list = document.getElementById("linkedPatientsList");
    if (!list || !currentUser) return;

    if (unsubscribeLinkedPatients) {
        unsubscribeLinkedPatients();
        unsubscribeLinkedPatients = null;
    }

    const q = collection(db, "users", currentUser.uid, "linkedPatients");
    unsubscribeLinkedPatients = onSnapshot(q, snap => {
        if (snap.empty) {
            list.innerHTML = `<p class="empty-text">No linked patients yet.</p>`;
            return;
        }

        list.innerHTML = "";
        const currentPatientIds = new Set();

        snap.forEach(docSnap => {
            const p = docSnap.data();
            const patientId = p.patientId;
            const patientName = p.patientName || "Patient";
            currentPatientIds.add(patientId);

            const viewBtn = document.createElement("button");
            viewBtn.className = "secondary-btn";
            viewBtn.style.cssText = "width:auto;margin:4px;";
            viewBtn.textContent = `👤 View ${patientName}`;
            viewBtn.addEventListener("click", () => viewPatient(patientId, patientName));
            list.appendChild(viewBtn);

            // Attach realtime alert listener for this linked patient if not already listening
            if (!linkedPatientAlertUnsubscribers[patientId]) {
                listenToPatientAlerts(patientId, patientName);
            }
        });

        // Cleanup any removed patient listeners
        Object.keys(linkedPatientAlertUnsubscribers).forEach(pid => {
            if (!currentPatientIds.has(pid)) {
                if (typeof linkedPatientAlertUnsubscribers[pid] === "function") {
                    linkedPatientAlertUnsubscribers[pid]();
                }
                delete linkedPatientAlertUnsubscribers[pid];
                delete firstLoadPatientsMap[pid];
            }
        });
    }, err => {
        console.warn("[loadLinkedPatients] Snapshot error:", err);
    });
}

function listenToPatientAlerts(patientId, patientName) {
    firstLoadPatientsMap[patientId] = true;
    const q = query(collection(db, "users", patientId, "caregiverAlerts"), orderBy("createdAt", "desc"));

    linkedPatientAlertUnsubscribers[patientId] = onSnapshot(q, snapshot => {
        if (!firstLoadPatientsMap[patientId]) {
            snapshot.docChanges().forEach(change => {
                if (change.type === "added") {
                    const alert = change.doc.data();
                    if (alert.status === "ACTIVE") {
                        if (alert.type === "SOS") {
                            playSOSSiren();
                            showToast(`🚨 EMERGENCY SOS from ${patientName}! Check immediately!`, "danger", 15000);
                            if ("Notification" in window && Notification.permission === "granted") {
                                try {
                                    new Notification(`🚨 EMERGENCY SOS — ${patientName}`, {
                                        body: alert.message || "Emergency SOS button pressed by patient!",
                                        icon: "https://cdn-icons-png.flaticon.com/512/2966/2966489.png",
                                        requireInteraction: true
                                    });
                                } catch (e) { }
                            }
                        } else if (alert.type === "MISSED_DOSE") {
                            playReminderChime();
                            showToast(`⚠️ Missed Dose — ${patientName}: ${alert.message}`, "warning", 8000);
                        }
                    }
                }
            });
        }
        firstLoadPatientsMap[patientId] = false;

        // If this is the currently viewed patient in the UI, update the live feed
        if (viewedPatientId === patientId) {
            const alerts = [];
            snapshot.forEach(docSnap => alerts.push({ id: docSnap.id, ...docSnap.data() }));
            renderCaregiverViewAlerts(alerts, patientId, patientName);
        }
    }, err => {
        console.warn(`[listenToPatientAlerts] Error listening to patient ${patientId}:`, err);
    });
}

window.viewPatient = async function (patientId, name) {
    viewedPatientId = patientId;
    viewedPatientName = name;

    const container = document.getElementById("caregiverData");
    const alertsFeed = document.getElementById("caregiverViewAlertList");
    if (container) container.innerHTML = `<div class="skeleton-card">Loading patient medicines...</div>`;
    if (alertsFeed) alertsFeed.innerHTML = `<div class="skeleton-card">Loading patient alerts...</div>`;

    try {
        const medsSnap = await getDocs(collection(db, "users", patientId, "medicines"));
        let takenCount = 0, pendingCount = 0, missedCount = 0;
        const medCards = [];

        medsSnap.forEach(d => {
            const m = d.data();
            let medTaken = 0, medTotal = 0;
            if (Array.isArray(m.times)) {
                m.times.forEach(t => {
                    medTotal++;
                    if (t.taken) {
                        takenCount++;
                        medTaken++;
                    } else if (t.missed || (!t.scheduledForTomorrow && isMissed(t.time))) {
                        missedCount++;
                    } else {
                        pendingCount++;
                    }
                });
            }
            const lowStockBadge = (Number(m.stock) <= 3)
                ? `<span class="badge badge-danger">Low Stock: ${escapeHtml(m.stock)}</span>`
                : `<span class="badge">Stock: ${escapeHtml(m.stock)}</span>`;
            medCards.push(`
                <div class="medicine-card">
                    <h3>${escapeHtml(m.name)} ${m.dosage ? `<small style="color:var(--text-secondary);">(${escapeHtml(m.dosage)})</small>` : ""}</h3>
                    <p style="margin-top:4px;display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
                        <span class="badge">${escapeHtml(m.category)}</span>
                        ${lowStockBadge}
                        <span class="badge badge-success">Taken Today: ${medTaken}/${medTotal}</span>
                    </p>
                </div>
            `);
        });

        const totalDoses = takenCount + pendingCount + missedCount;
        const adherencePct = totalDoses > 0 ? Math.round((takenCount / totalDoses) * 100) : 0;

        let html = `<h3>Patient Profile: ${escapeHtml(name)}</h3>`;
        if (medsSnap.empty) {
            html += `<p class="empty-text">No active medicines logged for this patient.</p>`;
        } else {
            html += `
                <div class="stats-container" style="margin:12px 0;">
                    <div class="stat-card"><h3>Today's Adherence</h3><p>${adherencePct}%</p></div>
                    <div class="stat-card"><h3>Taken</h3><p>${takenCount}</p></div>
                    <div class="stat-card"><h3>Pending</h3><p>${pendingCount}</p></div>
                    <div class="stat-card"><h3>Missed</h3><p>${missedCount}</p></div>
                </div>
                ${medCards.join("")}
            `;
        }
        if (container) container.innerHTML = html;
    } catch (e) {
        if (container) container.innerHTML = `<p class="empty-text">Could not fetch patient details: ${escapeHtml(e.message)}</p>`;
    }

    // Now fetch and render alerts feed
    try {
        const alertsSnap = await getDocs(query(collection(db, "users", patientId, "caregiverAlerts"), orderBy("createdAt", "desc")));
        const alerts = [];
        alertsSnap.forEach(docSnap => alerts.push({ id: docSnap.id, ...docSnap.data() }));
        renderCaregiverViewAlerts(alerts, patientId, name);
    } catch (e) {
        if (alertsFeed) alertsFeed.innerHTML = `<p class="empty-text">Could not fetch patient alerts: ${e.message}</p>`;
    }
};

function alertStatusBadge(status) {
    const s = (status || "ACTIVE").toUpperCase();
    if (s === "ACTIVE") return `<span class="badge badge-danger" style="background:#fee2e2;color:#b91c1c;">🚨 ACTIVE</span>`;
    if (s === "ACKNOWLEDGED") return `<span class="badge badge-warning" style="background:#fef3c7;color:#b45309;">✓ ACKNOWLEDGED</span>`;
    return `<span class="badge badge-success" style="background:#dcfce7;color:#15803d;">RESOLVED</span>`;
}

function renderCaregiverViewAlerts(alerts, patientId, patientName) {
    const list = document.getElementById("caregiverViewAlertList");
    if (!list) return;

    if (!alerts || alerts.length === 0) {
        list.innerHTML = `<div class="medicine-card"><p class="empty-text" style="margin:0;">No alerts for ${escapeHtml(patientName)} yet.</p></div>`;
        return;
    }

    let html = "";
    alerts.forEach(a => {
        const status = (a.status || "ACTIVE").toUpperCase();
        const time = a.createdAt?.toDate ? a.createdAt.toDate().toLocaleString() : "Just now";
        const safePid = escapeHtml(patientId);
        const safeAid = escapeHtml(a.id);

        const ackButton = status === "ACTIVE"
            ? `<button class="primary-btn" style="width:auto;padding:6px 14px;font-size:13px;background:var(--warning-color);" onclick="acknowledgeAlert('${safePid}','${safeAid}')">Acknowledge Alert</button>`
            : "";
        const resolveButton = status === "ACKNOWLEDGED"
            ? `<button class="primary-btn" style="width:auto;padding:6px 14px;font-size:13px;background:var(--success-color);" onclick="resolveAlert('${safePid}','${safeAid}')">Mark Resolved</button>`
            : "";

        const safePhone = escapeHtml(a.emergencyContactPhone || "");
        const callAction = a.emergencyContactPhone && a.emergencyContactPhone !== "Not set"
            ? `<a href="tel:${safePhone}" class="secondary-btn" style="width:auto;padding:6px 14px;font-size:13px;display:inline-block;text-decoration:none;margin-right:6px;">📞 Call ${safePhone}</a>`
            : "";

        if (a.type === "SOS") {
            html += `
                <div class="alert-card sos-alert ${status === "ACTIVE" ? "sos-active" : ""}" style="margin-bottom:12px;border-left:5px solid var(--danger-color);padding:14px;">
                    <div style="display:flex;justify-content:space-between;align-items:center;">
                        <h3>🚨 EMERGENCY SOS</h3>
                        ${alertStatusBadge(status)}
                    </div>
                    <p><b>Patient:</b> ${escapeHtml(a.patientName || patientName)}</p>
                    <p><b>Time:</b> ${escapeHtml(time)}</p>
                    <p style="margin:6px 0;">${escapeHtml(a.message || "Emergency SOS triggered")}</p>
                    ${a.emergencyContactPhone ? `<p style="font-size:13px;color:var(--text-secondary);"><b>Emergency Contact:</b> ${escapeHtml(a.emergencyContactName || "")} (${safePhone})</p>` : ""}
                    <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;">
                        ${callAction}
                        ${ackButton}
                        ${resolveButton}
                    </div>
                </div>
            `;
        } else {
            html += `
                <div class="alert-card" style="margin-bottom:12px;padding:14px;">
                    <div style="display:flex;justify-content:space-between;align-items:center;">
                        <h3>⚠️ ${a.type === "MISSED_DOSE" ? "Missed Dose" : escapeHtml(a.message || "Alert")}</h3>
                        ${alertStatusBadge(status)}
                    </div>
                    <p><b>Patient:</b> ${escapeHtml(a.patientName || patientName)}</p>
                    <p><b>Time:</b> ${escapeHtml(time)}</p>
                    <p style="margin:6px 0;">${escapeHtml(a.message)}</p>
                    <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;">
                        ${ackButton}
                        ${resolveButton}
                    </div>
                </div>
            `;
        }
    });

    list.innerHTML = html;
}

window.acknowledgeAlert = async function (patientId, alertId) {
    try {
        await updateDoc(doc(db, "users", patientId, "caregiverAlerts", alertId), { status: "ACKNOWLEDGED" });
        showToast("Alert marked as acknowledged.", "success");
    } catch (e) {
        showToast("Could not acknowledge alert: " + e.message, "danger");
    }
};

window.resolveAlert = async function (patientId, alertId) {
    try {
        await updateDoc(doc(db, "users", patientId, "caregiverAlerts", alertId), { status: "RESOLVED" });
        showToast("Alert marked as resolved.", "info");
    } catch (e) {
        showToast("Could not resolve alert: " + e.message, "danger");
    }
};

function listenCaregiverAlerts() {
    const q = query(collection(db, "users", currentUser.uid, "caregiverAlerts"), orderBy("createdAt", "desc"));
    unsubscribeCaregiverAlerts = onSnapshot(q, snapshot => {
        caregiverAlerts = [];
        snapshot.forEach(docSnap => caregiverAlerts.push({ id: docSnap.id, ...docSnap.data() }));
        displayCaregiverAlerts();
    });
}

function displayCaregiverAlerts() {
    const list = document.getElementById("caregiverAlertList");
    if (!list) return;
    if (caregiverAlerts.length === 0) {
        list.innerHTML = `<p class="empty-text">No active alerts.</p>`;
        return;
    }
    list.innerHTML = "";
    caregiverAlerts.forEach(a => {
        list.innerHTML += `
            <div class="alert-card ${a.type === 'SOS' ? 'sos-alert' : ''}">
                <h3>${a.type === 'SOS' ? '🚨 EMERGENCY SOS' : '⚠️ Missed Dose Alert'}</h3>
                <p>${escapeHtml(a.message)}</p>
                <small>${escapeHtml(a.createdAt?.toDate ? a.createdAt.toDate().toLocaleString() : 'Just now')}</small>
            </div>
        `;
    });
}

// --------------------------------------------------------------------------
// AI HEALTH ASSISTANT LOGIC (Backend Cloud Function Proxy)
// --------------------------------------------------------------------------
function listenAIChats() {
    if (!currentUser) return;
    const q = query(collection(db, "users", currentUser.uid, "aiChats"), orderBy("createdAt", "asc"));
    unsubscribeAIChats = onSnapshot(q, snapshot => {
        aiChats = [];
        snapshot.forEach(docSnap => aiChats.push({ id: docSnap.id, ...docSnap.data() }));
        renderAIChats();
    });
}

function renderAIChats() {
    const historyBox = document.getElementById("chatHistory");
    if (!historyBox) return;

    if (aiChats.length === 0) {
        historyBox.innerHTML = `
            <div class="chat-bubble assistant-bubble" data-i18n="asst_welcome">
                ${escapeHtml(t("asst_welcome", "👋 Hello! I am your MediCare Health Assistant. Ask me about your medication schedule, general wellness tips, or reminders."))}
            </div>
        `;
        return;
    }

    historyBox.innerHTML = "";
    aiChats.forEach(chat => {
        const userDiv = document.createElement("div");
        userDiv.className = "chat-bubble user-bubble";
        userDiv.innerText = chat.question;

        const aiDiv = document.createElement("div");
        aiDiv.className = "chat-bubble assistant-bubble";
        aiDiv.innerHTML = escapeHtml(chat.answer || "").replace(/\n/g, "<br>");

        historyBox.appendChild(userDiv);
        historyBox.appendChild(aiDiv);
    });

    historyBox.scrollTop = historyBox.scrollHeight;
}

function handleFunctionError(err, contextName = "AI Assistant") {
    console.error(`[${contextName}] Call error:`, err);
    let msg = "An unexpected error occurred. Please try again.";
    const code = err?.code || "";
    const rawMsg = err?.message || "";

    if (code === "unauthenticated" || rawMsg.includes("Authentication required") || rawMsg.includes("log in")) {
        msg = "Please log in to use the AI Assistant.";
    } else if (code === "resource-exhausted" || rawMsg.includes("Rate limit")) {
        msg = "Rate limit reached. Please wait a moment before trying again.";
    } else if (code === "failed-precondition" || rawMsg.includes("unconfigured") || rawMsg.includes("GEMINI_API_KEY missing")) {
        msg = "AI Assistant service is currently unconfigured (GEMINI_API_KEY missing).";
    } else if (code === "unavailable" || rawMsg.includes("unavailable") || rawMsg.includes("Failed to reach")) {
        msg = "Gemini service is currently unavailable. Please try again later.";
    } else if (code === "permission-denied") {
        msg = "API Key or permission error when communicating with Gemini AI.";
    } else if (code === "invalid-argument") {
        msg = rawMsg || "Invalid request parameter.";
    } else if (rawMsg) {
        msg = rawMsg;
    }

    showToast(`${contextName} error: ${msg}`, "danger");
    return msg;
}

window.saveGeminiKey = async function () {
    const key = document.getElementById("userGeminiApiKey").value.trim();
    if (key) {
        localStorage.setItem("medicare_gemini_key", key);
        showToast("Gemini API Key saved. Testing key...", "info");
        await window.testGeminiKey();
    } else {
        showToast("Please enter a valid API key.", "warning");
    }
};

window.removeGeminiKey = function () {
    localStorage.removeItem("medicare_gemini_key");
    localStorage.removeItem("medicare_gemini_model");
    localStorage.removeItem("medicare_gemini_model_time");
    const input = document.getElementById("userGeminiApiKey");
    if (input) input.value = "";
    const statusEl = document.getElementById("geminiKeyStatusText");
    if (statusEl) {
        statusEl.innerText = "Status: No key saved.";
        statusEl.style.color = "var(--text-secondary)";
    }
    const modelText = document.getElementById("geminiActiveModelText");
    if (modelText) modelText.innerText = "Active Model: ---";
    const sel = document.getElementById("geminiModelOverride");
    if (sel) sel.innerHTML = '<option value="auto">Auto (Recommended)</option>';
    showToast("Gemini API Key removed.", "info");
};

// Dynamic Model Selection & Unified API Call
window.getAvailableGeminiModels = async function (apiKey) {
    let models = [];
    let pageToken = "";
    try {
        do {
            let url = `https://generativelanguage.googleapis.com/v1beta/models?pageSize=100`;
            if (pageToken) url += `&pageToken=${pageToken}`;

            const res = await fetch(url, {
                method: "GET",
                headers: { "x-goog-api-key": apiKey }
            });

            if (!res.ok) {
                if (res.status === 400 || res.status === 403) throw new Error("Invalid API key or API disabled.");
                if (res.status === 429) throw new Error("Rate limit exceeded. Please wait a minute.");
                throw new Error("Failed to fetch models.");
            }
            const data = await res.json();
            if (data.models) {
                models = models.concat(data.models);
            }
            pageToken = data.nextPageToken || "";
        } while (pageToken);

        return models.filter(m => m.supportedGenerationMethods && m.supportedGenerationMethods.includes("generateContent"));
    } catch (e) {
        throw e;
    }
};

window.pickBestGeminiModel = function (models) {
    if (!models || models.length === 0) return "";

    let getVer = (name) => {
        let match = name.match(/gemini-(\d+\.\d+)/);
        return match ? parseFloat(match[1]) : 0;
    };

    let flashStable = [];
    let flashLite = [];
    let others = [];

    for (let m of models) {
        let n = m.name.toLowerCase();
        if (n.includes("-preview") || n.includes("-exp") || n.includes("-experimental") || n.includes("-image") || n.includes("-tts") || n.includes("-live") || n.includes("-embedding") || n.includes("-vision")) {
            others.push(m);
            continue;
        }
        if (n.includes("-flash-lite")) {
            flashLite.push(m);
        } else if (n.includes("-flash")) {
            flashStable.push(m);
        } else {
            others.push(m);
        }
    }

    let sortFn = (a, b) => getVer(b.name) - getVer(a.name);
    flashStable.sort(sortFn);
    flashLite.sort(sortFn);
    others.sort(sortFn);

    if (flashStable.length > 0) return flashStable[0].name;
    if (flashLite.length > 0) return flashLite[0].name;
    if (others.length > 0) return others[0].name;

    return (models && models.length > 0) ? models[0].name : "";
};

window.getActiveModel = async function (apiKey = null, forceRefresh = false, excludeModels = null) {
    const key = apiKey || localStorage.getItem("medicare_gemini_key");
    const excludedList = Array.isArray(excludeModels)
        ? excludeModels
        : (excludeModels ? [excludeModels] : []);
    const isExcluded = (name) => excludedList.some(ex => name === ex || name.endsWith(ex) || ex.endsWith(name));

    const override = document.getElementById("geminiModelOverride")?.value;
    if (!forceRefresh && override && override !== "auto" && !isExcluded(override)) {
        const txt = document.getElementById("geminiActiveModelText");
        if (txt) txt.innerText = `Active Model: ${override.replace('models/', '')} (Manual)`;
        return override;
    }

    let cached = localStorage.getItem("medicare_gemini_model");
    let cachedTime = localStorage.getItem("medicare_gemini_model_time");
    let now = Date.now();
    let shouldFetch = forceRefresh || !cached || isExcluded(cached) || !cachedTime || (now - parseInt(cachedTime) > 24 * 60 * 60 * 1000);

    if (shouldFetch && key) {
        let modelsList = await window.getAvailableGeminiModels(key);
        if (excludedList.length > 0) {
            modelsList = modelsList.filter(m => !isExcluded(m.name));
        }
        cached = window.pickBestGeminiModel(modelsList);
        if (cached && excludedList.length === 0) {
            localStorage.setItem("medicare_gemini_model", cached);
            localStorage.setItem("medicare_gemini_model_time", now.toString());
        } else if (cached) {
            // Update cached working model on fallback once it succeeds (done in callGemini)
            localStorage.setItem("medicare_gemini_model", cached);
            localStorage.setItem("medicare_gemini_model_time", now.toString());
        }
    }

    if (cached && document.getElementById("geminiActiveModelText")) {
        document.getElementById("geminiActiveModelText").innerText = `Active Model: ${cached.replace('models/', '')}`;
    }

    return cached;
};
window.getGeminiModel = window.getActiveModel;

window.populateModelDropdown = async function (apiKey) {
    const sel = document.getElementById("geminiModelOverride");
    if (!sel) return;
    try {
        let models = await window.getAvailableGeminiModels(apiKey);
        sel.innerHTML = '<option value="auto">Auto (Recommended)</option>';
        models.forEach(m => {
            let opt = document.createElement("option");
            opt.value = m.name;
            opt.innerText = m.displayName || m.name.replace('models/', '');
            sel.appendChild(opt);
        });
    } catch (e) {
        console.warn("Could not populate models dropdown", e);
    }
};

window.callGemini = async function (prompt, options = {}) {
    const apiKey = options.apiKey || localStorage.getItem("medicare_gemini_key");
    if (!apiKey) {
        throw new Error("Add your Gemini key to enable AI.");
    }

    const excludedModels = Array.isArray(options.excludedModels)
        ? [...options.excludedModels]
        : (options.excludeModel ? [options.excludeModel] : []);
    const attempt = options.attempt || 0;
    const maxAttempts = options.maxAttempts || 4;
    const timeoutMs = options.timeoutMs || 20000;

    let modelName;
    try {
        modelName = await window.getActiveModel(apiKey, options.forceRefresh || attempt > 0, excludedModels);
    } catch (e) {
        throw new Error("Failed to select AI model. Check your API key.");
    }

    if (!modelName) {
        throw new Error("No available Gemini model found for this key.");
    }

    let cleanModelName = modelName.startsWith("models/") ? modelName : `models/${modelName}`;
    const url = `https://generativelanguage.googleapis.com/v1beta/${cleanModelName}:generateContent`;

    const parts = [{ text: prompt }];
    if (options.inlineData && options.inlineData.data && options.inlineData.mimeType) {
        parts.push({
            inline_data: {
                mime_type: options.inlineData.mimeType,
                data: options.inlineData.data
            }
        });
    }

    const payload = {
        contents: [{ role: "user", parts }],
        generationConfig: options.generationConfig || { temperature: 0.4, maxOutputTokens: 700 }
    };
    if (options.systemInstruction) {
        payload.system_instruction = { parts: [{ text: options.systemInstruction }] };
    }

    const controller = new AbortController();
    const timerId = setTimeout(() => controller.abort(), timeoutMs);

    try {
        const response = await fetch(url, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "x-goog-api-key": apiKey
            },
            body: JSON.stringify(payload),
            signal: controller.signal
        });
        clearTimeout(timerId);

        if (!response.ok) {
            const status = response.status;
            const retryable = status === 404 || status === 429 || status >= 500;
            if (retryable && options.retryOnFailure !== false && attempt + 1 < maxAttempts) {
                const nextExcluded = [...excludedModels, cleanModelName];
                console.warn(`[callGemini] Model ${cleanModelName} returned ${status}. Trying next available model (attempt ${attempt + 2}/${maxAttempts})...`);
                return window.callGemini(prompt, {
                    ...options,
                    excludedModels: nextExcluded,
                    attempt: attempt + 1,
                    forceRefresh: true
                });
            }
            if (status === 400 || status === 403) throw new Error("Invalid key or API disabled.");
            if (status === 404) throw new Error("Model not found. Retried and failed.");
            if (status === 429) throw new Error("Quota or rate limit exceeded. Please wait a minute.");
            if (status >= 500) throw new Error("Gemini network service down. Please try later.");
            const errData = await response.json().catch(() => ({}));
            throw new Error(errData.error?.message || `API Error ${status}`);
        }

        const data = await response.json();
        if (data.promptFeedback && data.promptFeedback.blockReason) {
            throw new Error("Prompt blocked by safety filters: " + data.promptFeedback.blockReason);
        }

        const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!text) {
            throw new Error("Empty response from AI.");
        }

        // Persist the working model
        localStorage.setItem("medicare_gemini_model", cleanModelName);
        localStorage.setItem("medicare_gemini_model_time", Date.now().toString());
        if (document.getElementById("geminiActiveModelText")) {
            document.getElementById("geminiActiveModelText").innerText = `Active Model: ${cleanModelName.replace('models/', '')}`;
        }
        return text;
    } catch (err) {
        clearTimeout(timerId);
        if (err.name === "AbortError") {
            if (options.retryOnFailure !== false && attempt + 1 < maxAttempts) {
                const nextExcluded = [...excludedModels, cleanModelName];
                console.warn(`[callGemini] Model ${cleanModelName} timed out after ${timeoutMs}ms. Trying next available model...`);
                return window.callGemini(prompt, {
                    ...options,
                    excludedModels: nextExcluded,
                    attempt: attempt + 1,
                    forceRefresh: true
                });
            }
            throw new Error("Gemini request timed out. Please try again.");
        }
        let safeMsg = (err.message || "Unknown AI error").replace(apiKey, "[HIDDEN_KEY]");
        throw new Error(safeMsg);
    }
};
window.callGeminiAPI = window.callGemini;

window.testGeminiKey = async function () {
    const inputKey = document.getElementById("userGeminiApiKey")?.value.trim();
    const key = inputKey || localStorage.getItem("medicare_gemini_key");
    if (!key) {
        showToast("No API key found to test.", "warning");
        return;
    }

    const statusEl = document.getElementById("geminiKeyStatusText");
    if (statusEl) {
        statusEl.innerText = "Status: Testing key & loading models... ⏳";
        statusEl.style.color = "var(--warning-color)";
    }

    try {
        const models = await window.getAvailableGeminiModels(key);
        if (!localStorage.getItem("medicare_gemini_key")) {
            localStorage.setItem("medicare_gemini_key", key);
        }

        await window.populateModelDropdown(key);

        // Test models in candidate order with automatic fallback on 5xx or 404
        let candidateModels = [...models];
        let workingModel = null;
        let lastError = null;

        while (candidateModels.length > 0) {
            const candidate = window.pickBestGeminiModel(candidateModels);
            if (!candidate) break;

            try {
                let cleanCandidate = candidate.startsWith("models/") ? candidate : `models/${candidate}`;
                const testUrl = `https://generativelanguage.googleapis.com/v1beta/${cleanCandidate}:generateContent`;
                const testRes = await fetch(testUrl, {
                    method: "POST",
                    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
                    body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: "ping" }] }] })
                });

                if (testRes.ok) {
                    workingModel = candidate;
                    break;
                } else if (testRes.status === 400 || testRes.status === 403) {
                    throw new Error("Invalid key or API disabled.");
                } else if (testRes.status === 429) {
                    throw new Error("Quota or rate limit exceeded. Please wait a minute.");
                } else {
                    console.warn(`[testGeminiKey] Candidate model ${candidate} returned ${testRes.status}. Trying next available model...`);
                    candidateModels = candidateModels.filter(m => m.name !== candidate);
                }
            } catch (candErr) {
                if (candErr.message.includes("Invalid key") || candErr.message.includes("API disabled") || candErr.message.includes("Quota")) {
                    throw candErr;
                }
                candidateModels = candidateModels.filter(m => m.name !== candidate);
                lastError = candErr;
            }
        }

        if (!workingModel) {
            throw new Error(lastError?.message || "Gemini network service down. Please try later.");
        }

        localStorage.setItem("medicare_gemini_model", workingModel);
        localStorage.setItem("medicare_gemini_model_time", Date.now().toString());

        if (statusEl) {
            statusEl.innerText = `Status: Key valid! Found ${models.length} usable models. ✅`;
            statusEl.style.color = "var(--success-color)";
        }
        const activeText = document.getElementById("geminiActiveModelText");
        if (activeText) {
            activeText.innerText = `Active Model: ${workingModel.replace('models/', '')}`;
        }
        showToast(`API Key valid. Active model: ${workingModel.replace('models/', '')}`, "success");
    } catch (e) {
        if (statusEl) {
            statusEl.innerText = "Status: Key test failed. ❌";
            statusEl.style.color = "var(--danger-color)";
        }
        let safeMsg = e.message.replace(key, "[HIDDEN_KEY]");
        showToast("API Key test failed: " + safeMsg, "danger");
    }
};

window.loadGeminiKeyUI = async function () {
    const key = localStorage.getItem("medicare_gemini_key");
    if (key) {
        const input = document.getElementById("userGeminiApiKey");
        if (input) input.value = key;
        const statusEl = document.getElementById("geminiKeyStatusText");
        if (statusEl) {
            statusEl.innerText = "Status: Key loaded from storage. ✅";
            statusEl.style.color = "var(--success-color)";
        }
        try {
            await window.getActiveModel(key, false);
            await window.populateModelDropdown(key);
        } catch (e) {
            console.warn("Could not auto-load model on startup", e);
        }
    }
};

window.addEventListener("load", () => {
    if (window.loadGeminiKeyUI) window.loadGeminiKeyUI();
});

window.askHealthAI = async function (e) {
    if (e) e.preventDefault();

    if (!currentUser) {
        showToast("Please log in to ask questions to the AI Assistant.", "warning");
        return;
    }

    const consentBox = document.getElementById("aiConsentCheckbox");
    if (consentBox && !consentBox.checked) {
        showToast("Please check the AI data processing consent box before submitting.", "warning");
        return;
    }

    const apiKey = localStorage.getItem("medicare_gemini_key");
    if (!apiKey) {
        showToast("Add your Gemini key to enable AI.", "warning");
        const geminiInput = document.getElementById("userGeminiApiKey");
        if (geminiInput) geminiInput.focus();
        return;
    }

    const input = document.getElementById("aiQuestion");
    const question = input.value.trim();
    const submitBtn = document.getElementById("aiSubmitBtn");

    if (!question) return;

    // Safety emergency filter check
    const lower = question.toLowerCase();
    if (lower.includes("chest pain") || lower.includes("heart attack") || lower.includes("bleeding")) {
        showToast("🚨 Medical Emergency detected! Contact 911 / 108 immediately.", "danger", 7000);
    }

    input.value = "";
    submitBtn.disabled = true;

    try {
        const medSummary = medicines.map(m => `${m.name} (${m.dosage || '1 dose'})`).join(", ");
        const appSummary = appointments.map(a => `${a.doctor} on ${a.date}`).join(", ");
        const docSummary = doctors.map(d => d.name).join(", ");

        const systemInstruction = `You are a helpful AI Health Assistant for the MediCare app. The user's active medicines are: ${medSummary}. Their upcoming appointments are: ${appSummary}. Their saved doctors are: ${docSummary}. Answer their health queries politely and concisely. Do not provide critical medical diagnoses, advise them to see a doctor for serious issues.`;

        const answer = await window.callGemini(question, { systemInstruction });

        await addDoc(collection(db, "users", currentUser.uid, "aiChats"), {
            question, answer, createdAt: serverTimestamp()
        });
    } catch (err) {
        showToast("AI Assistant error: " + err.message, "danger");
    } finally {
        submitBtn.disabled = false;
    }
};


// --------------------------------------------------------------------------
// HEALTH TOOLS (BMI, Prescriptions, Water Reminder)
// --------------------------------------------------------------------------
window.calculateBMI = function (e) {
    if (e) e.preventDefault();
    const height = Number(document.getElementById("heightInput").value);
    const weight = Number(document.getElementById("weightInput").value);
    const container = document.getElementById("bmiResultContainer");

    if (height <= 0 || weight <= 0) return;
    const bmi = (weight / ((height / 100) * (height / 100))).toFixed(1);

    let category = "Normal weight";
    let badgeClass = "badge-success";
    if (bmi < 18.5) { category = "Underweight"; badgeClass = "badge-warning"; }
    else if (bmi >= 25 && bmi < 30) { category = "Overweight"; badgeClass = "badge-warning"; }
    else if (bmi >= 30) { category = "Obese"; badgeClass = "badge-danger"; }

    container.innerHTML = `
        <div class="stat-card">
            <h3>Your BMI Result</h3>
            <p>${bmi} <span class="badge ${badgeClass}">${category}</span></p>
        </div>
    `;
};

window.addPrescriptionRecord = async function (e) {
    if (e) e.preventDefault();
    if (!currentUser) return;

    const doctor = document.getElementById("prescriptionDoctor").value.trim();
    const medicine = document.getElementById("prescriptionMedicine").value.trim();
    const date = document.getElementById("prescriptionDate").value;
    const notes = document.getElementById("prescriptionNotes").value.trim();
    const fileInput = document.getElementById("prescriptionFile");

    let fileUrl = "";
    if (fileInput.files && fileInput.files[0]) {
        const file = fileInput.files[0];
        try {
            const sRef = storageRef(storage, `prescriptions/${currentUser.uid}/${Date.now()}_${file.name}`);
            const snap = await uploadBytes(sRef, file);
            fileUrl = await getDownloadURL(snap.ref);
        } catch (stErr) {
            console.warn("Storage upload fallback to base64 reader:", stErr);
            fileUrl = await new Promise((resolve) => {
                const reader = new FileReader();
                reader.onload = (ev) => resolve(ev.target.result);
                reader.readAsDataURL(file);
            });
        }
    }

    try {
        await addDoc(collection(db, "users", currentUser.uid, "prescriptions"), {
            doctor, medicine, date, notes, fileUrl, createdAt: serverTimestamp()
        });
        showToast("Prescription record archived! 📄", "success");
        document.getElementById("prescriptionDoctor").value = "";
        document.getElementById("prescriptionMedicine").value = "";
        document.getElementById("prescriptionDate").value = "";
        document.getElementById("prescriptionNotes").value = "";
        document.getElementById("prescriptionFile").value = "";
        loadPrescriptions();
    } catch (err) { showToast(err.message, "danger"); }
};

async function loadPrescriptions() {
    const list = document.getElementById("prescriptionList");
    if (!list || !currentUser) return;
    try {
        const snap = await getDocs(query(collection(db, "users", currentUser.uid, "prescriptions"), orderBy("createdAt", "desc")));
        if (snap.empty) { list.innerHTML = `<p class="empty-text">No archived prescriptions.</p>`; return; }
        list.innerHTML = "";
        snap.forEach(d => {
            const p = d.data();
            const safeImgUrl = safeMediaUrl(p.fileUrl);
            list.innerHTML += `
                <div class="medicine-card">
                    <h3>📄 ${escapeHtml(p.medicine)}</h3>
                    <p><b>Doctor:</b> ${escapeHtml(p.doctor)} | <b>Date:</b> ${escapeHtml(p.date)}</p>
                    ${p.notes ? `<p><b>Notes:</b> ${escapeHtml(p.notes)}</p>` : ""}
                    ${safeImgUrl ? `<img src="${escapeHtml(safeImgUrl)}" style="max-width:100%;max-height:200px;margin-top:10px;border-radius:8px;">` : ""}
                </div>
            `;
        });
    } catch (e) { console.error(e); }
}

window.startWaterReminder = function () {
    const intervalMins = Number(document.getElementById("waterInterval").value) || 60;
    if (waterReminderInterval) clearInterval(waterReminderInterval);
    waterReminderInterval = setInterval(() => {
        showToast("💧 Water Reminder: Stay hydrated! Drink a glass of water.", "info", 5000);
    }, intervalMins * 60 * 1000);
    showToast(`Water reminder active every ${intervalMins} mins 💧`, "success");
};

window.stopWaterReminder = function () {
    if (waterReminderInterval) clearInterval(waterReminderInterval);
    showToast("Water reminder stopped.", "info");
};

// --------------------------------------------------------------------------
// HISTORY & NOTIFICATION CENTER LOGIC
// --------------------------------------------------------------------------
function listenHistory() {
    const q = query(collection(db, "users", currentUser.uid, "history"), orderBy("createdAt", "desc"));
    unsubscribeHistory = onSnapshot(q, snapshot => {
        historyItems = [];
        snapshot.forEach(docSnap => historyItems.push({ id: docSnap.id, ...docSnap.data() }));
        displayHistory();
        updateDashboardStats();
        updateAnalyticsCharts();
    });
}

function displayHistory() {
    const list = document.getElementById("historyList");
    if (!list) return;

    if (historyItems.length === 0) {
        list.innerHTML = `<p class="empty-text">No past dose logs.</p>`;
        return;
    }

    list.innerHTML = "";
    historyItems.forEach(h => {
        list.innerHTML += `
            <div class="history-card">
                <span>${escapeHtml(h.status)} <b>${escapeHtml(h.medicineName)}</b> at ${escapeHtml(formatTime(h.time))}</span>
            </div>
        `;
    });
}

window.filterHistoryByDate = function () {
    const filter = document.getElementById("historyFilterDate").value;
    const now = new Date();
    displayHistory();
};

// --------------------------------------------------------------------------
// UNIFIED ADHERENCE DATA & ANALYTICS COMPUTATION (Bug 3)
// --------------------------------------------------------------------------
window.getMedicareAdherenceStats = function () {
    // 1. Current day (today) calculation
    let takenToday = 0, pendingToday = 0, missedToday = 0;
    medicines.forEach(m => {
        (m.times || []).forEach(t => {
            if (t.taken) {
                takenToday++;
            } else if (t.scheduledForTomorrow) {
                // Scheduled for tomorrow (next occurrence) - not missed today
            } else if (t.missed || isMissed(t.time, t)) {
                missedToday++;
            } else {
                pendingToday++;
            }
        });
    });

    const totalToday = takenToday + pendingToday + missedToday;
    const percentToday = totalToday === 0 ? 0 : Math.round((takenToday / totalToday) * 100);

    // 2. 7-day breakdown from dose history & active medicines
    const now = new Date();
    const days = [];
    const dayLabels = [];
    let weeklyMissedCount = 0;

    for (let i = 6; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
        const yyyy = d.getFullYear();
        const mm = String(d.getMonth() + 1).padStart(2, "0");
        const dd = String(d.getDate()).padStart(2, "0");
        const dateKey = `${yyyy}-${mm}-${dd}`;
        const dayName = d.toLocaleDateString([], { weekday: "short" });

        days.push({
            dateKey,
            label: dayName,
            isToday: i === 0,
            taken: 0,
            missed: 0,
            total: 0,
            adherence: 0
        });
        dayLabels.push(dayName);
    }

    // Populate from historyItems
    (historyItems || []).forEach(h => {
        let hDate = null;
        if (h.createdAt) {
            if (h.createdAt.toDate) hDate = h.createdAt.toDate();
            else if (h.createdAt.seconds) hDate = new Date(h.createdAt.seconds * 1000);
            else if (typeof h.createdAt === "string" || typeof h.createdAt === "number") hDate = new Date(h.createdAt);
        }
        if (!hDate || isNaN(hDate.getTime())) return;

        const yyyy = hDate.getFullYear();
        const mm = String(hDate.getMonth() + 1).padStart(2, "0");
        const dd = String(hDate.getDate()).padStart(2, "0");
        const hKey = `${yyyy}-${mm}-${dd}`;

        const bucket = days.find(b => b.dateKey === hKey);
        if (bucket) {
            const status = (h.status || "").toLowerCase();
            if (status.includes("taken") || status.includes("✅")) {
                bucket.taken++;
                bucket.total++;
            } else if (status.includes("missed") || status.includes("skip") || status.includes("❌") || status.includes("⚠️")) {
                bucket.missed++;
                bucket.total++;
                weeklyMissedCount++;
            }
        }
    });

    // Merge today's active medicines with today's bucket
    const todayBucket = days[days.length - 1];
    if (todayBucket) {
        if (takenToday > todayBucket.taken) todayBucket.taken = takenToday;
        if (missedToday > todayBucket.missed) todayBucket.missed = missedToday;
        todayBucket.total = todayBucket.taken + todayBucket.missed + pendingToday;
        weeklyMissedCount = days.reduce((sum, b) => sum + b.missed, 0);
    }

    // Calculate daily adherence percentage
    const adherenceTrend = [];
    const missedOverview = [];

    days.forEach(b => {
        if (b.total > 0) {
            b.adherence = Math.round((b.taken / b.total) * 100);
        } else {
            b.adherence = 0;
        }
        adherenceTrend.push(b.adherence);
        missedOverview.push(b.missed);
    });

    const hasData = (historyItems && historyItems.length > 0) || (medicines && medicines.length > 0);

    return {
        today: {
            taken: takenToday,
            pending: pendingToday,
            missed: missedToday,
            total: totalToday,
            percent: percentToday
        },
        weekly: {
            labels: dayLabels,
            adherenceTrend,
            missedOverview,
            totalMissed: weeklyMissedCount
        },
        hasData
    };
};

function updateDashboardStats() {
    const stats = window.getMedicareAdherenceStats();
    const today = stats.today;

    const todayAdh = document.getElementById("todayAdherence");
    if (todayAdh) todayAdh.innerText = `${today.percent}%`;
    const totMed = document.getElementById("totalMedicines");
    if (totMed) totMed.innerText = medicines.length;
    const takenMed = document.getElementById("takenMedicines");
    if (takenMed) takenMed.innerText = today.taken;
    const pendMed = document.getElementById("pendingMedicines");
    if (pendMed) pendMed.innerText = today.pending;
    const missMed = document.getElementById("missedMedicines");
    if (missMed) missMed.innerText = today.missed;
    const progFill = document.getElementById("progressFill");
    if (progFill) progFill.style.width = `${today.percent}%`;
    const progText = document.getElementById("progressText");
    if (progText) progText.innerText = `${today.percent}% completed today`;

    // Progress Ring offset
    const circle = document.getElementById("adherenceCircle");
    if (circle) {
        const circumference = 2 * Math.PI * 40; // 251.2
        const offset = circumference - (today.percent / 100) * circumference;
        circle.style.strokeDashoffset = offset;
    }

    // Low stock alerts
    const alertsContainer = document.getElementById("dashboardStockAlerts");
    if (alertsContainer) {
        const lowStockMeds = medicines.filter(m => m.stock <= 3);
        if (lowStockMeds.length > 0) {
            alertsContainer.innerHTML = lowStockMeds.map(m => `
                <div class="toast toast-warning" style="margin-bottom:12px;">
                    ⚠️ Low Stock Warning: <b>${m.name}</b> has only ${m.stock} doses remaining!
                </div>
            `).join("");
        } else {
            alertsContainer.innerHTML = "";
        }
    }

    updateNextDoseCountdown();
}

function updateNextDoseCountdown() {
    const textEl = document.getElementById("nextDoseText");
    const countEl = document.getElementById("nextDoseCountdown");
    if (!textEl) return;

    let next = null;
    const now = new Date();
    const currentMins = now.getHours() * 60 + now.getMinutes();

    medicines.forEach(m => {
        m.times.forEach(t => {
            if (!t.taken && !t.missed && !t.scheduledForTomorrow) {
                const [h, min] = t.time.split(":").map(Number);
                const doseMins = h * 60 + min;
                if (doseMins >= currentMins) {
                    if (!next || doseMins < next.mins) next = { name: m.name, time: t.time, mins: doseMins };
                }
            }
        });
    });

    if (next) {
        textEl.innerText = `${next.name} at ${formatTime(next.time)}`;
        const diffMins = next.mins - currentMins;
        const hrs = Math.floor(diffMins / 60);
        const mins = diffMins % 60;
        countEl.innerText = `in ${hrs > 0 ? hrs + "h " : ""}${mins}m`;
    } else {
        textEl.innerText = "No upcoming dose today 🎉";
        countEl.innerText = "";
    }
}

function updateAnalyticsCharts() {
    const stats = window.getMedicareAdherenceStats();

    // 1. Update stats cards with identical figures from unified data function
    const adhPct = document.getElementById("adherencePercent");
    if (adhPct) adhPct.innerText = `${stats.today.percent}%`;

    const missedWk = document.getElementById("missedThisWeek");
    if (missedWk) missedWk.innerText = stats.weekly.totalMissed;

    const appCount = document.getElementById("appointmentCount");
    if (appCount) appCount.innerText = appointments.length;

    const docCount = document.getElementById("doctorCount");
    if (docCount) docCount.innerText = doctors.length;

    // 2. Friendly empty state vs. Chart render
    const chartsContainer = document.getElementById("analyticsChartsContainer");
    const emptyStateEl = document.getElementById("analyticsEmptyState");

    if (!stats.hasData) {
        if (chartsContainer) chartsContainer.classList.add("hidden");
        if (emptyStateEl) emptyStateEl.classList.remove("hidden");
        return;
    }

    if (chartsContainer) chartsContainer.classList.remove("hidden");
    if (emptyStateEl) emptyStateEl.classList.add("hidden");

    const adherenceCtx = document.getElementById("weeklyAdherenceChart")?.getContext("2d");
    const missedCtx = document.getElementById("missedDosesChart")?.getContext("2d");

    if (adherenceCtx) {
        if (weeklyAdherenceChartInstance) weeklyAdherenceChartInstance.destroy();
        weeklyAdherenceChartInstance = new Chart(adherenceCtx, {
            type: "line",
            data: {
                labels: stats.weekly.labels,
                datasets: [{
                    label: "Adherence %",
                    data: stats.weekly.adherenceTrend,
                    borderColor: "#5b5ce2",
                    backgroundColor: "rgba(91, 92, 226, 0.1)",
                    fill: true,
                    tension: 0.3
                }]
            },
            options: {
                responsive: true,
                scales: {
                    y: { min: 0, max: 100 }
                }
            }
        });
    }

    if (missedCtx) {
        if (missedDosesChartInstance) missedDosesChartInstance.destroy();
        missedDosesChartInstance = new Chart(missedCtx, {
            type: "bar",
            data: {
                labels: stats.weekly.labels,
                datasets: [{
                    label: "Missed Doses",
                    data: stats.weekly.missedOverview,
                    backgroundColor: "#ef4444"
                }]
            },
            options: {
                responsive: true,
                scales: {
                    y: { beginAtZero: true, ticks: { stepSize: 1 } }
                }
            }
        });
    }
}

// --------------------------------------------------------------------------
// DUPLICATE HELPER & CLEAR OLD HISTORY (Bug 4)
// --------------------------------------------------------------------------
window.checkAndHandleDuplicates = async function () {
    if (!currentUser) return;

    const groups = {};
    medicines.forEach(m => {
        const timeKey = (m.times || []).map(t => t.time).sort().join(",");
        const key = `${(m.name || "").trim().toLowerCase()}__${(m.dosage || "").trim().toLowerCase()}__${m.familyMemberId || ""}__${timeKey}`;
        if (!groups[key]) groups[key] = [];
        groups[key].push(m);
    });

    const duplicateGroups = Object.values(groups).filter(g => g.length > 1);

    if (duplicateGroups.length === 0) {
        showToast("No duplicate medicines found! All medicines are unique. ✨", "info");
        return;
    }

    const modal = document.getElementById("duplicateModal");
    const container = document.getElementById("duplicateListContainer");
    const cancelBtn = document.getElementById("duplicateCancelBtn");
    const deleteBtn = document.getElementById("duplicateDeleteBtn");
    const mergeBtn = document.getElementById("duplicateMergeBtn");

    if (!modal || !container) return;

    let html = "";
    duplicateGroups.forEach(group => {
        const prim = group[0];
        const timesStr = (prim.times || []).map(t => t.time).join(", ");
        const totalStock = group.reduce((sum, item) => sum + (item.stock || 0), 0);
        html += `
            <div style="background:var(--bg-card);border:1px solid var(--border-color);border-radius:var(--radius-md);padding:10px 14px;margin-bottom:8px;">
                <p style="margin:0 0 4px 0;font-weight:600;">💊 ${prim.name} (${prim.dosage || 'No dose'}) - ${timesStr}</p>
                <p style="margin:0;font-size:12px;color:var(--text-secondary);">
                    Found <b>${group.length} copies</b> for ${prim.familyMemberName || 'Self'}. Combined stock: ${totalStock}
                </p>
            </div>
        `;
    });
    container.innerHTML = html;
    modal.classList.remove("hidden");

    const cleanup = () => {
        modal.classList.add("hidden");
        cancelBtn.onclick = null;
        deleteBtn.onclick = null;
        mergeBtn.onclick = null;
    };

    cancelBtn.onclick = cleanup;

    deleteBtn.onclick = async () => {
        cleanup();
        let deleted = 0;
        try {
            for (const group of duplicateGroups) {
                for (let i = 1; i < group.length; i++) {
                    await deleteDoc(doc(db, "users", currentUser.uid, "medicines", group[i].id));
                    deleted++;
                }
            }
            showToast(`Deleted ${deleted} duplicate medicine copies. Primary schedules kept.`, "success");
        } catch (e) {
            showToast("Error deleting duplicates: " + e.message, "danger");
        }
    };

    mergeBtn.onclick = async () => {
        cleanup();
        let merged = 0;
        try {
            for (const group of duplicateGroups) {
                const prim = group[0];
                const combinedStock = group.reduce((sum, item) => sum + (item.stock || 0), 0);
                await updateDoc(doc(db, "users", currentUser.uid, "medicines", prim.id), { stock: combinedStock });
                for (let i = 1; i < group.length; i++) {
                    await deleteDoc(doc(db, "users", currentUser.uid, "medicines", group[i].id));
                }
                merged++;
            }
            showToast(`Merged ${merged} duplicate group(s) with combined stocks!`, "success");
        } catch (e) {
            showToast("Error merging duplicates: " + e.message, "danger");
        }
    };
};

window.clearOldHistory = async function () {
    if (!currentUser) return;
    const confirmClear = await showConfirmModal(
        "Clear Old History",
        "Delete all missed/skipped dose logs older than 7 days?"
    );
    if (!confirmClear) return;

    try {
        const historyRef = collection(db, "users", currentUser.uid, "history");
        const snap = await getDocs(historyRef);
        const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
        let deleteCount = 0;
        const deletePromises = [];

        snap.forEach(dSnap => {
            const data = dSnap.data();
            let millis = null;
            if (data.createdAt?.toMillis) millis = data.createdAt.toMillis();
            else if (data.createdAt?.seconds) millis = data.createdAt.seconds * 1000;
            else if (data.createdAt) millis = new Date(data.createdAt).getTime();

            const status = (data.status || "").toLowerCase();
            const isMissedOrSkipped = status.includes("miss") || status.includes("skip") || status.includes("❌") || status.includes("⚠️");

            if (isMissedOrSkipped && millis && millis < sevenDaysAgo) {
                deleteCount++;
                deletePromises.push(deleteDoc(doc(db, "users", currentUser.uid, "history", dSnap.id)));
            }
        });

        await Promise.all(deletePromises);
        showToast(deleteCount > 0 ? `Cleared ${deleteCount} missed dose log(s) older than 7 days.` : "No missed dose logs older than 7 days found.", "info");
    } catch (e) {
        showToast("Error clearing old history: " + e.message, "danger");
    }
};

// Printable PDF Health Report Generator
window.downloadHealthReport = function () {
    if (!currentUserData) {
        showToast("User profile not loaded yet.", "warning");
        return;
    }

    try {
        if (!window.jspdf || !window.jspdf.jsPDF) {
            showToast("PDF generator library loading... Please try again in a moment.", "warning");
            return;
        }

        const { jsPDF } = window.jspdf;
        const docPdf = new jsPDF();

        let y = 15;
        docPdf.setFontSize(18);
        docPdf.setTextColor(91, 92, 226); // Brand Purple #5b5ce2
        docPdf.text("MediCare Patient Health Report", 14, y);

        y += 8;
        docPdf.setFontSize(10);
        docPdf.setTextColor(100, 100, 100);
        docPdf.text(`Generated: ${new Date().toLocaleString()}`, 14, y);

        y += 10;
        docPdf.setFontSize(12);
        docPdf.setTextColor(30, 30, 30);
        docPdf.text(`Patient Name: ${currentUserData.name || "Patient"}`, 14, y);
        y += 6;
        docPdf.text(`Email: ${currentUserData.email || ""}`, 14, y);
        y += 6;
        docPdf.text(`Caregiver Code: ${currentUserData.caregiverCode || "N/A"}`, 14, y);

        y += 10;
        docPdf.setFontSize(14);
        docPdf.setTextColor(91, 92, 226);
        docPdf.text("Adherence & Health Summary", 14, y);

        y += 6;
        docPdf.setFontSize(11);
        docPdf.setTextColor(50, 50, 50);
        const adherenceText = document.getElementById("todayAdherence")?.innerText || "0%";
        const streakText = document.getElementById("streakCounter")?.innerText || "0 Days";
        docPdf.text(`Today's Adherence Rate: ${adherenceText}`, 14, y);
        y += 6;
        docPdf.text(`Current Adherence Streak: ${streakText}`, 14, y);

        y += 10;
        docPdf.setFontSize(14);
        docPdf.setTextColor(91, 92, 226);
        docPdf.text("Family Members", 14, y);

        y += 6;
        docPdf.setFontSize(11);
        docPdf.setTextColor(50, 50, 50);
        if (familyMembers.length === 0) {
            docPdf.text("No family members registered.", 14, y);
            y += 6;
        } else {
            familyMembers.forEach(fm => {
                docPdf.text(`• ${fm.name} (${fm.relation})`, 14, y);
                y += 6;
            });
        }

        y += 6;
        docPdf.setFontSize(14);
        docPdf.setTextColor(91, 92, 226);
        docPdf.text("Active Medicines", 14, y);

        y += 6;
        docPdf.setFontSize(10);
        docPdf.setTextColor(50, 50, 50);
        if (medicines.length === 0) {
            docPdf.text("No active medicines listed.", 14, y);
            y += 6;
        } else {
            medicines.forEach(m => {
                const timesStr = (m.times || []).map(t => t.time).join(", ");
                docPdf.text(`• ${m.name} | Dosage: ${m.dosage || '1 dose'} | Stock: ${m.stock} | Doses: ${timesStr}`, 14, y);
                y += 6;
            });
        }

        y += 6;
        docPdf.setFontSize(14);
        docPdf.setTextColor(91, 92, 226);
        docPdf.text("Scheduled Consultations", 14, y);

        y += 6;
        docPdf.setFontSize(10);
        docPdf.setTextColor(50, 50, 50);
        if (appointments.length === 0) {
            docPdf.text("No upcoming consultations.", 14, y);
            y += 6;
        } else {
            appointments.forEach(a => {
                docPdf.text(`• Dr. ${a.doctor} at ${a.hospital || 'Clinic'} on ${a.date} at ${a.time}`, 14, y);
                y += 6;
            });
        }

        const fileName = `MediCare_Health_Report_${(currentUserData?.name || 'Patient').replace(/\s+/g, '_')}_${Date.now()}.pdf`;
        docPdf.save(fileName);
        showToast("PDF Health Report downloaded! 📄", "success");
    } catch (e) {
        showToast("Failed to generate PDF: " + e.message, "danger");
    }
};

// --------------------------------------------------------------------------
// SECTION B: SPOKEN REMINDERS SYSTEM & WEB SPEECH API
// --------------------------------------------------------------------------
let speechUtterance = null;
let repeatSpeechTimeout = null;
let currentAlertedDoseKey = null;
let speechUnlocked = false;

let speechSettings = {
    enabled: true,
    language: "en-IN",
    volume: 1.0,
    rate: 1.0,
    useAI: false
};

function loadSpeechSettings() {
    try {
        const saved = localStorage.getItem("medicare_speech_settings");
        if (saved) {
            speechSettings = Object.assign(speechSettings, JSON.parse(saved));
        }
    } catch (e) { }

    const toggle = document.getElementById("speakRemindersToggle");
    const langSel = document.getElementById("voiceLanguageSelect");
    const vol = document.getElementById("voiceVolume");
    const rate = document.getElementById("voiceRate");
    const aiToggle = document.getElementById("aiReminderPhraseToggle");

    if (toggle) toggle.checked = speechSettings.enabled;
    if (langSel) langSel.value = speechSettings.language;
    if (vol) {
        vol.value = Math.round(speechSettings.volume * 100);
        const volVal = document.getElementById("voiceVolumeVal");
        if (volVal) volVal.innerText = vol.value;
    }
    if (rate) {
        rate.value = speechSettings.rate;
        const rateVal = document.getElementById("voiceRateVal");
        if (rateVal) rateVal.innerText = rate.value;
    }
    if (aiToggle) aiToggle.checked = speechSettings.useAI;
}

// Initial speech settings load
loadSpeechSettings();

window.updateSpeechSettings = function () {
    const toggle = document.getElementById("speakRemindersToggle");
    const langSel = document.getElementById("voiceLanguageSelect");
    const vol = document.getElementById("voiceVolume");
    const rate = document.getElementById("voiceRate");
    const aiToggle = document.getElementById("aiReminderPhraseToggle");

    if (toggle) speechSettings.enabled = toggle.checked;
    if (langSel) speechSettings.language = langSel.value;
    if (vol) {
        speechSettings.volume = parseFloat(vol.value) / 100;
        const volVal = document.getElementById("voiceVolumeVal");
        if (volVal) volVal.innerText = vol.value;
    }
    if (rate) {
        speechSettings.rate = parseFloat(rate.value);
        const rateVal = document.getElementById("voiceRateVal");
        if (rateVal) rateVal.innerText = rate.value;
    }
    if (aiToggle) speechSettings.useAI = aiToggle.checked;

    try {
        localStorage.setItem("medicare_speech_settings", JSON.stringify(speechSettings));
    } catch (e) { }
};

function unlockSpeechAudio() {
    if (speechUnlocked) return;
    if (!("speechSynthesis" in window)) return;
    try {
        const dummy = new SpeechSynthesisUtterance("");
        dummy.volume = 0;
        window.speechSynthesis.speak(dummy);
        speechUnlocked = true;
        console.log("[SpeechSynthesis] Speech audio unlocked via user interaction.");
    } catch (e) { }
}
document.addEventListener("click", unlockSpeechAudio, { capture: true });

function getBestVoice(langCode) {
    if (!("speechSynthesis" in window)) return null;
    const voices = window.speechSynthesis.getVoices() || [];
    if (voices.length === 0) return null;

    const targetLang = (langCode || "en-IN").toLowerCase().replace("_", "-");
    const baseLang = targetLang.split("-")[0];

    // 1. Exact match (e.g. en-in, te-in, hi-in)
    let voice = voices.find(v => v.lang.toLowerCase().replace("_", "-") === targetLang);
    if (voice) return voice;

    // 2. Base language match (e.g. te, hi)
    voice = voices.find(v => v.lang.toLowerCase().startsWith(baseLang));
    if (voice) return voice;

    // 3. Fallback to English voice (e.g. en-US, en-GB, or any en)
    voice = voices.find(v => v.lang.toLowerCase().startsWith("en"));
    if (voice) return voice;

    // 4. Default voice
    return voices[0];
}

window.speakReminderText = function (text) {
    if (!speechSettings.enabled) return;
    if (!("speechSynthesis" in window)) {
        console.warn("speechSynthesis API not supported");
        return;
    }

    try {
        window.speechSynthesis.cancel();

        const utterance = new SpeechSynthesisUtterance(text);
        utterance.volume = speechSettings.volume;
        utterance.rate = speechSettings.rate;

        const voice = getBestVoice(speechSettings.language);
        if (voice) {
            utterance.voice = voice;
            utterance.lang = voice.lang;
        }

        utterance.onerror = function (event) {
            console.warn("[SpeechSynthesis] Error:", event.error);
            if (event.error === "not-allowed") {
                showToast("Spoken reminders blocked by browser audio policy. Click anywhere on the page to unblock speech.", "warning");
            }
        };

        window.speechSynthesis.speak(utterance);
    } catch (err) {
        console.warn("[SpeechSynthesis] Speak failure:", err);
    }
};

window.speakConfirmation = function (text) {
    if (speechSettings.enabled) {
        speakReminderText(text);
    }
};

window.clearSpeechRepeatTimer = function () {
    if (repeatSpeechTimeout) {
        clearTimeout(repeatSpeechTimeout);
        repeatSpeechTimeout = null;
    }
    currentAlertedDoseKey = null;
};

window.testVoiceReminder = function () {
    unlockSpeechAudio();
    const name = currentUserData?.name || "Bhavya";
    const sampleMsg = `${name}, this is a test of MediCare spoken reminders. Stay healthy!`;
    const statusEl = document.getElementById("speechStatusMessage");

    const voice = getBestVoice(speechSettings.language);
    if (statusEl) {
        statusEl.innerText = voice ? `Using voice: ${voice.name} (${voice.lang})` : "Using default browser voice.";
    }

    speakReminderText(sampleMsg);
    showToast("Playing test voice reminder...", "info");
};

// --------------------------------------------------------------------------
// VOICE ASSISTANT & TWO-STEP PARSER
// --------------------------------------------------------------------------
let recognition = null;
let isVoiceListening = false;
let isVoiceStarting = false;
let voiceHasProcessedResult = false;
let voiceLastTranscript = "";
let voiceHadError = false;

window.toggleVoiceAssistant = function () {
    unlockSpeechAudio();
    if (isVoiceListening || isVoiceStarting) {
        stopVoiceAssistant();
    } else {
        startVoiceAssistant();
    }
};

window.startVoiceAssistant = async function () {
    const textEl = document.getElementById("voiceText");
    const btn = document.getElementById("voiceBtn");

    if (!window.isSecureContext) {
        const msg = "Voice and notifications need HTTPS or localhost.";
        if (textEl) textEl.innerText = msg;
        showToast(msg, "warning");
        return;
    }

    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
        const msg = "Speech Recognition API is not supported in this browser. Please use Google Chrome or Edge.";
        if (textEl) textEl.innerText = msg;
        showToast(msg, "warning");
        return;
    }

    isVoiceStarting = true;
    voiceHasProcessedResult = false;
    voiceLastTranscript = "";
    voiceHadError = false;

    try {
        if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            // Release mic stream immediately so SpeechRecognition has exclusive access
            stream.getTracks().forEach(track => track.stop());
        }
    } catch (permErr) {
        console.warn("Mic permission error:", permErr);
        const msg = "Microphone access denied. Please allow microphone permissions in your browser address bar.";
        if (textEl) textEl.innerText = msg;
        showToast(msg, "danger");
        isVoiceStarting = false;
        return;
    }

    // Abort any lingering recognition instance before creating a fresh one
    if (recognition) {
        try { recognition.abort(); } catch (e) { }
        recognition = null;
    }

    try {
        const rec = new SpeechRecognition();
        recognition = rec;
        const langSelect = document.getElementById("voiceLanguage");
        rec.lang = langSelect ? langSelect.value : "en-IN";
        rec.continuous = false;
        rec.interimResults = true;
        rec.maxAlternatives = 1;

        rec.onstart = function () {
            isVoiceStarting = false;
            isVoiceListening = true;
            if (btn) {
                btn.innerText = t("voice_stop", "🛑 Stop Listening");
                btn.style.background = "var(--danger-color)";
                btn.style.color = "#fff";
            }
            if (textEl) textEl.innerText = "Listening... Speak your command now (e.g. 'Add Dolo 650 at 8 PM stock 15').";
        };

        rec.onresult = function (event) {
            let finalText = "";
            let interimText = "";
            for (let i = 0; i < event.results.length; i++) {
                const chunk = event.results[i][0]?.transcript || "";
                if (event.results[i].isFinal) {
                    finalText += chunk + " ";
                } else {
                    interimText += chunk + " ";
                }
            }

            const combined = (finalText + interimText).trim();
            if (combined) {
                voiceLastTranscript = combined;
                if (textEl) textEl.innerText = combined;
            }

            const trimmedFinal = finalText.trim();
            if (trimmedFinal && !voiceHasProcessedResult) {
                voiceHasProcessedResult = true;
                stopVoiceAssistant();
                processVoiceCommand(trimmedFinal);
            }
        };

        rec.onerror = function (event) {
            console.error("Speech recognition error:", event.error);
            if (event.error === "aborted" && voiceHasProcessedResult) {
                return;
            }
            voiceHadError = true;
            let errMsg = "Voice input error: " + event.error;
            if (event.error === "not-allowed") errMsg = "Microphone permission blocked. Please unblock mic in address bar.";
            else if (event.error === "no-speech") errMsg = "No speech detected. Please try speaking again.";
            else if (event.error === "audio-capture") errMsg = "No microphone hardware found.";
            else if (event.error === "network") errMsg = "Network connection error during speech recognition.";

            if (textEl) textEl.innerText = errMsg;
            showToast(errMsg, "danger");
            stopVoiceAssistant();
        };

        rec.onend = function () {
            const fallbackTranscript = voiceLastTranscript.trim();
            const shouldProcessFallback = !voiceHasProcessedResult && !voiceHadError && fallbackTranscript.length > 0;
            if (shouldProcessFallback) {
                voiceHasProcessedResult = true;
            }
            resetVoiceAssistantUI();
            if (shouldProcessFallback) {
                processVoiceCommand(fallbackTranscript);
            }
        };

        rec.start();
    } catch (e) {
        showToast("Failed to start speech recognition: " + e.message, "danger");
        stopVoiceAssistant();
    }
};

function resetVoiceAssistantUI() {
    isVoiceListening = false;
    isVoiceStarting = false;
    recognition = null;
    const btn = document.getElementById("voiceBtn");
    if (btn) {
        btn.innerText = t("voice_start", "🎤 Start Voice Entry");
        btn.style.background = "";
        btn.style.color = "";
    }
}

function stopVoiceAssistant() {
    const active = recognition;
    resetVoiceAssistantUI();
    if (active) {
        try { active.stop(); } catch (e) { }
    }
}

// --------------------------------------------------------------------------
// VOICE TRANSCRIPT NORMALIZATION, FUZZY MEDICINE MATCHER & PARSER (Bug 2)
// --------------------------------------------------------------------------
const COMMON_MEDICINES = [
    "dolo", "crocin", "paracetamol", "azithromycin", "metformin",
    "pantoprazole", "cetirizine", "amoxicillin", "aspirin", "ibuprofen",
    "omeprazole", "atorvastatin", "amlodipine", "losartan", "metoprolol",
    "augmentin", "combiflam", "calpol"
];

const SPEECH_MISHEARING_MAP = {
    "download": "dolo",
    "dollar": "dolo",
    "dollo": "dolo",
    "dolu": "dolo",
    "croaking": "crocin",
    "crow scene": "crocin",
    "croissant": "crocin",
    "parasite mall": "paracetamol",
    "parasitic mall": "paracetamol",
    "paracitamol": "paracetamol",
    "parasitemol": "paracetamol",
    "panto": "pantoprazole",
    "pantop": "pantoprazole",
    "azithro": "azithromycin",
    "as it through": "azithromycin",
    "amox": "amoxicillin",
    "a moxie": "amoxicillin"
};

function levenshteinDistance(s1, s2) {
    const a = (s1 || "").toLowerCase(), b = (s2 || "").toLowerCase();
    const costs = [];
    for (let i = 0; i <= a.length; i++) {
        let lastValue = i;
        for (let j = 0; j <= b.length; j++) {
            if (i === 0) costs[j] = j;
            else if (j > 0) {
                let newValue = costs[j - 1];
                if (a.charAt(i - 1) !== b.charAt(j - 1)) {
                    newValue = Math.min(Math.min(newValue, lastValue), costs[j]) + 1;
                }
                costs[j - 1] = lastValue;
                lastValue = newValue;
            }
        }
        if (i > 0) costs[b.length] = lastValue;
    }
    return costs[b.length];
}

function stringSimilarity(s1, s2) {
    const maxLen = Math.max(s1.length, s2.length);
    if (maxLen === 0) return 1.0;
    return (maxLen - levenshteinDistance(s1, s2)) / maxLen;
}

function wordsToNumbers(text) {
    if (!text) return "";
    const numMap = {
        "zero": 0, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9,
        "ten": 10, "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14, "fifteen": 15, "sixteen": 16,
        "seventeen": 17, "eighteen": 18, "nineteen": 19, "twenty": 20, "thirty": 30, "forty": 40, "fifty": 50,
        "sixty": 60, "seventy": 70, "eighty": 80, "ninety": 90
    };

    let s = text;
    s = s.replace(/\bsix\s+hundred\s+(?:and\s+)?fifty\b/gi, "650");
    s = s.replace(/\bsix\s+fifty\b/gi, "650");
    s = s.replace(/\bfive\s+hundred\b/gi, "500");
    s = s.replace(/\bone\s+thousand\b/gi, "1000");

    for (const [w, n] of Object.entries(numMap)) {
        const regex = new RegExp(`\\b${w}\\b`, "gi");
        s = s.replace(regex, n.toString());
    }
    return s;
}

function matchCommonMedicine(token) {
    if (!token) return token;
    const clean = token.toLowerCase().trim();
    if (SPEECH_MISHEARING_MAP[clean]) {
        const mapped = SPEECH_MISHEARING_MAP[clean];
        return mapped.charAt(0).toUpperCase() + mapped.slice(1);
    }
    let best = null;
    let highestSim = 0;
    for (const med of COMMON_MEDICINES) {
        const sim = stringSimilarity(clean, med);
        if (sim > highestSim) {
            highestSim = sim;
            best = med;
        }
    }
    if (highestSim >= 0.55 && best) {
        return best.charAt(0).toUpperCase() + best.slice(1);
    }
    return token.charAt(0).toUpperCase() + token.slice(1);
}

window.normaliseVoiceTranscript = function (raw) {
    if (!raw) return "";
    let s = raw.trim();

    // Standardize meridiem punctuation
    s = s.replace(/p\.m\./gi, "pm").replace(/a\.m\./gi, "am");
    s = s.replace(/\bp\s+m\b/gi, "pm").replace(/\ba\s+m\b/gi, "am");

    // Convert number words
    s = wordsToNumbers(s);

    // Look for misheard pattern where "650 at 8 pm" was heard as "658 pm" or "658 p.m."
    s = s.replace(/\b(\d{2,3})(8|9|10|11|12|[1-7])\s*(pm|am)\b/gi, (match, prefix, hr, meridiem) => {
        if (prefix === "65" || prefix === "650" || prefix === "50" || prefix === "25") {
            const actualPrefix = prefix.length === 2 ? prefix + "0" : prefix;
            return `${actualPrefix} at ${hr} ${meridiem}`;
        }
        return match;
    });

    // Check direct mishearing dictionary
    for (const [misheard, corrected] of Object.entries(SPEECH_MISHEARING_MAP)) {
        const re = new RegExp(`\\b${misheard}\\b`, "gi");
        s = s.replace(re, corrected);
    }

    return s;
};

window.parseVoiceLocally = function (transcript) {
    if (!transcript || typeof transcript !== "string") return null;

    const normalised = window.normaliseVoiceTranscript(transcript);
    const lower = normalised.toLowerCase();

    // 1. Stock parsing: "stock 15", "quantity 15", "15 tablets", "15 pieces", "15 pills"
    // Bug 2(b): Do NOT default silently to 10
    let stock = null;
    let stockSubstring = "";
    const stockMatch = normalised.match(/(?:stock|quantity|count)\s*(\d+)|\b(\d+)\s*(?:tablets?|capsules?|pills?|pieces?|units?|strips?|doses?)\b/i);
    if (stockMatch) {
        stock = parseInt(stockMatch[1] || stockMatch[2]);
        stockSubstring = stockMatch[0];
    }

    // 2. Dosage parsing: "650 mg", "500mg", "1 tablet", etc.
    let dosage = "";
    // Check if medicine is immediately followed by strength (e.g. Metformin 500, Dolo 650, Crocin 500)
    const medStrengthMatch = normalised.match(/\b(?:dolo|crocin|paracetamol|azithromycin|metformin|pantoprazole|cetirizine|amoxicillin|[a-zA-Z]+)\s+(\d{2,4})\s*(mg|g|ml|mcg)?\b/i);
    if (medStrengthMatch) {
        const num = medStrengthMatch[1];
        const unit = medStrengthMatch[2] || "mg";
        dosage = `${num} ${unit}`;
    } else {
        const mgMatch = normalised.match(/(\d+\s*(?:mg|g|ml|mcg))\b/i);
        if (mgMatch) {
            dosage = mgMatch[1].trim();
        } else {
            const otherDoseMatch = normalised.match(/(\d+\s*(?:tablets?|capsules?|pills?|pieces?|drops?|dose))\b/i);
            if (otherDoseMatch && (!stockSubstring || otherDoseMatch[0].toLowerCase() !== stockSubstring.toLowerCase())) {
                dosage = otherDoseMatch[1].trim();
            }
        }
    }

    // 3. Time & Meridiem Parsing: Bug 2(a)
    // "8 p.m.", "8 PM", "eight pm", "8 in the evening/night" must give 20:00
    // Only use AM when AM or morning is said. If no meridiem is spoken, flag meridiemAmbiguous.
    let times = [];
    let meridiemAmbiguous = false;

    // Direct AM/PM: e.g. "8 pm", "8:30 pm", "8 am"
    const ampmMatch = normalised.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i);
    if (ampmMatch) {
        let hrs = parseInt(ampmMatch[1]);
        const mins = ampmMatch[2] ? parseInt(ampmMatch[2]) : 0;
        const ampm = ampmMatch[3].toLowerCase();
        if (ampm === "pm" && hrs < 12) hrs += 12;
        if (ampm === "am" && hrs === 12) hrs = 0;
        times.push(`${hrs.toString().padStart(2, "0")}:${mins.toString().padStart(2, "0")}`);
    }

    // Evening / Night phrases: e.g. "8 in the evening", "8 in the night", "8 at night"
    if (times.length === 0) {
        const eveMatch = normalised.match(/(\d{1,2})(?::(\d{2}))?\s*(?:in the|at)?\s*(evening|night|bedtime)\b/i);
        if (eveMatch) {
            let hrs = parseInt(eveMatch[1]);
            const mins = eveMatch[2] ? parseInt(eveMatch[2]) : 0;
            if (hrs < 12) hrs += 12;
            times.push(`${hrs.toString().padStart(2, "0")}:${mins.toString().padStart(2, "0")}`);
        }
    }

    // Morning phrases: e.g. "8 in the morning", "8 morning"
    if (times.length === 0) {
        const mornMatch = normalised.match(/(\d{1,2})(?::(\d{2}))?\s*(?:in the|at)?\s*(morning)\b/i);
        if (mornMatch) {
            let hrs = parseInt(mornMatch[1]);
            const mins = mornMatch[2] ? parseInt(mornMatch[2]) : 0;
            if (hrs === 12) hrs = 0;
            times.push(`${hrs.toString().padStart(2, "0")}:${mins.toString().padStart(2, "0")}`);
        }
    }

    // Afternoon phrases: e.g. "1 in the afternoon", "2 afternoon"
    if (times.length === 0) {
        const aftMatch = normalised.match(/(\d{1,2})(?::(\d{2}))?\s*(?:in the|at)?\s*(afternoon)\b/i);
        if (aftMatch) {
            let hrs = parseInt(aftMatch[1]);
            const mins = aftMatch[2] ? parseInt(aftMatch[2]) : 0;
            if (hrs < 12) hrs += 12;
            times.push(`${hrs.toString().padStart(2, "0")}:${mins.toString().padStart(2, "0")}`);
        }
    }

    // Time specified without any meridiem: e.g. "at 8", "at 8:30"
    if (times.length === 0) {
        const plainAtMatch = normalised.match(/\b(?:at|around)\s*(\d{1,2})(?::(\d{2}))?\b/i);
        if (plainAtMatch) {
            let hrs = parseInt(plainAtMatch[1]);
            const mins = plainAtMatch[2] ? parseInt(plainAtMatch[2]) : 0;
            meridiemAmbiguous = true;
            // Only use AM when AM or morning is said. If no meridiem is spoken, ask in dialog and default to 20:00
            if (hrs < 12) hrs += 12;
            times.push(`${hrs.toString().padStart(2, "0")}:${mins.toString().padStart(2, "0")}`);
        }
    }

    // Keyword fallbacks
    if (times.length === 0) {
        if (lower.includes("morning") && (lower.includes("night") || lower.includes("evening"))) {
            times.push("08:00", "20:00");
        } else if (lower.includes("morning")) {
            times.push("08:00");
        } else if (lower.includes("afternoon")) {
            times.push("13:00");
        } else if (lower.includes("evening")) {
            times.push("18:00");
        } else if (lower.includes("night") || lower.includes("bedtime")) {
            times.push("20:00");
        } else {
            times.push("20:00");
            meridiemAmbiguous = true;
        }
    }

    // 4. Food timing
    let foodTiming = "After Food";
    if (lower.includes("before food") || lower.includes("before meal") || lower.includes("empty stomach")) {
        foodTiming = "Before Food";
    } else if (lower.includes("with food") || lower.includes("with meal")) {
        foodTiming = "With Food";
    } else if (lower.includes("anytime") || lower.includes("any time")) {
        foodTiming = "Anytime";
    }

    // 5. Repeat daily
    let repeatDaily = true;
    if (lower.includes("once") || lower.includes("today only") || lower.includes("not daily") || lower.includes("single dose")) {
        repeatDaily = false;
    }

    // 6. Name extraction & Fuzzy Medicine Matching: Bug 2(c)
    let clean = normalised.replace(/^(?:please\s+)?(?:add|take|remind\s+me\s+to\s+take|i\s+need\s+to\s+take|put)\s+/i, "");
    const nameMatch = clean.match(/^([a-zA-Z\s]+?)(?=\s+(?:\d+\s*(?:mg|g|ml|mcg|tablets?|capsules?|pills?|doses?|drop|drops)?|\d{1,2}(?::\d{2})?\s*(?:am|pm)?|at|stock|every|before|after|with|morning|afternoon|evening|night|daily|$))/i);
    let rawName = nameMatch ? nameMatch[1].trim() : clean.split(/\s+(?:at|stock|\d)/i)[0].trim();

    if (rawName.toLowerCase().startsWith("add ")) rawName = rawName.substring(4).trim();
    if (rawName.toLowerCase().startsWith("take ")) rawName = rawName.substring(5).trim();

    const name = matchCommonMedicine(rawName);
    const isHighConfidence = name.length >= 2 && !["Medicine", "Pill", "Tablet", "Add", "Take"].includes(name);

    return {
        name: isHighConfidence ? name : "",
        dosage,
        times,
        stock,
        foodTiming,
        repeatDaily,
        meridiemAmbiguous,
        isHighConfidence
    };
};

window.showVoiceConfirmModal = function (parsed) {
    return new Promise((resolve) => {
        const modal = document.getElementById("voiceConfirmModal");
        if (!modal) {
            resolve(parsed);
            return;
        }

        const nameInput = document.getElementById("voiceParsedName");
        const dosageInput = document.getElementById("voiceParsedDosage");
        const timeInput = document.getElementById("voiceParsedTime");
        const meridiemSelect = document.getElementById("voiceParsedMeridiem");
        const stockInput = document.getElementById("voiceParsedStock");
        const stockHint = document.getElementById("voiceStockLabelHint");
        const foodSelect = document.getElementById("voiceParsedFood");
        const ambiguousWarning = document.getElementById("voiceAmbiguousWarning");
        const saveBtn = document.getElementById("voiceSaveBtn");
        const cancelBtn = document.getElementById("voiceCancelBtn");

        // Clear previous error highlights
        nameInput.classList.remove("input-highlight-error");
        dosageInput.classList.remove("input-highlight-error");
        stockInput.classList.remove("input-highlight-error");

        nameInput.value = parsed.name || "";
        if (!parsed.name) nameInput.classList.add("input-highlight-error");

        dosageInput.value = parsed.dosage || "";
        if (!parsed.dosage) dosageInput.classList.add("input-highlight-error");

        // Time & AM/PM (keep time input and meridiem select synchronized)
        let initialTime = (parsed.times && parsed.times[0]) ? parsed.times[0] : "20:00";
        timeInput.value = initialTime;
        const [h] = initialTime.split(":").map(Number);
        meridiemSelect.value = (h >= 12) ? "PM" : "AM";

        timeInput.onchange = () => {
            if (!timeInput.value) return;
            const [th] = timeInput.value.split(":").map(Number);
            meridiemSelect.value = (th >= 12) ? "PM" : "AM";
        };
        meridiemSelect.onchange = () => {
            if (!timeInput.value) return;
            let [th, tm] = timeInput.value.split(":").map(Number);
            if (meridiemSelect.value === "PM" && th < 12) th += 12;
            if (meridiemSelect.value === "AM" && th >= 12) th -= 12;
            timeInput.value = `${th.toString().padStart(2, "0")}:${tm.toString().padStart(2, "0")}`;
        };

        // Meridiem ambiguity warning
        if (parsed.meridiemAmbiguous) {
            ambiguousWarning.classList.remove("hidden");
        } else {
            ambiguousWarning.classList.add("hidden");
        }

        // Stock handling
        if (parsed.stock !== null && parsed.stock !== undefined && !isNaN(parsed.stock)) {
            stockInput.value = parsed.stock;
            if (stockHint) {
                stockHint.innerText = "(Spoken count)";
                stockHint.style.color = "var(--text-secondary)";
            }
        } else {
            stockInput.value = "";
            stockInput.classList.add("input-highlight-error");
            if (stockHint) {
                stockHint.innerText = "(Missing from command - please enter)";
                stockHint.style.color = "var(--danger-color)";
            }
        }

        if (foodSelect) foodSelect.value = parsed.foodTiming || "After Food";

        modal.classList.remove("hidden");

        const cleanup = () => {
            modal.classList.add("hidden");
            saveBtn.onclick = null;
            cancelBtn.onclick = null;
            timeInput.onchange = null;
            meridiemSelect.onchange = null;
        };

        cancelBtn.onclick = () => {
            cleanup();
            resolve(null);
        };

        saveBtn.onclick = () => {
            const finalName = nameInput.value.trim();
            const finalDosage = dosageInput.value.trim();
            const finalTime = timeInput.value;
            const finalMeridiem = meridiemSelect.value;
            const finalStockRaw = stockInput.value.trim();
            const finalStock = finalStockRaw !== "" ? parseInt(finalStockRaw) : 0;
            const finalFood = foodSelect ? foodSelect.value : "After Food";

            if (!finalName) {
                nameInput.classList.add("input-highlight-error");
                nameInput.focus();
                showToast("Medicine name is required.", "warning");
                return;
            }
            if (!finalDosage) {
                dosageInput.classList.add("input-highlight-error");
                dosageInput.focus();
                showToast("Dosage is required (e.g. 650 mg, 1 tablet).", "warning");
                return;
            }

            // Adjust time to match meridiem selection if user toggled AM/PM
            let [hrs, mins] = finalTime.split(":").map(Number);
            if (finalMeridiem === "PM" && hrs < 12) hrs += 12;
            if (finalMeridiem === "AM" && hrs >= 12) hrs -= 12;
            const adjustedTimeStr = `${hrs.toString().padStart(2, "0")}:${mins.toString().padStart(2, "0")}`;

            cleanup();
            resolve({
                name: finalName,
                dosage: finalDosage,
                times: [adjustedTimeStr],
                stock: finalStock,
                foodTiming: finalFood,
                repeatDaily: parsed.repeatDaily !== false
            });
        };
    });
};

async function processVoiceCommand(cmd) {
    const textEl = document.getElementById("voiceText");
    if (textEl) textEl.innerText = cmd;

    showPage("medicinePage");

    let parsed = null;
    const apiKey = localStorage.getItem("medicare_gemini_key");

    // Bug 2(d): Send raw transcript to Gemini first when user has a Gemini key
    if (apiKey) {
        try {
            showToast("Understanding your voice command...", "info");
            const systemPrompt = `You are a precision medical voice assistant. The user dictated a medicine reminder.
IMPORTANT: Speech-to-text engines frequently mishear medicine names, dosages, and numbers (e.g. "add download 658 p.m." is a mishearing of "Add Dolo 650 at 8 PM", "croaking" for "Crocin", "parasitemol" for "Paracetamol").
Infer the intended medicine name from common medications (Dolo, Crocin, Paracetamol, etc.), proper dosage (e.g. 650 mg), times in 24hr HH:MM format ("8 PM", "8 p.m.", "8 in the evening/night" MUST be "20:00". Only use AM when AM or morning is specified), and stock count if spoken ("stock 15", "15 tablets", "quantity 15", "15 pieces").
Output ONLY valid JSON matching this exact structure:
{"name": string, "dosage": string, "times": string[], "meridiemAmbiguous": boolean, "stock": number | null, "foodTiming": "Before Food" | "After Food" | "With Food" | "Anytime", "repeatDaily": boolean, "confidence": number}`;

            const text = await window.callGemini(cmd, { systemInstruction: systemPrompt });
            if (text) {
                const cleanJson = text.replace(/```json/gi, "").replace(/```/g, "").trim();
                const jsonMatch = cleanJson.match(/\{[\s\S]*\}/);
                const aiParsed = JSON.parse(jsonMatch ? jsonMatch[0] : cleanJson);
                if (aiParsed && aiParsed.name) {
                    if (!Array.isArray(aiParsed.times) || aiParsed.times.length === 0) {
                        aiParsed.times = ["20:00"];
                        aiParsed.meridiemAmbiguous = true;
                    }
                    parsed = aiParsed;
                }
            }
        } catch (err) {
            console.warn("AI voice extraction fallback to local parser:", err);
        }
    }

    // Fallback to local parser
    if (!parsed || !parsed.name) {
        parsed = window.parseVoiceLocally(cmd);
    }

    if (!parsed) {
        parsed = { name: "", dosage: "", times: ["20:00"], stock: null, foodTiming: "After Food", repeatDaily: true, meridiemAmbiguous: true };
    }

    // Bug 2(e): Show editable confirmation modal
    const confirmedMedicine = await window.showVoiceConfirmModal(parsed);
    if (!confirmedMedicine) {
        showToast("Voice medicine save cancelled.", "info");
        return;
    }

    // Save directly to Firestore using confirmed fields
    try {
        const familySelect = document.getElementById("medicineFamilyMember");
        const familyMemberId = familySelect ? familySelect.value : "";
        const familyMemberName = familySelect && familySelect.selectedIndex >= 0 ? familySelect.options[familySelect.selectedIndex].text : "Self";

        const primaryTime = confirmedMedicine.times[0] || "20:00";
        const lowerName = confirmedMedicine.name.toLowerCase();
        const dosage = confirmedMedicine.dosage;

        // Duplicate detection with confirmation
        const isDuplicate = medicines.some(m => {
            const sameName = m.name.toLowerCase() === lowerName;
            const sameMember = (m.familyMemberId || "") === familyMemberId;
            const sameDose = (m.dosage || "").toLowerCase() === dosage.toLowerCase();
            const sameTime = m.times && m.times.some(t => t.time === primaryTime);
            return sameName && sameMember && sameDose && sameTime;
        });

        if (isDuplicate) {
            const allowDup = await showConfirmModal(
                "Duplicate Medicine Detected",
                `A medicine "${confirmedMedicine.name}" (${dosage}) at ${primaryTime} already exists for ${familyMemberName}.\n\nDo you want to save another copy anyway?`
            );
            if (!allowDup) {
                showToast("Cancelled saving duplicate medicine.", "info");
                return;
            }
        }

        // Check if scheduled time is earlier than current time today
        const now = new Date();
        const currentMins = now.getHours() * 60 + now.getMinutes();
        const [h, m] = primaryTime.split(":").map(Number);
        const doseMins = h * 60 + m;
        const isScheduledForTomorrow = doseMins <= currentMins;

        const times = confirmedMedicine.times.map(tStr => ({
            time: tStr,
            taken: false,
            missed: false,
            notified: false,
            scheduledForTomorrow: isScheduledForTomorrow
        }));

        let nextDueAt = null;
        const doseDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m, 0, 0);
        if (doseDate.getTime() <= now.getTime()) {
            doseDate.setDate(doseDate.getDate() + 1);
        }
        nextDueAt = doseDate;

        const medicineData = {
            name: confirmedMedicine.name,
            dosage: confirmedMedicine.dosage,
            category: "Tablet",
            foodTiming: confirmedMedicine.foodTiming,
            stock: confirmedMedicine.stock || 0,
            expiryDate: "",
            repeatDaily: confirmedMedicine.repeatDaily !== false,
            times,
            notes: "Added via Voice Assistant",
            familyMemberId,
            familyMemberName,
            nextDueAt,
            enabled: true,
            createdAt: serverTimestamp()
        };

        await addDoc(collection(db, "users", currentUser.uid, "medicines"), medicineData);
        resetMedicineForm();

        if (isScheduledForTomorrow) {
            showToast(`"${confirmedMedicine.name}" saved! Scheduled for tomorrow (next occurrence) since today's time has passed. ⏰`, "success", 6000);
        } else {
            showToast(`"${confirmedMedicine.name}" added successfully! ✅`, "success");
        }
    } catch (err) {
        showToast("Error saving voice medicine: " + err.message, "danger");
    }
}

// --------------------------------------------------------------------------
// SECTION C: REMINDERS (In-App Checker, Web Audio, Spoken Reminders)
// --------------------------------------------------------------------------
let activeReminderAudioCtx = null;
let activeReminderCloseTimer = null;
let reminderAlarmTimers = [];

function stopChimeAudio() {
    if (activeReminderCloseTimer) {
        clearTimeout(activeReminderCloseTimer);
        activeReminderCloseTimer = null;
    }
    if (activeReminderAudioCtx) {
        try { activeReminderAudioCtx.close(); } catch (e) { }
        activeReminderAudioCtx = null;
    }
}

function stopReminderChime() {
    reminderAlarmTimers.forEach(t => clearTimeout(t));
    reminderAlarmTimers = [];
    stopChimeAudio();
}

function playReminderChime(cycles = 3) {
    try {
        stopChimeAudio();
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;

        // Trigger phone vibration alongside sound where supported
        if (typeof navigator.vibrate === "function") {
            try { navigator.vibrate([400, 150, 400, 150, 500]); } catch (e) { }
        }

        const ctx = new AudioCtx();
        activeReminderAudioCtx = ctx;
        if (ctx.state === "suspended") {
            ctx.resume().catch(() => { });
        }

        const now = ctx.currentTime;
        const notes = [
            { freq: 783.99, offset: 0.00, dur: 0.22 }, // G5
            { freq: 987.77, offset: 0.20, dur: 0.22 }, // B5
            { freq: 1174.66, offset: 0.40, dur: 0.34 } // D6
        ];
        const cycleGap = 0.95;

        for (let c = 0; c < cycles; c++) {
            const base = now + c * cycleGap;
            for (const n of notes) {
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.type = "triangle";
                osc.frequency.setValueAtTime(n.freq, base + n.offset);
                gain.gain.setValueAtTime(0.001, base + n.offset);
                gain.gain.linearRampToValueAtTime(0.65, base + n.offset + 0.02);
                gain.gain.exponentialRampToValueAtTime(0.001, base + n.offset + n.dur);
                osc.connect(gain);
                gain.connect(ctx.destination);
                osc.start(base + n.offset);
                osc.stop(base + n.offset + n.dur + 0.02);
            }
        }

        const totalMs = Math.ceil((cycles * cycleGap + 0.5) * 1000);
        activeReminderCloseTimer = setTimeout(() => {
            if (activeReminderAudioCtx === ctx) {
                try { ctx.close(); } catch (e) { }
                activeReminderAudioCtx = null;
            }
            activeReminderCloseTimer = null;
        }, totalMs);
    } catch (e) {
        console.warn("Audio chime notice:", e);
    }
}

const alertedDoseKeys = new Set();
const alertedAppointmentKeys = new Set();

window.checkAppointmentReminders = async function (now = new Date()) {
    if (!currentUser || appointments.length === 0) return;

    for (const app of appointments) {
        if (app.notified || !app.date || !app.time) continue;

        const dateParts = String(app.date).split("-").map(Number);
        const timeParts = String(app.time).split(":").map(Number);
        if (dateParts.length !== 3 || timeParts.length < 2 || dateParts.some(isNaN) || timeParts.some(isNaN)) {
            continue;
        }

        const appDateTime = new Date(dateParts[0], dateParts[1] - 1, dateParts[2], timeParts[0], timeParts[1], 0, 0);
        const msUntil = appDateTime.getTime() - now.getTime();
        const key = `${app.id}_${app.date}_${app.time}`;

        // Trigger once when appointment is within the next 1 hour (and not already passed)
        if (msUntil > 0 && msUntil <= 60 * 60 * 1000 && !alertedAppointmentKeys.has(key)) {
            alertedAppointmentKeys.add(key);

            const minsLeft = Math.max(1, Math.round(msUntil / 60000));
            const where = app.hospital ? ` at ${app.hospital}` : "";
            const title = "🩺 Upcoming Appointment Reminder";
            const body = `Appointment with ${app.doctor}${where} in ${minsLeft} min (${formatTime(app.time)}).`;

            playReminderChime(3);

            const badge = document.getElementById("notificationBadge");
            if (badge) {
                const count = parseInt(badge.innerText || "0", 10) + 1;
                badge.innerText = count.toString();
                badge.classList.remove("hidden");
            }

            if ("Notification" in window && Notification.permission === "granted") {
                try {
                    new Notification(title, {
                        body,
                        icon: "./icons/icon-192.png",
                        badge: "./icons/icon-192.png",
                        tag: `appointment_${app.id}`,
                        renotify: true,
                        requireInteraction: true,
                        vibrate: [500, 200, 500, 200, 500]
                    });
                } catch (nErr) {
                    console.warn("Appointment notification notice:", nErr);
                }
            }

            addNotificationLog(`Appointment: ${body}`);
            showToast(`🩺 ${body}`, "warning", 10000);
            speakReminderText(`Reminder: you have an appointment with ${app.doctor}${where} in ${minsLeft} minutes.`);

            try {
                await updateDoc(doc(db, "users", currentUser.uid, "appointments", app.id), {
                    notified: true
                });
                app.notified = true;
            } catch (e) {
                console.warn("[AppointmentReminder] Could not mark notified:", e);
            }
        }
    }
};

window.checkInAppReminders = async function () {
    if (!currentUser) return;
    const now = new Date();
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata";

    await checkAppointmentReminders(now);

    if (medicines.length === 0) return;
    console.log(`[ReminderChecker] Checked ${medicines.length} medicines at ${now.toLocaleTimeString()} (${timeZone})`);

    for (const med of medicines) {
        if (!med.enabled || !med.times) continue;

        for (let idx = 0; idx < med.times.length; idx++) {
            const dose = med.times[idx];
            if (dose.taken) continue;

            const [h, m] = dose.time.split(":").map(Number);
            const dueToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m, 0, 0);
            const diffMs = now.getTime() - dueToday.getTime();
            const key = `${med.id}_${idx}_${now.toISOString().substring(0, 10)}`;

            if (diffMs >= 0 && diffMs <= 15 * 60 * 1000 && !alertedDoseKeys.has(key)) {
                alertedDoseKeys.add(key);

                playReminderChime(3);

                const badge = document.getElementById("notificationBadge");
                if (badge) {
                    let count = parseInt(badge.innerText || "0") + 1;
                    badge.innerText = count.toString();
                    badge.classList.remove("hidden");
                }

                if ("Notification" in window && Notification.permission === "granted") {
                    try {
                        new Notification("💊 MediCare Medicine Reminder", {
                            body: `Time to take ${med.name} (${med.dosage || '1 dose'}) for ${med.familyMemberName || 'Self'}.`,
                            icon: "./icons/icon-192.png",
                            badge: "./icons/icon-192.png",
                            tag: `med_${med.id}_${idx}`,
                            renotify: true,
                            requireInteraction: true,
                            vibrate: [500, 200, 500, 200, 800]
                        });
                    } catch (nErr) { console.warn("Browser notification notice:", nErr); }
                }

                addNotificationLog(`Reminder: ${med.name} (${med.dosage}) due at ${formatTime(dose.time)}.`);

                // Spoken Reminder Announcement
                const userName = currentUserData?.name || "Bhavya";
                const medName = med.name;
                const dosageName = med.dosage || "1 dose";

                let spokenText = `${userName}, it is time to take ${medName}, ${dosageName}.`;

                if (speechSettings.enabled && speechSettings.useAI && currentUser) {
                    const apiKey = localStorage.getItem("medicare_gemini_key");
                    if (apiKey) {
                        try {
                            const systemInstruction = `You are a helpful caregiver. Generate a short, warm, one-sentence spoken reminder for the patient to take their medicine. No emojis. Output only the exact sentence.`;
                            const prompt = `Patient: ${userName}, Medicine: ${medName}, Dosage: ${dosageName}`;
                            const phrase = await window.callGemini(prompt, { systemInstruction });
                            if (phrase) spokenText = phrase.trim();
                        } catch (aiErr) {
                            console.warn("AI reminder phrase fallback notice:", aiErr);
                        }
                    }
                }

                // Speak shortly after the chime starts so both are heard clearly
                clearSpeechRepeatTimer();
                currentAlertedDoseKey = key;
                const initialSpeakTimer = setTimeout(() => {
                    if (currentAlertedDoseKey === key) {
                        speakReminderText(spokenText);
                    }
                }, 2600);
                reminderAlarmTimers.push(initialSpeakTimer);

                // Repeat ring + spoken reminder at 15s and 35s if user hasn't responded yet
                [15000, 35000].forEach(delay => {
                    const t = setTimeout(() => {
                        if (currentAlertedDoseKey === key) {
                            playReminderChime(2);
                            if (speechSettings.enabled) {
                                const speakAgain = setTimeout(() => {
                                    if (currentAlertedDoseKey === key) {
                                        speakReminderText(`Reminder: ${userName}, please take your ${medName}.`);
                                    }
                                }, 2000);
                                reminderAlarmTimers.push(speakAgain);
                            }
                        }
                    }, delay);
                    reminderAlarmTimers.push(t);
                });

                const choice = await showConfirmModal(
                    "⏰ Medicine Dose Due!",
                    `It is time to take ${med.name} (${med.dosage || '1 dose'}).\nScheduled: ${formatTime(dose.time)} for ${med.familyMemberName || 'Self'}.\n\nClick 'Confirm' to Mark Taken or 'Cancel' to Snooze 10m.`
                );

                stopReminderChime();
                clearSpeechRepeatTimer();

                if (choice) {
                    await markTaken(med.id, idx);
                } else {
                    await snoozeMedicine(med.id, idx);
                }
            } else if (diffMs > 15 * 60 * 1000 && !dose.missed && !dose.taken) {
                console.log(`[ReminderChecker] Dose ${med.name} at ${dose.time} missed (>15m). Auto-marking missed.`);
                await markMissedDose(med.id, idx);
            }
        }
    }
};

window.markMissedDose = async function (medId, index) {
    if (!currentUser) return;
    const med = medicines.find(m => m.id === medId);
    if (!med || !med.times || !med.times[index]) return;

    med.times[index].missed = true;
    med.times[index].taken = false;

    try {
        await updateDoc(doc(db, "users", currentUser.uid, "medicines", medId), { times: med.times });
        await addDoc(collection(db, "users", currentUser.uid, "history"), {
            medicineName: med.name,
            time: med.times[index].time,
            status: "Missed ❌",
            createdAt: serverTimestamp()
        });
        await addDoc(collection(db, "users", currentUser.uid, "caregiverAlerts"), {
            patientId: currentUser.uid,
            patientName: currentUserData?.name || "Patient",
            type: "MISSED_DOSE",
            message: `${currentUserData?.name || "Patient"} missed ${med.name} at ${med.times[index].time}`,
            status: "ACTIVE",
            createdAt: serverTimestamp()
        });
        console.log(`[markMissedDose] Logged missed dose and alerted caregivers for ${med.name}`);
    } catch (e) {
        console.error("[markMissedDose] Error logging missed dose:", e);
    }
};

window.enableRemindersAndNotifications = async function () {
    const statusTextHeader = document.getElementById("notificationStatusText");
    const statusTextPage = document.getElementById("healthPagePermStatus");
    const helpBox = document.getElementById("notificationUnblockHelp");

    if (!("Notification" in window)) {
        showToast("Notifications are not supported by this browser.", "warning");
        return;
    }

    const permission = await Notification.requestPermission();
    console.log("[NotificationPermission] State:", permission);

    if (statusTextHeader) statusTextHeader.innerText = permission === "granted" ? `${t("btn_reminders_enabled", "Reminders Enabled")} ✅` : t("btn_enable_reminders", "Enable Reminders");
    if (statusTextPage) statusTextPage.innerText = permission.toUpperCase();

    if (permission === "granted") {
        if (helpBox) helpBox.classList.add("hidden");
        showToast("Notifications enabled successfully! 🎉", "success");
        if (currentUser) initFCM(currentUser);
    } else if (permission === "denied") {
        if (helpBox) helpBox.classList.remove("hidden");
        showToast("Notification permission was denied. Follow instructions below to unblock.", "danger", 6000);
    } else {
        showToast("Notification permission dismissed.", "info");
    }
};

window.sendTestNotification = async function () {
    if (!("Notification" in window)) {
        showToast("Notifications not supported in this browser.", "warning");
        return;
    }

    if (Notification.permission !== "granted") {
        await enableRemindersAndNotifications();
        if (Notification.permission !== "granted") return;
    }

    try {
        new Notification("🧪 MediCare Test Notification", {
            body: "Push notification system, Service Worker, and FCM integration are active!",
            icon: "https://cdn-icons-png.flaticon.com/512/2966/2966489.png"
        });
        playReminderChime();
        showToast("Test notification sent! Check your notifications.", "success");
    } catch (e) {
        showToast("Failed to send test notification: " + e.message, "danger");
    }
};

window.clearNotificationHistory = async function () {
    if (!currentUser) return;
    const confirmClear = await showConfirmModal("Clear Notifications", "Clear all alert logs and notification history?");
    if (!confirmClear) return;

    try {
        const historyRef = collection(db, "users", currentUser.uid, "history");
        const snap = await getDocs(historyRef);
        const batchPromises = snap.docs.map(dSnap => deleteDoc(doc(db, "users", currentUser.uid, "history", dSnap.id)));
        await Promise.all(batchPromises);

        document.getElementById("caregiverAlertList").innerHTML = `<p class="empty-text">No recent alerts or notifications.</p>`;
        document.getElementById("notificationCenter").innerHTML = `<p class="empty-text">No recent notifications.</p>`;
        showToast("Notification history cleared!", "info");
    } catch (e) {
        showToast("Error clearing notification history: " + e.message, "danger");
    }
};

function addNotificationLog(message) {
    const center = document.getElementById("notificationCenter");
    if (!center) return;
    if (center.querySelector(".empty-text")) center.innerHTML = "";
    const div = document.createElement("div");
    div.className = "alert-card";
    div.innerHTML = `<p><b>🔔 Notification</b>: ${message}</p><small>${new Date().toLocaleTimeString()}</small>`;
    center.prepend(div);
}

// Helper formatters
function isMissed(timeStr) {
    const [h, m] = timeStr.split(":").map(Number);
    const now = new Date();
    return (now.getHours() * 60 + now.getMinutes()) > (h * 60 + m + 30);
}

function formatTime(timeStr) {
    const [h, m] = timeStr.split(":");
    const d = new Date();
    d.setHours(h, m);
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

// --------------------------------------------------------------------------
// SECTION D: PRESCRIPTION SCANNER (OCR with Tesseract.js + Gemini AI)
// --------------------------------------------------------------------------
let rxScanState = {
    file: null,
    dataUrl: "",
    base64Data: "",
    mimeType: "",
    ocrText: "",
    extracted: null
};

function escapeHtml(str) {
    return String(str ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function normalizeRxTime(raw) {
    if (!raw || typeof raw !== "string") return "";
    const match = raw.trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!match) return "";
    const h = parseInt(match[1], 10);
    const m = parseInt(match[2], 10);
    if (h < 0 || h > 23 || m < 0 || m > 59) return "";
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function normalizeRxCategory(raw) {
    const s = String(raw || "").toLowerCase();
    if (s.includes("syrup") || s.includes("liquid") || s.includes("susp") || s.includes("ml")) return "Syrup";
    if (s.includes("inject") || s.includes("inj") || s.includes("vial")) return "Injection";
    if (s.includes("drop")) return "Drops";
    return "Tablet";
}

function normalizeRxFoodTiming(raw) {
    const s = String(raw || "").toLowerCase();
    if (s.includes("before") || s.includes("empty") || s.includes("ac")) return "Before Food";
    if (s.includes("with") || s.includes("meal")) return "With Food";
    if (s.includes("any")) return "Anytime";
    return "After Food";
}

window.handlePrescriptionScanFile = function (event) {
    const file = event?.target?.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
        showToast("Please select or capture a valid image file (JPG, PNG, WebP).", "warning");
        return;
    }

    const previewWrap = document.getElementById("rxScanPreviewWrap");
    const previewImg = document.getElementById("rxScanPreviewImg");
    const fileNameEl = document.getElementById("rxScanFileName");
    const scanBtn = document.getElementById("rxScanBtn");
    const statusEl = document.getElementById("rxScanStatus");
    const ocrDetails = document.getElementById("rxRawOcrDetails");

    const reader = new FileReader();
    reader.onload = (ev) => {
        const dataUrl = ev.target.result;
        const commaIdx = dataUrl.indexOf(",");
        rxScanState = {
            file,
            dataUrl,
            base64Data: commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : "",
            mimeType: file.type || "image/jpeg",
            ocrText: "",
            extracted: null
        };

        if (previewImg) previewImg.src = dataUrl;
        if (previewWrap) previewWrap.classList.remove("hidden");
        if (fileNameEl) fileNameEl.innerText = file.name || "Captured prescription";
        if (scanBtn) scanBtn.disabled = false;
        if (statusEl) statusEl.innerText = "Image ready. Click 'Scan & Extract Details' to analyze.";
        if (ocrDetails) ocrDetails.classList.add("hidden");
    };
    reader.onerror = () => {
        showToast("Failed to read the selected image file.", "danger");
    };
    reader.readAsDataURL(file);
};

window.clearPrescriptionScan = function () {
    rxScanState = { file: null, dataUrl: "", base64Data: "", mimeType: "", ocrText: "", extracted: null };
    const fileInput = document.getElementById("rxScanFileInput");
    const camInput = document.getElementById("rxScanCameraInput");
    const previewWrap = document.getElementById("rxScanPreviewWrap");
    const previewImg = document.getElementById("rxScanPreviewImg");
    const scanBtn = document.getElementById("rxScanBtn");
    const statusEl = document.getElementById("rxScanStatus");
    const progressWrap = document.getElementById("rxScanProgressWrap");
    const progressBar = document.getElementById("rxScanProgressBar");
    const ocrDetails = document.getElementById("rxRawOcrDetails");
    const ocrPre = document.getElementById("rxRawOcrText");

    if (fileInput) fileInput.value = "";
    if (camInput) camInput.value = "";
    if (previewImg) previewImg.src = "";
    if (previewWrap) previewWrap.classList.add("hidden");
    if (scanBtn) scanBtn.disabled = true;
    if (statusEl) statusEl.innerText = "Upload or capture a clear photo of your prescription to get started.";
    if (progressWrap) progressWrap.classList.add("hidden");
    if (progressBar) progressBar.style.width = "0%";
    if (ocrDetails) ocrDetails.classList.add("hidden");
    if (ocrPre) ocrPre.innerText = "";
};

window.parsePrescriptionLocally = function (ocrText) {
    const text = String(ocrText || "");
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);

    let doctorName = "";
    let prescriptionDate = "";
    const medicinesFound = [];

    const docMatch = text.match(/\bDr\.?\s+([A-Za-z][A-Za-z\s.]{1,35})/i);
    if (docMatch) doctorName = ("Dr. " + docMatch[1].trim()).replace(/\s{2,}/g, " ");

    const dateMatch = text.match(/\b(\d{4}-\d{2}-\d{2})\b/) || text.match(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})\b/);
    if (dateMatch) {
        if (dateMatch[0].includes("-") && dateMatch[1].length === 4) {
            prescriptionDate = dateMatch[0];
        } else if (dateMatch[3]) {
            const yr = dateMatch[3].length === 2 ? `20${dateMatch[3]}` : dateMatch[3];
            const mo = dateMatch[2].padStart(2, "0");
            const dy = dateMatch[1].padStart(2, "0");
            if (parseInt(mo, 10) >= 1 && parseInt(mo, 10) <= 12 && parseInt(dy, 10) >= 1 && parseInt(dy, 10) <= 31) {
                prescriptionDate = `${yr}-${mo}-${dy}`;
            }
        }
    }

    const lineRegex = /^(?:tab\.?|tablet|cap\.?|capsule|syr\.?|syrup|inj\.?|injection|drops?|rx\.?|\d+[.)])?\s*([A-Za-z][A-Za-z0-9\-\s]{2,32}?)\s+(\d+(?:\.\d+)?\s*(?:mg|g|ml|mcg|iu|%))/i;
    const freqTimeMap = [
        { re: /\b1\s*-\s*1\s*-\s*1\b|\btid\b|\btds\b|\bthrice\b|\b3\s*times/i, times: ["08:00", "14:00", "20:00"] },
        { re: /\b1\s*-\s*0\s*-\s*1\b|\bbd\b|\bbid\b|\btwice\b|\b2\s*times/i, times: ["08:00", "20:00"] },
        { re: /\b1\s*-\s*1\s*-\s*0\b/i, times: ["08:00", "14:00"] },
        { re: /\b0\s*-\s*1\s*-\s*1\b/i, times: ["14:00", "20:00"] },
        { re: /\b0\s*-\s*0\s*-\s*1\b|\bhs\b|\bbedtime\b|\bnight\b/i, times: ["21:00"] },
        { re: /\b0\s*-\s*1\s*-\s*0\b|\bafternoon\b/i, times: ["13:00"] },
        { re: /\b1\s*-\s*0\s*-\s*0\b|\bod\b|\bonce\b|\bmorning\b/i, times: ["08:00"] }
    ];

    const ignoreHeaderRe = /\b(patient|address|phone|clinic|hospital|date|age|sex|weight|signature|license|reg\s*no|rx\s*no|diagnosis|advice|follow\s*up)\b/i;

    for (const line of lines) {
        if (ignoreHeaderRe.test(line)) continue;
        const m = line.match(lineRegex);
        if (!m) continue;

        const cleanName = m[1].replace(/\b(tab|tablet|cap|capsule|syr|syrup|inj|injection|drops)\b\.?/gi, "").trim();
        if (cleanName.length < 2) continue;

        const dosage = m[2].replace(/\s+/g, " ").trim();
        const category = normalizeRxCategory(line);
        let foodTiming = "After Food";
        if (/\b(before food|before meal|empty stomach|ac)\b/i.test(line)) foodTiming = "Before Food";
        else if (/\b(with food|with meal)\b/i.test(line)) foodTiming = "With Food";
        else if (/\b(anytime|any time)\b/i.test(line)) foodTiming = "Anytime";

        let times = ["08:00"];
        for (const entry of freqTimeMap) {
            if (entry.re.test(line)) {
                times = [...entry.times];
                break;
            }
        }

        let stock = null;
        const stockMatch = line.match(/(?:qty|quantity|stock|total|#)\s*[:\-]?\s*(\d+)/i) || line.match(/\b(\d+)\s*(?:tabs?|tablets?|caps?|capsules?|days?)\b/i);
        if (stockMatch) stock = parseInt(stockMatch[1], 10);

        medicinesFound.push({
            name: matchCommonMedicine(cleanName),
            dosage,
            category,
            foodTiming,
            stock,
            times,
            repeatDaily: true,
            notes: line
        });
    }

    return {
        doctorName,
        prescriptionDate,
        medicines: medicinesFound
    };
};

window.scanPrescription = async function () {
    if (!rxScanState.file || !rxScanState.dataUrl) {
        showToast("Please upload or capture a prescription photo first.", "warning");
        return;
    }

    const scanBtn = document.getElementById("rxScanBtn");
    const statusEl = document.getElementById("rxScanStatus");
    const progressWrap = document.getElementById("rxScanProgressWrap");
    const progressBar = document.getElementById("rxScanProgressBar");
    const ocrDetails = document.getElementById("rxRawOcrDetails");
    const ocrPre = document.getElementById("rxRawOcrText");

    const setStatus = (msg, pct = null) => {
        if (statusEl) statusEl.innerText = msg;
        if (pct !== null && progressWrap && progressBar) {
            progressWrap.classList.remove("hidden");
            progressBar.style.width = `${Math.max(0, Math.min(100, Math.round(pct)))}%`;
        }
    };

    if (scanBtn) scanBtn.disabled = true;

    try {
        // Step 1: Read text from prescription photo
        let ocrText = "";
        if (window.Tesseract && typeof window.Tesseract.recognize === "function") {
            setStatus("Reading prescription image...", 10);
            const result = await window.Tesseract.recognize(rxScanState.dataUrl, "eng", {
                logger: (info) => {
                    if (info.status === "recognizing text" && typeof info.progress === "number") {
                        setStatus(`Reading prescription text (${Math.round(info.progress * 100)}%)...`, 15 + info.progress * 55);
                    } else if (info.status) {
                        setStatus("Processing image...", 15);
                    }
                }
            });
            ocrText = (result?.data?.text || "").trim();
        } else {
            setStatus("Reader temporarily unavailable — attempting smart scan...", 35);
            if (!localStorage.getItem("medicare_gemini_key")) {
                throw new Error("Image reader could not load (check your internet connection). Please add an assistant key or retry.");
            }
        }

        rxScanState.ocrText = ocrText;
        if (ocrPre && ocrDetails && ocrText) {
            ocrPre.innerText = ocrText;
            ocrDetails.classList.remove("hidden");
        }

        // Step 2: Structured extraction with Smart Scan
        let extracted = null;
        let usedAI = false;
        const apiKey = localStorage.getItem("medicare_gemini_key");

        if (apiKey) {
            setStatus("Reviewing prescription details...", 78);
            const systemInstruction = `You are a careful medical prescription OCR assistant.
Extract prescription details from the provided prescription image and OCR text.
Never invent medicines that are not present. If a field is unclear, leave it blank or null so the user can verify it.
Convert dosing schedules into 24-hour HH:MM times (e.g., 1-0-1 / BD / twice daily -> ["08:00", "20:00"], 1-1-1 / TID / TDS -> ["08:00", "14:00", "20:00"], OD / morning -> ["08:00"], HS / bedtime -> ["21:00"]).
Return ONLY valid JSON with this exact schema:
{
  "doctorName": string,
  "prescriptionDate": string (YYYY-MM-DD or ""),
  "medicines": [
    {
      "name": string,
      "dosage": string (e.g. "500 mg", "5 ml", "1 tablet"),
      "category": "Tablet" | "Syrup" | "Injection" | "Drops",
      "foodTiming": "Before Food" | "After Food" | "With Food" | "Anytime",
      "stock": number | null,
      "times": string[] (24h HH:MM),
      "repeatDaily": boolean,
      "notes": string
    }
  ]
}`;
            const prompt = `Extract all medicines and details from this prescription.\n\nOCR TEXT:\n${ocrText || "(OCR text unavailable — rely on the attached image.)"}`;

            try {
                let aiText = "";
                try {
                    aiText = await window.callGemini(prompt, {
                        systemInstruction,
                        inlineData: rxScanState.base64Data ? { mimeType: rxScanState.mimeType, data: rxScanState.base64Data } : undefined,
                        generationConfig: { temperature: 0.1, maxOutputTokens: 1500 }
                    });
                } catch (imgErr) {
                    if (ocrText) {
                        console.warn("[PrescriptionScanner] Multimodal call failed, retrying with OCR text only:", imgErr);
                        aiText = await window.callGemini(prompt, {
                            systemInstruction,
                            generationConfig: { temperature: 0.1, maxOutputTokens: 1500 }
                        });
                    } else {
                        throw imgErr;
                    }
                }

                const cleanJson = aiText.replace(/```json/gi, "").replace(/```/g, "").trim();
                const match = cleanJson.match(/\{[\s\S]*\}/);
                const parsed = JSON.parse(match ? match[0] : cleanJson);
                if (parsed && Array.isArray(parsed.medicines)) {
                    extracted = {
                        doctorName: parsed.doctorName || "",
                        prescriptionDate: parsed.prescriptionDate || "",
                        medicines: parsed.medicines.map(m => ({
                            name: String(m.name || "").trim(),
                            dosage: String(m.dosage || "").trim(),
                            category: normalizeRxCategory(m.category),
                            foodTiming: normalizeRxFoodTiming(m.foodTiming),
                            stock: (m.stock !== null && m.stock !== undefined && !isNaN(Number(m.stock))) ? Math.max(0, parseInt(m.stock, 10)) : null,
                            times: Array.isArray(m.times) && m.times.map(normalizeRxTime).filter(Boolean).length > 0
                                ? m.times.map(normalizeRxTime).filter(Boolean)
                                : ["08:00"],
                            repeatDaily: m.repeatDaily !== false,
                            notes: String(m.notes || "").trim()
                        }))
                    };
                    usedAI = true;
                }
            } catch (aiErr) {
                console.warn("[PrescriptionScanner] Smart scan failed, falling back to basic scan:", aiErr);
                showToast("Smart scan unavailable — basic scan used instead. Please review carefully.", "warning", 5000);
            }
        }

        // Step 3: Basic parser fallback
        if (!extracted) {
            setStatus("Organizing prescription details...", 90);
            extracted = window.parsePrescriptionLocally(ocrText);
        }

        // Always open review modal even if 0 medicines detected so user can inspect detected text & add manually
        if (!extracted.medicines || extracted.medicines.length === 0) {
            extracted.medicines = [{
                name: "",
                dosage: "",
                category: "Tablet",
                foodTiming: "After Food",
                stock: null,
                times: ["08:00"],
                repeatDaily: true,
                notes: ""
            }];
            showToast("No medicine lines were auto-detected. Review the detected text and enter details below.", "warning", 6000);
        } else {
            showToast(`Detected ${extracted.medicines.length} medicine(s) (${usedAI ? t("rx_badge_smart", "Smart Scan") : t("rx_badge_basic", "Basic Scan")}). Please review before saving.`, "success", 5000);
        }

        rxScanState.extracted = extracted;
        setStatus(`Done! Extracted ${extracted.medicines.length} item(s). Awaiting your confirmation.`, 100);
        window.openPrescriptionConfirmModal(extracted, ocrText, rxScanState.dataUrl, usedAI);
    } catch (err) {
        console.error("[PrescriptionScanner] Error:", err);
        setStatus(`Scan failed: ${err.message}`, null);
        if (progressWrap) progressWrap.classList.add("hidden");
        showToast("Prescription scan failed: " + err.message, "danger", 5000);
    } finally {
        if (scanBtn) scanBtn.disabled = !rxScanState.file;
    }
};

function buildRxMedicineRowHtml(med, idx) {
    const times = (Array.isArray(med.times) && med.times.length > 0) ? med.times : ["08:00"];
    const timesHtml = times.map(t => `
        <div class="rx-time-chip">
            <input type="time" class="rx-med-time" value="${escapeHtml(t || "08:00")}" required>
            <button type="button" class="rx-remove-time-btn" onclick="removeRxRowTime(this)" title="Remove time">✕</button>
        </div>
    `).join("");

    const stockVal = (med.stock !== null && med.stock !== undefined && !isNaN(med.stock)) ? med.stock : "";
    const nameClass = !med.name ? "input-highlight-error" : "";
    const dosageClass = !med.dosage ? "input-highlight-error" : "";

    return `
        <div class="rx-med-card" data-rx-index="${idx}">
            <div class="rx-med-card-header">
                <label class="repeat-box" style="font-weight:600;margin:0;cursor:pointer;">
                    <input type="checkbox" class="rx-med-include" checked>
                    <span>Medicine #${idx + 1}</span>
                </label>
                <button type="button" class="delete-btn rx-remove-card-btn" onclick="removePrescriptionModalRow(this)">Remove</button>
            </div>
            <div class="rx-med-grid">
                <div class="form-group">
                    <label>Medicine Name <span style="color:var(--danger-color)">*</span></label>
                    <input type="text" class="rx-med-name ${nameClass}" value="${escapeHtml(med.name || "")}" placeholder="e.g. Amoxicillin">
                </div>
                <div class="form-group">
                    <label>Dosage <span style="color:var(--danger-color)">*</span></label>
                    <input type="text" class="rx-med-dosage ${dosageClass}" value="${escapeHtml(med.dosage || "")}" placeholder="e.g. 500 mg">
                </div>
                <div class="form-group">
                    <label>Category</label>
                    <select class="rx-med-category">
                        <option value="Tablet" ${med.category === "Tablet" ? "selected" : ""}>Tablet</option>
                        <option value="Syrup" ${med.category === "Syrup" ? "selected" : ""}>Syrup</option>
                        <option value="Injection" ${med.category === "Injection" ? "selected" : ""}>Injection</option>
                        <option value="Drops" ${med.category === "Drops" ? "selected" : ""}>Drops</option>
                    </select>
                </div>
                <div class="form-group">
                    <label>Food Timing</label>
                    <select class="rx-med-food">
                        <option value="Before Food" ${med.foodTiming === "Before Food" ? "selected" : ""}>Before Food</option>
                        <option value="After Food" ${(!med.foodTiming || med.foodTiming === "After Food") ? "selected" : ""}>After Food</option>
                        <option value="With Food" ${med.foodTiming === "With Food" ? "selected" : ""}>With Food</option>
                        <option value="Anytime" ${med.foodTiming === "Anytime" ? "selected" : ""}>Anytime</option>
                    </select>
                </div>
                <div class="form-group">
                    <label>Stock Count</label>
                    <input type="number" class="rx-med-stock" min="0" value="${escapeHtml(stockVal)}" placeholder="e.g. 10">
                </div>
                <div class="form-group">
                    <label>Expiry Date (Optional)</label>
                    <input type="date" class="rx-med-expiry" value="">
                </div>
            </div>
            <div class="form-group">
                <label>Dose Times</label>
                <div class="rx-times-list">${timesHtml}</div>
                <button type="button" class="secondary-btn" style="width:auto;padding:4px 10px;font-size:12px;margin-top:6px;" onclick="addRxRowTime(this)">+ Add Time</button>
            </div>
            <div class="rx-med-footer-row">
                <label class="repeat-box" style="margin:0;font-size:13px;cursor:pointer;">
                    <input type="checkbox" class="rx-med-repeat" ${med.repeatDaily !== false ? "checked" : ""}>
                    <span>Repeat Daily</span>
                </label>
            </div>
            <div class="form-group" style="margin-top:8px;margin-bottom:0;">
                <label>Notes</label>
                <input type="text" class="rx-med-notes" value="${escapeHtml(med.notes || "")}" placeholder="e.g. Take with warm water">
            </div>
        </div>
    `;
}

window.openPrescriptionConfirmModal = function (extracted, ocrText, imageDataUrl, usedAI) {
    const modal = document.getElementById("prescriptionConfirmModal");
    if (!modal) return;

    const methodBadge = document.getElementById("rxExtractMethodBadge");
    if (methodBadge) {
        methodBadge.innerText = usedAI ? t("rx_badge_smart", "Smart Scan") : t("rx_badge_basic", "Basic Scan");
    }

    const previewImg = document.getElementById("rxModalPreviewImg");
    if (previewImg) {
        previewImg.src = imageDataUrl || "";
        previewImg.classList.toggle("hidden", !imageDataUrl);
    }

    const ocrPre = document.getElementById("rxModalOcrText");
    if (ocrPre) ocrPre.innerText = ocrText || "(No text detected)";

    const docInput = document.getElementById("rxModalDoctor");
    const dateInput = document.getElementById("rxModalDate");
    if (docInput) docInput.value = extracted.doctorName || "";
    if (dateInput) dateInput.value = extracted.prescriptionDate || "";

    const memberSelect = document.getElementById("rxModalFamilyMember");
    if (memberSelect) {
        memberSelect.innerHTML = `<option value="">👤 Self</option>`;
        familyMembers.forEach(m => {
            const opt = document.createElement("option");
            opt.value = m.id;
            opt.innerText = `${m.name} (${m.relation})`;
            memberSelect.appendChild(opt);
        });
    }

    const container = document.getElementById("rxModalMedicinesList");
    if (container) {
        const meds = extracted.medicines || [];
        container.innerHTML = meds.map((m, i) => buildRxMedicineRowHtml(m, i)).join("");
    }

    modal.classList.remove("hidden");
};

window.closePrescriptionConfirmModal = function () {
    const modal = document.getElementById("prescriptionConfirmModal");
    if (modal) modal.classList.add("hidden");
};

window.addPrescriptionModalRow = function () {
    const container = document.getElementById("rxModalMedicinesList");
    if (!container) return;
    const count = container.querySelectorAll(".rx-med-card").length;
    container.insertAdjacentHTML("beforeend", buildRxMedicineRowHtml({
        name: "", dosage: "", category: "Tablet", foodTiming: "After Food", stock: null, times: ["08:00"], repeatDaily: true, notes: ""
    }, count));
};

window.removePrescriptionModalRow = function (btn) {
    const card = btn.closest(".rx-med-card");
    if (card) card.remove();
};

window.addRxRowTime = function (btn) {
    const card = btn.closest(".rx-med-card");
    const list = card?.querySelector(".rx-times-list");
    if (!list) return;
    list.insertAdjacentHTML("beforeend", `
        <div class="rx-time-chip">
            <input type="time" class="rx-med-time" value="20:00" required>
            <button type="button" class="rx-remove-time-btn" onclick="removeRxRowTime(this)" title="Remove time">✕</button>
        </div>
    `);
};

window.removeRxRowTime = function (btn) {
    const list = btn.closest(".rx-times-list");
    if (!list || list.querySelectorAll(".rx-time-chip").length <= 1) {
        showToast("Each medicine needs at least one dose time.", "warning");
        return;
    }
    btn.closest(".rx-time-chip")?.remove();
};

function collectPrescriptionModalMedicines() {
    const container = document.getElementById("rxModalMedicinesList");
    if (!container) return { valid: false, items: [] };

    const doctor = document.getElementById("rxModalDoctor")?.value.trim() || "";
    const rxDate = document.getElementById("rxModalDate")?.value || "";
    const memberSelect = document.getElementById("rxModalFamilyMember");
    const familyMemberId = memberSelect ? memberSelect.value : "";
    const familyMemberName = memberSelect && memberSelect.selectedIndex >= 0
        ? memberSelect.options[memberSelect.selectedIndex].text
        : "Self";

    const cards = Array.from(container.querySelectorAll(".rx-med-card"));
    const items = [];
    let valid = true;

    for (const card of cards) {
        const included = card.querySelector(".rx-med-include")?.checked;
        if (!included) continue;

        const nameEl = card.querySelector(".rx-med-name");
        const dosageEl = card.querySelector(".rx-med-dosage");
        const categoryEl = card.querySelector(".rx-med-category");
        const foodEl = card.querySelector(".rx-med-food");
        const stockEl = card.querySelector(".rx-med-stock");
        const expiryEl = card.querySelector(".rx-med-expiry");
        const repeatEl = card.querySelector(".rx-med-repeat");
        const notesEl = card.querySelector(".rx-med-notes");

        nameEl?.classList.remove("input-highlight-error");
        dosageEl?.classList.remove("input-highlight-error");

        const name = nameEl?.value.trim() || "";
        const dosage = dosageEl?.value.trim() || "";
        if (!name) {
            nameEl?.classList.add("input-highlight-error");
            nameEl?.focus();
            valid = false;
        }
        if (!dosage) {
            dosageEl?.classList.add("input-highlight-error");
            if (valid) dosageEl?.focus();
            valid = false;
        }

        const timeValues = Array.from(card.querySelectorAll(".rx-med-time"))
            .map(inp => inp.value.trim())
            .filter(Boolean);

        if (timeValues.length === 0) {
            showToast(`Please add at least one dose time for "${name || "medicine"}".`, "warning");
            valid = false;
        }

        const stockRaw = stockEl?.value.trim() || "";
        const stock = stockRaw !== "" ? Math.max(0, parseInt(stockRaw, 10) || 0) : 0;

        let notes = notesEl?.value.trim() || "";
        const metaParts = [];
        if (doctor) metaParts.push(`Rx: ${doctor}`);
        if (rxDate) metaParts.push(`Date: ${rxDate}`);
        if (metaParts.length > 0 && !notes.includes("Rx:")) {
            notes = notes ? `${notes} (${metaParts.join(", ")})` : `Scanned Prescription (${metaParts.join(", ")})`;
        }

        items.push({
            name,
            dosage,
            category: categoryEl?.value || "Tablet",
            foodTiming: foodEl?.value || "After Food",
            stock,
            expiryDate: expiryEl?.value || "",
            repeatDaily: repeatEl ? repeatEl.checked : true,
            times: timeValues,
            notes,
            familyMemberId,
            familyMemberName
        });
    }

    return { valid, items };
}

window.populateMedicineFormFromPrescription = function () {
    const { valid, items } = collectPrescriptionModalMedicines();
    if (!items.length) {
        showToast("Select at least one medicine to populate the form.", "warning");
        return;
    }
    if (!valid) {
        showToast("Please complete the highlighted required fields first.", "warning");
        return;
    }

    const first = items[0];
    const editIdEl = document.getElementById("editMedicineId");
    const nameEl = document.getElementById("medicineName");
    const dosageEl = document.getElementById("medicineDosage");
    const categoryEl = document.getElementById("medicineCategory");
    const foodEl = document.getElementById("medicineFoodTiming");
    const stockEl = document.getElementById("medicineStock");
    const expiryEl = document.getElementById("medicineExpiry");
    const repeatEl = document.getElementById("repeatDaily");
    const notesEl = document.getElementById("medicineNotes");
    const memberEl = document.getElementById("medicineFamilyMember");
    const timeInputsWrap = document.getElementById("timeInputs");

    if (editIdEl) editIdEl.value = "";
    if (nameEl) nameEl.value = first.name;
    if (dosageEl) dosageEl.value = first.dosage;
    if (categoryEl) categoryEl.value = first.category;
    if (foodEl) foodEl.value = first.foodTiming;
    if (stockEl) stockEl.value = first.stock;
    if (expiryEl) expiryEl.value = first.expiryDate;
    if (repeatEl) repeatEl.checked = first.repeatDaily;
    if (notesEl) notesEl.value = first.notes;
    if (memberEl) memberEl.value = first.familyMemberId || "";

    if (timeInputsWrap) {
        timeInputsWrap.innerHTML = "";
        first.times.forEach(t => {
            const input = document.createElement("input");
            input.type = "time";
            input.className = "medicineTime";
            input.value = t;
            input.required = true;
            timeInputsWrap.appendChild(input);
        });
    }

    window.closePrescriptionConfirmModal();
    showPage("medicinePage");
    const formHeading = document.querySelector("#medicinePage form");
    if (formHeading) formHeading.scrollIntoView({ behavior: "smooth", block: "start" });

    if (items.length > 1) {
        showToast(`Populated "${first.name}" in the form. Review and click Save Medicine. (Tip: use 'Confirm & Save Selected' to save all ${items.length}.)`, "info", 6000);
    } else {
        showToast(`Populated "${first.name}" in the form. Review and click Save Medicine.`, "success", 5000);
    }
};

window.confirmAndSavePrescriptionMedicines = async function () {
    if (!currentUser) {
        showToast("Please sign in to save medicines.", "warning");
        return;
    }

    const { valid, items } = collectPrescriptionModalMedicines();
    if (!items.length) {
        showToast("Please select at least one medicine to save.", "warning");
        return;
    }
    if (!valid) {
        showToast("Please fill in the highlighted required fields before saving.", "warning");
        return;
    }

    const saveBtn = document.getElementById("rxModalSaveBtn");
    if (saveBtn) saveBtn.disabled = true;

    let savedCount = 0;
    let skippedCount = 0;

    try {
        const now = new Date();
        const currentMins = now.getHours() * 60 + now.getMinutes();

        for (const item of items) {
            const primaryTime = item.times[0];
            const lowerName = item.name.toLowerCase();
            const isDuplicate = medicines.some(m => {
                const sameName = m.name.toLowerCase() === lowerName;
                const sameMember = (m.familyMemberId || "") === (item.familyMemberId || "");
                const sameDose = (m.dosage || "").toLowerCase() === item.dosage.toLowerCase();
                const sameTime = m.times && m.times.some(t => t.time === primaryTime);
                return sameName && sameMember && sameDose && sameTime;
            });

            if (isDuplicate) {
                const allowDup = await showConfirmModal(
                    "Duplicate Medicine Detected",
                    `"${item.name}" (${item.dosage}) at ${primaryTime} already exists for ${item.familyMemberName}.\n\nSave another copy anyway?`
                );
                if (!allowDup) {
                    skippedCount++;
                    continue;
                }
            }

            const times = item.times.map(tStr => {
                const [h, m] = tStr.split(":").map(Number);
                const doseMins = h * 60 + m;
                return {
                    time: tStr,
                    taken: false,
                    missed: false,
                    notified: false,
                    scheduledForTomorrow: doseMins <= currentMins
                };
            });

            const [firstH, firstM] = primaryTime.split(":").map(Number);
            const nextDueAt = new Date(now.getFullYear(), now.getMonth(), now.getDate(), firstH, firstM, 0, 0);
            if (nextDueAt.getTime() <= now.getTime()) {
                nextDueAt.setDate(nextDueAt.getDate() + 1);
            }

            await addDoc(collection(db, "users", currentUser.uid, "medicines"), {
                name: item.name,
                dosage: item.dosage,
                category: item.category,
                foodTiming: item.foodTiming,
                stock: item.stock,
                expiryDate: item.expiryDate,
                repeatDaily: item.repeatDaily,
                times,
                notes: item.notes,
                familyMemberId: item.familyMemberId,
                familyMemberName: item.familyMemberName,
                nextDueAt,
                enabled: true,
                createdAt: serverTimestamp()
            });
            savedCount++;
        }

        // Optional: archive scanned prescription photo to Health Tools → Prescription Archive
        const shouldArchive = document.getElementById("rxModalArchiveCheckbox")?.checked;
        if (shouldArchive && rxScanState.file) {
            try {
                let fileUrl = "";
                try {
                    const sRef = storageRef(storage, `prescriptions/${currentUser.uid}/${Date.now()}_${rxScanState.file.name || "scan.jpg"}`);
                    const snap = await uploadBytes(sRef, rxScanState.file);
                    fileUrl = await getDownloadURL(snap.ref);
                } catch (stErr) {
                    console.warn("[PrescriptionScanner] Storage upload fallback to data URL:", stErr);
                    fileUrl = rxScanState.dataUrl || "";
                }
                const doctor = document.getElementById("rxModalDoctor")?.value.trim() || "Unknown Doctor";
                const rxDate = document.getElementById("rxModalDate")?.value || new Date().toISOString().slice(0, 10);
                const medNames = items.map(i => `${i.name} (${i.dosage})`).join(", ");
                await addDoc(collection(db, "users", currentUser.uid, "prescriptions"), {
                    doctor,
                    medicine: medNames || "Scanned Prescription",
                    date: rxDate,
                    notes: "Archived from Prescription Scanner",
                    fileUrl,
                    createdAt: serverTimestamp()
                });
                loadPrescriptions();
            } catch (archErr) {
                console.warn("[PrescriptionScanner] Could not archive prescription:", archErr);
                showToast("Medicines saved, but archiving the photo failed.", "warning", 5000);
            }
        }

        const archiveBox = document.getElementById("rxModalArchiveCheckbox");
        if (archiveBox) archiveBox.checked = false;

        window.closePrescriptionConfirmModal();
        window.clearPrescriptionScan();

        if (savedCount > 0) {
            showToast(`Saved ${savedCount} confirmed medicine(s)${skippedCount > 0 ? `, skipped ${skippedCount} duplicate(s)` : ""}! ✅`, "success", 5000);
        } else {
            showToast("No medicines were saved.", "info");
        }
    } catch (err) {
        console.error("[PrescriptionScanner] Save error:", err);
        showToast("Error saving prescription medicines: " + err.message, "danger");
    } finally {
        if (saveBtn) saveBtn.disabled = false;
    }
};

setInterval(() => {
    updateDashboardStats();
    checkInAppReminders();
}, 30000);