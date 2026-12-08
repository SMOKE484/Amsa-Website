// AMSA fee rules for the browser — the ONE place the portal, dashboard and
// admin pages get prices from. Pure: no DOM, no Firebase.
//
// The server's copy is functions/paymentRules.js, and the server is what
// decides whether a payment is enough. functions/test/feeParity.test.js loads
// this file in Node and fails if the two disagree. Amounts are in cents, as
// Paystack expects. Prices are from AMSA's 2027 fee invoice.

export const FEES_CENTS = {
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

export const PLAN_MONTHS = { sixMonths: 6, tenMonths: 10 };

// The 6-month plan is flexible: each scheduled month takes any amount from
// min(R250, balance) up to the balance, and the last month clears it.
export const FLEXIBLE_MINIMUM_CENTS = 25000;

// The academic year new applications enrol for (written on the application
// as enrolmentYear). Applications without it are legacy (pre-2027).
// Same value as functions/paymentRules.js and currentEnrolmentYear() in
// firestore.rules.
export const ENROLMENT_YEAR = 2027;
const LAST_MONTH_INDEX = 10; // November: the academy closes for the year
const TIME_ZONE = 'Africa/Johannesburg';

// What students paid to register before the 2027 fees (no breakdown was stored).
const LEGACY_REGISTRATION_CENTS = 20000;

// More than 4 subjects is charged as 4; 0 is shown as 1.
export function clampSubjectCount(count) {
    return Math.min(Math.max(Number(count) || 0, 1), 4);
}

export function subjectTotalCents(subjectCount, paymentPlan) {
    return FEES_CENTS.subjects[clampSubjectCount(subjectCount)][paymentPlan];
}

export function monthlyInstalmentCents(subjectCount, paymentPlan) {
    return Math.ceil(subjectTotalCents(subjectCount, paymentPlan) / PLAN_MONTHS[paymentPlan]);
}

// How much paying upfront saves compared with the 10-month plan.
export function upfrontSavingCents(subjectCount) {
    return subjectTotalCents(subjectCount, 'tenMonths') - subjectTotalCents(subjectCount, 'upfront');
}

// The registration (application) fee, itemised so the R50 student card is
// never an unexplained extra. A returning learner (previousEnrolmentYear, a
// real year, set only by the startReEnrolment Cloud Function) pays R150 and
// no card -- they already have one. Twin of registrationBreakdownCents in
// functions/paymentRules.js (parity-tested).
export function registrationBreakdownCents(application) {
    const previous = application && application.previousEnrolmentYear;
    if (Number.isInteger(previous) && previous >= 2000) {
        const registration = FEES_CENTS.registration.returning;
        return { type: 'returning', registration, studentCard: 0, total: registration };
    }
    const { new: registration, studentCard } = FEES_CENTS.registration;
    return { type: 'new', registration, studentCard, total: registration + studentCard };
}

export function registrationDueCents(application) {
    return registrationBreakdownCents(application).total;
}

// What this learner's registration fee was (if paid) or is (if not), in cents.
export function registrationFeeShownCents(application = {}) {
    const paid = application.paymentStatus === 'application_paid' || application.paymentStatus === 'fully_paid';
    if (!paid) return registrationDueCents(application);
    const recorded = application.registrationFee && application.registrationFee.amount;
    return typeof recorded === 'number' ? Math.round(recorded * 100) : LEGACY_REGISTRATION_CENTS;
}

// 250000 -> "R2500.00"
export function formatRands(cents) {
    return `R${(cents / 100).toFixed(2)}`;
}

// "July 2027" -> "july_2027": the key a month's payment is stored under.
export function monthLabelToKey(label) {
    return String(label).trim().toLowerCase().replace(/ /g, '_');
}

function monthEntry(year, monthIndex, instalments) {
    const d = new Date(Date.UTC(year, monthIndex, 1));
    const label = d.toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    return { key: monthLabelToKey(label), label, instalments };
}

// The months a 6- or 10-month plan is paid in, as [{key, label, instalments}]
// — the same schedule the server enforces (twin of getScheduledMonthKeys in
// functions/paymentRules.js, parity-tested). The start month is taken in
// South African time, whatever the device's time zone.
// - Legacy applications (no enrolmentYear): N months from the start month.
// - Enrolment-year applications: January at the earliest; the academy closes
//   in November, so instalments past November are added to November's
//   payment; a start after November means upfront only (empty schedule).
export function getScheduledMonthKeys(paymentStartDate, paymentPlan, enrolmentYear) {
    const count = PLAN_MONTHS[paymentPlan];
    if (!count) return [];
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, year: 'numeric', month: 'numeric' })
        .formatToParts(new Date(paymentStartDate));
    const year = Number(parts.find((p) => p.type === 'year').value);
    const month = Number(parts.find((p) => p.type === 'month').value) - 1;

    if (!Number.isInteger(enrolmentYear)) {
        const months = [];
        for (let i = 0; i < count; i++) months.push(monthEntry(year, month + i, 1));
        return months;
    }

    const first = Math.max((year - enrolmentYear) * 12 + month, 0);
    const last = Math.min(first + count - 1, LAST_MONTH_INDEX);
    const months = [];
    for (let m = first; m <= last; m++) months.push(monthEntry(enrolmentYear, m, 1));
    if (months.length > 0) months[months.length - 1].instalments += count - months.length;
    return months;
}

// One line saying which months a schedule is paid in, for plan cards and the
// plan confirmation; null for an empty schedule (no monthly plan). The
// 6-month plan is flexible, so it explains the amount instead of instalments.
export function describeSchedule(schedule, paymentPlan) {
    if (!schedule || schedule.length === 0) return null;
    const first = schedule[0];
    const last = schedule[schedule.length - 1];
    const range = schedule.length === 1 ? `Paid in ${last.label}` : `${first.label} to ${last.label}`;
    if (paymentPlan === 'sixMonths') {
        return schedule.length === 1
            ? `${range}, in one payment that clears your balance.`
            : `${range}. Pay any amount from ${formatRands(FLEXIBLE_MINIMUM_CENTS)} each month; ${last.label} clears your balance.`;
    }
    return last.instalments > 1
        ? `${range}. ${last.label} covers ${last.instalments} instalments, because the academy closes in November.`
        : range;
}

// The schedule for this application: from its saved start date, or from
// now if the plan hasn't been started yet.
export function scheduleFor(application, paymentPlan, now = new Date()) {
    const start = (application && application.paymentStartDate) || now.toISOString();
    return getScheduledMonthKeys(start, paymentPlan, application && application.enrolmentYear);
}

function subjectCountOf(application) {
    return Array.isArray(application && application.selectedSubjects) ? application.selectedSubjects.length : 0;
}

// What the student has paid towards tuition so far, in cents: every month
// marked paid (by Paystack or an admin). A paid month with no numeric amount
// counts as R0. Twin of paidTuitionCents in functions/paymentRules.js.
export function paidTuitionCents(application) {
    const payments = (application && application.payments) || {};
    let total = 0;
    for (const p of Object.values(payments)) {
        if (p && p.paid === true && typeof p.amount === 'number' && Number.isFinite(p.amount)) {
            total += Math.round(p.amount * 100);
        }
    }
    return total;
}

// The months of `schedule` waived when the learner re-registered (the
// server-owned waivedMonths), as a Set of keys. Waived months are never shown
// to the learner, charged or flagged as overdue.
export function waivedKeySet(application, schedule) {
    const list = application && application.waivedMonths;
    if (!Array.isArray(list)) return new Set();
    const keys = new Set(schedule.map((m) => m.key));
    return new Set(list.filter((k) => typeof k === 'string' && keys.has(k)));
}

// A 6- or 10-month plan's price for `schedule`, less one even instalment per
// waived instalment, never less than what's already been paid.
function planTotalForSchedule(application, paymentPlan, schedule) {
    const total = subjectTotalCents(subjectCountOf(application), paymentPlan);
    const waived = waivedKeySet(application, schedule);
    if (waived.size === 0) return total;
    const instalment = monthlyInstalmentCents(subjectCountOf(application), paymentPlan);
    let off = 0;
    for (const m of schedule) if (waived.has(m.key)) off += m.instalments * instalment;
    return Math.max(total - off, paidTuitionCents(application));
}

// What this learner's plan costs, in cents, after any months waived on
// re-registration. Twin of planTotalCents in functions/paymentRules.js.
export function planTotalCents(application, paymentPlan) {
    const total = subjectTotalCents(subjectCountOf(application), paymentPlan);
    if (!PLAN_MONTHS[paymentPlan] || !application || !sastDate(application.paymentStartDate)) return total;
    const schedule = getScheduledMonthKeys(application.paymentStartDate, paymentPlan, application.enrolmentYear);
    return planTotalForSchedule(application, paymentPlan, schedule);
}

// The flexible 6-month plan's limits for one unpaid month of `schedule`, or
// null if the month isn't in it, is already paid or was waived. Twin of
// flexibleMonthBounds in functions/paymentRules.js (parity-tested); the
// server re-checks every payment against its own copy.
export function flexibleMonthBounds(application, schedule, monthKey) {
    const index = schedule.findIndex((m) => m.key === monthKey);
    if (index === -1) return null;
    const payments = (application && application.payments) || {};
    const isPaid = (key) => Boolean(payments[key] && payments[key].paid === true);
    if (isPaid(monthKey)) return null;
    const waived = waivedKeySet(application, schedule);
    if (waived.has(monthKey)) return null;
    const active = schedule.filter((m) => !waived.has(m.key));

    const totalCents = planTotalForSchedule(application, 'sixMonths', schedule);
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

// The 6-month suggestion for the first unpaid month (what the month list
// prefills), or null when there is no monthly schedule.
export function suggestedFirstMonthCents(application, now = new Date()) {
    const schedule = scheduleFor(application, 'sixMonths', now);
    const payments = (application && application.payments) || {};
    const waived = waivedKeySet(application, schedule);
    const month = schedule.find((m) => !(payments[m.key] && payments[m.key].paid === true) && !waived.has(m.key));
    return month ? flexibleMonthBounds(application, schedule, month.key).suggestedCents : null;
}

// "450", "450.5", "450,50", "R 450" -> cents; anything else (empty, negative,
// more than 2 decimals, thousands separators) -> null.
export function parseRandsToCents(text) {
    if (typeof text !== 'string') return null;
    const match = text.trim().match(/^(?:R\s*)?(\d+)(?:[.,](\d{1,2}))?$/i);
    if (!match) return null;
    const cents = Number(match[1]) * 100 + Number((match[2] || '0').padEnd(2, '0'));
    return Number.isSafeInteger(cents) ? cents : null;
}

// Checks a typed 6-month amount against flexibleMonthBounds: {ok, cents} or
// {ok: false, error} with a message saying what to do.
export function checkFlexibleAmount(text, bounds) {
    if (typeof text !== 'string' || text.trim() === '') return { ok: false, error: 'Enter an amount to pay.' };
    const cents = parseRandsToCents(text);
    if (cents === null) return { ok: false, error: 'Enter the amount in rands, for example 450 or 450.50.' };
    return checkFlexibleCents(cents, bounds);
}

// The same check for an amount already in cents (what is sent to Paystack).
export function checkFlexibleCents(cents, bounds) {
    if (bounds.balanceCents <= 0) return { ok: false, error: 'There is nothing left to pay on your plan.' };
    if (!Number.isSafeInteger(cents) || cents <= 0) return { ok: false, error: 'Enter an amount to pay.' };
    if (bounds.isLast && cents !== bounds.balanceCents) {
        return { ok: false, error: `This is your last month: pay ${formatRands(bounds.balanceCents)} to clear your balance.` };
    }
    if (cents < bounds.minCents) {
        return { ok: false, error: `The minimum for this month is ${formatRands(bounds.minCents)}.` };
    }
    if (cents > bounds.maxCents) {
        return { ok: false, error: `That is more than your remaining balance of ${formatRands(bounds.balanceCents)}.` };
    }
    return { ok: true, cents };
}

// Total / paid / balance / last payment for the student's chosen plan, in
// cents, or null when no plan is chosen. The total is today's price for the
// plan (what the server enforces) less any months waived on re-registration,
// not the stored tuitionAmount.
export function tuitionSummary(application) {
    const plan = application && application.paymentPlan;
    if (!plan || !FEES_CENTS.subjects[1][plan]) return null;
    const totalCents = planTotalCents(application, plan);
    const fullyPaid = application.tuitionPaid === true || application.paymentStatus === 'fully_paid';
    const paidCents = fullyPaid ? Math.max(paidTuitionCents(application), totalCents) : paidTuitionCents(application);
    let lastPaymentDate = application.lastPaymentDate || null;
    if (!lastPaymentDate) {
        const dates = Object.values(application.payments || {})
            .filter((p) => p && p.paid === true && p.paidAt)
            .map((p) => p.paidAt)
            .sort((a, b) => new Date(a) - new Date(b));
        lastPaymentDate = dates.length ? dates[dates.length - 1] : null;
    }
    return { totalCents, paidCents, balanceCents: Math.max(totalCents - paidCents, 0), lastPaymentDate };
}

// Payment terms (AMSA 2027 fee invoice): due by the 2nd, last day the 5th.
export const LAST_DAY_TO_PAY = 5;
// A learner who chooses a plan after a month's 5th gets this many days to pay
// that month, so joining late never flags them at once.
export const DAYS_TO_PAY_AFTER_JOINING = 5;
const MONTH_NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july',
    'august', 'september', 'october', 'november', 'december'];

function sastDate(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return null;
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, year: 'numeric', month: 'numeric', day: 'numeric' })
        .formatToParts(d);
    const get = (type) => Number(parts.find((p) => p.type === type).value);
    return { year: get('year'), month: get('month') - 1, day: get('day') };
}

// A South African calendar day as days since 1970, so days can be compared
// and added across month ends.
function dayNumber(year, month, day) {
    return Date.UTC(year, month, day) / 86400000;
}

/**
 * The scheduled months of an approved 6- or 10-month plan that weren't paid
 * by the end of the 5th (South African time), as [{key, label, dueDate}];
 * dueDate is the last day to pay ("2027-04-05"). A month whose plan was
 * chosen after its 5th is due DAYS_TO_PAY_AFTER_JOINING days later instead,
 * and so is the month a learner re-registers in (lastReregistration.paidAt).
 * Months waived on re-registration are never overdue.
 * Twin of overdueMonths in functions/paymentRules.js (parity-tested).
 */
export function overdueMonths(application, nowIso = new Date().toISOString()) {
    if (!application || application.status !== 'approved') return [];
    const plan = application.paymentPlan;
    if (!PLAN_MONTHS[plan] || !application.paymentStartDate) return [];
    if (application.paymentStatus === 'fully_paid' || application.tuitionPaid === true) return [];
    const now = new Date(nowIso).getTime();
    const start = sastDate(application.paymentStartDate);
    if (Number.isNaN(now) || !start) return [];

    const schedule = getScheduledMonthKeys(application.paymentStartDate, plan, application.enrolmentYear);
    const payments = application.payments || {};
    const isPaid = (key) => Boolean(payments[key] && payments[key].paid === true);
    if (plan === 'sixMonths' && paidTuitionCents(application) >= planTotalForSchedule(application, plan, schedule)) {
        return [];
    }
    const waived = waivedKeySet(application, schedule);
    const joinedDay = dayNumber(start.year, start.month, start.day) + DAYS_TO_PAY_AFTER_JOINING;
    const rereg = sastDate(application.lastReregistration && application.lastReregistration.paidAt);
    const reregDay = rereg ? dayNumber(rereg.year, rereg.month, rereg.day) + DAYS_TO_PAY_AFTER_JOINING : joinedDay;
    const overdue = [];
    for (const m of schedule) {
        if (isPaid(m.key) || waived.has(m.key)) continue;
        const [name, year] = m.key.split('_');
        const lastDay = Math.max(dayNumber(Number(year), MONTH_NAMES.indexOf(name), LAST_DAY_TO_PAY), joinedDay, reregDay);
        const overdueFrom = (lastDay + 1) * 86400000 - 2 * 3600000; // midnight SAST (UTC+2)
        if (now >= overdueFrom) {
            overdue.push({ key: m.key, label: m.label, dueDate: new Date(lastDay * 86400000).toISOString().slice(0, 10) });
        }
    }
    return overdue;
}

// "2027-04-05" -> "5 April 2027"
export function formatDueDate(dueDate) {
    const [y, m, d] = String(dueDate).split('-').map(Number);
    const name = MONTH_NAMES[m - 1];
    return name ? `${d} ${name[0].toUpperCase()}${name.slice(1)} ${y}` : String(dueDate);
}
