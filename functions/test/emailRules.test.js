// Run with: cd functions && npm test
// Which parent email a Firestore event sends, to whom, and how a send is
// made exactly once (emailRules.js). index.js only wires these to triggers.
const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const {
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
} = require("../emailRules");

describe("paymentEmailEvent", () => {
    const applied = (paymentType) => ({ reference: "REF_1", userId: "u1", outcome: "applied", paymentType, amount: 100 });

    test("the registration fee sends 'application received' with an invoice", () => {
        assert.deepEqual(paymentEmailEvent("REF_1", applied("application_fee")), {
            eventId: "payment_REF_1", kind: "application_received", uid: "u1", withInvoice: true,
        });
    });

    test("tuition, the old subject fees and re-registration send 'payment received' with an invoice", () => {
        for (const type of ["tuition_fees", "subject_fees", "reregistration_fee"]) {
            assert.deepEqual(paymentEmailEvent("REF_1", applied(type)), {
                eventId: "payment_REF_1", kind: "payment_received", uid: "u1", withInvoice: true,
            }, type);
        }
    });

    test("a payment that was charged but rejected for manual review sends nothing", () => {
        assert.equal(paymentEmailEvent("REF_1", { ...applied("tuition_fees"), outcome: "rejected" }), null);
    });

    test("an unknown payment type, a missing learner or a missing document sends nothing", () => {
        assert.equal(paymentEmailEvent("REF_1", applied("mystery")), null);
        assert.equal(paymentEmailEvent("REF_1", { ...applied("tuition_fees"), userId: "" }), null);
        assert.equal(paymentEmailEvent("REF_1", { ...applied("tuition_fees"), userId: "a/b" }), null);
        assert.equal(paymentEmailEvent("REF_1", null), null);
        assert.equal(paymentEmailEvent("", applied("tuition_fees")), null);
    });
});

describe("approvalEmailEvent", () => {
    test("an application approved after review sends 'approved', once per enrolment year", () => {
        for (const from of ["submitted", "under-review", "rejected", "initiated", undefined]) {
            assert.deepEqual(
                approvalEmailEvent("u1", { status: from }, { status: "approved", enrolmentYear: 2027 }),
                { eventId: "approved_u1_2027", kind: "application_approved", uid: "u1", withInvoice: false },
                String(from),
            );
        }
    });

    test("a legacy application (no enrolment year) gets its own id", () => {
        assert.equal(approvalEmailEvent("u1", { status: "submitted" }, { status: "approved" }).eventId, "approved_u1_legacy");
    });

    test("re-registering (deregistered -> approved) is not an approval email: the payment email covers it", () => {
        assert.equal(approvalEmailEvent("u1", { status: "deregistered" }, { status: "approved", enrolmentYear: 2027 }), null);
    });

    test("no change to approved sends nothing", () => {
        assert.equal(approvalEmailEvent("u1", { status: "approved" }, { status: "approved", enrolmentYear: 2027 }), null);
        assert.equal(approvalEmailEvent("u1", { status: "submitted" }, { status: "under-review" }), null);
        assert.equal(approvalEmailEvent("u1", { status: "submitted" }, null), null);
    });

    test("a document created already approved (no 'before') sends nothing", () => {
        assert.equal(approvalEmailEvent("u1", null, { status: "approved", enrolmentYear: 2027 }), null);
    });
});

describe("emailRecipient", () => {
    test("the parent's email, trimmed and lower-cased, with their name", () => {
        assert.deepEqual(emailRecipient({ parentEmail: "  Grace@Example.com ", parentName: "Grace N" }), {
            email: "grace@example.com", name: "Grace N",
        });
    });

    test("never the learner's own email", () => {
        assert.equal(emailRecipient({ email: "learner@example.com", parentName: "Grace" }), null);
    });

    test("no name is fine", () => {
        assert.deepEqual(emailRecipient({ parentEmail: "grace@example.com" }), { email: "grace@example.com", name: "" });
    });

    test("a missing or malformed address is no recipient", () => {
        for (const bad of [undefined, null, "", "grace", "grace@", "@example.com", "a@b", "a b@example.com",
            "a@example.com, b@example.com", "a@example.com\nBcc: x@example.com", 42, `${"a".repeat(250)}@example.com`]) {
            assert.equal(emailRecipient({ parentEmail: bad }), null, String(bad));
        }
        assert.equal(emailRecipient(null), null);
    });
});

describe("claimDecision", () => {
    const now = 1_800_000_000_000;

    test("an event never sent before is claimed", () => {
        assert.equal(claimDecision(undefined, now), "claim");
        assert.equal(claimDecision(null, now), "claim");
    });

    test("sent, failed for good or skipped: never again", () => {
        for (const status of ["sent", "failed", "skipped"]) {
            assert.equal(claimDecision({ status, claimedAtMs: now - 10 * CLAIM_STALE_MS }, now), "skip", status);
        }
    });

    test("another run is sending it right now: leave it", () => {
        assert.equal(claimDecision({ status: "sending", claimedAtMs: now - 1000 }, now), "skip");
    });

    test("a send that crashed mid-way (claimed long ago, never finished) is claimed again", () => {
        assert.equal(claimDecision({ status: "sending", claimedAtMs: now - CLAIM_STALE_MS - 1 }, now), "claim");
        assert.equal(claimDecision({ status: "sending" }, now), "claim");
    });

    test("an unknown status is left alone", () => {
        assert.equal(claimDecision({ status: "weird" }, now), "skip");
    });
});

describe("sendFailureAction", () => {
    test("Brevo busy, down or unreachable: retry", () => {
        for (const status of [429, 500, 502, 503, undefined, null]) {
            assert.equal(sendFailureAction({ status }), "retry", String(status));
        }
        assert.equal(sendFailureAction(new Error("socket hang up")), "retry");
        assert.equal(sendFailureAction(undefined), "retry");
    });

    test("a request Brevo will never accept (bad address, bad key): give up and record it", () => {
        for (const status of [400, 401, 403, 404, 422]) {
            assert.equal(sendFailureAction({ status }), "give_up", String(status));
        }
    });
});

describe("secondOfMonthIso", () => {
    test("06:00 SAST on the 2nd of the named month", () => {
        assert.equal(secondOfMonthIso("April 2027"), "2027-04-02T04:00:00.000Z");
        assert.equal(secondOfMonthIso("January 2028"), "2028-01-02T04:00:00.000Z");
    });

    test("null for anything that isn't 'Month YYYY'", () => {
        assert.equal(secondOfMonthIso("Smarch 2027"), null);
        assert.equal(secondOfMonthIso(""), null);
        assert.equal(secondOfMonthIso(undefined), null);
    });
});

describe("AUTO_BILLING_LIVE", () => {
    test("is off until auto-billing step 5 ships (emails must not promise automatic charges yet)", () => {
        assert.equal(AUTO_BILLING_LIVE, false);
    });
});

describe("buildPaymentEmail / buildApprovalEmail", () => {
    const application = {
        firstName: "Thabo", lastName: "Nemukula", parentName: "Grace Nemukula", parentEmail: "grace@example.com",
        grade: "11", selectedSubjects: ["Mathematics", "Accounting", "Geography"], enrolmentYear: 2027,
    };
    const invoice = {
        invoiceNumber: "AMSA-2027-00007",
        academicYear: 2027,
        totalCents: 25000,
        purpose: "the 2027 registration fee",
        reference: "REF_1",
        learner: { name: "Thabo Nemukula", grade: "Grade 11", subjects: ["Mathematics", "Accounting", "Geography"] },
        summary: null,
    };

    test("application received: the learner, grade, subjects and amount from the invoice", () => {
        const email = buildPaymentEmail("application_received", application, invoice);
        assert.equal(email.subject, "Application received: Thabo Nemukula");
        assert.ok(email.text.includes("Dear Grace Nemukula,"));
        assert.ok(email.text.includes("registration fee of R250.00"));
        assert.ok(email.text.includes("Grade 11 · Subjects: Mathematics, Accounting, Geography"));
    });

    test("payment received: what it was for, and the next payment on the 2nd of its month", () => {
        const email = buildPaymentEmail("payment_received", application, {
            ...invoice, totalCents: 43000, purpose: "March 2027 tuition", reference: "REF_MAR",
            summary: { planName: "10-month plan", planTotalCents: 430000, paidCents: 129000, balanceCents: 301000,
                next: { label: "April 2027", amountCents: 43000 }, waivedMonths: [], fullyPaid: false },
        });
        assert.equal(email.subject, "Payment received: R430.00 for Thabo");
        assert.ok(email.text.includes("R430.00 for March 2027 tuition (Paystack reference REF_MAR)"));
        // AUTO_BILLING_LIVE is off: "due", not "charge".
        assert.ok(email.text.includes("Next payment due: R430.00 by Friday 2 April"));
    });

    test("an unknown kind is refused", () => {
        assert.throws(() => buildPaymentEmail("mystery", application, invoice), /email kind/);
    });

    test("approval: priced from the learner's own subjects", () => {
        const email = buildApprovalEmail(application);
        assert.equal(email.subject, "Thabo has been accepted at AMSA for 2027");
        assert.ok(email.text.includes("Upfront: one payment of R3 600.00"));
        assert.equal(/automatic/i.test(email.text), false);
    });
});
