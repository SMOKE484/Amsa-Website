// Sends transactional email through Brevo (https://developers.brevo.com,
// POST /v3/smtp/email). The API key lives in Secret Manager (BREVO_API_KEY)
// and is passed in by index.js. The HTTP call is injectable so the tests in
// test/brevo.test.js never send real email.
//
// alusaniacademy.co.za has no inbox (no MX records), so mail is sent from
// no-reply@ and replies go to AMSA's Gmail (owner's choice, 2026-12-08).
const axios = require("axios");

const BREVO_URL = "https://api.brevo.com/v3/smtp/email";
const SENDER = { name: "Alusani Maths & Science Academy", email: "no-reply@alusaniacademy.co.za" };
const REPLY_TO = { name: "Alusani Maths & Science Academy", email: "amsaforthenation@gmail.com" };

/**
 * @param {{to:{email:string,name?:string}, subject:string, html:string, text:string,
 *   tag?:string, attachments?:Array<{name:string, bytes:Uint8Array}>}} message
 */
function buildBrevoPayload(message) {
    if (!message || !message.to || typeof message.to.email !== "string" || !message.to.email) {
        throw new Error("Email has no recipient");
    }
    if (typeof message.subject !== "string" || !message.subject) throw new Error("Email has no subject");
    if (!message.html && !message.text) throw new Error("Email has no body");

    const to = message.to.name ? { email: message.to.email, name: message.to.name } : { email: message.to.email };
    const payload = {
        sender: { ...SENDER },
        replyTo: { ...REPLY_TO },
        to: [to],
        subject: message.subject,
        htmlContent: message.html,
        textContent: message.text,
    };
    if (message.tag) payload.tags = [message.tag];
    if (Array.isArray(message.attachments) && message.attachments.length) {
        payload.attachment = message.attachments.map((a) => ({ name: a.name, content: Buffer.from(a.bytes).toString("base64") }));
    }
    return payload;
}

// Sends one email; resolves to Brevo's messageId. On failure rejects with an
// Error carrying .status (HTTP status, undefined for network errors) and
// .code (Brevo's error code) -- and never the API key, so it is safe to log.
async function sendBrevoEmail(apiKey, message, post = axios.post) {
    const key = typeof apiKey === "string" ? apiKey.trim() : "";
    if (!key) throw new Error("Brevo API key is not set");
    const payload = buildBrevoPayload(message);
    try {
        const response = await post(BREVO_URL, payload, {
            headers: { "api-key": key, "content-type": "application/json", "accept": "application/json" },
            timeout: 20000,
        });
        return response && response.data ? response.data.messageId || null : null;
    } catch (err) {
        const status = err && err.response ? err.response.status : undefined;
        const data = (err && err.response && err.response.data) || {};
        const failure = new Error(`Brevo send failed${status ? ` (HTTP ${status})` : ""}: ${data.message || (err && err.code) || "network error"}`);
        failure.status = status;
        failure.code = typeof data.code === "string" ? data.code : undefined;
        throw failure;
    }
}

module.exports = { buildBrevoPayload, sendBrevoEmail, BREVO_URL, SENDER, REPLY_TO };
