// Run with: cd functions && npm test
// Push notification texts (owner-approved 2026-12-08) and how a declined
// charge is explained. Sent from steps 4-5 of auto-billing; the texts and the
// decline classification live here so they're tested once.
const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const { classifyDecline, friendlyDeclineReason, pushText, formatSastDay } = require("../notificationTexts");

describe("classifyDecline", () => {
    test("a charge Paystack paused needs the parent to approve it with the bank", () => {
        assert.equal(classifyDecline({ status: "paused", gatewayResponse: "Pending" }), "bank_approval");
        assert.equal(classifyDecline({ status: "send_otp" }), "bank_approval");
    });

    test("insufficient funds, however the bank words it", () => {
        for (const g of ["Insufficient Funds", "insufficient funds", "Not sufficient funds", "51: Insufficient funds"]) {
            assert.equal(classifyDecline({ status: "failed", gatewayResponse: g }), "insufficient_funds", g);
        }
    });

    test("anything else is 'other'", () => {
        for (const g of ["Expired Card", "Do Not Honor", "Declined", "", undefined, null, 42]) {
            assert.equal(classifyDecline({ status: "failed", gatewayResponse: g }), "other", String(g));
        }
        assert.equal(classifyDecline(null), "other");
        assert.equal(classifyDecline(undefined), "other");
    });
});

describe("friendlyDeclineReason", () => {
    test("explains common bank answers in plain words", () => {
        assert.equal(friendlyDeclineReason("Expired Card"), "the card has expired");
        assert.equal(friendlyDeclineReason("Restricted Card"), "the card is blocked or restricted");
        assert.equal(friendlyDeclineReason("Lost card, pick up"), "the card is blocked or restricted");
        assert.equal(friendlyDeclineReason("Stolen Card"), "the card is blocked or restricted");
        assert.equal(friendlyDeclineReason("Do Not Honor"), "the bank refused the payment");
        assert.equal(friendlyDeclineReason("Do not honour"), "the bank refused the payment");
        assert.equal(friendlyDeclineReason("Transaction not permitted to cardholder"), "the card isn't allowed to make this kind of payment");
    });

    test("never repeats the bank's raw text: unknown answers get a general reason", () => {
        assert.equal(friendlyDeclineReason("Error 0x1F <b>weird</b>"), "the bank declined the payment");
        assert.equal(friendlyDeclineReason(""), "the bank declined the payment");
        assert.equal(friendlyDeclineReason(undefined), "the bank declined the payment");
    });
});

describe("formatSastDay", () => {
    test("weekday, day and month in South Africa", () => {
        assert.equal(formatSastDay("2027-03-02T04:00:00.000Z"), "Tuesday 2 March");
        // 22:30 UTC on 1 March is already 2 March in South Africa.
        assert.equal(formatSastDay("2027-03-01T22:30:00.000Z"), "Tuesday 2 March");
    });
});

describe("pushText", () => {
    const base = { amountCents: 48000, last4: "4242", monthLabel: "March 2027", chargeDateIso: "2027-03-02T04:00:00.000Z" };

    test("upcoming charge (5 days before)", () => {
        assert.deepEqual(pushText("upcoming", base), {
            title: "Tuition charge coming up",
            body: "R480.00 will be charged to your card ending 4242 on Tuesday 2 March.",
        });
    });

    test("charge succeeded", () => {
        assert.deepEqual(pushText("success", base), {
            title: "Payment received ✓",
            body: "R480.00 for March 2027 tuition was paid. Thank you!",
        });
    });

    test("declined: insufficient funds", () => {
        assert.deepEqual(pushText("declined_insufficient", base), {
            title: "Payment declined",
            body: "Not enough money on card ending 4242. Please load R480.00 by tonight. We'll try again tomorrow.",
        });
    });

    test("declined: another reason", () => {
        assert.deepEqual(pushText("declined_other", base), {
            title: "Payment declined",
            body: "Your bank declined card ending 4242. Contact your bank or change your card. We'll try again tomorrow.",
        });
    });

    test("held by the bank for approval", () => {
        assert.deepEqual(pushText("bank_approval", base), {
            title: "Approve your payment",
            body: "Your bank needs you to approve the R480.00 tuition payment. Tap to approve.",
        });
    });

    test("final warning on the 5th", () => {
        assert.deepEqual(pushText("final_warning", base), {
            title: "Last day to pay tuition",
            body: "We couldn't collect R480.00. Pay today to avoid deregistration. Tap to pay.",
        });
    });

    test("every text fits a phone notification (title <= 40, body <= 140 characters)", () => {
        for (const kind of ["upcoming", "success", "declined_insufficient", "declined_other", "bank_approval", "final_warning"]) {
            const { title, body } = pushText(kind, { ...base, amountCents: 123456 });
            assert.ok(title.length <= 40, kind);
            assert.ok(body.length <= 140, `${kind}: ${body.length}`);
        }
    });

    test("a missing card number doesn't print 'undefined'", () => {
        const { body } = pushText("upcoming", { ...base, last4: undefined });
        assert.equal(body, "R480.00 will be charged to your card on Tuesday 2 March.");
    });

    test("an unknown kind is refused", () => {
        assert.throws(() => pushText("nope", base), /Unknown push/);
    });
});
