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

describe("planPaymentUpdate — tuition, 2027 instalments (January to November)", () => {
    // 2 subjects, sixMonths: 270000 total -> 45000 per month; tenMonths: 30000.
    const monthly = 45000;
    const app = (start, overrides = {}) => approvedApp({ enrolmentYear: 2027, paymentPlan: "sixMonths", paymentStartDate: start, ...overrides });
    const meta = (month, planName = "sixMonths") => ({ payment_type: "tuition_fees", payment_plan: planName, payment_month: month });
    const JULY = "2027-07-03T08:00:00.000Z";
    const NOW27 = "2027-08-01T08:00:00.000Z";

    test("November on a Jul-Nov plan costs 2 instalments: 1 is rejected", () => {
        const r = plan({ application: app(JULY), metadata: meta("November 2027"), amount: monthly, nowIso: NOW27 });
        assert.equal(r.ok, false);
        assert.equal(r.reason, "amount_mismatch");
        const short = plan({ application: app(JULY), metadata: meta("November 2027"),
            amount: 2 * monthly - 1, nowIso: NOW27 });
        assert.equal(short.reason, "amount_mismatch", "one cent short of 2 instalments");
    });

    test("November on a Jul-Nov plan, paid with 2 instalments, is recorded", () => {
        const r = plan({ application: app(JULY), metadata: meta("November 2027"), amount: 2 * monthly, nowIso: NOW27 });
        assert.equal(r.ok, true);
        assert.deepEqual(r.update["payments.november_2027"], { amount: 900, paid: true, paidAt: NOW27, reference: REF });
        assert.equal(r.allPaid, false, "paying November first does not finish the plan");
        assert.equal("paymentStatus" in r.update, false);
    });

    test("the last of the Jul-Nov months marks the student fully paid", () => {
        const payments = {
            july_2027: { paid: true }, august_2027: { paid: true }, september_2027: { paid: true }, october_2027: { paid: true },
        };
        const r = plan({ application: app(JULY, { payments }), metadata: meta("November 2027"), amount: 2 * monthly, nowIso: NOW27 });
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

    test("an unpaid month in the schedule is due at its instalment count", () => {
        assert.deepEqual(scheduledMonthDue(july, "august_2027"), { label: "August 2027", instalments: 1, amountCents: 45000 });
        assert.deepEqual(scheduledMonthDue(july, "november_2027"), { label: "November 2027", instalments: 2, amountCents: 90000 });
    });

    test("nothing is due for a paid month, a month outside the schedule, or without a start date", () => {
        assert.equal(scheduledMonthDue({ ...july, payments: { august_2027: { paid: true } } }, "august_2027"), null);
        assert.equal(scheduledMonthDue(july, "december_2027"), null);
        assert.equal(scheduledMonthDue(july, "june_2027"), null);
        assert.equal(scheduledMonthDue({ ...july, paymentStartDate: undefined }, "august_2027"), null);
        assert.equal(scheduledMonthDue({ ...july, paymentPlan: "upfront" }, "august_2027"), null);
    });

    test("a legacy application uses its N-months-from-start schedule", () => {
        const legacy = approvedApp({ paymentPlan: "tenMonths", paymentStartDate: "2026-11-15T08:00:00.000Z" });
        assert.deepEqual(scheduledMonthDue(legacy, "august_2027"), { label: "August 2027", instalments: 1, amountCents: 30000 });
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
