// Pure payment rules for verifyPaystackPayment: no Firebase, no network, so
// every decision here is unit-tested in test/paymentRules.test.js.
//
// The server is the source of truth for what a payment is worth and what it
// changes on the application. Never trust amounts, subject counts or statuses
// sent by the browser: the price is worked out here from the student's own
// application document.

// Amounts in cents (what Paystack reports), from AMSA's 2027 fee invoice.
// The browser's copy is applicationScripts/feeRules.js; test/feeParity.test.js
// fails if the two disagree. See CLAUDE.md "Things that must stay in sync".
const FEES_CENTS = {
    registration: {
        new: 20000, // first-time learners...
        studentCard: 5000, // ...also pay R50 for their AMSA app student card
        returning: 15000,
        reregistration: 15000, // after being deregistered for non-payment
    },
    subjects: {
        1: { upfront: 200000, sixMonths: 220000, tenMonths: 250000 },
        2: { upfront: 250000, sixMonths: 270000, tenMonths: 300000 },
        3: { upfront: 360000, sixMonths: 380000, tenMonths: 430000 },
        4: { upfront: 430000, sixMonths: 450000, tenMonths: 480000 },
    },
};

// The 6-month plan is flexible: each scheduled month takes any amount from
// min(R250, balance) up to the balance, and the last month clears it.
const FLEXIBLE_MINIMUM_CENTS = 25000;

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
    plan_unavailable: "Monthly payment plans aren't available from December. Please pay upfront.",
    below_minimum: "The amount paid is less than this month's minimum payment.",
    above_balance: "The amount paid is more than your remaining balance.",
    last_month_must_clear: "The last month of your plan must clear your remaining balance.",
    month_waived: "This month was waived when you re-registered, so there is nothing to pay for it.",
    not_deregistered: "The re-registration fee is only for learners who have been deregistered.",
};

function reject(reason, message) {
    return { ok: false, reason, message: message || MESSAGES[reason] };
}

// 250000 -> "R2500.00" (same format as formatRands in feeRules.js)
function formatRands(cents) {
    return `R${(cents / 100).toFixed(2)}`;
}

// "July 2025" -> "july_2025". Must match the client's
// toLocaleString('en-US', { month: 'long', year: 'numeric' }) labels.
function monthLabelToKey(label) {
    return String(label).trim().toLowerCase().replace(/ /g, "_");
}

// The academic year new applications enrol for. Applications without
// enrolmentYear are legacy (pre-2027). Kept in step with ENROLMENT_YEAR in
// applicationScripts/feeRules.js and currentEnrolmentYear() in firestore.rules
// (test/feeParity.test.js checks both).
const ENROLMENT_YEAR = 2027;
const LAST_MONTH_INDEX = 10; // November: the academy closes for the year

function monthEntry(year, monthIndex, instalments) {
    const d = new Date(Date.UTC(year, monthIndex, 1));
    const label = d.toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
    return { key: monthLabelToKey(label), label, instalments };
}

/**
 * The months a 6- or 10-month plan is paid in, as [{key, label, instalments}].
 * The start month is the month paymentStartDate falls in *in South Africa*:
 * the server runs in UTC, and near midnight at a month's end UTC is still in
 * the previous month while the student's screen is not.
 *
 * - Legacy applications (no whole-number enrolmentYear): N months from the
 *   start month, one instalment each.
 * - Enrolment-year applications: the plan starts in January of that year at
 *   the earliest and the academy closes in November, so instalments that
 *   would fall after November are all added to November's payment. A start
 *   after November leaves no monthly schedule (upfront only).
 */
function getScheduledMonthKeys(paymentStartDate, paymentPlan, enrolmentYear) {
    const count = PLAN_MONTHS[paymentPlan];
    if (!count) return [];
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: TIME_ZONE, year: "numeric", month: "numeric" })
        .formatToParts(new Date(paymentStartDate));
    const year = Number(parts.find((p) => p.type === "year").value);
    const month = Number(parts.find((p) => p.type === "month").value) - 1;

    if (!Number.isInteger(enrolmentYear)) {
        const months = [];
        for (let i = 0; i < count; i++) months.push(monthEntry(year, month + i, 1));
        return months;
    }

    // Months counted from January of the enrolment year.
    const first = Math.max((year - enrolmentYear) * 12 + month, 0);
    const last = Math.min(first + count - 1, LAST_MONTH_INDEX);
    const months = [];
    for (let m = first; m <= last; m++) months.push(monthEntry(enrolmentYear, m, 1));
    if (months.length > 0) months[months.length - 1].instalments += count - months.length;
    return months;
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

// What the application (registration) fee costs this learner. A returning
// learner -- one startReEnrolment gave a whole-number previousEnrolmentYear
// (server-owned, see enrolmentRules.js; a real year, so 0 or "2026" don't count) -- pays R150 and no student card
// (they already have one); everyone else pays R200 + the R50 card.
// Twin of registrationBreakdownCents in applicationScripts/feeRules.js.
function registrationBreakdownCents(application) {
    const previous = application && application.previousEnrolmentYear;
    if (Number.isInteger(previous) && previous >= 2000) {
        const registration = FEES_CENTS.registration.returning;
        return { type: "returning", registration, studentCard: 0, total: registration };
    }
    const { new: registration, studentCard } = FEES_CENTS.registration;
    return { type: "new", registration, studentCard, total: registration + studentCard };
}

function registrationDueCents(application) {
    return registrationBreakdownCents(application).total;
}

function subjectCountOf(application) {
    return Array.isArray(application.selectedSubjects) ? application.selectedSubjects.length : 0;
}

// What the student has paid towards tuition so far, in cents: every month
// marked paid (by Paystack or an admin). A paid month with no numeric amount
// counts as R0 — we can't credit money we have no record of.
function paidTuitionCents(application) {
    const payments = (application && application.payments) || {};
    let total = 0;
    for (const p of Object.values(payments)) {
        if (p && p.paid === true && typeof p.amount === "number" && Number.isFinite(p.amount)) {
            total += Math.round(p.amount * 100);
        }
    }
    return total;
}

// The months of `schedule` waived when the learner re-registered (server-owned
// waivedMonths, written by the reregistration_fee payment), as a Set of keys.
// Anything that isn't a list of this schedule's month keys waives nothing.
function waivedKeySet(application, schedule) {
    const list = application && application.waivedMonths;
    if (!Array.isArray(list)) return new Set();
    const keys = new Set(schedule.map((m) => m.key));
    return new Set(list.filter((k) => typeof k === "string" && keys.has(k)));
}

// What a 6- or 10-month plan costs this learner, in cents, for `schedule`:
// the plan's price, less one even instalment (monthlyInstalmentCents) per
// waived instalment (owner, 2026-12-08: "forget about owed months"), but
// never less than what's already been paid.
function planTotalForSchedule(application, paymentPlan, schedule) {
    const total = subjectTotalCents(subjectCountOf(application || {}), paymentPlan);
    const waived = waivedKeySet(application, schedule);
    if (waived.size === 0) return total;
    const instalment = monthlyInstalmentCents(subjectCountOf(application || {}), paymentPlan);
    let off = 0;
    for (const m of schedule) if (waived.has(m.key)) off += m.instalments * instalment;
    return Math.max(total - off, paidTuitionCents(application));
}

// The same, from the application's saved start date. Upfront (or a plan with
// no readable start date) is the plan's full price.
// Twin of planTotalCents in applicationScripts/feeRules.js (parity-tested).
function planTotalCents(application, paymentPlan) {
    const total = subjectTotalCents(subjectCountOf(application || {}), paymentPlan);
    if (!PLAN_MONTHS[paymentPlan] || !application || !sastDate(application.paymentStartDate)) return total;
    const schedule = getScheduledMonthKeys(application.paymentStartDate, paymentPlan, application.enrolmentYear);
    return planTotalForSchedule(application, paymentPlan, schedule);
}

// The months a re-registration at `nowIso` waives: the scheduled months
// before that month (South African time) that are neither paid nor already
// waived. The re-registration month itself is still due (with a grace
// period, see overdueMonths).
function waivedMonthsOnReregistration(application, nowIso) {
    if (!application || !PLAN_MONTHS[application.paymentPlan]) return [];
    const start = sastDate(application.paymentStartDate);
    const now = sastDate(nowIso);
    if (!start || !now) return [];
    const schedule = getScheduledMonthKeys(application.paymentStartDate, application.paymentPlan, application.enrolmentYear);
    const payments = application.payments || {};
    const already = new Set(Array.isArray(application.waivedMonths) ? application.waivedMonths : []);
    const nowIndex = now.year * 12 + now.month;
    return schedule
        .filter((m) => {
            const [name, year] = m.key.split("_");
            return Number(year) * 12 + MONTH_NAMES.indexOf(name) < nowIndex;
        })
        .filter((m) => !(payments[m.key] && payments[m.key].paid === true) && !already.has(m.key))
        .map((m) => m.key);
}

/**
 * The flexible 6-month plan's limits for one unpaid month of `schedule`
 * (from getScheduledMonthKeys), or null if the month isn't in the schedule
 * is already paid, or was waived. Twin of flexibleMonthBounds in feeRules.js.
 * - balance = 6-month total (less waived months, planTotalForSchedule)
 *   minus everything paid so far (never negative)
 * - the last scheduled month that isn't waived must pay exactly the balance
 * - any other month: from min(R250, balance) up to the balance
 * - suggested = the balance split evenly over the unpaid months, rounded up
 *   to the cent and kept within the limits
 */
function flexibleMonthBounds(application, schedule, monthKey) {
    const index = schedule.findIndex((m) => m.key === monthKey);
    if (index === -1) return null;
    const payments = (application && application.payments) || {};
    const isPaid = (key) => Boolean(payments[key] && payments[key].paid === true);
    if (isPaid(monthKey)) return null;
    const waived = waivedKeySet(application, schedule);
    if (waived.has(monthKey)) return null;
    const active = schedule.filter((m) => !waived.has(m.key));

    const totalCents = planTotalForSchedule(application, "sixMonths", schedule);
    const paidCents = paidTuitionCents(application);
    const balanceCents = Math.max(totalCents - paidCents, 0);
    const isLast = active[active.length - 1].key === monthKey;
    const unpaidMonths = active.filter((m) => !isPaid(m.key)).length;
    const minCents = isLast ? balanceCents : Math.min(FLEXIBLE_MINIMUM_CENTS, balanceCents);
    const maxCents = balanceCents;
    const even = Math.ceil(balanceCents / unpaidMonths);
    const suggestedCents = isLast ? balanceCents : Math.min(Math.max(even, minCents), maxCents);
    return { totalCents, paidCents, balanceCents, minCents, maxCents, suggestedCents, isLast, unpaidMonths };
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
        const fee = registrationBreakdownCents(application);
        if (paid < fee.total) return reject("amount_mismatch");
        const update = {
            paymentStatus: "application_paid",
            registrationFee: {
                type: fee.type,
                registration: fee.registration / 100,
                studentCard: fee.studentCard / 100,
                amount: paid / 100,
                reference,
                paidAt: nowIso,
            },
        };
        if (PRE_SUBMISSION_STATUSES.includes(application.status)) update.status = "submitted";
        return { ok: true, update, allPaid: false };
    }

    if (type === "reregistration_fee") {
        // A learner deregistered for non-payment pays R150 (new or returning
        // alike, no student card) to be approved again; the months they
        // missed are waived (owner, 2026-12-08). Payment records are kept.
        if (application.status !== "deregistered") return reject("not_deregistered");
        if (paid < FEES_CENTS.registration.reregistration) return reject("amount_mismatch");
        const already = Array.isArray(application.waivedMonths)
            ? application.waivedMonths.filter((k) => typeof k === "string") : [];
        return {
            ok: true,
            allPaid: false,
            update: {
                status: "approved",
                lastReregistration: { amount: paid / 100, reference, paidAt: nowIso },
                waivedMonths: [...already, ...waivedMonthsOnReregistration(application, nowIso)],
            },
        };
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

    const isFirstPayment = metadata.payment_month === "first_payment";
    // A specific month only exists relative to a saved start date; for the
    // first payment the start date may not be saved yet, so it starts now.
    if (!isFirstPayment && !application.paymentStartDate) return reject("month_not_in_schedule");
    const startDate = application.paymentStartDate || nowIso;
    const schedule = getScheduledMonthKeys(startDate, paymentPlan, application.enrolmentYear);
    if (schedule.length === 0) return reject("plan_unavailable");
    const payments = application.payments || {};
    const isPaid = (key) => payments[key] && payments[key].paid === true;
    const waived = waivedKeySet(application, schedule);

    let month;
    if (isFirstPayment) {
        month = schedule.find((m) => !isPaid(m.key) && !waived.has(m.key));
        if (!month) return reject("month_already_paid");
    } else {
        const wanted = monthLabelToKey(metadata.payment_month || "");
        month = schedule.find((m) => m.key === wanted);
        if (!month) return reject("month_not_in_schedule");
        if (isPaid(month.key)) return reject("month_already_paid");
        if (waived.has(month.key)) return reject("month_waived");
    }
    const monthKey = month.key;
    let allPaid;
    if (paymentPlan === "sixMonths") {
        // Flexible: the bounds come from the student's own record, never
        // from the amount the browser asked Paystack for.
        const b = flexibleMonthBounds(application, schedule, monthKey);
        if (b.balanceCents <= 0) return reject("already_paid");
        if (b.isLast && paid < b.balanceCents) {
            return reject("last_month_must_clear", `${month.label} is the last month of your plan, so it must clear ` +
                `your remaining balance of ${formatRands(b.balanceCents)}. This payment was ${formatRands(paid)}.`);
        }
        if (paid < b.minCents) {
            return reject("below_minimum", `This payment of ${formatRands(paid)} is less than the minimum of ` +
                `${formatRands(b.minCents)} for ${month.label}.`);
        }
        if (paid > b.maxCents) {
            return reject("above_balance", `This payment of ${formatRands(paid)} is more than your remaining ` +
                `balance of ${formatRands(b.balanceCents)}.`);
        }
        allPaid = paid === b.balanceCents;
    } else {
        // November can carry several instalments (see getScheduledMonthKeys).
        if (paid < month.instalments * monthlyInstalmentCents(subjectCount, paymentPlan)) return reject("amount_mismatch");
        allPaid = schedule.every((m) => m.key === monthKey || isPaid(m.key) || waived.has(m.key));
    }
    const update = {
        paymentPlan,
        tuitionAmount: planTotalForSchedule(application, paymentPlan, schedule) / 100,
        tuitionPaid: allPaid,
        [`payments.${monthKey}`]: { amount: paid / 100, paid: true, paidAt: nowIso, reference },
        lastPaymentDate: nowIso,
    };
    if (!application.paymentStartDate) update.paymentStartDate = startDate;
    if (allPaid) update.paymentStatus = "fully_paid";
    return { ok: true, update, allPaid };
}

// What a student owes for one scheduled month (for the monthly reminder), or
// null when nothing is due: no saved start date, the month isn't in their
// schedule, or it's already paid.
function scheduledMonthDue(application, monthKey) {
    // Deregistered, rejected or not-yet-approved learners get no reminder.
    if (application.status !== "approved") return null;
    if (!application.paymentStartDate) return null;
    const month = getScheduledMonthKeys(application.paymentStartDate, application.paymentPlan, application.enrolmentYear)
        .find((m) => m.key === monthKey);
    if (!month) return null;
    const payment = (application.payments || {})[monthKey];
    if (payment && payment.paid === true) return null;
    const schedule = getScheduledMonthKeys(application.paymentStartDate, application.paymentPlan, application.enrolmentYear);
    // Waived on re-registration: never charged or reminded about again.
    if (waivedKeySet(application, schedule).has(monthKey)) return null;
    if (application.paymentPlan === "sixMonths") {
        const b = flexibleMonthBounds(application, schedule, monthKey);
        if (!b || b.balanceCents <= 0) return null;
        return {
            label: month.label, instalments: month.instalments, flexible: true, isLast: b.isLast,
            // The last month's minimum is the whole balance (flexibleMonthBounds).
            minCents: b.minCents, balanceCents: b.balanceCents, amountCents: b.minCents,
        };
    }
    const amountCents = month.instalments * monthlyInstalmentCents(subjectCountOf(application), application.paymentPlan);
    return { label: month.label, instalments: month.instalments, amountCents };
}

// The push reminder's text for what scheduledMonthDue says is due.
// kind "due" (the 1st of the month): due by the 2nd. kind "grace" (the 3rd):
// not received yet, the 5th is the last day before deregistration (AMSA 2027
// fee invoice, payment terms).
function reminderBody(firstName, monthDisplay, due, kind = "due") {
    const hi = `Hi ${firstName || "there"}`;
    const what = due.flexible ? "payment" : `instalment of ${formatRands(due.amountCents)}`;
    let detail = "";
    if (due.flexible) {
        detail = due.isLast
            ? `${formatRands(due.balanceCents)} to clear your balance`
            : `at least ${formatRands(due.minCents)}, balance ${formatRands(due.balanceCents)}`;
    }
    if (kind === "grace") {
        return `${hi}, we haven't received your ${monthDisplay} ${what} yet${detail ? ` (${detail})` : ""}. ` +
            "Please pay by the 5th to avoid being deregistered.";
    }
    if (!due.flexible) return `${hi}, your ${monthDisplay} ${what} is due by the 2nd.`;
    return due.isLast
        ? `${hi}, your ${monthDisplay} payment is due by the 2nd: ${detail}.`
        : `${hi}, your ${monthDisplay} payment is due by the 2nd: at least ${formatRands(due.minCents)} ` +
          `(balance ${formatRands(due.balanceCents)}).`;
}

// Payment terms (AMSA 2027 fee invoice): due by the 2nd, last day the 5th.
const LAST_DAY_TO_PAY = 5;
// A learner who chooses a plan after a month's 5th gets this many days to pay
// that month (owner, 2026-12-08), so joining late never flags them at once.
const DAYS_TO_PAY_AFTER_JOINING = 5;
const MONTH_NAMES = ["january", "february", "march", "april", "may", "june", "july",
    "august", "september", "october", "november", "december"];

// { year, month (0-11), day } of an instant in South Africa, or null.
function sastDate(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return null;
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: TIME_ZONE, year: "numeric", month: "numeric", day: "numeric" })
        .formatToParts(d);
    const get = (type) => Number(parts.find((p) => p.type === type).value);
    return { year: get("year"), month: get("month") - 1, day: get("day") };
}

// A South African calendar day as a UTC "day number" (days since 1970), so
// days can be compared and added across month ends.
function dayNumber(year, month, day) {
    return Date.UTC(year, month, day) / 86400000;
}

function isoDay(n) {
    return new Date(n * 86400000).toISOString().slice(0, 10);
}

/**
 * The scheduled months of an approved 6- or 10-month plan that weren't paid
 * by their last day (the end of the 5th, South African time), as
 * [{key, label, dueDate}] in schedule order; dueDate is the last day to pay
 * ("2027-04-05"). A month whose plan was chosen after its 5th is due
 * DAYS_TO_PAY_AFTER_JOINING days after the plan was chosen instead, and the
 * same goes for the R150 re-registration (lastReregistration.paidAt).
 * Months waived on re-registration are never overdue.
 * Nothing is overdue when the application isn't approved, has no started
 * monthly plan, is fully paid, or (6-month) has no balance left.
 * Twin of overdueMonths in applicationScripts/feeRules.js (parity-tested).
 */
function overdueMonths(application, nowIso) {
    if (!application || application.status !== "approved") return [];
    const plan = application.paymentPlan;
    if (!PLAN_MONTHS[plan] || !application.paymentStartDate) return [];
    if (application.paymentStatus === "fully_paid" || application.tuitionPaid === true) return [];
    const now = new Date(nowIso).getTime();
    const start = sastDate(application.paymentStartDate);
    if (Number.isNaN(now) || !start) return [];

    const schedule = getScheduledMonthKeys(application.paymentStartDate, plan, application.enrolmentYear);
    const payments = application.payments || {};
    const isPaid = (key) => Boolean(payments[key] && payments[key].paid === true);
    if (plan === "sixMonths" && paidTuitionCents(application) >= planTotalForSchedule(application, plan, schedule)) {
        return [];
    }
    const waived = waivedKeySet(application, schedule);
    const joinedDay = dayNumber(start.year, start.month, start.day) + DAYS_TO_PAY_AFTER_JOINING;
    const rereg = sastDate(application.lastReregistration && application.lastReregistration.paidAt);
    const reregDay = rereg ? dayNumber(rereg.year, rereg.month, rereg.day) + DAYS_TO_PAY_AFTER_JOINING : joinedDay;
    const overdue = [];
    for (const m of schedule) {
        if (isPaid(m.key) || waived.has(m.key)) continue;
        const [name, year] = m.key.split("_");
        const lastDay = Math.max(dayNumber(Number(year), MONTH_NAMES.indexOf(name), LAST_DAY_TO_PAY), joinedDay, reregDay);
        // Overdue from midnight (SAST, UTC+2) at the end of the last day.
        const overdueFrom = (lastDay + 1) * 86400000 - 2 * 3600000;
        if (now >= overdueFrom) overdue.push({ key: m.key, label: m.label, dueDate: isoDay(lastDay) });
    }
    return overdue;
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
    ENROLMENT_YEAR,
    monthLabelToKey,
    getScheduledMonthKeys,
    subjectTotalCents,
    monthlyInstalmentCents,
    registrationDueCents,
    registrationBreakdownCents,
    TIME_ZONE,
    planPaymentUpdate,
    scheduledMonthDue,
    reminderBody,
    overdueMonths,
    FLEXIBLE_MINIMUM_CENTS,
    paidTuitionCents,
    flexibleMonthBounds,
    planTotalCents,
    waivedMonthsOnReregistration,
};
