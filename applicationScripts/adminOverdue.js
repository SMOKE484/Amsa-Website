// Admin: which learners missed a payment's last day (the 5th), for the
// Payments tab's "Overdue" badge and filter. Worked out live from the
// payment records with overdueMonths (feeRules.js, the server's twin), so an
// admin's "Mark as Paid" clears the flag at once. Loaded by admin.html as
// window.amsaOverdue.
import { overdueMonths, formatDueDate } from './feeRules.js';

/**
 * A badge for a learner with overdue months, or null when none are overdue.
 * The text names the month (or how many); the tooltip lists each due date.
 */
export function overdueBadge(app, now = new Date()) {
    const overdue = overdueMonths(app, now.toISOString());
    if (overdue.length === 0) return null;
    const badge = document.createElement('span');
    badge.className = 'status-badge status-overdue';
    badge.textContent = overdue.length === 1 ? `Overdue: ${overdue[0].label}` : `Overdue: ${overdue.length} months`;
    badge.title = overdue.map((m) => `${m.label} — due by ${formatDueDate(m.dueDate)}`).join('\n');
    return badge;
}

// The Payments tab's status filter: "overdue" keeps learners with overdue
// months; any other value matches paymentStatus (missing = pending).
export function matchesPaymentFilter(app, value, now = new Date()) {
    if (!value || value === 'all') return true;
    if (value === 'overdue') return overdueMonths(app, now.toISOString()).length > 0;
    return (app.paymentStatus || 'pending') === value;
}

export function emptyPaymentsMessage(filterValue) {
    return filterValue === 'overdue'
        ? 'No overdue payments: every learner on a monthly plan is up to date.'
        : 'No payment records found. Try resetting the filters.';
}
