// Admin: the first line of an application's Status History (BUG-25).
// submittedAt is written by preSaveApplication when the learner reaches the
// fee step, before anything is paid, so it alone doesn't mean "submitted".
// An application is submitted once its registration fee is paid
// (verifyPaystackPayment sets paymentStatus and registrationFee.paidAt, and
// moves the status on from initiated / application_pending). Loaded by
// admin.html as window.amsaStatusHistory.

const PAID_STATUSES = ['application_paid', 'fully_paid'];
const POST_SUBMISSION_STATUSES = ['submitted', 'under-review', 'approved', 'rejected', 'deregistered'];

// A Date from a Date, an ISO string, a Firestore Timestamp or {seconds}; null otherwise.
function toDate(value) {
    if (!value) return null;
    let date = null;
    if (value instanceof Date) date = value;
    else if (typeof value === 'string' || typeof value === 'number') date = new Date(value);
    else if (typeof value.toDate === 'function') date = value.toDate();
    else if (typeof value.seconds === 'number') date = new Date(value.seconds * 1000);
    return date && !isNaN(date.getTime()) ? date : null;
}

/**
 * { label, date, submitted } for the history's first line, or null when the
 * application has no date to show. A paid application is "Application
 * submitted", dated when the fee was paid (older records without
 * registrationFee fall back to submittedAt); an unpaid draft is "started".
 */
export function submissionHistoryEntry(app) {
    if (!app) return null;
    const submitted = PAID_STATUSES.includes(app.paymentStatus)
        || POST_SUBMISSION_STATUSES.includes(app.status);
    if (submitted) {
        const date = toDate(app.registrationFee && app.registrationFee.paidAt) || toDate(app.submittedAt);
        return { label: 'Application submitted', date, submitted: true };
    }
    const date = toDate(app.submittedAt);
    if (!date) return null;
    return { label: 'Application started: registration fee not paid yet', date, submitted: false };
}
