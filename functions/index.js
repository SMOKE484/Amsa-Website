const { onCall, onRequest, HttpsError } = require("firebase-functions/v2/https");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { onDocumentCreated, onDocumentUpdated } = require("firebase-functions/v2/firestore");
const { defineSecret } = require("firebase-functions/params");
const admin = require("firebase-admin");
const axios = require("axios");
const crypto = require("crypto");
const { PDFDocument, StandardFonts, rgb } = require("pdf-lib");
const {
    planPaymentUpdate, scheduledMonthDue, reminderBody, monthLabelToKey, paymentBelongsTo, parseMetadata, cachedVerificationResult,
    ENROLMENT_YEAR,
} = require("./paymentRules");
const { planReEnrolment } = require("./enrolmentRules");
const { isValidPaystackSignature, isValidReference, webhookPaymentToRecord } = require("./webhookRules");
const {
    buildInvoice, formatInvoiceNumber, invoiceFileName, invoiceYear, paymentDetailsFromPaystack,
} = require("./invoiceRules");
const { renderInvoicePdf, loadInvoiceAssets } = require("./invoicePdf");
const {
    AUTO_BILLING_LIVE, paymentEmailEvent, approvalEmailEvent, emailRecipient, claimDecision, sendFailureAction,
    buildPaymentEmail, buildApprovalEmail,
} = require("./emailRules");
const { sendBrevoEmail } = require("./brevo");

admin.initializeApp();

const paystackSecret = defineSecret("PAYSTACK_SECRET");
// Brevo transactional email API key (auto-billing step 2). Set it with
// firebase functions:secrets:set BREVO_API_KEY -- never in the code or chat.
const brevoApiKey = defineSecret("BREVO_API_KEY");
// Logo + fonts for the invoice PDF, read once per instance.
const INVOICE_ASSETS = loadInvoiceAssets();

// Kept as a second, small copy rather than importing applicationScripts/utilities.js:
// that module is browser-only (no build step shares code between client and functions/).
// Keep these in sync with validateEmail/validatePhone in applicationScripts/utilities.js.
function isValidEmail(email) {
    if (!email) return false;
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
}
function isValidPhone(phone) {
    if (!phone) return false;
    return /^(\+27|0)[6-8][0-9]{8}$/.test(phone.replace(/\s+/g, ""));
}
function isValidPastDate(dateString) {
    if (!dateString || typeof dateString !== "string") return false;
    const date = new Date(dateString);
    return !isNaN(date.getTime()) && date.getTime() <= Date.now();
}

// Shared month-key format: must match client-side toLocaleString('en-US', {month:'long',year:'numeric'})
// "July 2025" → "july_2025"
function getMonthKey(date) {
    return monthLabelToKey(date.toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "Africa/Johannesburg" }));
}

// The only writer of payment fields on applications/{uid} (besides admins):
// firestore.rules stops students from writing paymentStatus, status, payments
// and the tuition fields themselves. What a payment is worth and what it
// changes is decided by planPaymentUpdate() in paymentRules.js, from the
// student's own application document -- never from amounts the browser sent.
//
// Records a Paystack payment on applications/{userId}: verifies the reference
// with Paystack, then planPaymentUpdate() decides in one transaction what it
// is worth. Idempotent via payment_verifications/{reference}, so the callable
// and the webhook can both call it for the same payment. Throws HttpsError
// (messages are shown to learners by the callable).
async function recordVerifiedPayment(reference, userId) {
    const db = admin.firestore();
    const verificationRef = db.collection("payment_verifications").doc(reference);
    const errorRef = db.collection("payment_errors").doc(reference);

    async function logPaymentError(fields) {
        try {
            await errorRef.set({
                reference,
                userId,
                timestamp: admin.firestore.FieldValue.serverTimestamp(),
                ...fields,
            }, { merge: true });
        } catch (logErr) {
            console.error("Failed to log payment error:", logErr.message);
        }
    }

    // Fast path: already processed (the transaction below re-checks atomically).
    const existingVerification = await verificationRef.get();
    if (existingVerification.exists) {
        if (existingVerification.data().userId !== userId) {
            throw new HttpsError("permission-denied", "Payment reference does not belong to this account.");
        }
        return cachedVerificationResult(existingVerification.data());
    }

    let paymentData;
    try {
        const response = await axios.get(
            `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
            { headers: { Authorization: `Bearer ${paystackSecret.value().trim()}` } }
        );
        paymentData = response.data.data;
    } catch (error) {
        const errorDetails = error.response ? error.response.data : error.message;
        console.error("Payment verification failed:", errorDetails);
        await logPaymentError({
            errorMessage: error.message,
            statusCode: (error.response && error.response.status) || null,
            errorDetails,
        });
        throw new HttpsError("internal", "Unable to verify payment");
    }

    if (!paymentData || paymentData.status !== "success") {
        return { success: false, message: "Transaction was not successful" };
    }

    const metadata = parseMetadata(paymentData.metadata);
    // Every payment our client starts carries application_id; one without
    // it (or with someone else's) can't be credited to this account.
    if (!paymentBelongsTo(metadata, userId)) {
        throw new HttpsError("permission-denied", "Payment reference does not belong to this account.");
    }

    const appRef = db.collection("applications").doc(userId);

    try {
        const result = await db.runTransaction(async (transaction) => {
            const verificationSnap = await transaction.get(verificationRef);
            if (verificationSnap.exists) return cachedVerificationResult(verificationSnap.data());

            const appSnap = await transaction.get(appRef);
            const decision = planPaymentUpdate({
                application: appSnap.exists ? appSnap.data() : null,
                metadata,
                paystack: { amount: paymentData.amount, currency: paymentData.currency },
                reference,
                nowIso: new Date().toISOString(),
            });

            const verification = {
                reference,
                userId,
                paymentType: metadata.payment_type || null,
                paymentMonth: typeof metadata.payment_month === "string" ? metadata.payment_month : null,
                amount: paymentData.amount,
                currency: paymentData.currency || null,
                // For the invoice: channel, card brand + last 4, paid time.
                // Never the reusable authorization code.
                ...paymentDetailsFromPaystack(paymentData),
                verifiedAt: admin.firestore.FieldValue.serverTimestamp(),
            };

            if (!decision.ok) {
                // The student WAS charged, but the payment can't be applied
                // automatically -- keep a record an admin can act on (credit
                // manually or refund), and don't let a retry of the same
                // reference turn it into a success.
                transaction.set(verificationRef, {
                    ...verification, outcome: "rejected", reason: decision.reason, message: decision.message,
                });
                transaction.set(errorRef, {
                    reference,
                    userId,
                    timestamp: admin.firestore.FieldValue.serverTimestamp(),
                    errorMessage: decision.message,
                    reason: decision.reason,
                    amount: paymentData.amount,
                    currency: paymentData.currency || null,
                    paymentType: metadata.payment_type || null,
                    paymentMonth: metadata.payment_month || null,
                    needsManualReview: true,
                }, { merge: true });
                return { success: false, rejected: true, reason: decision.reason, message: decision.message };
            }

            transaction.update(appRef, {
                ...decision.update,
                updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            });
            transaction.set(verificationRef, { ...verification, outcome: "applied", allPaid: decision.allPaid });
            return { success: true, message: "Payment verified and recorded", allPaid: decision.allPaid };
        });

        if (result.rejected && !result.cached) {
            console.warn(`Payment ${reference} for ${userId} needs manual review: ${result.reason}`);
        }
        return result;
    } catch (error) {
        if (error instanceof HttpsError) throw error;
        console.error("Recording verified payment failed:", error.message);
        await logPaymentError({ errorMessage: error.message, stage: "record" });
        throw new HttpsError("internal", "Unable to verify payment");
    }
}

exports.verifyPaystackPayment = onCall(
    { secrets: [paystackSecret], cors: true, invoker: "public" },
    async (request) => {
        if (!request.auth) {
            throw new HttpsError("unauthenticated", "The function must be called while authenticated.");
        }

        const reference = request.data && request.data.reference;
        if (!isValidReference(reference)) {
            throw new HttpsError("invalid-argument", "Payment reference is required.");
        }

        return recordVerifiedPayment(reference, request.auth.uid);
    }
);

// Paystack calls this URL when a charge completes (set it under Settings ->
// API Keys & Webhooks in the Paystack dashboard). It records payments the
// browser never confirmed -- the learner closed the page, a bank approval
// finished later, or (later) a charge the server started itself. Same
// recorder and idempotency as verifyPaystackPayment, so a payment both paths
// see is recorded once. Answers 200 for anything it won't retry (Paystack
// re-sends on any other status), 500 only when recording failed and a retry
// may succeed.
exports.paystackWebhook = onRequest(
    { secrets: [paystackSecret], invoker: "public" },
    async (req, res) => {
        if (req.method !== "POST") {
            res.status(405).send("Method not allowed");
            return;
        }
        if (!isValidPaystackSignature(req.rawBody, req.get("x-paystack-signature"), paystackSecret.value())) {
            console.warn("Paystack webhook: invalid signature, ignored");
            res.status(401).send("Invalid signature");
            return;
        }

        const target = webhookPaymentToRecord(req.body);
        if (!target.ok) {
            res.status(200).send("Ignored");
            return;
        }

        try {
            const result = await recordVerifiedPayment(target.reference, target.userId);
            console.log(`Paystack webhook ${target.reference}: success=${result.success === true}`
                + ` cached=${result.cached === true} rejected=${result.rejected === true}`);
            res.status(200).send("OK");
        } catch (error) {
            // permission-denied / invalid-argument won't change on a retry;
            // internal (Paystack or Firestore unreachable) might.
            const retry = !(error instanceof HttpsError) || error.code === "internal";
            console.error(`Paystack webhook ${target.reference} failed (${error.code || "error"}):`, error.message);
            res.status(retry ? 500 : 200).send(retry ? "Retry" : "Not recorded");
        }
    }
);

// Sends one parent email for `target` (from paymentEmailEvent or
// approvalEmailEvent in emailRules.js) at most once: email_log/{eventId} is
// claimed in a transaction first (claimDecision), and the invoice number is
// taken from invoice_counters/{year} in that same transaction and kept on the
// payment_verifications document, so a retry reuses it. Brevo busy or down:
// the claim is released and the error re-thrown so the trigger retries.
// Brevo refusing the request for good: recorded as failed, not retried.
// email_log holds no personal data (no address, no names).
async function sendEmailOnce(target, reference) {
    const db = admin.firestore();
    const serverTime = admin.firestore.FieldValue.serverTimestamp();
    const logRef = db.collection("email_log").doc(target.eventId);
    const appRef = db.collection("applications").doc(target.uid);
    const verificationRef = reference ? db.collection("payment_verifications").doc(reference) : null;
    const nowMs = Date.now();
    const logBase = { kind: target.kind, uid: target.uid, reference: reference || null };

    const claim = await db.runTransaction(async (tx) => {
        const logSnap = await tx.get(logRef);
        if (claimDecision(logSnap.exists ? logSnap.data() : null, nowMs) !== "claim") return null;
        const appSnap = await tx.get(appRef);
        const verificationSnap = verificationRef ? await tx.get(verificationRef) : null;
        const application = appSnap.exists ? appSnap.data() : null;
        const verification = verificationSnap && verificationSnap.exists ? verificationSnap.data() : null;

        let skip = null;
        if (!application) skip = "no_application";
        else if (!emailRecipient(application)) skip = "no_parent_email";
        else if (target.kind === "application_approved" && application.status !== "approved") skip = "no_longer_approved";
        else if (target.withInvoice && !verification) skip = "no_payment_record";
        if (skip) {
            tx.set(logRef, { ...logBase, status: "skipped", reason: skip, finishedAt: serverTime });
            return { skip };
        }

        let invoiceNumber = (verification && verification.invoiceNumber) || null;
        if (target.withInvoice && !invoiceNumber) {
            const year = invoiceYear(verification, application);
            const counterRef = db.collection("invoice_counters").doc(String(year));
            const counterSnap = await tx.get(counterRef);
            const last = counterSnap.exists && Number.isInteger(counterSnap.data().last) ? counterSnap.data().last : 0;
            invoiceNumber = formatInvoiceNumber(year, last + 1);
            tx.set(counterRef, { last: last + 1, updatedAt: serverTime }, { merge: true });
            tx.update(verificationRef, { invoiceNumber });
        }
        tx.set(logRef, { ...logBase, status: "sending", invoiceNumber, claimedAtMs: nowMs, claimedAt: serverTime });
        return { application, verification, invoiceNumber };
    });

    if (!claim) return;
    if (claim.skip) {
        console.log(`Email ${target.eventId} (${target.kind}) skipped: ${claim.skip}`);
        return;
    }
    const finish = (fields) => logRef.set({ ...fields, finishedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });

    let message;
    try {
        const to = emailRecipient(claim.application);
        if (target.withInvoice) {
            const invoice = buildInvoice({
                verification: claim.verification, application: claim.application, invoiceNumber: claim.invoiceNumber,
            });
            const pdf = await renderInvoicePdf(invoice, INVOICE_ASSETS, { autoBilling: AUTO_BILLING_LIVE });
            message = {
                ...buildPaymentEmail(target.kind, claim.application, invoice),
                to, tag: target.kind,
                attachments: [{ name: invoiceFileName(claim.invoiceNumber), bytes: pdf }],
            };
        } else {
            message = { ...buildApprovalEmail(claim.application), to, tag: target.kind };
        }
    } catch (err) {
        // A bug, not a Brevo problem: retrying won't help.
        console.error(`Email ${target.eventId} (${target.kind}) could not be built:`, err.message);
        await finish({ status: "failed", reason: "build_error" });
        return;
    }

    try {
        const messageId = await sendBrevoEmail(brevoApiKey.value(), message);
        await finish({ status: "sent", messageId });
        console.log(`Email ${target.eventId} (${target.kind}) sent`);
    } catch (err) {
        // Log the status and Brevo's code only: its message can quote the address.
        const detail = `HTTP ${err.status || "none"}${err.code ? `, ${err.code}` : ""}`;
        if (sendFailureAction(err) === "give_up") {
            console.error(`Email ${target.eventId} (${target.kind}) refused by Brevo (${detail}); not retried`);
            await finish({ status: "failed", reason: "brevo_rejected", httpStatus: err.status || null, brevoCode: err.code || null });
            return;
        }
        console.warn(`Email ${target.eventId} (${target.kind}) failed (${detail}); will retry`);
        await logRef.delete();
        throw new Error(`Email ${target.eventId} not sent yet (${detail})`);
    }
}

// Parent email when a payment is recorded (registration fee -> "application
// received"; tuition, upfront, re-registration -> "payment received"), each
// with its invoice PDF attached. payment_verifications is written once per
// payment by recordVerifiedPayment, whether the popup or the webhook got there
// first; rejected payments send nothing (an admin follows those up).
exports.emailOnPaymentRecorded = onDocumentCreated(
    { document: "payment_verifications/{reference}", secrets: [brevoApiKey], retry: true },
    async (event) => {
        const reference = event.params.reference;
        const target = paymentEmailEvent(reference, event.data ? event.data.data() : null);
        if (!target) return;
        await sendEmailOnce(target, reference);
    }
);

// Parent email when an application is approved after review (once per
// enrolment year; not when a deregistered learner re-registers).
exports.emailOnApproval = onDocumentUpdated(
    { document: "applications/{uid}", secrets: [brevoApiKey], retry: true },
    async (event) => {
        const before = event.data && event.data.before.exists ? event.data.before.data() : null;
        const after = event.data && event.data.after.exists ? event.data.after.data() : null;
        const target = approvalEmailEvent(event.params.uid, before, after);
        if (!target) return;
        await sendEmailOnce(target, null);
    }
);

// A learner from an earlier year re-enrols for ENROLMENT_YEAR on the same
// account: in one transaction the old record is archived to
// applications/{uid}/history/{year} and the application is reset to a draft
// (planReEnrolment in enrolmentRules.js decides who may and what is kept).
// Students can't do this themselves: previousEnrolmentYear (which makes the
// registration fee R150) and the history subcollection are server-owned in
// firestore.rules. Idempotent: a retry after it worked returns success with
// changed: false. Error messages here are shown to the learner.
exports.startReEnrolment = onCall(
    { cors: true, invoker: "public" },
    async (request) => {
        if (!request.auth) {
            throw new HttpsError("unauthenticated", "Please sign in to re-enrol.");
        }
        const userId = request.auth.uid;
        const db = admin.firestore();
        const appRef = db.collection("applications").doc(userId);

        let result;
        try {
            result = await db.runTransaction(async (transaction) => {
                const appSnap = await transaction.get(appRef);
                const plan = planReEnrolment(appSnap.exists ? appSnap.data() : null, ENROLMENT_YEAR, new Date().toISOString());
                if (!plan.ok) return plan;

                const historyRef = appRef.collection("history").doc(String(plan.previousYear));
                const historySnap = await transaction.get(historyRef);
                if (historySnap.exists) return { ok: false, reason: "history_exists" };

                transaction.set(historyRef, plan.archive);
                transaction.set(appRef, { ...plan.reset, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
                return plan;
            });
        } catch (error) {
            console.error(`Re-enrolment failed for ${userId}:`, error.message);
            throw new HttpsError("internal", "We couldn't re-enrol you right now. Please check your connection and try again.");
        }

        if (result.ok) {
            console.log(`Re-enrolled ${userId} from ${result.previousYear} (returning: ${result.returning})`);
            return { success: true, changed: true, returning: result.returning };
        }
        if (result.reason === "already_current") {
            return { success: true, changed: false };
        }
        if (result.reason === "history_exists") {
            // An archive for that year already exists but the application wasn't
            // reset (e.g. an admin restored it): don't overwrite the archive.
            console.warn(`Re-enrolment for ${userId}: history already exists, needs an admin`);
            throw new HttpsError("failed-precondition",
                "Your previous year's record is already archived. Please contact AMSA support to finish re-enrolling.");
        }
        throw new HttpsError("failed-precondition", result.message);
    }
);

// Tuition push reminders (AMSA 2027 payment terms): on the 1st "due by the
// 2nd", on the 3rd "not received yet, pay by the 5th". Only approved learners
// with an unpaid month this month are notified (scheduledMonthDue).
async function sendTuitionReminders(kind) {
    const now = new Date();
    const currentMonthDisplay = now.toLocaleString("en-ZA", { month: "long", year: "numeric", timeZone: "Africa/Johannesburg" });
    const currentMonthKey = getMonthKey(now);

    const snap = await admin.firestore().collection("applications")
        .where("paymentStatus", "==", "application_paid")
        .where("paymentPlan", "in", ["sixMonths", "tenMonths"])
        .get();

    let sent = 0; let skipped = 0;

    for (const doc of snap.docs) {
        try {
            const student = doc.data();

            if (!student.pushTokens || student.pushTokens.length === 0) {
                skipped++; continue;
            }

            // Not approved (e.g. deregistered), not started, not scheduled
            // this month, or already paid.
            const due = scheduledMonthDue(student, currentMonthKey);
            if (!due) {
                skipped++; continue;
            }
            const result = await admin.messaging().sendEachForMulticast({
                tokens: student.pushTokens,
                notification: {
                    title: kind === "grace" ? "Tuition Payment Reminder" : "Tuition Payment Due",
                    // 10-month: the fixed amount (November can carry several
                    // instalments); 6-month (flexible): the minimum and balance.
                    body: reminderBody(student.firstName, currentMonthDisplay, due, kind),
                },
                webpush: {
                    fcmOptions: { link: "/pages/applications.html" }
                }
            });

            sent++;
            console.log(`Notified ${doc.id} (${kind}) — ${result.successCount} sent, ${result.failureCount} failed`);
        } catch (err) {
            console.error(`Reminder failed for doc ${doc.id}:`, err.message);
        }
    }

    console.log(`Tuition reminders (${kind}) complete — ${sent} notified, ${skipped} skipped`);
}

exports.sendMonthlyPaymentReminders = onSchedule(
    { schedule: "0 8 1 * *", timeZone: "Africa/Johannesburg" },
    () => sendTuitionReminders("due")
);

exports.sendGracePeriodReminders = onSchedule(
    { schedule: "0 8 3 * *", timeZone: "Africa/Johannesburg" },
    () => sendTuitionReminders("grace")
);

// ---------------------------------------------------------------------------
// Trip consent/indemnity form
// ---------------------------------------------------------------------------
// NOTE: this POPIA wording is placeholder copy, not legal advice. Have it
// reviewed by the Academy's insurer/legal advisor before relying on it for a
// real trip. It must stay byte-for-byte identical to the copy shown to
// signees in tripScripts/constants.js — there is no shared module between
// functions/ and the browser, so both copies are updated by hand. Unlike the
// 7 DEFAULT_* policy texts below, POPIA consent is a fixed, global checkbox
// (not admin-editable per trip).
const TRIP_POPIA_TEXT = "I consent to Alusani Maths and Science Academy collecting, storing, and " +
    "processing the personal information (including medical information) I have provided on this form, solely " +
    "for the purpose of organising and ensuring my safety during this trip, in accordance with the Protection " +
    "of Personal Information Act (POPIA).";

// Starting-point wording for each trip's 7 policy sections, transcribed from
// AMSA's real paper consent form template. Admins can edit these per trip in
// the Add/Edit Trip modal (pages/admin.html / scripts/admin.js), which is
// where new trips actually get their text from -- these constants are used
// here only as a defensive fallback so a trip doc created before these
// fields existed (or with a field left blank) still renders a PDF with real
// wording instead of a blank section. Kept in sync by hand with the
// identically-named DEFAULT_* constants in scripts/admin.js.
const DEFAULT_TERMS_TEXT = "No alcohol or hubbly (hookah) is allowed.\n" +
    "No participant should walk alone.\n" +
    "If a participant chooses to go somewhere, they must tell a staff member or fellow participant where they are going.\n" +
    "Participants must keep their phone on at all times during the trip.\n" +
    "When it is time to leave a venue, staff will look for a missing participant for a maximum of 30 minutes. " +
    "If the participant cannot be found within that time, they will need to make their own way back.\n" +
    "Voluntary Participation & Risk Acknowledgment: I understand that attendance on this trip is voluntary. I accept " +
    "that participation in any excursion involves inherent risks, including but not limited to travel accidents, " +
    "injury, illness, or loss of property, and I voluntarily accept these risks on behalf of the participant named " +
    "on this form.";
const DEFAULT_PAYMENTS_REFUNDS_TEXT = "No refunds will be issued to a participant who decides not to attend the " +
    "trip, regardless of the circumstances. All payments made are non-refundable. If a specific date was agreed for " +
    "a deposit or instalment and the participant fails to honour that date, the amount already paid will be " +
    "retained as a deposit. Should the participant choose to continue paying after the due date has passed, any " +
    "further payment will restart from R0 (for example, if the agreed deposit was R1000 and R500 had been paid by " +
    "the due date, a late continuation restarts the payment count at R0). The only instance in which a refund will " +
    "be provided is if the trip itself is cancelled by AMSA; otherwise, no refunds will be given.";
const DEFAULT_INDEMNITY_TEXT = "I hereby indemnify and hold harmless AMSA Academy, its staff, management, and " +
    "representatives from any claims, damages, or legal action arising from injury, death, loss, or damage " +
    "suffered by the participant during this trip, except where such loss is caused by the gross negligence or " +
    "wilful misconduct of AMSA Academy.";
const DEFAULT_MEDICAL_EMERGENCY_CONSENT_TEXT = "In the event of illness or injury, I authorise AMSA Academy staff " +
    "to obtain necessary medical treatment for the participant. I accept full responsibility for all medical costs " +
    "incurred, and I will disclose any medical conditions, allergies, or medication requirements to AMSA in writing " +
    "before the trip departs.";
const DEFAULT_TRANSPORT_SUPERVISION_TEXT = "I understand that transport will be provided by AMSA or its appointed " +
    "service providers. While AMSA will take reasonable precautions for participant safety and supervision, I " +
    "accept that AMSA cannot guarantee that accidents or incidents will not occur during travel or at the venue.";
const DEFAULT_LEARNER_CONDUCT_TEXT = "The participant will abide by all instructions given by AMSA staff and venue " +
    "officials. I understand that if the participant engages in misconduct, unsafe behaviour, or illegal activity, " +
    "AMSA reserves the right to send the participant home at my expense, and AMSA is not liable for incidents " +
    "resulting from a participant's failure to follow instructions.";
const DEFAULT_PERSONAL_PROPERTY_TEXT = "AMSA Academy will not be held responsible for any loss, theft, or damage to " +
    "personal belongings, including cell phones, money, or clothing, during this trip.";

// Mirrors the isAdminUser() helper in firestore.rules — same three checks
// (admins/{uid} doc exists, or hardcoded owner email, or academy domain).
async function isAdminAuth(authContext) {
    if (!authContext) return false;
    const email = authContext.token && authContext.token.email;
    if (email === "vhulendamashamba4@gmail.com") return true;
    if (typeof email === "string" && /@alusaniacademy\.edu\.za$/.test(email)) return true;
    const snap = await admin.firestore().collection("admins").doc(authContext.uid).get();
    return snap.exists;
}

function wrapPdfText(text, font, size, maxWidth) {
    const lines = [];
    for (const paragraph of text.split("\n")) {
        const words = paragraph.split(" ");
        let current = "";
        for (const word of words) {
            const candidate = current ? `${current} ${word}` : word;
            if (current && font.widthOfTextAtSize(candidate, size) > maxWidth) {
                lines.push(current);
                current = word;
            } else {
                current = candidate;
            }
        }
        lines.push(current);
    }
    return lines;
}

class TripPdfCursor {
    constructor(pdfDoc, font, boldFont) {
        this.pdfDoc = pdfDoc;
        this.font = font;
        this.boldFont = boldFont;
        this.margin = 50;
        this.pageWidth = 595.28; // A4
        this.pageHeight = 841.89;
        this.page = pdfDoc.addPage([this.pageWidth, this.pageHeight]);
        this.y = this.pageHeight - this.margin;
    }
    ensureSpace(height) {
        if (this.y - height < this.margin) {
            this.page = this.pdfDoc.addPage([this.pageWidth, this.pageHeight]);
            this.y = this.pageHeight - this.margin;
        }
    }
    heading(text, size = 13) {
        this.ensureSpace(size + 10);
        this.page.drawText(text, { x: this.margin, y: this.y, size, font: this.boldFont, color: rgb(0, 0, 0) });
        this.y -= size + 8;
    }
    line(text, size = 11) {
        this.ensureSpace(size + 4);
        this.page.drawText(text, { x: this.margin, y: this.y, size, font: this.font, color: rgb(0, 0, 0) });
        this.y -= size + 6;
    }
    wrapped(text, size = 10) {
        const maxWidth = this.pageWidth - this.margin * 2;
        for (const l of wrapPdfText(text, this.font, size, maxWidth)) {
            this.ensureSpace(size + 4);
            this.page.drawText(l, { x: this.margin, y: this.y, size, font: this.font, color: rgb(0, 0, 0) });
            this.y -= size + 4;
        }
    }
    spacer(h = 10) {
        this.y -= h;
    }
}

async function generateTripPdf(data) {
    const pdfDoc = await PDFDocument.create();
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const cursor = new TripPdfCursor(pdfDoc, font, boldFont);
    const isStudent = data.audienceType === "student";

    cursor.heading("Alusani Maths and Science Academy", 16);
    cursor.heading(isStudent ? "Parent/Guardian Consent & Indemnity Form" : "Consent & Indemnity Form", 13);
    cursor.spacer(6);
    cursor.line(`Trip: ${data.tripName}`);
    if (data.location) cursor.line(`Location: ${data.location}`);
    if (data.eventType) cursor.line(`Type of Event: ${data.eventType}`);
    if (data.organizerName) cursor.line(`Organizer: ${data.organizerName}`);
    if (data.individualsInCharge) cursor.line(`Individual(s) in Charge: ${data.individualsInCharge}`);
    if (data.departureDisplay) cursor.line(`Departure: ${data.departureDisplay}`);
    if (data.returnDisplay) cursor.line(`Return: ${data.returnDisplay}`);
    if (data.transportMode) cursor.line(`Mode of Transportation: ${data.transportMode}`);
    cursor.spacer(10);

    cursor.heading("Participant Information");
    cursor.line(`Name: ${data.participantName}`);
    if (data.birthDate) cursor.line(`Birth Date: ${data.birthDate}`);
    cursor.spacer(10);

    if (isStudent) {
        cursor.heading("Parent/Guardian Information");
        cursor.line(`Name: ${data.parentGuardianName}`);
        cursor.line(`Home Address: ${data.parentGuardianAddress}`);
        cursor.line(`Home Phone: ${data.parentGuardianHomePhone}`);
        cursor.line(`Work Phone: ${data.parentGuardianWorkPhone || "Not provided"}`);
        cursor.line(`Email: ${data.parentGuardianEmail}`);
    } else {
        cursor.heading("Signee Information");
        cursor.line(`Email: ${data.email}`);
        cursor.line(`Phone: ${data.phone}`);
    }
    cursor.spacer(10);

    cursor.heading("Emergency Contact");
    cursor.line(`Name: ${data.emergencyContactName}`);
    cursor.line(`Phone: ${data.emergencyContactPhone}`);
    cursor.line(`Relationship: ${data.emergencyContactRelationship}`);
    cursor.spacer(10);

    cursor.heading("Medical Information");
    cursor.line(`Medical Conditions: ${data.medicalConditions || "None provided"}`);
    cursor.line(`Allergies: ${data.allergies || "None provided"}`);
    cursor.line(`Medical Aid Details: ${data.medicalAidDetails || "None provided"}`);
    cursor.spacer(10);

    const policySections = [
        ["Terms & Conditions", data.termsConditionsText || DEFAULT_TERMS_TEXT],
        ["Payments & Refunds", data.paymentsRefundsText || DEFAULT_PAYMENTS_REFUNDS_TEXT],
        ["Indemnity & Limitation of Liability", data.indemnityText || DEFAULT_INDEMNITY_TEXT],
        ["Medical Emergency Consent", data.medicalEmergencyConsentText || DEFAULT_MEDICAL_EMERGENCY_CONSENT_TEXT],
        ["Transport & Supervision", data.transportSupervisionText || DEFAULT_TRANSPORT_SUPERVISION_TEXT],
        ["Learner Conduct & Compliance", data.learnerConductText || DEFAULT_LEARNER_CONDUCT_TEXT],
        ["Personal Property", data.personalPropertyText || DEFAULT_PERSONAL_PROPERTY_TEXT]
    ];
    for (const [heading, text] of policySections) {
        cursor.heading(heading);
        cursor.wrapped(text);
        cursor.spacer(10);
    }
    cursor.line("[X] I confirm that I have read and agree to all of the above terms and conditions.");
    cursor.spacer(10);

    cursor.heading("POPIA Consent");
    cursor.wrapped(TRIP_POPIA_TEXT);
    cursor.spacer(6);
    cursor.line("[X] I consent to the processing of my personal information as described above.");
    cursor.spacer(16);

    async function drawSignature(base64, label, signerName) {
        const signatureBytes = Buffer.from(base64, "base64");
        const pngImage = await pdfDoc.embedPng(signatureBytes);
        const maxSigWidth = 250;
        const scale = Math.min(1, maxSigWidth / pngImage.width);
        const sigWidth = pngImage.width * scale;
        const sigHeight = pngImage.height * scale;

        cursor.ensureSpace(sigHeight + 50);
        cursor.heading(label);
        cursor.page.drawImage(pngImage, { x: cursor.margin, y: cursor.y - sigHeight, width: sigWidth, height: sigHeight });
        cursor.y -= sigHeight + 6;
        cursor.line(`Signed by ${signerName} on ${data.signedDateDisplay}`);
        cursor.spacer(20);
    }

    if (isStudent) {
        await drawSignature(data.parentSignatureBase64, "Parent/Guardian Signature", data.parentGuardianName);
        await drawSignature(data.learnerSignatureBase64, "Learner Signature", data.participantName);
    } else {
        await drawSignature(data.signatureBase64, "Signature", data.participantName);
    }

    cursor.line(`Submission ID: ${data.submissionId}`, 8);
    cursor.line(`Generated: ${new Date().toISOString()}`, 8);

    return pdfDoc.save();
}

exports.submitTripForm = onCall(
    { cors: true, invoker: "public" },
    async (request) => {
        const data = request.data || {};

        // Honeypot: real users never see or fill this field. A non-empty value
        // means a bot filled every input blindly. Silently no-op rather than
        // erroring, so scripts don't learn they were caught.
        if (data.honeypot) {
            return { success: true };
        }

        const tripId = typeof data.tripId === "string" ? data.tripId.trim() : "";
        if (!tripId) {
            throw new HttpsError("invalid-argument", "A trip must be selected.");
        }

        const db = admin.firestore();
        const tripSnap = await db.collection("trips").doc(tripId).get();
        if (!tripSnap.exists || tripSnap.data().active !== true) {
            throw new HttpsError("failed-precondition", "This trip is not currently accepting sign-ups.");
        }
        const trip = tripSnap.data();

        // Audience type is always re-derived from the trip doc, never trusted
        // from the client -- it decides which fields/signatures are required
        // below. A trip doc created before this field existed predates the
        // parent/guardian workflow entirely, so it defaults to "alumni" (the
        // single-signer behavior this form already had).
        const isStudent = trip.audienceType === "student";
        const audienceType = isStudent ? "student" : "alumni";

        const participantName = typeof data.participantName === "string" ? data.participantName.trim() : "";
        const birthDate = typeof data.birthDate === "string" ? data.birthDate.trim() : "";
        const emergencyContactName = typeof data.emergencyContactName === "string" ? data.emergencyContactName.trim() : "";
        const emergencyContactPhone = typeof data.emergencyContactPhone === "string" ? data.emergencyContactPhone.trim() : "";
        const emergencyContactRelationship = typeof data.emergencyContactRelationship === "string" ?
            data.emergencyContactRelationship.trim() : "";
        const medicalConditions = typeof data.medicalConditions === "string" ? data.medicalConditions.trim() : "";
        const allergies = typeof data.allergies === "string" ? data.allergies.trim() : "";
        const medicalAidDetails = typeof data.medicalAidDetails === "string" ? data.medicalAidDetails.trim() : "";

        const requiredShortFields = { participantName, emergencyContactName, emergencyContactRelationship };
        for (const [key, value] of Object.entries(requiredShortFields)) {
            if (!value || value.length > 200) {
                throw new HttpsError("invalid-argument", `${key} is required and must be under 200 characters.`);
            }
        }
        const longFields = { medicalConditions, allergies, medicalAidDetails };
        for (const [key, value] of Object.entries(longFields)) {
            if (value.length > 2000) {
                throw new HttpsError("invalid-argument", `${key} must be under 2000 characters.`);
            }
        }
        if (!isValidPhone(emergencyContactPhone)) {
            throw new HttpsError("invalid-argument", "A valid emergency contact phone number is required.");
        }
        if (data.agreedToTerms !== true) {
            throw new HttpsError("invalid-argument", "You must agree to the terms and conditions to submit this form.");
        }
        if (data.popiaConsent !== true) {
            throw new HttpsError("invalid-argument", "You must consent to the processing of your personal information.");
        }

        let email = "";
        let phone = "";
        let parentGuardianName = "";
        let parentGuardianAddress = "";
        let parentGuardianHomePhone = "";
        let parentGuardianWorkPhone = "";
        let parentGuardianEmail = "";

        if (isStudent) {
            if (!isValidPastDate(birthDate)) {
                throw new HttpsError("invalid-argument", "A valid birth date is required.");
            }
            parentGuardianName = typeof data.parentGuardianName === "string" ? data.parentGuardianName.trim() : "";
            parentGuardianAddress = typeof data.parentGuardianAddress === "string" ? data.parentGuardianAddress.trim() : "";
            parentGuardianHomePhone = typeof data.parentGuardianHomePhone === "string" ?
                data.parentGuardianHomePhone.trim() : "";
            parentGuardianWorkPhone = typeof data.parentGuardianWorkPhone === "string" ?
                data.parentGuardianWorkPhone.trim() : "";
            parentGuardianEmail = typeof data.parentGuardianEmail === "string" ? data.parentGuardianEmail.trim() : "";

            const requiredParentFields = { parentGuardianName, parentGuardianAddress };
            for (const [key, value] of Object.entries(requiredParentFields)) {
                if (!value || value.length > 200) {
                    throw new HttpsError("invalid-argument", `${key} is required and must be under 200 characters.`);
                }
            }
            if (!isValidPhone(parentGuardianHomePhone)) {
                throw new HttpsError("invalid-argument", "A valid parent/guardian home phone number is required.");
            }
            if (parentGuardianWorkPhone && !isValidPhone(parentGuardianWorkPhone)) {
                throw new HttpsError("invalid-argument", "The parent/guardian work phone number is invalid.");
            }
            if (!isValidEmail(parentGuardianEmail)) {
                throw new HttpsError("invalid-argument", "A valid parent/guardian email address is required.");
            }
        } else {
            email = typeof data.email === "string" ? data.email.trim() : "";
            phone = typeof data.phone === "string" ? data.phone.trim() : "";
            if (!isValidEmail(email)) {
                throw new HttpsError("invalid-argument", "A valid email address is required.");
            }
            if (!isValidPhone(phone)) {
                throw new HttpsError("invalid-argument", "A valid South African phone number is required.");
            }
        }

        function decodeSignature(dataUrl, missingMessage, invalidMessage) {
            if (!/^data:image\/png;base64,/.test(dataUrl || "")) {
                throw new HttpsError("invalid-argument", missingMessage);
            }
            const base64 = dataUrl.replace(/^data:image\/png;base64,/, "");
            const bytes = Buffer.from(base64, "base64");
            if (bytes.length < 100 || bytes.length > 2 * 1024 * 1024) {
                throw new HttpsError("invalid-argument", invalidMessage);
            }
            return base64;
        }

        let signatureBase64 = "";
        let parentSignatureBase64 = "";
        let learnerSignatureBase64 = "";
        if (isStudent) {
            parentSignatureBase64 = decodeSignature(
                data.parentSignatureDataUrl,
                "A parent/guardian signature is required.",
                "The parent/guardian signature image is invalid."
            );
            learnerSignatureBase64 = decodeSignature(
                data.learnerSignatureDataUrl,
                "A learner signature is required.",
                "The learner signature image is invalid."
            );
        } else {
            signatureBase64 = decodeSignature(
                data.signatureDataUrl,
                "A signature is required.",
                "Signature image is invalid."
            );
        }

        // Idempotency key. For alumni, one submission per (trip, email). For
        // student trips the email collected on the form is the *parent's*,
        // and one parent can legitimately sign up more than one child for the
        // same trip -- folding the participant's name into the key stops that
        // second child from being wrongly blocked as a "duplicate".
        const dedupeSource = isStudent ?
            `${tripId}|${participantName.toLowerCase()}|${parentGuardianEmail.toLowerCase()}` :
            `${tripId}|${email.toLowerCase()}`;
        const dedupeKey = crypto.createHash("sha256").update(dedupeSource).digest("hex");
        const lockRef = db.collection("trip_submission_locks").doc(dedupeKey);
        const lockSnap = await lockRef.get();
        if (lockSnap.exists) {
            return {
                success: true,
                duplicate: true,
                message: "You've already submitted a consent form for this trip."
            };
        }

        const submissionRef = db.collection("tripSubmissions").doc();

        try {
            const signedDateDisplay = new Date().toLocaleDateString("en-ZA", {
                year: "numeric", month: "long", day: "numeric"
            });
            const dateTimeOpts = { year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" };
            const departureDisplay = trip.departureAt ? new Date(trip.departureAt).toLocaleString("en-ZA", dateTimeOpts) : "";
            const returnDisplay = trip.returnAt ? new Date(trip.returnAt).toLocaleString("en-ZA", dateTimeOpts) : "";

            const pdfBytes = await generateTripPdf({
                tripName: trip.name,
                location: trip.location,
                organizerName: trip.organizerName,
                eventType: trip.eventType,
                individualsInCharge: trip.individualsInCharge,
                departureDisplay, returnDisplay,
                transportMode: trip.transportMode,
                termsConditionsText: trip.termsConditionsText,
                paymentsRefundsText: trip.paymentsRefundsText,
                indemnityText: trip.indemnityText,
                medicalEmergencyConsentText: trip.medicalEmergencyConsentText,
                transportSupervisionText: trip.transportSupervisionText,
                learnerConductText: trip.learnerConductText,
                personalPropertyText: trip.personalPropertyText,
                audienceType,
                participantName, birthDate,
                email, phone,
                parentGuardianName, parentGuardianAddress, parentGuardianHomePhone,
                parentGuardianWorkPhone, parentGuardianEmail,
                emergencyContactName, emergencyContactPhone, emergencyContactRelationship,
                medicalConditions, allergies, medicalAidDetails,
                signatureBase64, parentSignatureBase64, learnerSignatureBase64,
                signedDateDisplay,
                submissionId: submissionRef.id
            });

            const pdfStoragePath = `trip-pdfs/${tripId}/${submissionRef.id}.pdf`;
            await admin.storage().bucket().file(pdfStoragePath).save(Buffer.from(pdfBytes), {
                contentType: "application/pdf",
                metadata: {
                    contentDisposition: `attachment; filename="trip-consent-${submissionRef.id}.pdf"`
                }
            });

            // Plain .set() without merge is correct here: submissionRef is a
            // brand-new auto-ID doc created exactly once by this function, not
            // an existing doc updated across multiple lifecycle phases (unlike
            // applications/{uid}, which genuinely needs merge:true — don't
            // "fix" this into a merge by pattern-matching that collection).
            await submissionRef.set({
                tripId,
                tripName: trip.name,
                audienceType,
                participantName,
                birthDate: birthDate || null,
                ...(isStudent ?
                    { parentGuardianName, parentGuardianAddress, parentGuardianHomePhone, parentGuardianWorkPhone, parentGuardianEmail } :
                    { email, phone }),
                emergencyContactName, emergencyContactPhone, emergencyContactRelationship,
                medicalConditions, allergies, medicalAidDetails,
                agreedToTerms: true,
                popiaConsent: true,
                pdfStoragePath,
                dedupeKey,
                source: "public_form",
                signedAt: admin.firestore.FieldValue.serverTimestamp(),
                createdAt: admin.firestore.FieldValue.serverTimestamp()
            });

            await lockRef.set({
                tripId,
                dedupeKey,
                submissionId: submissionRef.id,
                createdAt: admin.firestore.FieldValue.serverTimestamp()
            });

            return { success: true, submissionId: submissionRef.id };
        } catch (error) {
            if (error instanceof HttpsError) throw error;

            console.error("Trip submission failed:", error.message);
            try {
                await db.collection("trip_errors").doc().set({
                    tripId,
                    participantName,
                    timestamp: admin.firestore.FieldValue.serverTimestamp(),
                    errorMessage: error.message
                });
            } catch (logErr) {
                console.error("Failed to log trip submission error:", logErr.message);
            }

            throw new HttpsError("internal", "Unable to process your submission right now. Please try again.");
        }
    }
);

exports.getTripPdfUrl = onCall(
    { cors: true, invoker: "public" },
    async (request) => {
        if (!request.auth) {
            throw new HttpsError("unauthenticated", "The function must be called while authenticated.");
        }
        if (!(await isAdminAuth(request.auth))) {
            throw new HttpsError("permission-denied", "Only admins can download trip PDFs.");
        }

        const submissionId = (request.data && typeof request.data.submissionId === "string") ?
            request.data.submissionId.trim() : "";
        if (!submissionId) {
            throw new HttpsError("invalid-argument", "A submission ID is required.");
        }

        const submissionSnap = await admin.firestore().collection("tripSubmissions").doc(submissionId).get();
        if (!submissionSnap.exists) {
            throw new HttpsError("not-found", "Submission not found.");
        }

        const { pdfStoragePath } = submissionSnap.data();
        const [url] = await admin.storage().bucket().file(pdfStoragePath).getSignedUrl({
            action: "read",
            expires: Date.now() + 10 * 60 * 1000
        });

        return { url };
    }
);

exports.deleteTripSubmission = onCall(
    { cors: true, invoker: "public" },
    async (request) => {
        if (!request.auth) {
            throw new HttpsError("unauthenticated", "The function must be called while authenticated.");
        }
        if (!(await isAdminAuth(request.auth))) {
            throw new HttpsError("permission-denied", "Only admins can delete trip submissions.");
        }

        const submissionId = (request.data && typeof request.data.submissionId === "string") ?
            request.data.submissionId.trim() : "";
        if (!submissionId) {
            throw new HttpsError("invalid-argument", "A submission ID is required.");
        }

        const db = admin.firestore();
        const submissionRef = db.collection("tripSubmissions").doc(submissionId);
        const submissionSnap = await submissionRef.get();
        if (!submissionSnap.exists) {
            throw new HttpsError("not-found", "Submission not found.");
        }
        const { pdfStoragePath, dedupeKey } = submissionSnap.data();

        if (pdfStoragePath) {
            try {
                await admin.storage().bucket().file(pdfStoragePath).delete();
            } catch (error) {
                // A PDF that's already gone (or never finished uploading) shouldn't
                // block deleting the submission record itself -- log and continue.
                console.error("Failed to delete trip submission PDF:", error.message);
            }
        }

        // Deleting the lock is what actually lets the same person submit again --
        // without this, submitTripForm's dedupe check keeps silently returning
        // duplicate:true forever, permanently blocking a resubmission (the exact
        // "orphaned lock" scenario documented in BUGS_TO_FIX.md).
        if (dedupeKey) {
            await db.collection("trip_submission_locks").doc(dedupeKey).delete();
        }

        await submissionRef.delete();

        return { success: true };
    }
);

