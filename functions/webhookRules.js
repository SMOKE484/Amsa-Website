// Pure rules for the Paystack webhook (paystackWebhook in index.js): no
// Firebase or network calls, so they are tested directly in
// test/webhookRules.test.js. The webhook URL is public, so nothing in a
// request is trusted until isValidPaystackSignature() says Paystack sent it.
const crypto = require("crypto");
const { parseMetadata } = require("./paymentRules");

// Paystack signs every webhook with HMAC-SHA512 of the raw request body,
// keyed with the account's secret key, in the x-paystack-signature header.
function isValidPaystackSignature(rawBody, signature, secret) {
    const key = typeof secret === "string" ? secret.trim() : "";
    if (!key) return false;
    if (rawBody === undefined || rawBody === null) return false;
    if (typeof signature !== "string" || !/^[0-9a-f]{128}$/i.test(signature)) return false;
    const expected = crypto.createHmac("sha512", key).update(rawBody).digest();
    const given = Buffer.from(signature, "hex");
    return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

// A Paystack reference is used as a Firestore document id
// (payment_verifications/{reference}), so it must not contain a slash.
function isValidReference(reference) {
    return typeof reference === "string" && reference.length > 0 && reference.length <= 200 && !reference.includes("/");
}

function isValidDocId(id) {
    return typeof id === "string" && id.length > 0 && id.length <= 128 && !id.includes("/");
}

// Which payment a (signature-checked) webhook event asks us to record.
// Only charge.success for a charge our site started (metadata.application_id
// = the learner's uid) is recorded; everything else is acknowledged and ignored.
// The amount is never taken from the event: index.js re-verifies the
// reference with Paystack and planPaymentUpdate() prices it from the application.
function webhookPaymentToRecord(event) {
    if (!event || typeof event !== "object" || event.event !== "charge.success") {
        return { ok: false, reason: "ignored_event" };
    }
    const data = event.data;
    if (!data || typeof data !== "object") return { ok: false, reason: "ignored_event" };
    if (!isValidReference(data.reference)) return { ok: false, reason: "bad_reference" };
    const metadata = parseMetadata(data.metadata);
    if (!metadata || typeof metadata !== "object" || !isValidDocId(metadata.application_id)) {
        return { ok: false, reason: "no_application" };
    }
    return { ok: true, reference: data.reference, userId: metadata.application_id };
}

module.exports = {
    isValidPaystackSignature,
    isValidReference,
    webhookPaymentToRecord,
};
