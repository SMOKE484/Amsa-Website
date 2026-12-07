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
