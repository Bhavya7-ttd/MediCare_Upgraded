const admin = require("firebase-admin");

// Initialize Firebase Admin once per warm serverless container
function getDb() {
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
  return admin.firestore();
}

// Parse Firestore Timestamp, Date, or ISO string into epoch ms
function toMillis(value) {
  if (!value) return null;
  if (typeof value.toMillis === "function") return value.toMillis();
  if (value instanceof Date) return value.getTime();
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

// Parse "YYYY-MM-DD" + "HH:MM" using timezone offset in minutes (default IST +330)
function parseLocalDateTimeMs(dateStr, timeStr, tzOffsetMinutes) {
  if (!dateStr || !timeStr) return null;
  const d = String(dateStr).split("-").map(Number);
  const t = String(timeStr).split(":").map(Number);
  if (d.length !== 3 || t.length < 2 || d.some(Number.isNaN) || t.some(Number.isNaN)) {
    return null;
  }
  const utcMs = Date.UTC(d[0], d[1] - 1, d[2], t[0], t[1], 0, 0);
  return utcMs - tzOffsetMinutes * 60 * 1000;
}

async function sendToUserDevices(db, userId, deviceTokens, notification, data, baseUrl) {
  if (!deviceTokens.length) return 0;

  const messaging = admin.messaging();
  const rawTokens = deviceTokens.map((d) => d.token);
  const message = {
    tokens: rawTokens,
    notification,
    data,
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
      payload: {
        aps: {
          sound: "default"
        }
      }
    },
    webpush: {
      headers: {
        Urgency: "high",
        TTL: "300"
      },
      notification: {
        title: notification.title,
        body: notification.body,
        silent: false,
        requireInteraction: true,
        renotify: true,
        tag: `${data.type || "medicare-reminder"}_${data.medicineId || data.appointmentId || Date.now()}`,
        vibrate: [500, 200, 500, 200, 500, 200, 800]
      }
    }
  };

  // FCM requires full HTTPS URLs for webpush icons and fcmOptions.link
  const relativePath = data.url || "/";
  if (baseUrl && baseUrl.startsWith("https://")) {
    const cleanBase = baseUrl.replace(/\/$/, "");
    message.webpush.notification.icon = `${cleanBase}/icons/icon-192.png`;
    message.webpush.notification.badge = `${cleanBase}/icons/icon-192.png`;
    message.webpush.fcmOptions = {
      link: `${cleanBase}${relativePath}`
    };
  }

  const response = await messaging.sendEachForMulticast(message);

  // Clean up expired/unregistered device tokens
  const cleanupTasks = [];
  response.responses.forEach((res, idx) => {
    const code = res.error?.code;
    if (
      !res.success &&
      (code === "messaging/invalid-registration-token" ||
        code === "messaging/registration-token-not-registered")
    ) {
      cleanupTasks.push(
        db
          .collection("users")
          .doc(userId)
          .collection("devices")
          .doc(deviceTokens[idx].deviceId)
          .delete()
          .catch(() => {})
      );
    }
  });
  await Promise.all(cleanupTasks);

  return response.successCount;
}

module.exports = async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  // Optional secret guard (recommended for public Vercel deployments)
  const expectedSecret = process.env.CRON_SECRET;
  if (expectedSecret) {
    const authHeader = req.headers.authorization || "";
    const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const querySecret = typeof req.query?.secret === "string" ? req.query.secret : "";
    if (bearer !== expectedSecret && querySecret !== expectedSecret) {
      return res.status(401).json({ error: "Unauthorized" });
    }
  }

  let db;
  try {
    db = getDb();
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }

  const nowMs = Date.now();
  const nowDate = new Date(nowMs);
  // Default to Asia/Kolkata (+05:30 = +330 mins). Override via TZ_OFFSET_MINUTES if needed.
  const tzOffsetMinutes =
    process.env.TZ_OFFSET_MINUTES !== undefined
      ? Number(process.env.TZ_OFFSET_MINUTES)
      : 330;

  const forwardedProto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim();
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
  const baseUrl =
    process.env.APP_URL ||
    (host && forwardedProto === "https" ? `https://${host}` : host && !host.startsWith("localhost") ? `https://${host}` : "");

  let usersChecked = 0;
  let medicinesProcessed = 0;
  let appointmentsProcessed = 0;
  let pushesSent = 0;

  try {
    // Query only registered devices (saves Firestore reads on Spark free plan)
    const devicesSnap = await db.collectionGroup("devices").get();
    const devicesByUser = new Map();

    devicesSnap.forEach((devDoc) => {
      const token = devDoc.data()?.token;
      const userRef = devDoc.ref.parent?.parent;
      if (!token || !userRef) return;
      const uid = userRef.id;
      if (!devicesByUser.has(uid)) devicesByUser.set(uid, []);
      devicesByUser.get(uid).push({ deviceId: devDoc.id, token });
    });

    for (const [userId, deviceTokens] of devicesByUser.entries()) {
      usersChecked++;

      if (deviceTokens.length === 0) continue;

      // 1. Check due medicines (index-free per-user query)
      const medsSnap = await db
        .collection("users")
        .doc(userId)
        .collection("medicines")
        .where("enabled", "==", true)
        .get();

      for (const medDoc of medsSnap.docs) {
        const medRef = medDoc.ref;
        const med = medDoc.data();
        const dueMs = toMillis(med.nextDueAt);
        if (dueMs === null || dueMs > nowMs) continue;

        let claimedMed = null;
        await db.runTransaction(async (tx) => {
          const fresh = await tx.get(medRef);
          if (!fresh.exists) return;
          const data = fresh.data();
          const freshDueMs = toMillis(data.nextDueAt);
          if (!data.enabled || freshDueMs === null || freshDueMs > nowMs) return;

          let nextDueAt = null;
          let enabled = true;
          if (data.repeatDaily) {
            const nextDate = new Date(freshDueMs);
            while (nextDate.getTime() <= nowDate.getTime()) {
              nextDate.setDate(nextDate.getDate() + 1);
            }
            nextDueAt = admin.firestore.Timestamp.fromDate(nextDate);
          } else {
            enabled = false;
          }

          tx.update(medRef, {
            nextDueAt,
            enabled,
            lastNotifiedAt: admin.firestore.FieldValue.serverTimestamp()
          });
          claimedMed = { id: medDoc.id, ...data };
        });

        if (!claimedMed) continue;

        medicinesProcessed++;
        pushesSent += await sendToUserDevices(
          db,
          userId,
          deviceTokens,
          {
            title: "💊 Medicine Reminder",
            body: `Time to take ${claimedMed.name}${claimedMed.dosage ? ` (${claimedMed.dosage})` : ""}${claimedMed.familyMemberName ? ` for ${claimedMed.familyMemberName}` : ""}.`
          },
          {
            type: "MEDICINE_REMINDER",
            medicineId: claimedMed.id,
            url: "/?page=medicinePage"
          },
          baseUrl
        );
      }

      // 2. Check upcoming appointments within the next 1 hour
      const appsSnap = await db
        .collection("users")
        .doc(userId)
        .collection("appointments")
        .where("notified", "==", false)
        .get();

      for (const appDoc of appsSnap.docs) {
        const appRef = appDoc.ref;
        const appData = appDoc.data();
        const appMs = parseLocalDateTimeMs(appData.date, appData.time, tzOffsetMinutes);
        if (appMs === null) continue;

        const msUntil = appMs - nowMs;
        if (msUntil <= 0 || msUntil > 60 * 60 * 1000) continue;

        let claimedApp = null;
        await db.runTransaction(async (tx) => {
          const fresh = await tx.get(appRef);
          if (!fresh.exists) return;
          const data = fresh.data();
          if (data.notified) return;
          tx.update(appRef, {
            notified: true,
            notifiedAt: admin.firestore.FieldValue.serverTimestamp()
          });
          claimedApp = { id: appDoc.id, ...data };
        });

        if (!claimedApp) continue;

        appointmentsProcessed++;
        const minsLeft = Math.max(1, Math.round(msUntil / 60000));
        const where = claimedApp.hospital ? ` at ${claimedApp.hospital}` : "";
        pushesSent += await sendToUserDevices(
          db,
          userId,
          deviceTokens,
          {
            title: "🩺 Upcoming Appointment Reminder",
            body: `Appointment with ${claimedApp.doctor}${where} in ${minsLeft} min (${claimedApp.time}).`
          },
          {
            type: "APPOINTMENT_REMINDER",
            appointmentId: claimedApp.id,
            url: "/?page=appointmentPage"
          },
          baseUrl
        );
      }
    }

    return res.status(200).json({
      ok: true,
      timestamp: nowDate.toISOString(),
      usersChecked,
      medicinesProcessed,
      appointmentsProcessed,
      pushesSent
    });
  } catch (err) {
    console.error("[send-reminders] Error:", err);
    return res.status(500).json({ error: err.message || "Reminder dispatch failed" });
  }
};
