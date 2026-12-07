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
// never an unexplained extra. Every learner is new for now; returning
// learners (R150, no card) come with re-enrolment.
export function registrationBreakdownCents() {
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
// plan confirmation; null for an empty schedule (no monthly plan).
export function describeSchedule(schedule) {
    if (!schedule || schedule.length === 0) return null;
    const first = schedule[0];
    const last = schedule[schedule.length - 1];
    const range = schedule.length === 1 ? `Paid in ${last.label}` : `${first.label} to ${last.label}`;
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
