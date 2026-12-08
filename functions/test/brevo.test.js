// Run with: cd functions && npm test
// The Brevo transactional email request (brevo.js). The HTTP call is always
// stubbed here: tests never send real email.
const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const { buildBrevoPayload, sendBrevoEmail, BREVO_URL, SENDER, REPLY_TO } = require("../brevo");

const MESSAGE = {
    to: { email: "grace@example.com", name: "Grace Nemukula" },
    subject: "Payment received: R430.00 for Thabo",
    html: "<!DOCTYPE html><p>Hi</p>",
    text: "Hi",
    tag: "payment_received",
};

describe("buildBrevoPayload", () => {
    test("from no-reply@alusaniacademy.co.za, replies to amsaforthenation@gmail.com", () => {
        const payload = buildBrevoPayload(MESSAGE);
        assert.deepEqual(payload.sender, { name: "Alusani Maths & Science Academy", email: "no-reply@alusaniacademy.co.za" });
        assert.deepEqual(payload.replyTo, { name: "Alusani Maths & Science Academy", email: "amsaforthenation@gmail.com" });
        assert.deepEqual(SENDER, payload.sender);
        assert.deepEqual(REPLY_TO, payload.replyTo);
    });

    test("one recipient, the subject, both bodies and a tag", () => {
        const payload = buildBrevoPayload(MESSAGE);
        assert.deepEqual(payload.to, [{ email: "grace@example.com", name: "Grace Nemukula" }]);
        assert.equal(payload.subject, MESSAGE.subject);
        assert.equal(payload.htmlContent, MESSAGE.html);
        assert.equal(payload.textContent, MESSAGE.text);
        assert.deepEqual(payload.tags, ["payment_received"]);
        assert.equal("attachment" in payload, false);
    });

    test("a recipient without a name is sent without one", () => {
        const payload = buildBrevoPayload({ ...MESSAGE, to: { email: "grace@example.com", name: "" } });
        assert.deepEqual(payload.to, [{ email: "grace@example.com" }]);
    });

    test("a PDF goes as a base64 attachment", () => {
        const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]); // "%PDF"
        const payload = buildBrevoPayload({ ...MESSAGE, attachments: [{ name: "AMSA-2027-00007.pdf", bytes }] });
        assert.deepEqual(payload.attachment, [{ name: "AMSA-2027-00007.pdf", content: "JVBERg==" }]);
    });

    test("refuses a message with no recipient, subject or body", () => {
        assert.throws(() => buildBrevoPayload({ ...MESSAGE, to: null }), /recipient/);
        assert.throws(() => buildBrevoPayload({ ...MESSAGE, subject: "" }), /subject/);
        assert.throws(() => buildBrevoPayload({ ...MESSAGE, html: "", text: "" }), /body/);
    });
});

describe("sendBrevoEmail", () => {
    test("posts the payload to Brevo with the API key and returns the message id", async () => {
        const calls = [];
        const post = async (url, body, config) => {
            calls.push({ url, body, config });
            return { status: 201, data: { messageId: "<abc@smtp-relay.mailin.fr>" } };
        };
        const id = await sendBrevoEmail(" xkeysib-test \n", MESSAGE, post);
        assert.equal(id, "<abc@smtp-relay.mailin.fr>");
        assert.equal(calls.length, 1);
        assert.equal(calls[0].url, BREVO_URL);
        assert.equal(BREVO_URL, "https://api.brevo.com/v3/smtp/email");
        assert.equal(calls[0].config.headers["api-key"], "xkeysib-test");
        assert.equal(calls[0].config.headers["content-type"], "application/json");
        assert.ok(calls[0].config.timeout > 0);
        assert.equal(calls[0].body.subject, MESSAGE.subject);
    });

    test("a Brevo error comes back with its HTTP status, and never with the API key", async () => {
        const post = async () => {
            const err = new Error("Request failed with status code 400");
            err.response = { status: 400, data: { code: "invalid_parameter", message: "email is not valid" } };
            err.config = { headers: { "api-key": "xkeysib-test" } };
            throw err;
        };
        await assert.rejects(sendBrevoEmail("xkeysib-test", MESSAGE, post), (err) => {
            assert.equal(err.status, 400);
            assert.equal(err.code, "invalid_parameter");
            assert.equal(JSON.stringify(err).includes("xkeysib-test"), false);
            assert.equal(String(err.message).includes("xkeysib-test"), false);
            return true;
        });
    });

    test("a network failure comes back with no status (so it is retried)", async () => {
        const post = async () => {
            throw new Error("socket hang up");
        };
        await assert.rejects(sendBrevoEmail("xkeysib-test", MESSAGE, post), (err) => err.status === undefined);
    });

    test("refuses to send without an API key", async () => {
        let called = false;
        const post = async () => {
            called = true;
        };
        await assert.rejects(sendBrevoEmail("  ", MESSAGE, post), /API key/);
        assert.equal(called, false);
    });
});
