// Pure payment rules for verifyPaystackPayment: no Firebase, no network, so
// every decision here is unit-tested in test/paymentRules.test.js.
//
// The server is the source of truth for what a payment is worth and what it
// changes on the application. Never trust amounts, subject counts or statuses
// sent by the browser: the price is worked out here from the student's own
// application document.

// Amounts in cents (what Paystack reports). Keep in sync by hand with
// FEE_STRUCTURE in applicationScripts/payments.js and dashboard.js,
// calculateSubjectFees in applicationScripts/main.js (cents), and
// FEE_STRUCTURE in scripts/admin.js (rands). See CLAUDE.md "Things that must
// stay in sync".
const FEES_CENTS = {
    application: 20000,
    subjects: {
        1: { upfront: 140000, sixMonths: 160000, tenMonths: 200000 },
        2: { upfront: 210000, sixMonths: 230000, tenMonths: 250000 },
        3: { upfront: 330000, sixMonths: 360000, tenMonths: 380000 },
        4: { upfront: 410000, sixMonths: 430000, tenMonths: 450000 },
    },
};

const PLANS = ["upfront", "sixMonths", "tenMonths"];
const PLAN_MONTHS = { sixMonths: 6, tenMonths: 10 };
const PRE_SUBMISSION_STATUSES = [undefined, null, "", "application_pending", "initiated"];
const TIME_ZONE = "Africa/Johannesburg";

const MESSAGES = {
    currency_mismatch: "The payment was not made in South African Rand.",
    application_not_found: "We couldn't find your application to apply this payment to.",
    unknown_payment_type: "This payment isn't linked to a known fee.",
    amount_mismatch: "The amount paid is less than the amount due.",
    already_paid: "This fee has already been paid.",
    invalid_plan: "This payment isn't linked to a valid payment plan.",
    no_subjects: "Your application has no subjects selected.",
    not_approved: "Your application must be approved before tuition can be paid.",
    plan_mismatch: "This payment doesn't match the payment plan you started with.",
    month_not_in_schedule: "This month isn't part of your payment schedule.",
    month_already_paid: "This month has already been paid.",
};

function reject(reason) {
    return { ok: false, reason, message: MESSAGES[reason] };
}

// "July 2025" -> "july_2025". Must match the client's
// toLocaleString('en-US', { month: 'long', year: 'numeric' }) labels.
function monthLabelToKey(label) {
    return String(label).trim().toLowerCase().replace(/ /g, "_");
}

// Month keys for a plan, starting from the month paymentStartDate falls in
// *in South Africa*: the server runs in UTC, and near midnight at a month's
// end UTC is still in the previous month while the student's screen is not.
function getScheduledMonthKeys(paymentStartDate, paymentPlan) {
    const count = PLAN_MONTHS[paymentPlan] || 10;
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: TIME_ZONE, year: "numeric", month: "numeric" })
        .formatToParts(new Date(paymentStartDate));
    const year = Number(parts.find((p) => p.type === "year").value);
    const month = Number(parts.find((p) => p.type === "month").value) - 1;
    const keys = [];
    for (let i = 0; i < count; i++) {
        const d = new Date(Date.UTC(year, month + i, 1));
        keys.push(monthLabelToKey(d.toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })));
    }
    return keys;
}

// Same clamp as the client: more than 4 subjects is charged as 4.
function clampSubjectCount(count) {
    return Math.min(Math.max(count, 1), 4);
}

function subjectTotalCents(subjectCount, paymentPlan) {
    return FEES_CENTS.subjects[clampSubjectCount(subjectCount)][paymentPlan];
}

function monthlyInstalmentCents(subjectCount, paymentPlan) {
    return Math.ceil(subjectTotalCents(subjectCount, paymentPlan) / PLAN_MONTHS[paymentPlan]);
}

function subjectCountOf(application) {
    return Array.isArray(application.selectedSubjects) ? application.selectedSubjects.length : 0;
}

function hasStartedInstalments(application) {
    const payments = application.payments || {};
    return Object.values(payments).some((p) => p && p.paid === true) || Boolean(application.lastPaymentDate);
}

/**
 * Decides what a verified, successful Paystack transaction changes on the
 * student's application.
 *
 * @param {object} args
 * @param {object|null} args.application  current applications/{uid} data (null if missing)
 * @param {object} args.metadata           the transaction's metadata (set by our client)
 * @param {{amount:number,currency:string}} args.paystack  amount in cents, as Paystack reports it
 * @param {string} args.reference          Paystack reference
 * @param {string} args.nowIso             current time, ISO string
 * @return {{ok:true, update:object, allPaid:boolean}|{ok:false, reason:string, message:string}}
 *   `update` is a Firestore update object (dotted keys allowed); timestamps
 *   such as updatedAt are added by the caller.
 */
function planPaymentUpdate({ application, metadata, paystack, reference, nowIso }) {
    if (paystack.currency !== "ZAR") return reject("currency_mismatch");
    if (!application) return reject("application_not_found");

    const paid = paystack.amount;
    const type = metadata && metadata.payment_type;

    if (type === "application_fee") {
        if (application.paymentStatus === "application_paid" || application.paymentStatus === "fully_paid") {
            return reject("already_paid");
        }
        if (paid < FEES_CENTS.application) return reject("amount_mismatch");
        const update = { paymentStatus: "application_paid" };
        if (PRE_SUBMISSION_STATUSES.includes(application.status)) update.status = "submitted";
        return { ok: true, update, allPaid: false };
    }

    if (type !== "subject_fees" && type !== "tuition_fees") return reject("unknown_payment_type");

    const paymentPlan = metadata.payment_plan;
    if (!PLANS.includes(paymentPlan)) return reject("invalid_plan");
    const subjectCount = subjectCountOf(application);
    if (subjectCount === 0) return reject("no_subjects");
    if (application.paymentStatus === "fully_paid") return reject("already_paid");

    if (type === "subject_fees") {
        if (paid < subjectTotalCents(subjectCount, paymentPlan)) return reject("amount_mismatch");
        return { ok: true, update: { paymentStatus: "fully_paid" }, allPaid: true };
    }

    // tuition_fees
    if (application.status !== "approved") return reject("not_approved");
    const totalCents = subjectTotalCents(subjectCount, paymentPlan);

    if (paymentPlan === "upfront") {
        if (paid < totalCents) return reject("amount_mismatch");
        const update = {
            paymentPlan,
            tuitionAmount: totalCents / 100,
            tuitionPaid: true,
            paymentStatus: "fully_paid",
            lastPaymentDate: nowIso,
        };
        if (!application.paymentStartDate) update.paymentStartDate = nowIso;
        return { ok: true, update, allPaid: true };
    }

    if (hasStartedInstalments(application) && application.paymentPlan && application.paymentPlan !== paymentPlan) {
        return reject("plan_mismatch");
    }
    if (paid < monthlyInstalmentCents(subjectCount, paymentPlan)) return reject("amount_mismatch");

    const isFirstPayment = metadata.payment_month === "first_payment";
    // A specific month only exists relative to a saved start date; for the
    // first payment the start date may not be saved yet, so it starts now.
    if (!isFirstPayment && !application.paymentStartDate) return reject("month_not_in_schedule");
    const startDate = application.paymentStartDate || nowIso;
    const schedule = getScheduledMonthKeys(startDate, paymentPlan);
    const payments = application.payments || {};
    const isPaid = (key) => payments[key] && payments[key].paid === true;

    let monthKey;
    if (isFirstPayment) {
        monthKey = schedule.find((key) => !isPaid(key));
        if (!monthKey) return reject("month_already_paid");
    } else {
        monthKey = monthLabelToKey(metadata.payment_month || "");
        if (!schedule.includes(monthKey)) return reject("month_not_in_schedule");
        if (isPaid(monthKey)) return reject("month_already_paid");
    }

    const allPaid = schedule.every((key) => key === monthKey || isPaid(key));
    const update = {
        paymentPlan,
        tuitionAmount: totalCents / 100,
        tuitionPaid: allPaid,
        [`payments.${monthKey}`]: { amount: paid / 100, paid: true, paidAt: nowIso, reference },
        lastPaymentDate: nowIso,
    };
    if (!application.paymentStartDate) update.paymentStartDate = startDate;
    if (allPaid) update.paymentStatus = "fully_paid";
    return { ok: true, update, allPaid };
}

// Paystack returns the metadata our client attached; accept it as an object
// or a JSON string, and treat anything unreadable as empty.
function parseMetadata(metadata) {
    if (typeof metadata === "string") {
        try {
            return JSON.parse(metadata) || {};
        } catch (e) {
            return {};
        }
    }
    return metadata || {};
}

// Every payment our client starts carries application_id = the student's uid.
// One without it (or with someone else's) must not be credited to this account.
function paymentBelongsTo(metadata, userId) {
    return Boolean(userId) && metadata.application_id === userId;
}

// What verifyPaystackPayment returns for a reference it has already processed.
// A rejected payment stays rejected on retry instead of turning into a success.
function cachedVerificationResult(verification) {
    if (verification.outcome === "rejected") {
        return { success: false, rejected: true, cached: true, reason: verification.reason, message: verification.message };
    }
    return { success: true, cached: true, allPaid: verification.allPaid === true, message: "Payment already verified and recorded" };
}

module.exports = {
    parseMetadata,
    paymentBelongsTo,
    cachedVerificationResult,
    FEES_CENTS,
    PLAN_MONTHS,
    monthLabelToKey,
    getScheduledMonthKeys,
    subjectTotalCents,
    monthlyInstalmentCents,
    planPaymentUpdate,
};
