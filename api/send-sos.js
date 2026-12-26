const admin = require("firebase-admin");

// Initialize Firebase Admin once per warm serverless container
function getAdmin() {
  if (!admin.apps.length) {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    if (!raw) {
      throw new Error("Missing FIREBASE_SERVICE_ACCOUNT_JSON environment variable.");
    }
    const serviceAccount = JSON.parse(raw);
    admin.initializeApp({
      credential: admin.credential.cert(serviceAccount)
    });
  }
  return admin;
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  let firebaseAdmin;
  try {
    firebaseAdmin = getAdmin();
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }

  // Verify the caller's Firebase ID token so only the authenticated patient can trigger SOS
  const authHeader = req.headers.authorization || "";
  const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!idToken) {
    return res.status(401).json({ error: "Authentication token required." });
  }

  let decoded;
  try {
    decoded = await firebaseAdmin.auth().verifyIdToken(idToken);
  } catch (err) {
    return res.status(401).json({ error: "Invalid or expired authentication token." });
  }

  const db = firebaseAdmin.firestore();
  const patientId = decoded.uid;
  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
  const patientName = String(body.patientName || decoded.name || decoded.email || "Patient").slice(0, 80);
  const emergencyContactPhone = String(body.emergencyContactPhone || "").slice(0, 30);
  const alertId = String(body.alertId || "").slice(0, 80);

  const forwardedProto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim();
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
  const baseUrl =
    process.env.APP_URL ||
    (host && forwardedProto === "https" ? `https://${host}` : host && !host.startsWith("localhost") ? `https://${host}` : "");

  try {
    // Optionally log alert server-side if caller didn't supply an existing alertId
    let finalAlertId = alertId;
    if (!finalAlertId) {
      const ref = await db.collection("users").doc(patientId).collection("caregiverAlerts").add({
        patientId,
        patientName,
        type: "SOS",
        message: `🚨 Emergency SOS triggered by ${patientName}`,
        emergencyContactPhone,
        status: "ACTIVE",
        createdAt: firebaseAdmin.firestore.FieldValue.serverTimestamp()
      });
      finalAlertId = ref.id;
    }

    // Gather device tokens for all approved caregivers
    const caregiversSnap = await db
      .collection("users")
      .doc(patientId)
      .collection("authorizedCaregivers")
      .where("status", "==", "approved")
      .get();

    const tokensToNotify = [];
    for (const cgDoc of caregiversSnap.docs) {
      const caregiverId = cgDoc.id;
      const devicesSnap = await db.collection("users").doc(caregiverId).collection("devices").get();
      devicesSnap.forEach((devDoc) => {
        const token = devDoc.data()?.token;
        if (token) {
          tokensToNotify.push({ userId: caregiverId, deviceId: devDoc.id, token });
        }
      });
    }

    let pushSentCount = 0;
    if (tokensToNotify.length > 0) {
      const title = "🚨 EMERGENCY SOS ALERT";
      const notifBody = `${patientName} triggered an Emergency SOS! Please check immediately.${emergencyContactPhone ? ` Contact: ${emergencyContactPhone}` : ""}`;
      const message = {
        tokens: tokensToNotify.map((t) => t.token),
        notification: { title, body: notifBody },
        data: {
          type: "SOS",
          patientId,
          alertId: finalAlertId,
          url: "/?page=caregiverPage"
        },
        android: {
          priority: "high",
          notification: {
            sound: "default",
            defaultVibrateTimings: true,
            notificationPriority: "PRIORITY_MAX"
          }
        },
        apns: {
          headers: { "apns-priority": "10" },
          payload: { aps: { sound: "default" } }
        },
        webpush: {
          headers: { Urgency: "high", TTL: "300" },
          notification: {
            title,
            body: notifBody,
            silent: false,
            requireInteraction: true,
            renotify: true,
            tag: `SOS_${finalAlertId}`,
            vibrate: [800, 200, 800, 200, 800, 200, 1000]
          }
        }
      };

      if (baseUrl && baseUrl.startsWith("https://")) {
        const cleanBase = baseUrl.replace(/\/$/, "");
        message.webpush.notification.icon = `${cleanBase}/icons/icon-192.png`;
        message.webpush.notification.badge = `${cleanBase}/icons/icon-192.png`;
        message.webpush.fcmOptions = { link: `${cleanBase}/?page=caregiverPage` };
      }

      const response = await firebaseAdmin.messaging().sendEachForMulticast(message);
      pushSentCount = response.successCount;

      const cleanups = [];
      response.responses.forEach((r, idx) => {
        const code = r.error?.code;
        if (
          !r.success &&
          (code === "messaging/invalid-registration-token" ||
            code === "messaging/registration-token-not-registered")
        ) {
          const target = tokensToNotify[idx];
          cleanups.push(
            db
              .collection("users")
              .doc(target.userId)
              .collection("devices")
              .doc(target.deviceId)
              .delete()
              .catch(() => {})
          );
        }
      });
      await Promise.all(cleanups);
    }

    return res.status(200).json({
      ok: true,
      alertId: finalAlertId,
      caregiversFound: caregiversSnap.size,
      caregiversNotified: tokensToNotify.length,
      pushSentCount
    });
  } catch (err) {
    console.error("[send-sos] Error:", err);
    return res.status(500).json({ error: err.message || "SOS push dispatch failed." });
  }
};
