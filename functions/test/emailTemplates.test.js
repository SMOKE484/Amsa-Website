// Run with: cd functions && npm test
// The six parent emails (texts approved by the owner 2026-12-08). Each
// template returns { subject, html, text }.
const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const {
    applicationReceivedEmail,
    applicationApprovedEmail,
    upcomingChargeEmail,
    paymentReceivedEmail,
    cardDeclinedEmail,
    finalWarningEmail,
    escapeHtml,
    DASHBOARD_URL,
} = require("../emailTemplates");

const WHO = { parentName: "Grace Nemukula", learnerFirstName: "Thabo" };

function all() {
    return {
        received: applicationReceivedEmail({
            ...WHO, learnerLastName: "Nemukula", year: 2027, amountCents: 25000, grade: "Grade 11", subjects: ["Mathematics", "Accounting"],
        }),
        approved: applicationApprovedEmail({ ...WHO, year: 2027, subjectCount: 3, autoBilling: true }),
        upcoming: upcomingChargeEmail({
            ...WHO, amountCents: 48000, monthLabel: "March 2027", cardBrand: "visa", last4: "4242", chargeDateIso: "2027-03-02T04:00:00.000Z",
        }),
        received2: paymentReceivedEmail({
            ...WHO, amountCents: 48000, purpose: "March 2027 tuition", reference: "REF_MAR", nextIsAutomatic: true, year: 2027,
            summary: { planName: "10-month plan", planTotalCents: 480000, paidCents: 144000, balanceCents: 336000,
                next: { label: "April 2027", amountCents: 48000, dateIso: "2027-04-02T04:00:00.000Z" }, waivedMonths: [], fullyPaid: false },
        }),
        declined: cardDeclinedEmail({
            ...WHO, amountCents: 48000, monthLabel: "March 2027", last4: "4242", reason: "insufficient_funds",
            friendlyReason: "the bank declined the payment", nextAttemptIso: "2027-03-03T04:00:00.000Z",
        }),
        final: finalWarningEmail({ ...WHO, amountCents: 48000, monthLabel: "March 2027" }),
    };
}

describe("every email", () => {
    test("has a subject, an HTML body and a plain-text body", () => {
        for (const [name, email] of Object.entries(all())) {
            assert.equal(typeof email.subject, "string", name);
            assert.ok(email.subject.length > 0 && email.subject.length < 100, name);
            assert.match(email.html, /^<!DOCTYPE html>/, name);
            assert.ok(email.text.length > 0, name);
        }
    });

    test("greets the parent by name and ends with AMSA's contact details", () => {
        for (const [name, email] of Object.entries(all())) {
            assert.ok(email.text.includes("Dear Grace Nemukula,"), name);
            assert.ok(email.text.includes("Reply to this email or call 076 430 4487 / 067 218 9024"), name);
            assert.ok(email.text.includes("Ha-Mashamba, 0942"), name);
            assert.ok(email.html.includes("076 430 4487"), name);
        }
    });

    test("the plain-text version has no HTML in it", () => {
        for (const [name, email] of Object.entries(all())) {
            assert.equal(/<[a-z/][^>]*>/i.test(email.text), false, name);
        }
    });

    test("never calls itself a tax invoice (AMSA is not VAT-registered)", () => {
        for (const [name, email] of Object.entries(all())) {
            assert.equal(/tax invoice/i.test(email.subject + email.html + email.text), false, name);
        }
    });

    test("names typed by families can't inject HTML", () => {
        const email = applicationApprovedEmail({
            parentName: "<img src=x onerror=alert(1)>", learnerFirstName: "Tom & \"Jerry\"", year: 2027, subjectCount: 1,
        });
        assert.equal(email.html.includes("<img src=x"), false);
        assert.ok(email.html.includes("&lt;img src=x onerror=alert(1)&gt;"));
        assert.ok(email.html.includes("Tom &amp; &quot;Jerry&quot;"));
        // The plain text keeps the name as typed, and so does the subject.
        assert.ok(email.text.includes("Tom & \"Jerry\""));
        assert.ok(email.subject.includes("Tom & \"Jerry\""));
    });

    test("a missing parent name still reads well", () => {
        const email = finalWarningEmail({ parentName: "", learnerFirstName: "Thabo", amountCents: 48000, monthLabel: "March 2027" });
        assert.ok(email.text.startsWith("Dear Parent / Guardian,"));
    });
});

describe("escapeHtml", () => {
    test("escapes the five HTML special characters", () => {
        assert.equal(escapeHtml(`<a href="x">'&'</a>`), "&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
        assert.equal(escapeHtml(null), "");
        assert.equal(escapeHtml(42), "42");
    });
});

describe("A. application received", () => {
    const { received } = all();

    test("subject", () => {
        assert.equal(received.subject, "Application received: Thabo Nemukula");
    });

    test("says the fee was received, the invoice is attached, and what happens next", () => {
        assert.ok(received.text.includes("thank you for applying to AMSA for 2027"));
        assert.ok(received.text.includes("We have received Thabo's application and the registration fee of R250.00."));
        assert.ok(received.text.includes("Your invoice and proof of payment is attached."));
        assert.ok(received.text.includes("we will review the application and email you once a decision is made"));
        assert.ok(received.text.includes("Grade 11 · Subjects: Mathematics, Accounting"));
    });
});

describe("B. application approved", () => {
    const { approved } = all();

    test("subject", () => {
        assert.equal(approved.subject, "Thabo has been accepted at AMSA for 2027");
    });

    test("lists the three plans at the learner's own prices (3 subjects) and links to the dashboard", () => {
        assert.ok(approved.text.includes("Upfront: one payment of R3 600.00"));
        // 6-month: R3 800 / 6 = R633.33..., rounded up to the cent.
        assert.ok(approved.text.includes("6-month plan: R633.34 a month"));
        assert.ok(approved.text.includes("10-month plan: R430.00 a month"));
        assert.ok(approved.text.includes(DASHBOARD_URL));
        assert.ok(approved.html.includes(`href="${DASHBOARD_URL}"`));
        assert.ok(approved.text.includes("charged automatically to the same card on the 2nd of each month"));
    });

    test("before auto-billing is live: instalments are due by the 2nd, nothing about automatic charges", () => {
        const email = applicationApprovedEmail({ ...WHO, year: 2027, subjectCount: 3, autoBilling: false });
        assert.equal(/automatic/i.test(email.text), false);
        assert.ok(email.text.includes("On a monthly plan each instalment is due by the 2nd of the month, and the 5th is the last day to pay."));
    });

    test("more than 4 subjects is priced as 4", () => {
        const email = applicationApprovedEmail({ ...WHO, year: 2027, subjectCount: 6 });
        assert.ok(email.text.includes("Upfront: one payment of R4 300.00"));
    });

    test("no subjects at all: still sends, pointing to the dashboard for the prices", () => {
        const email = applicationApprovedEmail({ ...WHO, year: 2027, subjectCount: 0 });
        assert.ok(email.text.includes("see the prices for each plan on the dashboard"));
        assert.equal(email.text.includes("Upfront: one payment"), false);
    });
});

describe("C. upcoming charge", () => {
    const { upcoming } = all();

    test("subject and body name the amount, date and card", () => {
        assert.equal(upcoming.subject, "Tuition of R480.00 will be charged on Tuesday 2 March");
        assert.ok(upcoming.text.includes("R480.00 for Thabo's March 2027 tuition will be charged to your Visa card ending 4242 on Tuesday 2 March."));
        assert.ok(upcoming.text.includes("make sure the money is available on the card the evening before"));
        assert.ok(upcoming.text.includes("\"Change card\""));
    });

    test("without a card brand it just says 'card'", () => {
        const email = upcomingChargeEmail({ ...WHO, amountCents: 48000, monthLabel: "March 2027", last4: "4242", chargeDateIso: "2027-03-02T04:00:00.000Z" });
        assert.ok(email.text.includes("to your card ending 4242"));
    });
});

describe("D. payment received", () => {
    const { received2 } = all();

    test("subject and body: the amount, what for, the reference and the attached invoice", () => {
        assert.equal(received2.subject, "Payment received: R480.00 for Thabo");
        assert.ok(received2.text.includes("we have received R480.00 for March 2027 tuition (Paystack reference REF_MAR)."));
        assert.ok(received2.text.includes("Your invoice and proof of payment is attached."));
    });

    test("shows paid so far, the balance and the next charge", () => {
        assert.ok(received2.text.includes("Paid so far: R1 440.00 of R4 800.00"));
        assert.ok(received2.text.includes("Balance: R3 360.00"));
        assert.ok(received2.text.includes("Next charge: R480.00 on Friday 2 April"));
    });

    test("before auto-billing is live the next instalment is 'due', not 'charged'", () => {
        const email = paymentReceivedEmail({
            ...WHO, amountCents: 48000, purpose: "March 2027 tuition", reference: "REF_MAR", nextIsAutomatic: false,
            summary: { planName: "10-month plan", planTotalCents: 480000, paidCents: 144000, balanceCents: 336000,
                next: { label: "April 2027", amountCents: 48000, dateIso: "2027-04-02T04:00:00.000Z" }, waivedMonths: [], fullyPaid: false },
        });
        assert.ok(email.text.includes("Next payment due: R480.00 by Friday 2 April"));
        assert.equal(email.text.includes("Next charge"), false);
    });

    test("fully paid: celebrates and promises no more charges", () => {
        const email = paymentReceivedEmail({
            ...WHO, amountCents: 48000, purpose: "November 2027 tuition", reference: "REF_NOV", year: 2027,
            summary: { planName: "10-month plan", planTotalCents: 480000, paidCents: 480000, balanceCents: 0, next: null, waivedMonths: [], fullyPaid: true },
        });
        assert.ok(email.text.includes("Thabo's 2027 tuition is now fully paid. There will be no more charges this year."));
        assert.equal(email.text.includes("Next charge"), false);
        assert.equal(email.text.includes("Balance"), false);
    });

    test("no summary (e.g. no plan yet): just the receipt", () => {
        const email = paymentReceivedEmail({ ...WHO, amountCents: 15000, purpose: "the re-registration fee", reference: "REF_RR", summary: null });
        assert.equal(email.text.includes("Paid so far"), false);
        assert.ok(email.text.includes("R150.00 for the re-registration fee"));
    });

    test("months waived on re-registration are listed", () => {
        const email = paymentReceivedEmail({
            ...WHO, amountCents: 15000, purpose: "the re-registration fee", reference: "REF_RR",
            summary: { planName: "10-month plan", planTotalCents: 384000, paidCents: 48000, balanceCents: 336000,
                next: { label: "April 2027", amountCents: 48000 }, waivedMonths: ["February 2027", "March 2027"], fullyPaid: false },
        });
        assert.ok(email.text.includes("Waived when you re-registered: February 2027, March 2027"));
        // No date known for the next payment: the month is named instead.
        assert.ok(email.text.includes("Next payment due: R480.00 in April 2027"));
    });
});

describe("E. card declined", () => {
    const args = {
        ...WHO, amountCents: 48000, monthLabel: "March 2027", last4: "4242",
        friendlyReason: "the card has expired", nextAttemptIso: "2027-03-03T04:00:00.000Z",
    };

    test("subject and opening are the same for every reason", () => {
        for (const reason of ["insufficient_funds", "other", "bank_approval"]) {
            const email = cardDeclinedEmail({ ...args, reason });
            assert.equal(email.subject, "Action needed: Thabo's tuition payment didn't go through", reason);
            assert.ok(email.text.includes("we tried to charge R480.00 for Thabo's March 2027 tuition to your card ending 4242 today, but it was declined."));
            assert.ok(email.text.includes("The last day to pay is the 5th. After that Thabo may be deregistered."), reason);
        }
    });

    test("insufficient funds: load money; we try again tomorrow", () => {
        const email = cardDeclinedEmail({ ...args, reason: "insufficient_funds" });
        assert.ok(email.text.includes("Your bank said there wasn't enough money on the card. Please load money onto the card by tonight."));
        assert.ok(email.text.includes("We'll try again automatically tomorrow, Wednesday 3 March, at about 06:00."));
        assert.equal(email.text.includes("contact your bank"), false);
    });

    test("other reasons: the plain-words reason, contact the bank or change card, or pay with another card", () => {
        const email = cardDeclinedEmail({ ...args, reason: "other" });
        assert.ok(email.text.includes("Your bank declined the card (the card has expired)."));
        assert.ok(email.text.includes("Please contact your bank, or add a different card with \"Change card\" on the dashboard."));
        assert.ok(email.text.includes("We'll try again automatically tomorrow, Wednesday 3 March, at about 06:00."));
        assert.ok(email.text.includes("\"Pay with another card\""));
    });

    test("held by the bank: approve it on the dashboard before the 5th", () => {
        const email = cardDeclinedEmail({ ...args, reason: "bank_approval" });
        assert.ok(email.text.includes("Your bank needs you to approve this payment. Open the dashboard and tap \"Approve payment\" before the 5th."));
        assert.equal(email.text.includes("not enough money"), false);
        assert.ok(email.text.includes(DASHBOARD_URL));
    });

    test("an unknown reason is treated as 'other'", () => {
        const email = cardDeclinedEmail({ ...args, reason: "weird" });
        assert.ok(email.text.includes("Your bank declined the card (the card has expired)."));
    });
});

describe("F. final warning", () => {
    const { final } = all();

    test("subject and body: today is the last day, pay with another card, deregistration and R150", () => {
        assert.equal(final.subject, "Final notice: pay Thabo's tuition today to avoid deregistration");
        assert.ok(final.text.includes("we could not collect R480.00 for Thabo's March 2027 tuition, and today is the last day to pay."));
        assert.ok(final.text.includes(`Please pay before midnight with "Pay with another card" on the dashboard: ${DASHBOARD_URL}`));
        assert.ok(final.text.includes("Thabo may be deregistered, and re-registration costs R150."));
        assert.ok(final.text.includes("If you've already paid, or think this is a mistake, reply to this email."));
    });
});
