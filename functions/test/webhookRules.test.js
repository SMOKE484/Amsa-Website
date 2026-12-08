// Run with: cd functions && npm test
// The Paystack webhook (paystackWebhook in index.js) is a public URL: these
// rules decide whether a request really came from Paystack and which payment,
// if any, it asks us to record.
const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const {
    isValidPaystackSignature,
    isValidReference,
    webhookPaymentToRecord,
} = require("../webhookRules");

const SECRET = "sk_test_fake_secret_for_unit_tests";

function sign(body, secret = SECRET) {
    return crypto.createHmac("sha512", secret).update(body).digest("hex");
}

describe("isValidPaystackSignature", () => {
    const body = JSON.stringify({ event: "charge.success", data: { reference: "REF_1" } });

    test("accepts the HMAC-SHA512 of the raw body made with the secret key", () => {
        assert.equal(isValidPaystackSignature(Buffer.from(body), sign(body), SECRET), true);
    });

    test("accepts the raw body as a string too", () => {
        assert.equal(isValidPaystackSignature(body, sign(body), SECRET), true);
    });

    test("accepts an upper-case hex signature", () => {
        assert.equal(isValidPaystackSignature(body, sign(body).toUpperCase(), SECRET), true);
    });

    test("rejects a signature made with another key", () => {
        assert.equal(isValidPaystackSignature(body, sign(body, "sk_test_other"), SECRET), false);
    });

    test("rejects a body changed after signing (e.g. a bigger amount)", () => {
        const tampered = body.replace("REF_1", "REF_2");
        assert.equal(isValidPaystackSignature(tampered, sign(body), SECRET), false);
    });

    test("rejects a missing, empty, short or non-hex signature without throwing", () => {
        for (const sig of [undefined, null, "", "abc", sign(body).slice(0, 64), "z".repeat(128), 12345, ["a"]]) {
            assert.equal(isValidPaystackSignature(body, sig, SECRET), false, String(sig));
        }
    });

    test("rejects when the body is missing", () => {
        assert.equal(isValidPaystackSignature(undefined, sign(""), SECRET), false);
        assert.equal(isValidPaystackSignature(null, sign(""), SECRET), false);
    });

    test("rejects when the secret is missing or empty (never signs with an empty key)", () => {
        assert.equal(isValidPaystackSignature(body, sign(body, ""), ""), false);
        assert.equal(isValidPaystackSignature(body, sign(body), undefined), false);
    });

    test("ignores whitespace around the stored secret (Secret Manager values often end in a newline)", () => {
        assert.equal(isValidPaystackSignature(body, sign(body), `${SECRET}\n`), true);
    });
});

describe("isValidReference", () => {
    test("accepts a normal Paystack reference", () => {
        assert.equal(isValidReference("TUITION_FEES_uid123_1700000000000"), true);
    });

    test("rejects missing, non-string, empty, too long or path-like references", () => {
        for (const ref of [undefined, null, "", 42, {}, "a".repeat(201), "abc/def"]) {
            assert.equal(isValidReference(ref), false, String(ref));
        }
    });

    test("accepts exactly 200 characters", () => {
        assert.equal(isValidReference("a".repeat(200)), true);
    });
});

describe("webhookPaymentToRecord", () => {
    function chargeSuccess(overrides = {}, metadata = { application_id: "uid123", payment_type: "tuition_fees" }) {
        return { event: "charge.success", data: { reference: "REF_1", status: "success", metadata, ...overrides } };
    }

    test("a successful charge with our metadata is recorded for that learner", () => {
        assert.deepEqual(webhookPaymentToRecord(chargeSuccess()), { ok: true, reference: "REF_1", userId: "uid123" });
    });

    test("metadata sent as a JSON string is read too", () => {
        const event = chargeSuccess({}, JSON.stringify({ application_id: "uid123" }));
        assert.deepEqual(webhookPaymentToRecord(event), { ok: true, reference: "REF_1", userId: "uid123" });
    });

    test("other events are ignored, not errors", () => {
        for (const name of ["charge.failed", "transfer.success", "refund.processed", "subscription.create"]) {
            const result = webhookPaymentToRecord({ ...chargeSuccess(), event: name });
            assert.equal(result.ok, false);
            assert.equal(result.reason, "ignored_event");
        }
    });

    test("a charge with no application_id (not started by our site) is ignored", () => {
        for (const metadata of [{}, null, "not json", { application_id: "" }, { application_id: 7 }]) {
            const result = webhookPaymentToRecord(chargeSuccess({}, metadata));
            assert.equal(result.ok, false);
            assert.equal(result.reason, "no_application", JSON.stringify(metadata));
        }
    });

    test("an application_id containing a slash is refused (it is used as a document id)", () => {
        const result = webhookPaymentToRecord(chargeSuccess({}, { application_id: "a/b" }));
        assert.equal(result.reason, "no_application");
    });

    test("a bad or missing reference is refused", () => {
        for (const reference of [undefined, "", "a/b", "a".repeat(201)]) {
            const result = webhookPaymentToRecord(chargeSuccess({ reference }));
            assert.equal(result.ok, false);
            assert.equal(result.reason, "bad_reference", String(reference));
        }
    });

    test("an empty, null or malformed event is refused without throwing", () => {
        for (const event of [undefined, null, {}, "charge.success", { event: "charge.success" }, { event: "charge.success", data: null }]) {
            const result = webhookPaymentToRecord(event);
            assert.equal(result.ok, false, JSON.stringify(event));
        }
    });
});
