// Push notification texts for auto-billing (owner-approved 2026-12-08) and
// how a declined charge is explained to parents. Pure; tested in
// test/notificationTexts.test.js. Sent from auto-billing steps 4-5.
const { formatAmount } = require("./invoiceRules");
const { TIME_ZONE } = require("./paymentRules");

// What kind of failure a charge_authorization result is:
// - "bank_approval": Paystack paused it (or wants an OTP) until the parent
//   approves it with the bank -- they need the "Approve payment" link
// - "insufficient_funds": load money onto the card
// - "other": expired, blocked, refused... contact the bank or change card
function classifyDecline(result) {
    const r = result && typeof result === "object" ? result : {};
    if (["paused", "send_otp", "send_pin", "open_url", "pending"].includes(r.status)) return "bank_approval";
    const g = typeof r.gatewayResponse === "string" ? r.gatewayResponse : "";
    if (/insufficient|not sufficient/i.test(g)) return "insufficient_funds";
    return "other";
}

// The bank's answer in plain words. The raw gateway text is never shown.
function friendlyDeclineReason(gatewayResponse) {
    const g = typeof gatewayResponse === "string" ? gatewayResponse : "";
    if (/expired/i.test(g)) return "the card has expired";
    if (/restricted|blocked|stolen|lost|pick ?up/i.test(g)) return "the card is blocked or restricted";
    if (/do not hono(u)?r/i.test(g)) return "the bank refused the payment";
    if (/not permitted/i.test(g)) return "the card isn't allowed to make this kind of payment";
    return "the bank declined the payment";
}

// "Tuesday 2 March", South African time.
function formatSastDay(iso) {
    return new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, weekday: "long", day: "numeric", month: "long" })
        .format(new Date(iso));
}

function cardEnding(last4) {
    return /^\d{4}$/.test(String(last4 || "")) ? `card ending ${last4}` : null;
}

/**
 * @param {string} kind upcoming | success | declined_insufficient | declined_other | bank_approval | final_warning
 * @param {{amountCents:number, last4?:string, monthLabel?:string, chargeDateIso?:string}} d
 * @return {{title:string, body:string}}
 */
function pushText(kind, d) {
    const amount = formatAmount(d.amountCents);
    const card = cardEnding(d.last4);
    switch (kind) {
        case "upcoming":
            return {
                title: "Tuition charge coming up",
                body: `${amount} will be charged to your ${card || "card"} on ${formatSastDay(d.chargeDateIso)}.`,
            };
        case "success":
            return { title: "Payment received ✓", body: `${amount} for ${d.monthLabel} tuition was paid. Thank you!` };
        case "declined_insufficient":
            return {
                title: "Payment declined",
                body: `Not enough money on ${card || "your card"}. Please load ${amount} by tonight. We'll try again tomorrow.`,
            };
        case "declined_other":
            return {
                title: "Payment declined",
                body: `Your bank declined ${card || "your card"}. Contact your bank or change your card. We'll try again tomorrow.`,
            };
        case "bank_approval":
            return { title: "Approve your payment", body: `Your bank needs you to approve the ${amount} tuition payment. Tap to approve.` };
        case "final_warning":
            return { title: "Last day to pay tuition", body: `We couldn't collect ${amount}. Pay today to avoid deregistration. Tap to pay.` };
        default:
            throw new Error(`Unknown push notification kind: ${kind}`);
    }
}

module.exports = { classifyDecline, friendlyDeclineReason, formatSastDay, pushText };
