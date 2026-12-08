// FEES-2027 phase 5b: deregistration, R150 re-registration and waived months.
// Run with: cd functions && npm test
const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const {
    planPaymentUpdate,
    scheduledMonthDue,
    flexibleMonthBounds,
    getScheduledMonthKeys,
    overdueMonths,
    planTotalCents,
    waivedMonthsOnReregistration,
} = require("../paymentRules");

const REF = "REF_REREG";
const FOUR = ["Mathematics", "Physical Sciences", "Life Sciences", "Accounting"];

function app(overrides = {}) {
    return {
        status: "deregistered",
        paymentStatus: "application_paid",
        enrolmentYear: 2027,
        selectedSubjects: FOUR,
        paymentPlan: "tenMonths",
        paymentStartDate: "2027-01-03T08:00:00.000Z",
        payments: {
            january_2027: { paid: true, amount: 480 },
            february_2027: { paid: true, amount: 480 },
        },
        ...overrides,
    };
}

function plan(application, { amount = 15000, nowIso = "2027-05-20T08:00:00.000Z", metadata } = {}) {
    return planPaymentUpdate({
        application,
        metadata: metadata || { payment_type: "reregistration_fee", application_id: "uid" },
        paystack: { amount, currency: "ZAR" },
        reference: REF,
        nowIso,
    });
}

function tuition(application, month, amount, nowIso = "2027-05-20T08:00:00.000Z") {
    return plan(application, {
        amount, nowIso,
        metadata: { payment_type: "tuition_fees", payment_plan: application.paymentPlan, payment_month: month },
    });
}

describe("planPaymentUpdate — re-registration fee", () => {
    test("R150 from a deregistered learner approves them again and records the payment", () => {
        const result = plan(app());
        assert.equal(result.ok, true);
        assert.equal(result.allPaid, false);
        assert.equal(result.update.status, "approved");
        assert.deepEqual(result.update.lastReregistration,
            { amount: 150, reference: REF, paidAt: "2027-05-20T08:00:00.000Z" });
        // Payment records and the plan are kept.
        assert.equal(result.update.payments, undefined);
        assert.equal(result.update.paymentStatus, undefined);
        assert.equal(result.update.paymentPlan, undefined);
    });

    test("waives the unpaid months before the re-registration month, not that month itself", () => {
        assert.deepEqual(plan(app()).update.waivedMonths, ["march_2027", "april_2027"]);
    });

    test("a paid month is never waived, even one in the middle", () => {
        const a = app({ payments: { ...app().payments, april_2027: { paid: true, amount: 480 } } });
        assert.deepEqual(plan(a).update.waivedMonths, ["march_2027"]);
    });

    test("the re-registration month is taken in South African time", () => {
        // 22:30 UTC on 30 April is already 1 May in South Africa: April is waived.
        assert.deepEqual(plan(app(), { nowIso: "2027-04-30T22:30:00.000Z" }).update.waivedMonths,
            ["march_2027", "april_2027"]);
        assert.deepEqual(plan(app(), { nowIso: "2027-04-30T21:30:00.000Z" }).update.waivedMonths, ["march_2027"]);
    });

    test("a second re-registration adds to the months already waived", () => {
        const a = app({ waivedMonths: ["march_2027", "april_2027"],
            payments: { ...app().payments, may_2027: { paid: true, amount: 480 } } });
        assert.deepEqual(plan(a, { nowIso: "2027-08-10T08:00:00.000Z" }).update.waivedMonths,
            ["march_2027", "april_2027", "june_2027", "july_2027"]);
    });

    test("nothing is waived without a started monthly plan, or before the plan's first month", () => {
        assert.deepEqual(plan(app({ paymentPlan: "upfront" })).update.waivedMonths, []);
        assert.deepEqual(plan(app({ paymentPlan: undefined, paymentStartDate: undefined, payments: {} })).update.waivedMonths, []);
        assert.deepEqual(plan(app({ paymentStartDate: undefined })).update.waivedMonths, []);
        assert.deepEqual(plan(app({ payments: {} }), { nowIso: "2027-01-20T08:00:00.000Z" }).update.waivedMonths, []);
    });

    test("costs R150 for new and returning learners alike, with no student card", () => {
        assert.equal(plan(app({ previousEnrolmentYear: 2026 })).ok, true);
        const short = plan(app(), { amount: 14999 });
        assert.equal(short.ok, false);
        assert.equal(short.reason, "amount_mismatch");
        // Paying more is accepted and recorded as paid.
        assert.equal(plan(app(), { amount: 20000 }).update.lastReregistration.amount, 200);
    });

    test("is rejected for anyone who isn't deregistered (for manual review)", () => {
        for (const status of ["approved", "submitted", "under-review", "rejected", "initiated", undefined]) {
            const result = plan(app({ status }));
            assert.equal(result.ok, false, String(status));
            assert.equal(result.reason, "not_deregistered");
            assert.match(result.message, /deregistered/);
        }
    });

    test("still needs ZAR and an application", () => {
        assert.equal(planPaymentUpdate({ application: app(), metadata: { payment_type: "reregistration_fee" },
            paystack: { amount: 15000, currency: "USD" }, reference: REF, nowIso: "2027-05-20T08:00:00.000Z" }).reason,
        "currency_mismatch");
        assert.equal(plan(null).reason, "application_not_found");
    });

    test("tuition is still refused while deregistered", () => {
        assert.equal(tuition(app(), "May 2027", 48000).reason, "not_approved");
    });
});

// After re-registering: approved, March and April waived.
function reregistered(overrides = {}) {
    return app({
        status: "approved",
        waivedMonths: ["march_2027", "april_2027"],
        lastReregistration: { amount: 150, reference: "R", paidAt: "2027-05-20T08:00:00.000Z" },
        ...overrides,
    });
}

describe("waived months — 10-month plan", () => {
    test("a waived month can't be paid", () => {
        const result = tuition(reregistered(), "March 2027", 48000);
        assert.equal(result.ok, false);
        assert.equal(result.reason, "month_waived");
    });

    test("first_payment skips waived months", () => {
        const result = tuition(reregistered(), "first_payment", 48000);
        assert.equal(result.ok, true);
        assert.ok(result.update["payments.may_2027"]);
    });

    test("the plan total drops by the waived instalments", () => {
        assert.equal(planTotalCents(reregistered(), "tenMonths"), 480000 - 2 * 48000);
        assert.equal(tuition(reregistered(), "May 2027", 48000).update.tuitionAmount, 3840);
        assert.equal(planTotalCents(app({ status: "approved" }), "tenMonths"), 480000);
    });

    test("paying every month that isn't waived pays the plan off", () => {
        const payments = { ...app().payments };
        for (const m of ["may", "june", "july", "august", "september"]) payments[`${m}_2027`] = { paid: true, amount: 480 };
        const result = tuition(reregistered({ payments }), "October 2027", 48000, "2027-10-02T08:00:00.000Z");
        assert.equal(result.ok, true);
        assert.equal(result.allPaid, true);
        assert.equal(result.update.paymentStatus, "fully_paid");
    });

    test("waived months get no reminder and are never overdue", () => {
        assert.equal(scheduledMonthDue(reregistered(), "march_2027"), null);
        assert.ok(scheduledMonthDue(reregistered(), "may_2027"));
        const late = overdueMonths(reregistered(), "2027-07-10T08:00:00.000Z").map((m) => m.key);
        assert.deepEqual(late, ["may_2027", "june_2027", "july_2027"]);
    });

    test("waivedMonths that aren't a list of this schedule's keys change nothing", () => {
        for (const waivedMonths of ["march_2027", null, 7, [5, null], ["december_2030"]]) {
            const a = reregistered({ waivedMonths });
            assert.equal(planTotalCents(a, "tenMonths"), 480000, JSON.stringify(waivedMonths));
            assert.equal(tuition(a, "March 2027", 48000).ok, true, JSON.stringify(waivedMonths));
        }
    });
});

describe("waived months — flexible 6-month plan (fixed share per waived month)", () => {
    // 4 subjects R4500, R750 a month even share. Paid R250 Jan + R250 Feb, March and April waived.
    const six = (overrides = {}) => reregistered({
        paymentPlan: "sixMonths",
        payments: { january_2027: { paid: true, amount: 250 }, february_2027: { paid: true, amount: 250 } },
        ...overrides,
    });
    const schedule = getScheduledMonthKeys("2027-01-03T08:00:00.000Z", "sixMonths", 2027);

    test("the total drops by R750 per waived month: R3000, balance R2500 over May and June", () => {
        assert.equal(planTotalCents(six(), "sixMonths"), 300000);
        const may = flexibleMonthBounds(six(), schedule, "may_2027");
        assert.equal(may.totalCents, 300000);
        assert.equal(may.balanceCents, 250000);
        assert.equal(may.unpaidMonths, 2);
        assert.equal(may.suggestedCents, 125000);
        assert.equal(may.isLast, false);
        assert.equal(flexibleMonthBounds(six(), schedule, "june_2027").isLast, true);
        assert.equal(flexibleMonthBounds(six(), schedule, "march_2027"), null);
    });

    test("the last month that isn't waived clears the balance; a waived month can't be paid", () => {
        assert.equal(tuition(six(), "April 2027", 25000).reason, "month_waived");
        const paidMay = six({ payments: { ...six().payments, may_2027: { paid: true, amount: 1250 } } });
        assert.equal(tuition(paidMay, "June 2027", 120000).reason, "last_month_must_clear");
        const cleared = tuition(paidMay, "June 2027", 125000);
        assert.equal(cleared.ok, true);
        assert.equal(cleared.allPaid, true);
        assert.equal(cleared.update.tuitionAmount, 3000);
    });

    test("the total never drops below what is already paid", () => {
        const a = six({ payments: { january_2027: { paid: true, amount: 4000 } },
            waivedMonths: ["february_2027", "march_2027", "april_2027", "may_2027"] });
        assert.equal(planTotalCents(a, "sixMonths"), 400000);
        assert.equal(flexibleMonthBounds(a, schedule, "june_2027").balanceCents, 0);
        assert.deepEqual(overdueMonths(a, "2027-07-10T08:00:00.000Z"), []);
        assert.equal(scheduledMonthDue(a, "june_2027"), null);
    });

    test("waived months get no reminder and are never overdue", () => {
        assert.equal(scheduledMonthDue(six(), "april_2027"), null);
        assert.equal(scheduledMonthDue(six(), "may_2027").balanceCents, 250000);
        assert.deepEqual(overdueMonths(six(), "2027-06-10T08:00:00.000Z").map((m) => m.key), ["may_2027", "june_2027"]);
    });
});

describe("overdue grace after re-registering", () => {
    test("the re-registration month is due 5 days after the R150 was paid", () => {
        assert.deepEqual(overdueMonths(reregistered(), "2027-05-25T21:59:00.000Z"), []);
        assert.deepEqual(overdueMonths(reregistered(), "2027-05-25T22:00:00.000Z"),
            [{ key: "may_2027", label: "May 2027", dueDate: "2027-05-25" }]);
    });

    test("re-registering before the 5th keeps the 5th unless 5 days later is later", () => {
        const early = reregistered({ lastReregistration: { paidAt: "2027-05-01T08:00:00.000Z" } });
        assert.equal(overdueMonths(early, "2027-05-07T08:00:00.000Z")[0].dueDate, "2027-05-06");
        const later = reregistered({ lastReregistration: { paidAt: "2027-04-20T08:00:00.000Z" } });
        assert.equal(overdueMonths(later, "2027-05-07T08:00:00.000Z")[0].dueDate, "2027-05-05");
    });

    test("an unreadable re-registration date gives no extra days", () => {
        const odd = reregistered({ lastReregistration: { paidAt: "garbage" } });
        assert.equal(overdueMonths(odd, "2027-05-07T08:00:00.000Z")[0].dueDate, "2027-05-05");
        const none = reregistered({ lastReregistration: null });
        assert.equal(overdueMonths(none, "2027-05-07T08:00:00.000Z")[0].dueDate, "2027-05-05");
    });
});

describe("waivedMonthsOnReregistration", () => {
    test("lists unpaid, not-yet-waived scheduled months before the given month", () => {
        assert.deepEqual(waivedMonthsOnReregistration(app(), "2027-05-20T08:00:00.000Z"), ["march_2027", "april_2027"]);
        assert.deepEqual(waivedMonthsOnReregistration(app({ waivedMonths: ["march_2027"] }), "2027-05-20T08:00:00.000Z"),
            ["april_2027"]);
        assert.deepEqual(waivedMonthsOnReregistration(app(), "not a date"), []);
        assert.deepEqual(waivedMonthsOnReregistration(null, "2027-05-20T08:00:00.000Z"), []);
    });

    test("a legacy plan's months are waived the same way", () => {
        const legacy = app({ enrolmentYear: undefined, paymentStartDate: "2026-11-10T08:00:00.000Z",
            payments: { november_2026: { paid: true, amount: 480 } } });
        assert.deepEqual(waivedMonthsOnReregistration(legacy, "2027-02-10T08:00:00.000Z"),
            ["december_2026", "january_2027"]);
    });
});
