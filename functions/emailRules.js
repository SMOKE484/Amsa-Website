// Which parent email a Firestore event sends, to whom, and how each send
// happens exactly once. Pure; tested in test/emailRules.test.js. index.js
// wires these to the payment_verifications and applications triggers.
const { applicationReceivedEmail, applicationApprovedEmail, paymentReceivedEmail } = require("./emailTemplates");

// Off until auto-billing (step 5) is live: until then emails must not promise
// automatic charges -- instalments are "due by the 2nd" instead.
const AUTO_BILLING_LIVE = false;

const PAYMENT_EMAIL_KINDS = {
    application_fee: "application_received",
    tuition_fees: "payment_received",
    subject_fees: "payment_received",
    reregistration_fee: "payment_received",
};

function isDocId(id) {
    return typeof id === "string" && id.length > 0 && id.length <= 128 && !id.includes("/");
}

// A new payment_verifications/{reference} document -> the email it sends, or
// null. Only payments that were applied; a charge rejected for manual review
// is followed up by an admin instead.
function paymentEmailEvent(reference, verification) {
    if (!isDocId(reference) || !verification || verification.outcome !== "applied") return null;
    const kind = PAYMENT_EMAIL_KINDS[verification.paymentType];
    if (!kind || !isDocId(verification.userId)) return null;
    return { eventId: `payment_${reference}`, kind, uid: verification.userId, withInvoice: true };
}

// An applications/{uid} update -> the "approved" email, or null. Once per
// enrolment year. Re-registration (deregistered -> approved) is covered by
// the payment email instead.
function approvalEmailEvent(uid, before, after) {
    if (!isDocId(uid) || !before || !after) return null;
    if (after.status !== "approved" || before.status === "approved" || before.status === "deregistered") return null;
    const year = Number.isInteger(after.enrolmentYear) ? after.enrolmentYear : "legacy";
    return { eventId: `approved_${uid}_${year}`, kind: "application_approved", uid, withInvoice: false };
}

// The parent's address (emails go to the parent only), or null. Strict: one
// plain address, nothing that could add headers or more recipients.
function emailRecipient(application) {
    const raw = application && application.parentEmail;
    if (typeof raw !== "string") return null;
    const address = raw.trim().toLowerCase();
    if (address.length > 254 || !/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[a-z]{2,}$/.test(address)) return null;
    const name = typeof application.parentName === "string" ? application.parentName.trim() : "";
    return { email: address, name };
}

// How long a "sending" claim lasts before another run may take over (the
// first one crashed between claiming and finishing).
const CLAIM_STALE_MS = 15 * 60 * 1000;

// email_log/{eventId} as found -> "claim" (send it now) or "skip".
function claimDecision(existing, nowMs) {
    if (!existing) return "claim";
    if (existing.status !== "sending") return "skip";
    if (typeof existing.claimedAtMs !== "number") return "claim";
    return nowMs - existing.claimedAtMs > CLAIM_STALE_MS ? "claim" : "skip";
}

// A failed Brevo send -> "retry" (Brevo busy/down/unreachable) or "give_up"
// (Brevo will never accept this request: bad address, bad key...).
function sendFailureAction(error) {
    const status = error && error.status;
    if (typeof status !== "number") return "retry";
    if (status === 429 || status >= 500) return "retry";
    return status >= 400 ? "give_up" : "retry";
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July",
    "August", "September", "October", "November", "December"];

// "April 2027" -> 06:00 SAST on 2 April 2027 (when tuition is due/charged).
function secondOfMonthIso(label) {
    const match = /^([A-Za-z]+) (\d{4})$/.exec(typeof label === "string" ? label.trim() : "");
    if (!match) return null;
    const month = MONTHS.indexOf(match[1]);
    if (month === -1) return null;
    return new Date(Date.UTC(Number(match[2]), month, 2, 4)).toISOString();
}

function names(application) {
    const app = application || {};
    return {
        parentName: typeof app.parentName === "string" ? app.parentName.trim() : "",
        learnerFirstName: (typeof app.firstName === "string" && app.firstName.trim()) || "your child",
        learnerLastName: typeof app.lastName === "string" ? app.lastName.trim() : "",
    };
}

// The email for an applied payment, from the invoice built for it.
function buildPaymentEmail(kind, application, invoice) {
    const who = names(application);
    if (kind === "application_received") {
        return applicationReceivedEmail({
            ...who,
            year: invoice.academicYear,
            amountCents: invoice.totalCents,
            grade: invoice.learner.grade,
            subjects: invoice.learner.subjects,
        });
    }
    if (kind === "payment_received") {
        const summary = invoice.summary && invoice.summary.next
            ? { ...invoice.summary, next: { ...invoice.summary.next, dateIso: secondOfMonthIso(invoice.summary.next.label) } }
            : invoice.summary;
        return paymentReceivedEmail({
            ...who,
            amountCents: invoice.totalCents,
            purpose: invoice.purpose,
            reference: invoice.reference,
            summary,
            nextIsAutomatic: AUTO_BILLING_LIVE,
            year: invoice.academicYear,
        });
    }
    throw new Error(`Unknown payment email kind: ${kind}`);
}

function buildApprovalEmail(application) {
    const app = application || {};
    return applicationApprovedEmail({
        ...names(app),
        year: Number.isInteger(app.enrolmentYear) ? app.enrolmentYear : new Date().getFullYear(),
        subjectCount: Array.isArray(app.selectedSubjects) ? app.selectedSubjects.length : 0,
        autoBilling: AUTO_BILLING_LIVE,
    });
}

module.exports = {
    AUTO_BILLING_LIVE,
    paymentEmailEvent,
    approvalEmailEvent,
    emailRecipient,
    claimDecision,
    CLAIM_STALE_MS,
    sendFailureAction,
    secondOfMonthIso,
    buildPaymentEmail,
    buildApprovalEmail,
};
