// Re-enrolment rules for the browser (portal and admin). Pure: no DOM, no
// Firebase. The server's copy is functions/enrolmentRules.js, which is what
// decides; functions/test/feeParity.test.js loads this file in Node and fails
// if the two disagree on who may re-enrol, the year filed under, or the fee.
import { ENROLMENT_YEAR, registrationBreakdownCents, paidTuitionCents, formatRands } from './feeRules.js';

const POST_PAYMENT_STATUSES = ['submitted', 'under-review', 'approved', 'rejected'];
const PAID_STATUSES = ['application_paid', 'fully_paid'];
const FALLBACK_PREVIOUS_YEAR = 2026;
const TIME_ZONE = 'Africa/Johannesburg';

function toDate(value) {
    if (!value) return null;
    let date = null;
    if (typeof value.toDate === 'function') date = value.toDate();
    else if (typeof value.seconds === 'number') date = new Date(value.seconds * 1000);
    else if (typeof value._seconds === 'number') date = new Date(value._seconds * 1000);
    else if (value instanceof Date || typeof value === 'string') date = new Date(value);
    return date && !isNaN(date.getTime()) ? date : null;
}

// The academic year a record belongs to: its enrolmentYear, else the year (in
// South Africa) it was submitted, else 2026.
export function previousYearOf(application) {
    if (Number.isInteger(application.enrolmentYear)) return application.enrolmentYear;
    const submitted = toDate(application.submittedAt);
    if (submitted) {
        return Number(new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, year: 'numeric' }).format(submitted));
    }
    return FALLBACK_PREVIOUS_YEAR;
}

// An earlier year's record that paid its registration: offer "Re-enrol".
// (An unpaid old draft carries on as a new application.)
export function canReEnrol(application, year = ENROLMENT_YEAR) {
    if (!application) return false;
    if (previousYearOf(application) >= year) return false;
    return PAID_STATUSES.includes(application.paymentStatus) || POST_PAYMENT_STATUSES.includes(application.status);
}

// startReEnrolment has reset the application, and the learner hasn't finished
// the form yet: reopen it prefilled.
export function isReEnrolmentInProgress(application) {
    return Boolean(application && application.reEnrolledAt)
        && application.status === 'application_pending'
        && (application.paymentStatus || 'pending') === 'pending';
}

export function isReturningLearner(application) {
    const previous = application && application.previousEnrolmentYear;
    return Number.isInteger(previous) && previous >= 2000;
}

// The registration fee a learner will pay once re-enrolled: R150 returning,
// or R250 for a rejected applicant (they never got a student card).
export function reEnrolmentFee(application) {
    if (application.status === 'rejected') return registrationBreakdownCents({});
    return registrationBreakdownCents({ previousEnrolmentYear: previousYearOf(application) });
}

const PLAN_NAMES = { upfront: 'Upfront', sixMonths: '6 months', tenMonths: '10 months' };

// One archived year (applications/{uid}/history/{year}) as label/value lines
// for the admin's previous-year panel.
export function describeHistoryRecord(record) {
    const fee = record.registrationFee && typeof record.registrationFee.amount === 'number'
        ? formatRands(Math.round(record.registrationFee.amount * 100)) : 'Not recorded';
    const subjects = Array.isArray(record.selectedSubjects) && record.selectedSubjects.length
        ? record.selectedSubjects.join(', ') : 'None';
    return {
        year: String(record.id || ''),
        lines: [
            { label: 'Status', value: record.status || 'Unknown' },
            { label: 'Payment status', value: record.paymentStatus || 'Unknown' },
            { label: 'Grade', value: record.grade ? `Grade ${record.grade}` : 'Unknown' },
            { label: 'Subjects', value: subjects },
            { label: 'Payment plan', value: PLAN_NAMES[record.paymentPlan] || 'None chosen' },
            { label: 'Registration fee paid', value: fee },
            { label: 'Tuition paid', value: formatRands(paidTuitionCents(record)) },
        ],
    };
}
