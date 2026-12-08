// Run with: cd functions && npm test   (Node's built-in test runner, no extra dependency)
const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const {
    FEES_CENTS,
    ENROLMENT_YEAR,
    getScheduledMonthKeys,
    subjectTotalCents,
    monthlyInstalmentCents,
    registrationDueCents,
    planPaymentUpdate,
    scheduledMonthDue,
    paidTuitionCents,
    flexibleMonthBounds,
    reminderBody,
    FLEXIBLE_MINIMUM_CENTS,
    overdueMonths,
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

const keysOf = (schedule) => schedule.map((m) => m.key);
const instalmentsOf = (schedule) => schedule.map((m) => m.instalments);

describe("getScheduledMonthKeys — legacy (pre-2027) applications", () => {
    test("six and ten month schedules start at the start month", () => {
        const six = getScheduledMonthKeys("2026-03-10T08:00:00.000Z", "sixMonths");
        assert.deepEqual(keysOf(six), ["march_2026", "april_2026", "may_2026", "june_2026", "july_2026", "august_2026"]);
        const ten = getScheduledMonthKeys("2026-03-10T08:00:00.000Z", "tenMonths");
        assert.equal(ten.length, 10);
        assert.equal(ten[9].key, "december_2026");
    });

    test("each month has a key, the label the student sees, and one instalment", () => {
        const six = getScheduledMonthKeys("2026-03-10T08:00:00.000Z", "sixMonths");
        assert.deepEqual(six[0], { key: "march_2026", label: "March 2026", instalments: 1 });
        assert.deepEqual(instalmentsOf(six), [1, 1, 1, 1, 1, 1]);
    });

    test("rolls over into the next year", () => {
        const keys = keysOf(getScheduledMonthKeys("2026-11-15T08:00:00.000Z", "sixMonths"));
        assert.deepEqual(keys, ["november_2026", "december_2026", "january_2027", "february_2027", "march_2027", "april_2027"]);
    });

    test("uses South African time, not UTC, to decide the start month", () => {
        // 23:30 UTC on 31 March is already 1 April in Johannesburg (UTC+2),
        // which is the month the student saw on their screen.
        const keys = getScheduledMonthKeys("2026-03-31T23:30:00.000Z", "sixMonths");
        assert.equal(keys[0].key, "april_2026");
    });

    test("an enrolmentYear that isn't a whole number is treated as legacy", () => {
        for (const year of ["2027", null, undefined, 2027.5]) {
            const keys = keysOf(getScheduledMonthKeys("2026-11-15T08:00:00.000Z", "sixMonths", year));
            assert.equal(keys[0], "november_2026", `enrolmentYear ${year}`);
            assert.equal(keys.length, 6, `enrolmentYear ${year}`);
        }
    });

    test("upfront or an unknown plan has no monthly schedule", () => {
        assert.deepEqual(getScheduledMonthKeys("2026-03-10T08:00:00.000Z", "upfront"), []);
        assert.deepEqual(getScheduledMonthKeys("2026-03-10T08:00:00.000Z", "weekly", 2027), []);
    });
});

describe("getScheduledMonthKeys — 2027 academic year (January to November)", () => {
    const at = (iso, plan) => getScheduledMonthKeys(iso, plan, 2027);

    test("the enrolment year is 2027", () => {
        assert.equal(ENROLMENT_YEAR, 2027);
    });

    test("a January start: 6 months = Jan-Jun, 10 months = Jan-Oct, one instalment each", () => {
        const six = at("2027-01-15T08:00:00.000Z", "sixMonths");
        assert.deepEqual(keysOf(six), ["january_2027", "february_2027", "march_2027", "april_2027", "may_2027", "june_2027"]);
        assert.deepEqual(instalmentsOf(six), [1, 1, 1, 1, 1, 1]);
        const ten = at("2027-01-15T08:00:00.000Z", "tenMonths");
        assert.equal(ten[0].key, "january_2027");
        assert.equal(ten[9].key, "october_2027");
        assert.deepEqual(instalmentsOf(ten), [1, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
    });

    test("enrolling before 2027 (September or December 2026) starts the plan in January 2027", () => {
        for (const iso of ["2026-09-10T08:00:00.000Z", "2026-12-07T08:00:00.000Z"]) {
            const six = at(iso, "sixMonths");
            assert.equal(six[0].key, "january_2027", iso);
            assert.equal(six[5].key, "june_2027", iso);
        }
    });

    test("6 months from June fits exactly: Jun-Nov, nothing folded", () => {
        const six = at("2027-06-03T08:00:00.000Z", "sixMonths");
        assert.deepEqual(keysOf(six), ["june_2027", "july_2027", "august_2027", "september_2027", "october_2027", "november_2027"]);
        assert.deepEqual(instalmentsOf(six), [1, 1, 1, 1, 1, 1]);
    });

    test("6 months from July: Jul-Nov, and November pays 2 instalments", () => {
        const six = at("2027-07-03T08:00:00.000Z", "sixMonths");
        assert.deepEqual(keysOf(six), ["july_2027", "august_2027", "september_2027", "october_2027", "november_2027"]);
        assert.deepEqual(instalmentsOf(six), [1, 1, 1, 1, 2]);
        assert.deepEqual(six[4], { key: "november_2027", label: "November 2027", instalments: 2 });
    });

    test("10 months from February fits exactly; from March, November pays 2", () => {
        const feb = at("2027-02-03T08:00:00.000Z", "tenMonths");
        assert.equal(feb.length, 10);
        assert.equal(feb[9].key, "november_2027");
        assert.equal(feb[9].instalments, 1);
        const mar = at("2027-03-03T08:00:00.000Z", "tenMonths");
        assert.equal(mar.length, 9);
        assert.equal(mar[8].key, "november_2027");
        assert.equal(mar[8].instalments, 2);
    });

    test("10 months from July: Jul-Nov, and November absorbs all 6 extra instalments", () => {
        assert.deepEqual(instalmentsOf(at("2027-07-20T08:00:00.000Z", "tenMonths")), [1, 1, 1, 1, 6]);
    });

    test("starting in November: one payment of every instalment", () => {
        assert.deepEqual(at("2027-11-02T08:00:00.000Z", "sixMonths"), [{ key: "november_2027", label: "November 2027", instalments: 6 }]);
        assert.deepEqual(at("2027-11-02T08:00:00.000Z", "tenMonths"), [{ key: "november_2027", label: "November 2027", instalments: 10 }]);
    });

    test("starting in December 2027 or later: no monthly plan (upfront only)", () => {
        assert.deepEqual(at("2027-12-01T08:00:00.000Z", "sixMonths"), []);
        assert.deepEqual(at("2027-12-01T08:00:00.000Z", "tenMonths"), []);
        assert.deepEqual(at("2028-01-10T08:00:00.000Z", "sixMonths"), []);
    });

    test("uses South African time: 23:30 UTC on 30 June is already July", () => {
        const six = at("2027-06-30T23:30:00.000Z", "sixMonths");
        assert.equal(six[0].key, "july_2027");
        assert.equal(six[six.length - 1].instalments, 2);
    });

    test("the instalments always add up to the plan length", () => {
        for (let month = 0; month < 11; month++) {
            for (const [plan, n] of [["sixMonths", 6], ["tenMonths", 10]]) {
                const iso = new Date(Date.UTC(2027, month, 10, 8)).toISOString();
                const total = instalmentsOf(at(iso, plan)).reduce((a, b) => a + b, 0);
                assert.equal(total, n, `${plan} from month ${month + 1}`);
            }
        }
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

    // Phase 4: returning learners (previousEnrolmentYear, set only by the
    // startReEnrolment function) pay R150 and no student card.
    const returning = { ...pending, status: "application_pending", enrolmentYear: 2027, previousEnrolmentYear: 2026 };

    test("a returning learner's R150 is accepted and recorded as returning, without a student card", () => {
        const r = plan({ application: returning, metadata: { payment_type: "application_fee" }, amount: 15000 });
        assert.equal(r.ok, true);
        assert.equal(r.update.paymentStatus, "application_paid");
        assert.equal(r.update.status, "submitted");
        assert.deepEqual(r.update.registrationFee, {
            type: "returning", registration: 150, studentCard: 0, amount: 150, reference: REF, paidAt: NOW,
        });
    });

    test("a returning learner one cent short of R150 is rejected", () => {
        const r = plan({ application: returning, metadata: { payment_type: "application_fee" }, amount: 14999 });
        assert.equal(r.ok, false);
        assert.equal(r.reason, "amount_mismatch");
    });

    test("a new learner paying the returning R150 is rejected (they owe R250)", () => {
        const r = plan({ application: pending, metadata: { payment_type: "application_fee" }, amount: 15000 });
        assert.equal(r.ok, false);
        assert.equal(r.reason, "amount_mismatch");
    });

    test("registrationDueCents follows previousEnrolmentYear", () => {
        assert.equal(registrationDueCents(returning), 15000);
        assert.equal(registrationDueCents({ ...returning, previousEnrolmentYear: "2026" }), 25000);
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
        const paidMonth = { paid: true, amount: 450 };
        const payments = {
            march_2026: paidMonth, april_2026: paidMonth, may_2026: paidMonth,
            june_2026: paidMonth, july_2026: paidMonth,
        };
        const r = plan({ application: app({ payments }), metadata: meta("August 2026"), amount: monthly });
        assert.equal(r.ok, true);
        assert.equal(r.allPaid, true);
        assert.equal(r.update.paymentStatus, "fully_paid");
        assert.equal(r.update.tuitionPaid, true);
    });

    test("an underpaid 10-month instalment is rejected (one cent short)", () => {
        // The 10-month plan keeps fixed instalments (the 6-month plan is flexible).
        const r = plan({ application: app({ paymentPlan: "tenMonths" }),
            metadata: { payment_type: "tuition_fees", payment_plan: "tenMonths", payment_month: "April 2026" },
            amount: monthlyInstalmentCents(2, "tenMonths") - 1 });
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

describe("planPaymentUpdate — tuition, 2027 instalments (January to November)", () => {
    // 2 subjects, sixMonths: 270000 total -> 45000 per month; tenMonths: 30000.
    const monthly = 45000;
    const app = (start, overrides = {}) => approvedApp({ enrolmentYear: 2027, paymentPlan: "sixMonths", paymentStartDate: start, ...overrides });
    const meta = (month, planName = "sixMonths") => ({ payment_type: "tuition_fees", payment_plan: planName, payment_month: month });
    const JULY = "2027-07-03T08:00:00.000Z";
    const NOW27 = "2027-08-01T08:00:00.000Z";

    // 10-month plan from July: Jul-Nov, November carries 6 instalments of R300.
    const ten = (start, overrides = {}) => app(start, { paymentPlan: "tenMonths", ...overrides });
    const tenMonthly = 30000;

    test("10-month plan: November on a Jul-Nov plan costs 6 instalments: 1 is rejected", () => {
        const r = plan({ application: ten(JULY), metadata: meta("November 2027", "tenMonths"), amount: tenMonthly, nowIso: NOW27 });
        assert.equal(r.ok, false);
        assert.equal(r.reason, "amount_mismatch");
        const short = plan({ application: ten(JULY), metadata: meta("November 2027", "tenMonths"),
            amount: 6 * tenMonthly - 1, nowIso: NOW27 });
        assert.equal(short.reason, "amount_mismatch", "one cent short of 6 instalments");
    });

    test("10-month plan: November on a Jul-Nov plan, paid with 6 instalments, is recorded", () => {
        const r = plan({ application: ten(JULY), metadata: meta("November 2027", "tenMonths"), amount: 6 * tenMonthly, nowIso: NOW27 });
        assert.equal(r.ok, true);
        assert.deepEqual(r.update["payments.november_2027"], { amount: 1800, paid: true, paidAt: NOW27, reference: REF });
        assert.equal(r.allPaid, false, "paying November first does not finish the plan");
        assert.equal("paymentStatus" in r.update, false);
    });

    test("10-month plan: the last of the Jul-Nov months marks the student fully paid", () => {
        const payments = {
            july_2027: { paid: true }, august_2027: { paid: true }, september_2027: { paid: true }, october_2027: { paid: true },
        };
        const r = plan({ application: ten(JULY, { payments }), metadata: meta("November 2027", "tenMonths"), amount: 6 * tenMonthly, nowIso: NOW27 });
        assert.equal(r.ok, true);
        assert.equal(r.allPaid, true);
        assert.equal(r.update.paymentStatus, "fully_paid");
    });

    test("a December or 2026 month is not part of a 2027 schedule", () => {
        for (const month of ["December 2027", "December 2026"]) {
            const r = plan({ application: app(JULY), metadata: meta(month), amount: monthly, nowIso: NOW27 });
            assert.equal(r.reason, "month_not_in_schedule", month);
        }
    });

    test("the first payment when the plan starts in November costs every instalment", () => {
        const nov = "2027-11-02T08:00:00.000Z";
        const r = plan({ application: app(nov), metadata: meta("first_payment", "tenMonths"), amount: 30000 * 10 - 1, nowIso: nov });
        assert.equal(r.reason, "amount_mismatch");
        const ok = plan({ application: app(nov), metadata: meta("first_payment", "tenMonths"), amount: 30000 * 10, nowIso: nov });
        assert.equal(ok.ok, true);
        assert.equal(ok.update["payments.november_2027"].paid, true);
        assert.equal(ok.allPaid, true);
    });

    test("a first payment made in December 2026 is credited to January 2027", () => {
        const dec = "2026-12-07T08:00:00.000Z";
        const r = plan({ application: app(undefined), metadata: meta("first_payment"), amount: monthly, nowIso: dec });
        assert.equal(r.ok, true);
        assert.equal(r.update["payments.january_2027"].paid, true);
        assert.equal(r.update.paymentStartDate, dec);
    });

    test("from December 2027 monthly plans are unavailable, but upfront still works", () => {
        const dec = "2027-12-01T08:00:00.000Z";
        for (const [planName, month] of [["sixMonths", "first_payment"], ["tenMonths", "first_payment"], ["sixMonths", "December 2027"]]) {
            const r = plan({ application: app(dec), metadata: meta(month, planName), amount: 1000000, nowIso: dec });
            assert.equal(r.ok, false, `${planName} ${month}`);
            assert.equal(r.reason, "plan_unavailable", `${planName} ${month}`);
            assert.match(r.message, /upfront/i);
        }
        const up = plan({ application: app(dec), metadata: meta("first_payment", "upfront"), amount: 250000, nowIso: dec });
        assert.equal(up.ok, true);
    });

    test("a legacy application keeps its December month (6 months from November 2026)", () => {
        const legacy = approvedApp({ paymentPlan: "sixMonths", paymentStartDate: "2026-11-15T08:00:00.000Z" });
        const r = plan({ application: legacy, metadata: meta("December 2026"), amount: monthly, nowIso: NOW27 });
        assert.equal(r.ok, true);
        assert.equal(r.update["payments.december_2026"].paid, true);
    });
});

describe("scheduledMonthDue (monthly reminders)", () => {
    const july = approvedApp({ enrolmentYear: 2027, paymentPlan: "sixMonths", paymentStartDate: "2027-07-03T08:00:00.000Z" });

    test("10-month plan: an unpaid month in the schedule is due at its instalment count", () => {
        const julyTen = { ...july, paymentPlan: "tenMonths" };
        assert.deepEqual(scheduledMonthDue(julyTen, "august_2027"), { label: "August 2027", instalments: 1, amountCents: 30000 });
        assert.deepEqual(scheduledMonthDue(julyTen, "november_2027"), { label: "November 2027", instalments: 6, amountCents: 180000 });
    });

    test("nothing is due for a paid month, a month outside the schedule, or without a start date", () => {
        assert.equal(scheduledMonthDue({ ...july, payments: { august_2027: { paid: true } } }, "august_2027"), null);
        assert.equal(scheduledMonthDue(july, "december_2027"), null);
        assert.equal(scheduledMonthDue(july, "june_2027"), null);
        assert.equal(scheduledMonthDue({ ...july, paymentStartDate: undefined }, "august_2027"), null);
        assert.equal(scheduledMonthDue({ ...july, paymentPlan: "upfront" }, "august_2027"), null);
    });

    test("no reminder unless the application is approved (e.g. deregistered, rejected, under review)", () => {
        for (const status of ["deregistered", "rejected", "under-review", "submitted", undefined]) {
            assert.equal(scheduledMonthDue({ ...july, status }, "august_2027"), null, String(status));
        }
    });

    test("a legacy application uses its N-months-from-start schedule", () => {
        const legacy = approvedApp({ paymentPlan: "tenMonths", paymentStartDate: "2026-11-15T08:00:00.000Z" });
        assert.deepEqual(scheduledMonthDue(legacy, "august_2027"), { label: "August 2027", instalments: 1, amountCents: 30000 });
    });
});

describe("flexible 6-month plan — balance and bounds", () => {
    // 2 subjects, sixMonths: R2700 total. A January 2027 start pays Jan-Jun.
    const JAN = "2027-01-05T08:00:00.000Z";
    const JULY = "2027-07-03T08:00:00.000Z";
    const six = (overrides = {}) => approvedApp({ enrolmentYear: 2027, paymentPlan: "sixMonths", paymentStartDate: JAN, ...overrides });
    const schedOf = (app) => getScheduledMonthKeys(app.paymentStartDate, "sixMonths", app.enrolmentYear);
    const bounds = (app, key) => flexibleMonthBounds(app, schedOf(app), key);

    test("the minimum monthly payment is R250", () => {
        assert.equal(FLEXIBLE_MINIMUM_CENTS, 25000);
    });

    test("paidTuitionCents sums only months marked paid, in cents", () => {
        assert.equal(paidTuitionCents({}), 0);
        assert.equal(paidTuitionCents({ payments: {} }), 0);
        assert.equal(paidTuitionCents({ payments: {
            january_2027: { paid: true, amount: 366.67 },
            february_2027: { paid: true, amount: 366.67 },
            march_2027: { paid: true, amount: 366.67 }, // 3 x 36667 = 110001, no float drift
            april_2027: { paid: false, amount: 500 },
        } }), 110001);
        // 4.35 * 100 is 434.99999999999994 in floating point: must round to 435.
        assert.equal(paidTuitionCents({ payments: { january_2027: { paid: true, amount: 4.35 } } }), 435);
    });

    test("admin-marked months count; a paid month with no recorded amount counts as R0", () => {
        assert.equal(paidTuitionCents({ payments: {
            january_2027: { paid: true, amount: 300, method: "admin" },
            february_2027: { paid: true },
            march_2027: { paid: true, amount: "abc" },
            april_2027: null,
        } }), 30000);
    });

    test("first month of a fresh plan: R250 to the whole balance, even split suggested", () => {
        assert.deepEqual(bounds(six(), "january_2027"), {
            totalCents: 270000, paidCents: 0, balanceCents: 270000,
            minCents: 25000, maxCents: 270000, suggestedCents: 45000, isLast: false, unpaidMonths: 6,
        });
    });

    test("the suggestion is the balance split over the unpaid months, rounded up to the cent", () => {
        const app = six({ payments: { january_2027: { paid: true, amount: 1000 } } });
        assert.equal(bounds(app, "february_2027").suggestedCents, 34000); // 170000 / 5
        const one = six({ selectedSubjects: ["Mathematics"] }); // R2200 / 6 = 366.666...
        assert.equal(bounds(one, "january_2027").suggestedCents, 36667);
    });

    test("the suggestion never drops below the minimum", () => {
        // R1000 left over 5 months = R200 each, below R250.
        const app = six({ payments: { january_2027: { paid: true, amount: 1700 } } });
        assert.equal(bounds(app, "february_2027").suggestedCents, 25000);
    });

    test("when less than R250 is left, the minimum is the balance", () => {
        const app = six({ payments: { january_2027: { paid: true, amount: 2600 } } });
        const b = bounds(app, "february_2027");
        assert.equal(b.balanceCents, 10000);
        assert.equal(b.minCents, 10000);
        assert.equal(b.maxCents, 10000);
        assert.equal(b.suggestedCents, 10000);
    });

    test("the last scheduled month must clear the balance (June for a January start)", () => {
        const b = bounds(six(), "june_2027");
        assert.equal(b.isLast, true);
        assert.equal(b.minCents, 270000);
        assert.equal(b.maxCents, 270000);
        assert.equal(b.suggestedCents, 270000);
        assert.equal(bounds(six(), "may_2027").isLast, false);
    });

    test("a late joiner's last month is November, and it clears the balance (no fold-in)", () => {
        const app = six({ paymentStartDate: JULY, payments: { july_2027: { paid: true, amount: 450 } } });
        const nov = bounds(app, "november_2027");
        assert.equal(nov.isLast, true);
        assert.equal(nov.minCents, 225000);
        assert.equal(nov.suggestedCents, 225000);
        // 4 unpaid months, Aug-Nov: R2250 / 4.
        assert.equal(bounds(app, "august_2027").suggestedCents, 56250);
        assert.equal(bounds(app, "august_2027").unpaidMonths, 4);
    });

    test("a legacy application's last month is 6 months from its start", () => {
        const legacy = approvedApp({ paymentPlan: "sixMonths", paymentStartDate: "2026-03-10T08:00:00.000Z" });
        assert.equal(bounds(legacy, "august_2026").isLast, true);
        assert.equal(bounds(legacy, "july_2026").isLast, false);
    });

    test("a paid month or one outside the schedule has no bounds", () => {
        const app = six({ payments: { january_2027: { paid: true, amount: 450 } } });
        assert.equal(bounds(app, "january_2027"), null);
        assert.equal(bounds(app, "july_2027"), null);
        assert.equal(bounds(app, "december_2026"), null);
    });

    test("more than 4 subjects is charged as 4", () => {
        const app = six({ selectedSubjects: ["a", "b", "c", "d", "e"] });
        assert.equal(bounds(app, "january_2027").balanceCents, 450000);
    });

    test("nothing left to pay: balance R0, never negative", () => {
        const app = six({ payments: { january_2027: { paid: true, amount: 3000 } } });
        const b = bounds(app, "february_2027");
        assert.equal(b.balanceCents, 0);
        assert.equal(b.minCents, 0);
        assert.equal(b.maxCents, 0);
    });
});

describe("planPaymentUpdate — flexible 6-month plan", () => {
    const JAN = "2027-01-05T08:00:00.000Z";
    const JULY = "2027-07-03T08:00:00.000Z";
    const NOW27 = "2027-02-03T08:00:00.000Z";
    const six = (overrides = {}) => approvedApp({ enrolmentYear: 2027, paymentPlan: "sixMonths", paymentStartDate: JAN, ...overrides });
    const meta = (month, extra = {}) => ({ payment_type: "tuition_fees", payment_plan: "sixMonths", payment_month: month, ...extra });
    const pay = (app, month, amount) => plan({ application: app, metadata: meta(month), amount, nowIso: NOW27 });
    const fiveAt250 = {
        january_2027: { paid: true, amount: 250 }, february_2027: { paid: true, amount: 250 },
        march_2027: { paid: true, amount: 250 }, april_2027: { paid: true, amount: 250 },
        may_2027: { paid: true, amount: 250 },
    };

    test("exactly R250 is accepted and recorded as paid", () => {
        const r = pay(six(), "February 2027", 25000);
        assert.equal(r.ok, true);
        assert.deepEqual(r.update["payments.february_2027"], { amount: 250, paid: true, paidAt: NOW27, reference: REF });
        assert.equal(r.allPaid, false);
        assert.equal(r.update.tuitionAmount, 2700);
        assert.equal(r.update.tuitionPaid, false);
        assert.equal("paymentStatus" in r.update, false);
    });

    test("R249.99 is rejected as below the minimum, with the amounts in the message", () => {
        const r = pay(six(), "February 2027", 24999);
        assert.equal(r.ok, false);
        assert.equal(r.reason, "below_minimum");
        assert.match(r.message, /R249\.99/);
        assert.match(r.message, /R250\.00/);
        assert.match(r.message, /February 2027/);
    });

    test("an amount between the minimum and the balance is accepted (no fixed instalment)", () => {
        const r = pay(six(), "January 2027", 123456);
        assert.equal(r.ok, true);
        assert.equal(r.update["payments.january_2027"].amount, 1234.56);
    });

    test("paying the whole balance in any month finishes the plan", () => {
        const r = pay(six(), "February 2027", 270000);
        assert.equal(r.ok, true);
        assert.equal(r.allPaid, true);
        assert.equal(r.update.paymentStatus, "fully_paid");
        assert.equal(r.update.tuitionPaid, true);
    });

    test("one cent more than the balance is rejected", () => {
        const r = pay(six(), "February 2027", 270001);
        assert.equal(r.ok, false);
        assert.equal(r.reason, "above_balance");
        assert.match(r.message, /R2700\.00/);
        assert.match(r.message, /R2700\.01/);
    });

    test("the balance is the plan total minus what has been paid", () => {
        const app = six({ payments: { january_2027: { paid: true, amount: 2000 } } });
        assert.equal(pay(app, "March 2027", 70001).reason, "above_balance");
        const r = pay(app, "March 2027", 70000);
        assert.equal(r.ok, true);
        assert.equal(r.allPaid, true);
    });

    test("when less than R250 is left, exactly the balance is accepted and less is not", () => {
        const app = six({ payments: { january_2027: { paid: true, amount: 2600 } } });
        assert.equal(pay(app, "February 2027", 9999).reason, "below_minimum");
        const r = pay(app, "February 2027", 10000);
        assert.equal(r.ok, true);
        assert.equal(r.update.paymentStatus, "fully_paid");
    });

    test("the last scheduled month must clear the balance exactly", () => {
        const app = six({ payments: fiveAt250 }); // R1250 paid, R1450 left
        const short = pay(app, "June 2027", 144999);
        assert.equal(short.ok, false);
        assert.equal(short.reason, "last_month_must_clear");
        assert.match(short.message, /June 2027/);
        assert.match(short.message, /R1450\.00/);
        assert.equal(pay(app, "June 2027", 145001).reason, "above_balance");
        const r = pay(app, "June 2027", 145000);
        assert.equal(r.ok, true);
        assert.equal(r.allPaid, true);
        assert.equal(r.update.paymentStatus, "fully_paid");
    });

    test("paying the last month early must still clear the whole balance", () => {
        assert.equal(pay(six(), "June 2027", 100000).reason, "last_month_must_clear");
        assert.equal(pay(six(), "June 2027", 270000).allPaid, true);
    });

    test("a late joiner may pay R300 in July, and November must clear the balance", () => {
        const late = six({ paymentStartDate: JULY });
        const july = plan({ application: late, metadata: meta("July 2027"), amount: 30000, nowIso: JULY });
        assert.equal(july.ok, true);
        const paid = six({ paymentStartDate: JULY, payments: {
            july_2027: { paid: true, amount: 450 }, august_2027: { paid: true, amount: 450 },
            september_2027: { paid: true, amount: 450 }, october_2027: { paid: true, amount: 450 },
        } });
        // R900 left: November pays exactly that (not "2 instalments" on top).
        assert.equal(pay(paid, "November 2027", 89999).reason, "last_month_must_clear");
        const nov = pay(paid, "November 2027", 90000);
        assert.equal(nov.ok, true);
        assert.equal(nov.allPaid, true);
    });

    test("nothing left to pay: another month's payment is rejected as already paid", () => {
        const app = six({ payments: { january_2027: { paid: true, amount: 2700 } } });
        const r = pay(app, "February 2027", 25000);
        assert.equal(r.ok, false);
        assert.equal(r.reason, "already_paid");
    });

    test("month already paid / not in the schedule are checked before the amount", () => {
        const app = six({ payments: { january_2027: { paid: true, amount: 250 } } });
        assert.equal(pay(app, "January 2027", 1).reason, "month_already_paid");
        assert.equal(pay(app, "July 2027", 1).reason, "month_not_in_schedule");
    });

    test("the amount comes from Paystack, never from the metadata", () => {
        const r = plan({ application: six(), metadata: meta("February 2027", { monthly_amount: "2700.00" }),
            amount: 25000, nowIso: NOW27 });
        assert.equal(r.ok, true);
        assert.equal(r.allPaid, false);
        assert.equal(r.update["payments.february_2027"].amount, 250);
        const low = plan({ application: six(), metadata: meta("February 2027", { monthly_amount: "100.00" }),
            amount: 24999, nowIso: NOW27 });
        assert.equal(low.reason, "below_minimum");
    });

    test("first_payment goes to the first unpaid month under the same bounds", () => {
        const app = six({ payments: { january_2027: { paid: true, amount: 250 } } });
        assert.equal(pay(app, "first_payment", 24999).reason, "below_minimum");
        const r = pay(app, "first_payment", 25000);
        assert.equal(r.ok, true);
        assert.equal(r.update["payments.february_2027"].paid, true);
        // Only June left: first_payment is the last month, so it must clear the balance.
        assert.equal(pay(six({ payments: fiveAt250 }), "first_payment", 25000).reason, "last_month_must_clear");
    });

    test("a legacy (pre-2027) 6-month plan is flexible too, at 2027 prices", () => {
        const legacy = approvedApp({ paymentPlan: "sixMonths", paymentStartDate: "2026-03-10T08:00:00.000Z",
            payments: { march_2026: { paid: true, amount: 500 } } });
        assert.equal(pay(legacy, "April 2026", 25000).ok, true);
        assert.equal(pay(legacy, "August 2026", 219999).reason, "last_month_must_clear");
        assert.equal(pay(legacy, "August 2026", 220000).allPaid, true);
    });

    test("more than 4 subjects is charged as 4", () => {
        const app = six({ selectedSubjects: ["a", "b", "c", "d", "e"] });
        assert.equal(pay(app, "February 2027", 450001).reason, "above_balance");
        assert.equal(pay(app, "February 2027", 450000).allPaid, true);
    });
});

describe("scheduledMonthDue and reminderBody — flexible 6-month plan", () => {
    const july = approvedApp({ enrolmentYear: 2027, paymentPlan: "sixMonths", paymentStartDate: "2027-07-03T08:00:00.000Z" });

    test("a middle month is due at the minimum, with the balance", () => {
        assert.deepEqual(scheduledMonthDue(july, "august_2027"), {
            label: "August 2027", instalments: 1, flexible: true, isLast: false,
            minCents: 25000, balanceCents: 270000, amountCents: 25000,
        });
    });

    test("the last month is due at the whole balance", () => {
        const due = scheduledMonthDue(july, "november_2027");
        assert.equal(due.isLast, true);
        assert.equal(due.amountCents, 270000);
    });

    test("nothing is due once the balance is cleared", () => {
        const cleared = { ...july, payments: { july_2027: { paid: true, amount: 2700 } } };
        assert.equal(scheduledMonthDue(cleared, "august_2027"), null);
    });

    test("the 1st-of-month reminder says the payment is due by the 2nd, with the minimum and balance or what clears it", () => {
        const mid = reminderBody("Jane", "August 2027", scheduledMonthDue(july, "august_2027"));
        assert.equal(mid, "Hi Jane, your August 2027 payment is due by the 2nd: at least R250.00 (balance R2700.00).");
        const last = reminderBody("Jane", "November 2027", scheduledMonthDue(july, "november_2027"));
        assert.equal(last, "Hi Jane, your November 2027 payment is due by the 2nd: R2700.00 to clear your balance.");
    });

    test("the 10-month reminder keeps the fixed amount; a missing name says 'there'", () => {
        const ten = { ...july, paymentPlan: "tenMonths" };
        assert.equal(reminderBody(undefined, "August 2027", scheduledMonthDue(ten, "august_2027")),
            "Hi there, your August 2027 instalment of R300.00 is due by the 2nd.");
        assert.equal(reminderBody(undefined, "August 2027", scheduledMonthDue(ten, "august_2027"), "due"),
            "Hi there, your August 2027 instalment of R300.00 is due by the 2nd.");
    });

    test("the 3rd-of-month (grace) reminder says it hasn't been received and the 5th is the last day", () => {
        const ten = { ...july, paymentPlan: "tenMonths" };
        assert.equal(reminderBody("Jane", "August 2027", scheduledMonthDue(ten, "august_2027"), "grace"),
            "Hi Jane, we haven't received your August 2027 instalment of R300.00 yet. " +
            "Please pay by the 5th to avoid being deregistered.");
        assert.equal(reminderBody("Jane", "August 2027", scheduledMonthDue(july, "august_2027"), "grace"),
            "Hi Jane, we haven't received your August 2027 payment yet (at least R250.00, balance R2700.00). " +
            "Please pay by the 5th to avoid being deregistered.");
        assert.equal(reminderBody("Jane", "November 2027", scheduledMonthDue(july, "november_2027"), "grace"),
            "Hi Jane, we haven't received your November 2027 payment yet (R2700.00 to clear your balance). " +
            "Please pay by the 5th to avoid being deregistered.");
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

describe("overdueMonths — payments not made by the 5th (South African time)", () => {
    // 2 subjects, 10 months from January 2027: R300 a month, Jan-Oct.
    const jan = approvedApp({ enrolmentYear: 2027, paymentPlan: "tenMonths", paymentStartDate: "2027-01-02T08:00:00.000Z" });
    const paid = (...keys) => Object.fromEntries(keys.map((k) => [k, { paid: true, amount: 300 }]));
    const janToMar = { ...jan, payments: paid("january_2027", "february_2027", "march_2027") };
    const month = (key, label, dueDate) => ({ key, label, dueDate });

    test("an unpaid month is overdue after the 5th, with the date it was due", () => {
        assert.deepEqual(overdueMonths(janToMar, "2027-04-10T08:00:00.000Z"), [month("april_2027", "April 2027", "2027-04-05")]);
    });

    test("the 5th is still in time until midnight in South Africa (22:00 UTC)", () => {
        assert.deepEqual(overdueMonths(janToMar, "2027-04-05T21:59:59.999Z"), []);
        assert.deepEqual(overdueMonths(janToMar, "2027-04-05T22:00:00.000Z"), [month("april_2027", "April 2027", "2027-04-05")]);
    });

    test("on the 2nd to the 5th the month is due but not overdue", () => {
        assert.deepEqual(overdueMonths(janToMar, "2027-04-02T08:00:00.000Z"), []);
        assert.deepEqual(overdueMonths(janToMar, "2027-04-04T08:00:00.000Z"), []);
    });

    test("several missed months are listed in schedule order; paid and future months are not", () => {
        const onlyFeb = { ...jan, payments: paid("february_2027") };
        assert.deepEqual(overdueMonths(onlyFeb, "2027-04-06T08:00:00.000Z"), [
            month("january_2027", "January 2027", "2027-01-07"), // plan chosen 2 Jan: 5 days to pay
            month("march_2027", "March 2027", "2027-03-05"),
            month("april_2027", "April 2027", "2027-04-05"),
        ]);
    });

    test("an unpaid (paid: false) entry is still overdue", () => {
        const app = { ...janToMar, payments: { ...janToMar.payments, april_2027: { paid: false, amount: 300 } } };
        assert.equal(overdueMonths(app, "2027-04-10T08:00:00.000Z").length, 1);
    });

    test("a late joiner's first month is due 5 days after they chose their plan, if that is after the 5th", () => {
        // Chose the plan on 20 July (SAST): July is due by 25 July.
        const late = { ...jan, paymentStartDate: "2027-07-20T10:00:00.000Z" };
        assert.deepEqual(overdueMonths(late, "2027-07-25T21:59:59.000Z"), []);
        assert.deepEqual(overdueMonths(late, "2027-07-25T22:00:00.000Z"), [month("july_2027", "July 2027", "2027-07-25")]);
        // August is due by the 5th as usual.
        assert.deepEqual(overdueMonths(late, "2027-08-06T08:00:00.000Z"), [
            month("july_2027", "July 2027", "2027-07-25"), month("august_2027", "August 2027", "2027-08-05"),
        ]);
    });

    test("choosing a plan on the 1st or 2nd also gets 5 days (the later date wins)", () => {
        const first = { ...jan, paymentStartDate: "2027-03-01T08:00:00.000Z" };
        assert.deepEqual(overdueMonths(first, "2027-03-06T08:00:00.000Z"), []);
        assert.deepEqual(overdueMonths(first, "2027-03-07T08:00:00.000Z"), [month("march_2027", "March 2027", "2027-03-06")]);
    });

    test("the plan start day is taken in South African time (23:30 UTC on 30 June is 1 July)", () => {
        const app = { ...jan, paymentStartDate: "2027-06-30T23:30:00.000Z" };
        assert.deepEqual(overdueMonths(app, "2027-07-07T08:00:00.000Z"), [month("july_2027", "July 2027", "2027-07-06")]);
    });

    test("a plan chosen in December 2026 starts in January 2027, due by 5 January", () => {
        const dec = { ...jan, paymentStartDate: "2026-12-08T08:00:00.000Z" };
        assert.deepEqual(overdueMonths(dec, "2027-01-05T08:00:00.000Z"), []);
        assert.deepEqual(overdueMonths(dec, "2027-01-06T08:00:00.000Z"), [month("january_2027", "January 2027", "2027-01-05")]);
    });

    test("6-month plan: a month with any payment counts as paid; nothing is overdue once the balance is cleared", () => {
        const six = { ...jan, paymentPlan: "sixMonths", payments: { january_2027: { paid: true, amount: 250 } } };
        assert.deepEqual(overdueMonths(six, "2027-02-06T08:00:00.000Z"), [month("february_2027", "February 2027", "2027-02-05")]);
        const cleared = { ...six, payments: { january_2027: { paid: true, amount: 2700 } } };
        assert.deepEqual(overdueMonths(cleared, "2027-05-06T08:00:00.000Z"), []);
    });

    test("a legacy (pre-2027) application uses its N-months-from-start schedule", () => {
        const legacy = approvedApp({ paymentPlan: "tenMonths", paymentStartDate: "2026-11-15T08:00:00.000Z" });
        assert.deepEqual(overdueMonths(legacy, "2027-01-06T08:00:00.000Z"), [
            month("november_2026", "November 2026", "2026-11-20"), month("december_2026", "December 2026", "2026-12-05"),
            month("january_2027", "January 2027", "2027-01-05"),
        ]);
    });

    test("nothing is overdue when not approved, upfront, no plan started, or fully paid", () => {
        const now = "2027-06-10T08:00:00.000Z";
        for (const status of ["deregistered", "rejected", "under-review", "submitted", undefined]) {
            assert.deepEqual(overdueMonths({ ...jan, status }, now), [], String(status));
        }
        assert.deepEqual(overdueMonths({ ...jan, paymentPlan: "upfront" }, now), []);
        assert.deepEqual(overdueMonths({ ...jan, paymentPlan: undefined }, now), []);
        assert.deepEqual(overdueMonths({ ...jan, paymentStartDate: undefined }, now), []);
        assert.deepEqual(overdueMonths({ ...jan, paymentStatus: "fully_paid" }, now), []);
        assert.deepEqual(overdueMonths({ ...jan, tuitionPaid: true }, now), []);
        assert.deepEqual(overdueMonths(null, now), []);
    });

    test("an unreadable time or start date flags nothing rather than everything", () => {
        assert.deepEqual(overdueMonths(janToMar, "not a date"), []);
        assert.deepEqual(overdueMonths({ ...jan, paymentStartDate: "garbage" }, "2027-06-10T08:00:00.000Z"), []);
    });
});
