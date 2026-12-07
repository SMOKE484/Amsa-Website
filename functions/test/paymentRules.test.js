// Run with: cd functions && npm test   (Node's built-in test runner, no extra dependency)
const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const {
    FEES_CENTS,
    getScheduledMonthKeys,
    subjectTotalCents,
    monthlyInstalmentCents,
    registrationDueCents,
    planPaymentUpdate,
} = require("../paymentRules");

const REG_FEE = 25000; // new learner: R200 registration + R50 student card

const NOW = "2026-03-10T08:00:00.000Z";
const REF = "REF_123";

function approvedApp(overrides = {}) {
    return {
        status: "approved",
        paymentStatus: "application_paid",
        selectedSubjects: ["Mathematics", "Physical Sciences"],
        ...overrides,
    };
}

function plan({ application, metadata, amount, currency = "ZAR", nowIso = NOW }) {
    return planPaymentUpdate({ application, metadata, paystack: { amount, currency }, reference: REF, nowIso });
}

describe("fee table", () => {
    test("matches the client fee table (cents)", () => {
        // AMSA 2027 fee invoice.
        assert.deepEqual(FEES_CENTS.registration, { new: 20000, studentCard: 5000, returning: 15000, reregistration: 15000 });
        assert.deepEqual(FEES_CENTS.subjects[1], { upfront: 200000, sixMonths: 220000, tenMonths: 250000 });
        assert.deepEqual(FEES_CENTS.subjects[2], { upfront: 250000, sixMonths: 270000, tenMonths: 300000 });
        assert.deepEqual(FEES_CENTS.subjects[3], { upfront: 360000, sixMonths: 380000, tenMonths: 430000 });
        assert.deepEqual(FEES_CENTS.subjects[4], { upfront: 430000, sixMonths: 450000, tenMonths: 480000 });
    });

    test("subject count is clamped to 1..4 like the client", () => {
        assert.equal(subjectTotalCents(5, "upfront"), 430000);
        assert.equal(subjectTotalCents(4, "upfront"), 430000);
        assert.equal(subjectTotalCents(1, "tenMonths"), 250000);
        assert.equal(subjectTotalCents(0, "tenMonths"), 250000);
    });

    test("monthly instalment rounds up to the cent, like the client", () => {
        // 220000 / 6 = 36666.67 -> 36667
        assert.equal(monthlyInstalmentCents(1, "sixMonths"), 36667);
        // The invoice's 10-month "per month" column: R250 / R300 / R430 / R480.
        assert.equal(monthlyInstalmentCents(1, "tenMonths"), 25000);
        assert.equal(monthlyInstalmentCents(2, "tenMonths"), 30000);
        assert.equal(monthlyInstalmentCents(3, "tenMonths"), 43000);
        assert.equal(monthlyInstalmentCents(4, "tenMonths"), 48000);
    });

    test("a new learner's registration is R200 plus the R50 student card", () => {
        assert.equal(registrationDueCents({ status: "initiated" }), 25000);
    });
});

describe("getScheduledMonthKeys", () => {
    test("six and ten month schedules start at the start month", () => {
        const six = getScheduledMonthKeys("2026-03-10T08:00:00.000Z", "sixMonths");
        assert.deepEqual(six, ["march_2026", "april_2026", "may_2026", "june_2026", "july_2026", "august_2026"]);
        const ten = getScheduledMonthKeys("2026-03-10T08:00:00.000Z", "tenMonths");
        assert.equal(ten.length, 10);
        assert.equal(ten[9], "december_2026");
    });

    test("rolls over into the next year", () => {
        const keys = getScheduledMonthKeys("2026-11-15T08:00:00.000Z", "sixMonths");
        assert.deepEqual(keys, ["november_2026", "december_2026", "january_2027", "february_2027", "march_2027", "april_2027"]);
    });

    test("uses South African time, not UTC, to decide the start month", () => {
        // 23:30 UTC on 31 March is already 1 April in Johannesburg (UTC+2),
        // which is the month the student saw on their screen.
        const keys = getScheduledMonthKeys("2026-03-31T23:30:00.000Z", "sixMonths");
        assert.equal(keys[0], "april_2026");
    });
});

describe("planPaymentUpdate — common checks", () => {
    test("rejects a payment not made in ZAR", () => {
        const r = plan({ application: approvedApp({ status: "initiated", paymentStatus: "pending" }),
            metadata: { payment_type: "application_fee" }, amount: REG_FEE, currency: "USD" });
        assert.equal(r.ok, false);
        assert.equal(r.reason, "currency_mismatch");
    });

    test("rejects when the application does not exist", () => {
        const r = plan({ application: null, metadata: { payment_type: "application_fee" }, amount: REG_FEE });
        assert.equal(r.ok, false);
        assert.equal(r.reason, "application_not_found");
    });

    test("rejects an unknown payment type", () => {
        const r = plan({ application: approvedApp(), metadata: { payment_type: "donation" }, amount: 20000 });
        assert.equal(r.ok, false);
        assert.equal(r.reason, "unknown_payment_type");
    });

    test("every rejection carries a human-readable message", () => {
        const r = plan({ application: null, metadata: { payment_type: "application_fee" }, amount: REG_FEE });
        assert.equal(typeof r.message, "string");
        assert.ok(r.message.length > 10);
    });
});

describe("planPaymentUpdate — application fee", () => {
    const pending = { status: "initiated", paymentStatus: "pending", selectedSubjects: ["Mathematics"] };

    test("full fee marks the fee paid and submits the application", () => {
        const r = plan({ application: pending, metadata: { payment_type: "application_fee" }, amount: REG_FEE });
        assert.equal(r.ok, true);
        assert.equal(r.update.paymentStatus, "application_paid");
        assert.equal(r.update.status, "submitted");
    });

    test("an underpaid fee is rejected (one cent short)", () => {
        const r = plan({ application: pending, metadata: { payment_type: "application_fee" }, amount: REG_FEE - 1 });
        assert.equal(r.ok, false);
        assert.equal(r.reason, "amount_mismatch");
    });

    test("R200 without the R50 student card is not enough for a new learner", () => {
        const r = plan({ application: pending, metadata: { payment_type: "application_fee" }, amount: 20000 });
        assert.equal(r.ok, false);
        assert.equal(r.reason, "amount_mismatch");
    });

    test("records what was actually paid, so an admin can see an overpayment", () => {
        const r = plan({ application: pending, metadata: { payment_type: "application_fee" }, amount: 30000 });
        assert.equal(r.ok, true);
        assert.equal(r.update.registrationFee.amount, 300);
    });

    test("records the registration fee breakdown, including the student card", () => {
        const r = plan({ application: pending, metadata: { payment_type: "application_fee" }, amount: REG_FEE });
        assert.deepEqual(r.update.registrationFee, {
            type: "new", registration: 200, studentCard: 50, amount: 250, reference: REF, paidAt: NOW,
        });
    });

    test("a draft (application_pending) application is also submitted", () => {
        const r = plan({ application: { ...pending, status: "application_pending" },
            metadata: { payment_type: "application_fee" }, amount: REG_FEE });
        assert.equal(r.update.status, "submitted");
    });

    test("does not move an already-reviewed application back to submitted", () => {
        const r = plan({ application: { ...pending, status: "under-review" },
            metadata: { payment_type: "application_fee" }, amount: REG_FEE });
        assert.equal(r.ok, true);
        assert.equal("status" in r.update, false);
    });

    test("a second application fee is flagged for support instead of silently accepted", () => {
        const r = plan({ application: { ...pending, paymentStatus: "application_paid", status: "submitted" },
            metadata: { payment_type: "application_fee" }, amount: REG_FEE });
        assert.equal(r.ok, false);
        assert.equal(r.reason, "already_paid");
    });
});

describe("planPaymentUpdate — subject fees", () => {
    test("full subject fee marks the student fully paid", () => {
        const r = plan({ application: approvedApp(),
            metadata: { payment_type: "subject_fees", payment_plan: "upfront" }, amount: 250000 });
        assert.equal(r.ok, true);
        assert.equal(r.update.paymentStatus, "fully_paid");
    });

    test("price comes from the application's subjects, not from metadata", () => {
        const r = plan({ application: approvedApp(),
            metadata: { payment_type: "subject_fees", payment_plan: "upfront", subject_count: 1 }, amount: 200000 });
        assert.equal(r.ok, false);
        assert.equal(r.reason, "amount_mismatch");
    });

    test("rejects an invalid plan", () => {
        const r = plan({ application: approvedApp(),
            metadata: { payment_type: "subject_fees", payment_plan: "free" }, amount: 250000 });
        assert.equal(r.ok, false);
        assert.equal(r.reason, "invalid_plan");
    });

    test("rejects when the application has no subjects", () => {
        const r = plan({ application: approvedApp({ selectedSubjects: [] }),
            metadata: { payment_type: "subject_fees", payment_plan: "upfront" }, amount: 430000 });
        assert.equal(r.ok, false);
        assert.equal(r.reason, "no_subjects");
    });

    test("rejects a payment for a student who is already fully paid", () => {
        const r = plan({ application: approvedApp({ paymentStatus: "fully_paid" }),
            metadata: { payment_type: "subject_fees", payment_plan: "upfront" }, amount: 250000 });
        assert.equal(r.ok, false);
        assert.equal(r.reason, "already_paid");
    });
});

describe("planPaymentUpdate — tuition, upfront", () => {
    const meta = { payment_type: "tuition_fees", payment_plan: "upfront", payment_month: "first_payment" };

    test("full upfront tuition records the plan and marks fully paid", () => {
        const r = plan({ application: approvedApp(), metadata: meta, amount: 250000 });
        assert.equal(r.ok, true);
        assert.equal(r.allPaid, true);
        assert.equal(r.update.paymentStatus, "fully_paid");
        assert.equal(r.update.paymentPlan, "upfront");
        assert.equal(r.update.tuitionAmount, 2500);
        assert.equal(r.update.tuitionPaid, true);
        assert.equal(r.update.paymentStartDate, NOW);
        assert.equal(r.update.lastPaymentDate, NOW);
    });

    test("keeps an existing payment start date", () => {
        const r = plan({ application: approvedApp({ paymentStartDate: "2026-01-05T08:00:00.000Z" }), metadata: meta, amount: 250000 });
        assert.equal("paymentStartDate" in r.update, false);
    });

    test("underpaid upfront tuition is rejected", () => {
        const r = plan({ application: approvedApp(), metadata: meta, amount: 249999 });
        assert.equal(r.ok, false);
        assert.equal(r.reason, "amount_mismatch");
    });

    test("tuition is rejected when the application is not approved", () => {
        const r = plan({ application: approvedApp({ status: "submitted" }), metadata: meta, amount: 250000 });
        assert.equal(r.ok, false);
        assert.equal(r.reason, "not_approved");
    });

    test("tuition is rejected when already fully paid", () => {
        const r = plan({ application: approvedApp({ paymentStatus: "fully_paid" }), metadata: meta, amount: 250000 });
        assert.equal(r.ok, false);
        assert.equal(r.reason, "already_paid");
    });
});

describe("planPaymentUpdate — tuition, instalments", () => {
    // 2 subjects, sixMonths: 270000 total -> 270000/6 = 45000 per month
    const monthly = 45000;
    const start = "2026-03-10T08:00:00.000Z";
    const app = (overrides = {}) => approvedApp({ paymentPlan: "sixMonths", paymentStartDate: start, ...overrides });
    const meta = (month) => ({ payment_type: "tuition_fees", payment_plan: "sixMonths", payment_month: month });

    test("a monthly instalment is recorded under that month", () => {
        const r = plan({ application: app(), metadata: meta("April 2026"), amount: monthly });
        assert.equal(r.ok, true);
        assert.deepEqual(r.update["payments.april_2026"], { amount: 450, paid: true, paidAt: NOW, reference: REF });
        assert.equal(r.update.lastPaymentDate, NOW);
        assert.equal(r.allPaid, false);
        assert.equal("paymentStatus" in r.update, false);
    });

    test("the first instalment (plan card) is credited to the first scheduled month", () => {
        const r = plan({ application: app(), metadata: meta("first_payment"), amount: monthly });
        assert.equal(r.ok, true);
        assert.equal(r.update["payments.march_2026"].paid, true);
        assert.equal(r.update.paymentPlan, "sixMonths");
        assert.equal(r.update.tuitionAmount, 2700);
        assert.equal(r.update.tuitionPaid, false);
    });

    test("first_payment skips months that are already paid", () => {
        const r = plan({ application: app({ payments: { march_2026: { paid: true } } }),
            metadata: meta("first_payment"), amount: monthly });
        assert.equal(r.update["payments.april_2026"].paid, true);
        assert.equal("payments.march_2026" in r.update, false);
    });

    test("first_payment sets the start date when none is saved yet", () => {
        const r = plan({ application: app({ paymentStartDate: undefined }), metadata: meta("first_payment"), amount: monthly });
        assert.equal(r.update.paymentStartDate, NOW);
        assert.equal(r.update["payments.march_2026"].paid, true);
    });

    test("the last unpaid month marks the student fully paid", () => {
        const payments = {
            march_2026: { paid: true }, april_2026: { paid: true }, may_2026: { paid: true },
            june_2026: { paid: true }, july_2026: { paid: true },
        };
        const r = plan({ application: app({ payments }), metadata: meta("August 2026"), amount: monthly });
        assert.equal(r.ok, true);
        assert.equal(r.allPaid, true);
        assert.equal(r.update.paymentStatus, "fully_paid");
        assert.equal(r.update.tuitionPaid, true);
    });

    test("an underpaid instalment is rejected (one cent short)", () => {
        const r = plan({ application: app(), metadata: meta("April 2026"), amount: monthly - 1 });
        assert.equal(r.ok, false);
        assert.equal(r.reason, "amount_mismatch");
    });

    test("a month outside the schedule is rejected", () => {
        const r = plan({ application: app(), metadata: meta("September 2026"), amount: monthly });
        assert.equal(r.ok, false);
        assert.equal(r.reason, "month_not_in_schedule");
    });

    test("paying an already-paid month is flagged for support", () => {
        const r = plan({ application: app({ payments: { april_2026: { paid: true } } }), metadata: meta("April 2026"), amount: monthly });
        assert.equal(r.ok, false);
        assert.equal(r.reason, "month_already_paid");
    });

    test("cannot switch to a cheaper plan once instalments have started", () => {
        const r = plan({ application: app({ payments: { march_2026: { paid: true } } }),
            metadata: { payment_type: "tuition_fees", payment_plan: "tenMonths", payment_month: "April 2026" },
            amount: monthlyInstalmentCents(2, "tenMonths") });
        assert.equal(r.ok, false);
        assert.equal(r.reason, "plan_mismatch");
    });

    test("a monthly payment without a saved start date is rejected rather than guessed", () => {
        const r = plan({ application: app({ paymentStartDate: undefined }), metadata: meta("April 2026"), amount: monthly });
        assert.equal(r.ok, false);
        assert.equal(r.reason, "month_not_in_schedule");
    });
});

describe("verification helpers", () => {
    const { paymentBelongsTo, parseMetadata, cachedVerificationResult } = require("../paymentRules");

    test("a payment belongs to the student only when application_id matches their uid", () => {
        assert.equal(paymentBelongsTo({ application_id: "u1" }, "u1"), true);
        assert.equal(paymentBelongsTo({ application_id: "u2" }, "u1"), false);
        assert.equal(paymentBelongsTo({}, "u1"), false, "metadata without application_id must not be credited to anyone");
    });

    test("metadata is accepted as an object or a JSON string, and junk becomes {}", () => {
        assert.deepEqual(parseMetadata({ a: 1 }), { a: 1 });
        assert.deepEqual(parseMetadata("{\"a\":1}"), { a: 1 });
        assert.deepEqual(parseMetadata("not json"), {});
        assert.deepEqual(parseMetadata(null), {});
    });

    test("a previously rejected reference stays rejected on retry", () => {
        const r = cachedVerificationResult({ outcome: "rejected", reason: "amount_mismatch", message: "m" });
        assert.equal(r.success, false);
        assert.equal(r.rejected, true);
        assert.equal(r.reason, "amount_mismatch");
    });

    test("a previously applied reference returns success with its allPaid flag", () => {
        assert.deepEqual(cachedVerificationResult({ outcome: "applied", allPaid: true }),
            { success: true, cached: true, allPaid: true, message: "Payment already verified and recorded" });
        // Verifications recorded before outcomes existed were all successes.
        assert.equal(cachedVerificationResult({}).success, true);
        assert.equal(cachedVerificationResult({}).allPaid, false);
    });
});
